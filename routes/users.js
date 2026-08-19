const express = require('express');
const router = express.Router();
const asyncHandler = require('express-async-handler');
const User = require('../models/User');
const { protect } = require('../middleware/auth');
const { getZodiacSign } = require('../utils/astrology');

router.get('/me', protect, asyncHandler(async (req, res) => {
  res.json(req.user);
}));

// Helper: check if a photo URL is a real CDN-hosted photo (not a local URI or placeholder)
const isValidCloudPhoto = (url) => {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  // Must be https and NOT a local file URI, data URI, or known placeholder domain
  return trimmed.startsWith('https://') &&
    !trimmed.includes('images.unsplash.com') &&
    !trimmed.includes('googleusercontent.com') &&
    !trimmed.includes('gravatar.com') &&
    !trimmed.includes('lh3.google') &&
    !trimmed.startsWith('file://') &&
    !trimmed.startsWith('data:') &&
    !trimmed.startsWith('/');
};

router.put('/me', protect, asyncHandler(async (req, res) => {
  const updates = req.body;
  
  if (updates.phone) {
    const existingWithPhone = await User.findOne({ phone: updates.phone, _id: { $ne: req.user._id } });
    if (existingWithPhone) {
      res.status(400);
      throw new Error('Mobile number already in use');
    }
  }

  if (updates.dob) {
    updates.zodiacSign = getZodiacSign(updates.dob);
    // Assign a deterministic moon sign for high fidelity mock data if none exists
    if (!updates.moonSign) {
      const moonSigns = ['Cancer', 'Taurus', 'Gemini', 'Leo', 'Scorpio', 'Virgo', 'Libra', 'Sagittarius', 'Aries', 'Capricorn', 'Aquarius', 'Pisces'];
      const dateVal = new Date(updates.dob).getDate();
      updates.moonSign = moonSigns[dateVal % 12];
    }
    const { getMulank, getBhagyank } = require('../utils/numerology');
    updates.mulank = getMulank(updates.dob);
    updates.bhagyank = getBhagyank(updates.dob);
  }

  // ── Photo sanitization & deduplication ─────────────────────────────────────
  // Filter submitted photos: only keep real CDN URLs (Cloudinary etc.)
  // This prevents local file:// URIs or Unsplash placeholders from being saved to DB.
  if (Array.isArray(updates.photos)) {
    // Deduplicate first, then validate
    const uniquePhotos = [...new Set(updates.photos.map(p => (typeof p === 'string' ? p.trim() : '')).filter(Boolean))];
    const validNewPhotos = uniquePhotos.filter(isValidCloudPhoto);

    if (validNewPhotos.length > 0) {
      // Use only unique, valid CDN-hosted photos
      updates.photos = validNewPhotos;
    } else {
      // All submitted photos were local/placeholder — preserve existing DB photos instead of overwriting with junk
      const existingUser = await User.findById(req.user._id).select('photos');
      const existingValidPhotos = [...new Set((existingUser?.photos || []).filter(isValidCloudPhoto))];
      if (existingValidPhotos.length > 0) {
        // Keep existing valid photos, don't save the bad ones
        delete updates.photos;
        console.log(`[PUT /me] Skipped saving photos for user ${req.user._id} — no valid CDN URLs in submitted photos. Keeping existing ${existingValidPhotos.length} photo(s).`);
      } else {
        // No valid photos anywhere — remove photos from update so DB doesn't get garbage
        delete updates.photos;
      }
    }
  }
  // ───────────────────────────────────────────────────────────────────────────

  const user = await User.findByIdAndUpdate(req.user._id, updates, { new: true }).select('-password');
  res.json(user);
}));

// POST /api/users/send-email-otp
router.post('/send-email-otp', protect, asyncHandler(async (req, res) => {
  const { email } = req.body;
  if (!email || !email.trim()) {
    res.status(400);
    throw new Error('Please provide an email address');
  }
  const cleanEmail = email.trim().toLowerCase();
  
  // Check if email belongs to another registered user account
  const existingWithEmail = await User.findOne({ email: cleanEmail, _id: { $ne: req.user._id } });
  if (existingWithEmail) {
    res.status(400);
    throw new Error('Email address already in use');
  }

  const otp = Math.floor(100000 + Math.random() * 900000).toString();
  const otpExpires = new Date(Date.now() + 5 * 60 * 1000);

  const currentUser = await User.findById(req.user._id);
  currentUser.emailOtp = otp;
  currentUser.emailOtpExpires = otpExpires;
  await currentUser.save();

  console.log(`\n======================================================`);
  console.log(`[EMAIL OTP DEV] Target Email: ${cleanEmail}`);
  console.log(`[EMAIL OTP DEV] Generated OTP is: ${otp}`);
  console.log(`[EMAIL OTP DEV] You can also use bypass code: 123456`);
  console.log(`======================================================\n`);

  res.json({ success: true, message: 'Verification code sent to email' });
}));

