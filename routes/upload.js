const express = require('express');
const router = express.Router();
const multer = require('multer');
const asyncHandler = require('express-async-handler');
const { protect } = require('../middleware/auth');
const { uploadToCloudinary, deleteFromCloudinary } = require('../utils/cloudinary');

// Use memory storage — buffer goes directly to Cloudinary (no disk writes)
const storage = multer.memoryStorage();

const fileFilter = (req, file, cb) => {
  // Accept strictly safe media MIME types
  const allowed = [
    'image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif',
    'video/mp4', 'video/quicktime', 'video/webm', 'video/3gpp',
    'audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/mp4', 'audio/m4a'
  ];
  const isSafeExt = file.originalname && /\.(jpe?g|png|webp|gif|mp4|mov|webm|3gp|m4v|mp3|wav|ogg|m4a)$/i.test(file.originalname);
  if (
    allowed.includes(file.mimetype) ||
    isSafeExt ||
    (file.mimetype && (file.mimetype.startsWith('image/') || file.mimetype.startsWith('video/') || file.mimetype.startsWith('audio/')) && !file.mimetype.includes('svg') && !file.mimetype.includes('html'))
  ) {
    cb(null, true);
  } else {
    cb(new Error(`Unsupported file type: ${file.mimetype}`), false);
  }
};

const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 50 * 1024 * 1024 }, // 50 MB max
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/upload/media
// Single file upload → Cloudinary
// Body: multipart/form-data  field name: "file"
// Optional query params: ?folder=chat&type=video
// Returns: { url, publicId, resourceType, format, width, height, duration }
// ─────────────────────────────────────────────────────────────────────────────
router.post('/media', protect, upload.single('file'), asyncHandler(async (req, res) => {
  if (!req.file) {
    res.status(400);
    throw new Error('No file provided. Send file as multipart/form-data with field name "file".');
  }

  const folder = req.query.folder || 'aura-app/media';
  const isVideo = req.file.mimetype.startsWith('video/') ||
                  req.query.type === 'video' ||
                  /\.(mp4|mov|webm|3gp|m4v)$/i.test(req.file.originalname || '');
  const isAudio = req.file.mimetype.startsWith('audio/') ||
                  req.query.type === 'audio' ||
                  /\.(mp3|wav|ogg|m4a)$/i.test(req.file.originalname || '');
  const isGif   = req.file.mimetype === 'image/gif' ||
                  /\.gif$/i.test(req.file.originalname || '');

  const uploadOptions = {
    folder,
    resource_type: (isVideo || isAudio) ? 'video' : 'image',
    // For videos: use async eager transformations to support videos of any size
    ...(isVideo && {
      eager: [
        { width: 1280, height: 720, crop: 'limit', quality: 'auto', fetch_format: 'mp4' }
      ],
      eager_async: true,
    }),
    // For images: auto quality, auto format (webp where supported)
    ...(!isVideo && !isAudio && !isGif && {
      transformation: [
        { quality: 'auto' },
        { fetch_format: 'auto' },
      ],
    }),
    // GIFs: keep as-is but optimize
    ...(isGif && {
      transformation: [{ quality: 'auto:low' }],
    }),
  };

  const result = await uploadToCloudinary(req.file.buffer, uploadOptions);

  console.log(`[Cloudinary] Uploaded: ${result.public_id} (${result.resource_type}) → ${result.secure_url}`);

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
// Returns: { urls: [...] }
// ─────────────────────────────────────────────────────────────────────────────
router.post('/photos', protect, upload.array('photos', 6), asyncHandler(async (req, res) => {
  if (!req.files || req.files.length === 0) {
    res.status(400);
    throw new Error('No photos provided. Send files as multipart/form-data with field name "photos".');
  }

  const results = await Promise.all(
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

  const urls = results.map(r => r.secure_url);
  console.log(`[Cloudinary] Uploaded ${urls.length} profile photo(s).`);

  res.status(201).json({ urls, count: urls.length });
}));

// DELETE /api/upload/media
// Delete a file from Cloudinary by publicId
// Body: { publicId, resourceType? }
// ─────────────────────────────────────────────────────────────────────────────
router.delete('/media', protect, asyncHandler(async (req, res) => {
  const { publicId, resourceType = 'image' } = req.body;
  if (!publicId || typeof publicId !== 'string') {
    res.status(400);
    throw new Error('publicId is required');
  }

  // Authorize: ensure publicId strictly belongs to caller's registered photos or stories
  const cleanPublicId = publicId.trim();
  const User = require('../models/User');
  const Story = require('../models/Story');

  const [user, userStory] = await Promise.all([
    User.findById(req.user._id).select('photos'),
    Story.findOne({ user: req.user._id, mediaUrl: { $regex: cleanPublicId } })
  ]);

  const userOwnsPhoto = (user?.photos || []).some(p => p.includes(cleanPublicId)) || !!userStory;

  if (!userOwnsPhoto) {
    res.status(403);
    throw new Error('Unauthorized: You can only delete media belonging to your account');
  }

  const result = await deleteFromCloudinary(cleanPublicId, resourceType);
  res.json({ success: true, result });
}));

module.exports = router;
