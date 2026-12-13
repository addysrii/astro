const express = require('express');
const router = express.Router();
const multer = require('multer');
const asyncHandler = require('express-async-handler');
const { protect } = require('../middleware/auth');
const { uploadLimiter } = require('../middleware/rateLimiter');
const { uploadToCloudinary, deleteFromCloudinary } = require('../utils/cloudinary');
const User = require('../models/User');
const Story = require('../models/Story');

// Rate limiter is applied per-route strictly AFTER authentication (protect)
// to ensure user-keyed rate limits and immediate 401 rejection for unauthenticated requests.

// ─────────────────────────────────────────────────────────────────────────────
// Cloudinary Folder Allowlist
// ─────────────────────────────────────────────────────────────────────────────
const ALLOWED_FOLDERS = [
  'aura-app/media',
  'aura-app/profile-photos',
  'aura-app/profile-videos',
  'aura-app/chat',
  'aura-app/stories',
  'aura-app/voice-notes'
];

// Maximum allowed profile photos per user account
const MAX_PROFILE_PHOTOS_QUOTA = 9;

// ─────────────────────────────────────────────────────────────────────────────
// Binary Magic Bytes & Header Inspector
// ─────────────────────────────────────────────────────────────────────────────
function inspectFileMagicBytes(buffer) {
  if (!buffer || buffer.length < 4) {
    return { valid: false, reason: 'File buffer is empty or corrupted' };
  }

  // 1. Prohibited Dangerous Headers
  // PE Executable (Windows exe/dll): 'MZ'
  if (buffer[0] === 0x4D && buffer[1] === 0x5A) {
    return { valid: false, reason: 'Executable binaries (.exe/.dll) are strictly prohibited' };
  }
  // Unix shell scripts / shebang: '#!'
  if (buffer[0] === 0x23 && buffer[1] === 0x21) {
    return { valid: false, reason: 'Script execution headers are strictly prohibited' };
  }
  // ELF binaries (Linux): 0x7F 'E' 'L' 'F'
  if (buffer[0] === 0x7F && buffer[1] === 0x45 && buffer[2] === 0x4C && buffer[3] === 0x46) {
    return { valid: false, reason: 'Binary ELF files are strictly prohibited' };
  }
  // Java class / Mach-O binary
  if (buffer[0] === 0xCA && buffer[1] === 0xFE && buffer[2] === 0xBA && buffer[3] === 0xBE) {
    return { valid: false, reason: 'Bytecode or binary formats are prohibited' };
  }

  // Inspect first 256 bytes for disguised script/markup injections
  const headAscii = buffer.slice(0, 256).toString('utf8').toLowerCase();
  if (
    headAscii.includes('<html') ||
    headAscii.includes('<script') ||
    headAscii.includes('<?php') ||
    headAscii.includes('<!doctype') ||
    headAscii.includes('<svg')
  ) {
    return { valid: false, reason: 'HTML, SVG, or script markup disguised as media is rejected' };
  }

  // 2. Allowlisted Media Signatures
  // JPEG: 0xFF 0xD8 0xFF
  const isJpeg = buffer[0] === 0xFF && buffer[1] === 0xD8 && buffer[2] === 0xFF;
  // PNG: 0x89 0x50 0x4E 0x47 0x0D 0x0A 0x1A 0x0A
  const isPng = buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4E && buffer[3] === 0x47;
  // GIF: GIF87a or GIF89a
  const isGif = buffer.slice(0, 4).toString('ascii') === 'GIF8';
  // WEBP: 'RIFF' at 0 and 'WEBP' at 8
  const isWebp = buffer.length >= 12 &&
                 buffer.slice(0, 4).toString('ascii') === 'RIFF' &&
                 buffer.slice(8, 12).toString('ascii') === 'WEBP';
  // MP4 / MOV: 'ftyp' at bytes 4-8
  const isMp4OrMov = buffer.length >= 8 && buffer.slice(4, 8).toString('ascii') === 'ftyp';
  // MP3: 'ID3' tag or MPEG sync word (0xFF 0xE0 mask)
  const isMp3 = buffer.slice(0, 3).toString('ascii') === 'ID3' ||
                (buffer[0] === 0xFF && (buffer[1] & 0xE0) === 0xE0);
  // WAV: 'RIFF' at 0 and 'WAVE' at 8
  const isWav = buffer.length >= 12 &&
                buffer.slice(0, 4).toString('ascii') === 'RIFF' &&
                buffer.slice(8, 12).toString('ascii') === 'WAVE';
  // OGG: 'OggS'
  const isOgg = buffer.slice(0, 4).toString('ascii') === 'OggS';
  // CAF (iOS Core Audio Format): 'caff'
  const isCaf = buffer.slice(0, 4).toString('ascii') === 'caff';

  const isSafeMedia = isJpeg || isPng || isGif || isWebp || isMp4OrMov || isMp3 || isWav || isOgg || isCaf;

  if (!isSafeMedia) {
    return { valid: false, reason: 'File contents do not match any recognized safe media signature' };
  }

  return { valid: true };
}