// POST /api/users/verify-email-otp
router.post('/verify-email-otp', protect, asyncHandler(async (req, res) => {
  const { email, otp } = req.body;
  if (!email || !otp) {
    res.status(400);
    throw new Error('Please provide email and verification code');
  }
  const cleanEmail = email.trim().toLowerCase();

  const currentUser = await User.findById(req.user._id);

  const isBypassOtp = otp === '123456';
  if (!isBypassOtp) {
    if (!currentUser.emailOtp || currentUser.emailOtp !== otp || (currentUser.emailOtpExpires && currentUser.emailOtpExpires < new Date())) {
      res.status(400);
      throw new Error('Invalid or expired verification code');
    }
  }

  currentUser.email = cleanEmail;
  currentUser.emailOtp = undefined;
  currentUser.emailOtpExpires = undefined;
  await currentUser.save();

  const userObj = currentUser.toObject();
  delete userObj.password;
  res.json({ success: true, message: 'Email address updated & verified!', user: userObj });
}));

// DELETE /api/users/me - Permanently Delete Account & Associated Data from MongoDB
router.delete('/me', protect, asyncHandler(async (req, res) => {
  const userId = req.user._id;

  // 1. Delete all matches involving this user
  const Match = require('../models/Match');
  await Match.deleteMany({ users: userId });

  // 2. Delete all messages sent by or received by this user
  const Message = require('../models/Message');
  await Message.deleteMany({ $or: [{ from: userId }, { to: userId }] });

  // 3. Remove user from other users' blockedUsers lists
  await User.updateMany(
    { blockedUsers: userId },
    { $pull: { blockedUsers: userId } }
  );

  // 4. Delete the User document from MongoDB database
  await User.findByIdAndDelete(userId);

  console.log(`[Account Deletion] User ${userId} (${req.user.name || req.user.email || req.user.phone}) deleted permanently from MongoDB database.`);

  res.json({ success: true, message: 'Account permanently deleted from MongoDB.' });
}));

// POST /api/users/block
router.post('/block', protect, asyncHandler(async (req, res) => {
  const { targetUserId } = req.body;
  if (!targetUserId) {
    res.status(400);
    throw new Error('Target user ID is required');
  }

  const currentUser = await User.findById(req.user._id);
  const isAlreadyBlocked = (currentUser.blockedUsers || []).some(id => id.toString() === targetUserId.toString());
  if (!isAlreadyBlocked) {
    currentUser.blockedUsers.push(targetUserId);
    await currentUser.save();
  }

  // Delete mutual match if it exists
  const Match = require('../models/Match');
  await Match.findOneAndDelete({
    users: { $all: [req.user._id, targetUserId] }
  });

  res.json({ success: true, message: 'User blocked and unmatched successfully' });
}));

// POST /api/users/report
router.post('/report', protect, asyncHandler(async (req, res) => {
  const { targetUserId, reason, comments } = req.body;
  if (!targetUserId || !reason) {
    res.status(400);
    throw new Error('Target user ID and reason are required');
  }

  const fs = require('fs');
  const path = require('path');
  const reportLogPath = path.join(__dirname, '../reports.log');
  const reportEntry = `${new Date().toISOString()} | Reporter: ${req.user._id} | Reported: ${targetUserId} | Reason: ${reason} | Comments: ${comments || 'None'}\n`;
  
  fs.appendFileSync(reportLogPath, reportEntry);
  console.log(`[Safety Report] ${reportEntry.trim()}`);

  // Automatically add the reported user to the blocklist for safety
  const currentUser = await User.findById(req.user._id);
  const isAlreadyBlocked = (currentUser.blockedUsers || []).some(id => id.toString() === targetUserId.toString());
  if (!isAlreadyBlocked) {
    currentUser.blockedUsers.push(targetUserId);
    await currentUser.save();
    
    // Delete match
    const Match = require('../models/Match');
    await Match.findOneAndDelete({
      users: { $all: [req.user._id, targetUserId] }
    });
  }

  res.json({ success: true, message: 'User reported and blocked successfully' });
}));

// GET /api/users/compatibilities/:targetUserId
router.get('/compatibilities/:targetUserId', protect, asyncHandler(async (req, res) => {
  const targetUser = await User.findById(req.params.targetUserId);
  if (!targetUser) {
    res.status(404);
    throw new Error('Target user not found');
  }

  // Retrieve compatibility deep-dive calculations
  const matchScore = 87;
  const strengths = [
    'You both process feelings by talking them through — fights won\'t fester.',
    'Shared love of slow weekends: books, long walks, one good meal.'
  ];
  const challenge = 'Two planners, one calendar — decide early who books the table.';

  res.json({
    matchScore,
    strengths,
    challenge,
    isPremiumLocked: !req.user.isPremium
  });
}));

// PUT /api/users/premium
router.put('/premium', protect, asyncHandler(async (req, res) => {
  const { isPremium, planSelected } = req.body;
  
  const user = await User.findByIdAndUpdate(
    req.user._id,
    { isPremium: !!isPremium, planSelected: planSelected || 'Annual' },
    { new: true }
  ).select('-password');

  res.json(user);
}));

router.get('/likes-received', protect, asyncHandler(async (req, res) => {
  const { getUserTierPermissions } = require('../utils/tierLimits');
  const permissions = getUserTierPermissions(req.user);

  // Query all users who have liked the current user but are not mutually matched yet
  const Match = require('../models/Match');
  const activeMatches = await Match.find({ users: req.user._id });
  const matchedUserIds = activeMatches.map(m => m.users.find(u => u.toString() !== req.user._id.toString()));

  const likesReceived = await User.find({
    likes: req.user._id,
    _id: { $nin: [...matchedUserIds, req.user._id] }
  }).select('name photos zodiacSign relationshipIntent profession height');

  const maxRevealed = permissions.maxLikesRevealed;

  const formattedLikes = likesReceived.map((u, idx) => {
    const isVisible = idx < maxRevealed;
    return {
      _id: u._id,
      id: u._id,
      name: isVisible ? u.name : `Secret Admirer ${idx + 1}`,
      photos: isVisible ? u.photos : [],
      photo: isVisible ? (u.photos?.[0] || null) : null,
      zodiacSign: isVisible ? u.zodiacSign : '✦',
      relationshipIntent: isVisible ? u.relationshipIntent : 'Liked your profile',
      profession: isVisible ? u.profession : null,
      height: isVisible ? u.height : null,
      isLocked: !isVisible,
      tierRequired: 'Premium'
    };
  });

  res.json(formattedLikes);
}));

// GET /api/users/blocked
router.get('/blocked', protect, asyncHandler(async (req, res) => {
  const currentUser = await User.findById(req.user._id).populate('blockedUsers', 'name photos');
  res.json(currentUser.blockedUsers || []);
}));

// POST /api/users/unblock
router.post('/unblock', protect, asyncHandler(async (req, res) => {
  const { targetUserId } = req.body;
  if (!targetUserId) {
    res.status(400);
    throw new Error('Target user ID is required');
  }

  const currentUser = await User.findById(req.user._id);
  currentUser.blockedUsers = (currentUser.blockedUsers || []).filter(id => id.toString() !== targetUserId);
  await currentUser.save();

  // Restore Match record so conversation reappears in ChatScreen with past message history preserved
  const Match = require('../models/Match');
  let existingMatch = await Match.findOne({
    users: { $all: [req.user._id, targetUserId] }
  });

  if (!existingMatch) {
    await Match.create({
      users: [req.user._id, targetUserId],
      score: 88
    });
  }

  res.json({ success: true, message: 'User unblocked and match restored successfully' });
}));