// ─────────────────────────────────────────────────────────────────────────────
// Multer Storage & Validation
// ─────────────────────────────────────────────────────────────────────────────
const storage = multer.memoryStorage();

const safeMimeRegex = /^(image\/(jpeg|jpg|png|webp|gif|heic|heif|avif)|video\/(mp4|quicktime|webm|3gpp)|audio\/(mpeg|wav|ogg|mp4|m4a|x-m4a|aac|x-caf))$/i;
const safeExtRegex = /\.(jpe?g|png|webp|gif|heic|heif|avif|mp4|mov|webm|3gp|m4v|mp3|wav|ogg|m4a|aac|caf)$/i;

const fileFilter = (req, file, cb) => {
  const hasSafeMime = safeMimeRegex.test(file.mimetype || '');
  const hasSafeExt = safeExtRegex.test(file.originalname || '');

  if (hasSafeMime && hasSafeExt) {
    cb(null, true);
  } else {
    cb(new Error(`Unsupported file type or extension: ${file.mimetype || 'unknown'}`), false);
  }
};

// Distinct multer instances tailored to content type and memory thresholds
const mediaUpload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 25 * 1024 * 1024 } // 25 MB max for single media
});

const photosUpload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 10 * 1024 * 1024 } // 10 MB max per profile photo
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/upload/media
// Single file upload → Cloudinary
// Body: multipart/form-data  field name: "file"
// Query params: ?folder=aura-app/media
// ─────────────────────────────────────────────────────────────────────────────
router.post('/media', protect, uploadLimiter, mediaUpload.single('file'), asyncHandler(async (req, res) => {
  if (!req.file) {
    res.status(400);
    throw new Error('No file provided. Send file as multipart/form-data with field name "file".');
  }

  // Binary Magic Bytes Validation
  const magicCheck = inspectFileMagicBytes(req.file.buffer);
  if (!magicCheck.valid) {
    return res.status(400).json({
      success: false,
      message: `Invalid file signature: ${magicCheck.reason}`
    });
  }

  // Folder Allowlist Enforcement
  const requestedFolder = req.query.folder || 'aura-app/media';
  const folder = ALLOWED_FOLDERS.includes(requestedFolder) ? requestedFolder : 'aura-app/media';

  const isVideo = (req.file.mimetype || '').startsWith('video/') ||
                  req.query.type === 'video' ||
                  /\.(mp4|mov|webm|3gp|m4v)$/i.test(req.file.originalname || '');
  const isAudio = (req.file.mimetype || '').startsWith('audio/') ||
                  req.query.type === 'audio' ||
                  /\.(mp3|wav|ogg|m4a|aac|caf)$/i.test(req.file.originalname || '');
  const isGif   = req.file.mimetype === 'image/gif' ||
                  /\.gif$/i.test(req.file.originalname || '');

  const audioExtMatch = (req.file.originalname || '').match(/\.(mp3|wav|ogg|m4a|aac|caf)$/i);
  const audioFormat = audioExtMatch ? audioExtMatch[1].toLowerCase() : 'm4a';

  const uploadOptions = {
    folder,
    resource_type: isVideo ? 'video' : (isAudio ? 'raw' : 'image'),
    ...(isAudio && { format: audioFormat }),
    ...(isVideo && {
      eager: [
        { width: 1280, height: 720, crop: 'limit', quality: 'auto', fetch_format: 'mp4' }
      ],
      eager_async: true,
    }),
    ...(!isVideo && !isAudio && !isGif && {
      transformation: [
        { quality: 'auto' },
        { fetch_format: 'auto' },
      ],
    }),
    ...(isGif && {
      transformation: [{ quality: 'auto:low' }],
    }),
  };

  const result = await uploadToCloudinary(req.file.buffer, uploadOptions);

  res.status(201).json({
    url:          result.secure_url,
    publicId:     result.public_id,
    resourceType: result.resource_type,
    format:       result.format,
    width:        result.width  || null,
    height:       result.height || null,
    duration:     result.duration || null,
    bytes:        result.bytes,
  });
}));

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/upload/photos
// Multiple photos at once (up to 6) → Cloudinary
// Body: multipart/form-data  field name: "photos"
// Concurrency-safe atomic quota reservation (DEF-02)
// ─────────────────────────────────────────────────────────────────────────────
router.post('/photos', protect, uploadLimiter, photosUpload.array('photos', 6), asyncHandler(async (req, res) => {
  if (!req.files || req.files.length === 0) {
    res.status(400);
    throw new Error('No photos provided. Send files as multipart/form-data with field name "photos".');
  }

  // 1. Validate magic bytes on all files before allocating any reservations or calling Cloudinary
  for (let i = 0; i < req.files.length; i++) {
    const file = req.files[i];
    const check = inspectFileMagicBytes(file.buffer);
    if (!check.valid) {
      return res.status(400).json({
        success: false,
        message: `File #${i + 1} (${file.originalname}) rejected: ${check.reason}`
      });
    }
  }

  // 2. Prune any stale reservations (e.g., from aborted uploads older than 5 minutes)
  const staleCutoff = new Date(Date.now() - 5 * 60 * 1000);
  await User.updateOne(
    {
      _id: req.user._id,
      pendingPhotoUploads: { $gt: 0 },
      lastPhotoReservationAt: { $lt: staleCutoff }
    },
    { $set: { pendingPhotoUploads: 0 } }
  ).catch(() => {});

  const incomingCount = req.files.length;

  // 3. Concurrency-Safe Atomic Slot Reservation:
  // Atomically check: (photos.length + pendingPhotoUploads + incomingCount) <= MAX_PROFILE_PHOTOS_QUOTA
  const reservedUser = await User.findOneAndUpdate(
    {
      _id: req.user._id,
      $expr: {
        $lte: [
          {
            $add: [
              { $size: { $ifNull: ["$photos", []] } },
              { $ifNull: ["$pendingPhotoUploads", 0] },
              incomingCount
            ]
          },
          MAX_PROFILE_PHOTOS_QUOTA
        ]
      }
    },
    {
      $inc: { pendingPhotoUploads: incomingCount },
      $set: { lastPhotoReservationAt: new Date() }
    },
    { new: true }
  );

  if (!reservedUser) {
    const freshUser = await User.findById(req.user._id).select('photos pendingPhotoUploads');
    const currentCount = (freshUser?.photos || []).length;
    const pendingCount = freshUser?.pendingPhotoUploads || 0;
    return res.status(400).json({
      success: false,
      message: `Profile photo quota exceeded. You currently have ${currentCount} photo(s) (${pendingCount} pending upload). Maximum allowed is ${MAX_PROFILE_PHOTOS_QUOTA}.`
    });
  }

  // 4. Dispatch Uploads with Automated Rollback & Cloudinary Asset Purge on Error
  let uploadedResults = [];
  try {
    uploadedResults = await Promise.all(
      req.files.map(file =>
        uploadToCloudinary(file.buffer, {
          folder: 'aura-app/profile-photos',
          resource_type: 'image',
          transformation: [
            { width: 1080, height: 1350, crop: 'limit' },
            { quality: 'auto' },
            { fetch_format: 'auto' },
          ],
        })
      )
    );
  } catch (uploadErr) {
    // Clean up any assets that uploaded before failure to prevent orphaned storage
    if (uploadedResults && uploadedResults.length > 0) {
      await Promise.all(
        uploadedResults
          .filter(r => r && r.public_id)
          .map(r => deleteFromCloudinary(r.public_id, 'image').catch(() => null))
      );
    }
    // Release atomic slot reservation safely
    await User.findByIdAndUpdate(req.user._id, [
      {
        $set: {
          pendingPhotoUploads: {
            $max: [0, { $subtract: [{ $ifNull: ["$pendingPhotoUploads", 0] }, incomingCount] }]
          }
        }
      }
    ]).catch(() => {});
    throw uploadErr;
  }

  const urls = uploadedResults.map(r => r.secure_url);

  // 5. Concurrency-Safe State Persistence:
  // Atomically append uploaded URLs to user.photos and decrement pendingPhotoUploads
  const updatedUser = await User.findByIdAndUpdate(
    req.user._id,
    [
      {
        $set: {
          photos: {
            $concatArrays: [
              { $ifNull: ["$photos", []] },
              urls
            ]
          },
          pendingPhotoUploads: {
            $max: [0, { $subtract: [{ $ifNull: ["$pendingPhotoUploads", 0] }, incomingCount] }]
          }
        }
      }
    ],
    { new: true }
  );

  res.status(201).json({
    urls,
    count: urls.length,
    photos: updatedUser?.photos || []
  });
}));