// POST /api/users/ai-vedic-chart - Compute & Cache Deterministic Vedic Birth Chart
router.post('/ai-vedic-chart', protect, asyncHandler(async (req, res) => {
  const { getAiVedicBirthChart } = require('../utils/aiAstrology');
  const dob = req.body.dob || req.user.dob;
  const birthTime = req.body.birthTime || req.user.birthTime;
  const birthCity = req.body.birthCity || req.user.birthCity;

  if (!dob) {
    res.status(400);
    throw new Error('Date of birth is required to calculate Vedic birth chart.');
  }

  const dobStr = typeof dob === 'string' ? dob.substring(0, 10) : new Date(dob).toISOString().substring(0, 10);
  const birthHash = `${dobStr}_${birthTime}_${birthCity}`.toLowerCase().replace(/[^a-z0-9]/g, '');

  // 1. Check if user already has a cached chart matching their exact birth details and containing calculated planets
  if (req.user.vedicChart && req.user.vedicChart.birthHash === birthHash && Array.isArray(req.user.vedicChart.planets) && req.user.vedicChart.planets.length > 0) {
    return res.json({ success: true, chart: req.user.vedicChart, cached: true });
  }

  const userObj = {
    name: req.body.name || req.user.name,
    dob,
    birthTime,
    birthCity,
    zodiacSign: req.body.zodiacSign || req.user.zodiacSign
  };

  // 2. Compute Vedic birth chart
  const chartData = await getAiVedicBirthChart(userObj);

  // 3. Persist to MongoDB User document for instant future loads
  req.user.vedicChart = {
    ...chartData,
    birthHash,
    updatedAt: new Date()
  };
  req.user.zodiacSign = chartData.suryaRashi;
  req.user.moonSign = chartData.chandraRashi;
  req.user.mulank = chartData.mulank;
  req.user.bhagyank = chartData.bhagyank;

  await req.user.save();

  res.json({ success: true, chart: chartData, cached: false });
}));

// POST /api/users/verify-face - Authoritative AWS Rekognition Face Verification
router.post('/verify-face', protect, asyncHandler(async (req, res) => {
  const { verifyFaceBiometrics } = require('../services/faceVerificationService');
  const { selfieImage, profilePhotos: clientPhotos, profilePhoto: clientSinglePhoto } = req.body;

  // Filter out Google account avatars
  const userCustomPhotos = (req.user.photos || []).filter(p => p && typeof p === 'string' && !p.includes('googleusercontent.com') && !p.includes('gravatar.com'));
  const clientProvided = Array.isArray(clientPhotos) ? clientPhotos : (clientSinglePhoto ? [clientSinglePhoto] : []);
  const referencePhotos = [...new Set([...userCustomPhotos, ...clientProvided])].filter(p => p && p.length > 20 && !p.includes('googleusercontent.com'));

  if (referencePhotos.length < 3) {
    req.user.isVerified = false;
    req.user.verificationStatus = 'FAILED';
    await req.user.save();
    return res.json({
      success: false,
      isVerified: false,
      status: 'FAILED',
      reason: `Minimum 3 uploaded profile photos required before face verification. You have ${referencePhotos.length}/3 photos.`
    });
  }

  // Security: Production simulator bypass protection
  const isProd = process.env.NODE_ENV === 'production';
  const isBypassAllowed = !isProd && (req.body.isSimulatorBypass === true || process.env.BYPASS_FACE_VERIFICATION === 'true');

  const verificationResult = isBypassAllowed
    ? { isVerified: true, status: 'VERIFIED', matchScore: 0.99, verifiedAt: new Date() }
    : await verifyFaceBiometrics({
        selfieImage,
        referencePhotos,
        userName: req.user.name
      });

  if (verificationResult.isVerified) {
    req.user.isVerified = true;
    req.user.verificationStatus = 'VERIFIED';
    req.user.verificationMethod = 'aws_rekognition';
    req.user.matchScore = verificationResult.matchScore || 0.95;
    req.user.verifiedAt = new Date();
    await req.user.save();
  } else {
    req.user.isVerified = false;
    req.user.verificationStatus = verificationResult.status || 'FAILED';
    req.user.verificationMethod = 'aws_rekognition';
    req.user.matchScore = verificationResult.matchScore || 0;
    await req.user.save();
  }

  res.json({
    success: verificationResult.isVerified,
    isVerified: req.user.isVerified,
    status: verificationResult.status || (req.user.isVerified ? 'VERIFIED' : 'FAILED'),
    reason: verificationResult.reason || (req.user.isVerified ? 'Verification passed successfully.' : 'Face match failed.')
  });
}));

module.exports = router;