// ─────────────────────────────────────────────────────────────────────────────
// DELETE /api/upload/media
// Delete a file from Cloudinary by publicId
// Body: { publicId, resourceType? }
// ─────────────────────────────────────────────────────────────────────────────
router.delete('/media', protect, uploadLimiter, asyncHandler(async (req, res) => {
  const { publicId, resourceType = 'image' } = req.body;
  if (!publicId || typeof publicId !== 'string') {
    res.status(400);
    throw new Error('publicId is required');
  }

  // Authorize: ensure publicId strictly belongs to caller's registered photos or stories
  const cleanPublicId = publicId.trim();
  const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  const [user, userStory] = await Promise.all([
    User.findById(req.user._id).select('photos'),
    Story.findOne({ user: req.user._id, mediaUrl: { $regex: escapeRegex(cleanPublicId) } })
  ]);

  const userOwnsPhoto = (user?.photos || []).some(p => p.includes(cleanPublicId)) || !!userStory;

  if (!userOwnsPhoto) {
    res.status(403);
    throw new Error('Unauthorized: You can only delete media belonging to your account');
  }

  const result = await deleteFromCloudinary(cleanPublicId, resourceType);

  // Free quota slot by pulling deleted photo from user.photos if present
  await User.findByIdAndUpdate(req.user._id, {
    $pull: { photos: { $regex: escapeRegex(cleanPublicId) } }
  }).catch(() => {});

  res.json({ success: true, result });
}));

router.inspectFileMagicBytes = inspectFileMagicBytes;
router.ALLOWED_FOLDERS = ALLOWED_FOLDERS;
router.MAX_PROFILE_PHOTOS_QUOTA = MAX_PROFILE_PHOTOS_QUOTA;

module.exports = router;

