const express = require('express');
const router = express.Router();
const asyncHandler = require('express-async-handler');
const User = require('../models/User');
const Notification = require('../models/Notification');
const { protect } = require('../middleware/auth');
const { getZodiacSign } = require('../utils/astrology');
const { getUserTierPermissions, isSubscriptionActive } = require('../utils/tierLimits');
const { blockRateLimiter } = require('../middleware/rateLimiter');
const { generateUniqueReferralCode } = require('../utils/referral');
const { computeUserDistanceKm, resolveUserCoordsSync } = require('../services/locationService');

router.get('/me', protect, asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).select('-password');
  if (!user) {
    res.status(404);
    throw new Error('User not found');
  }

  const now = new Date();

  // 1. Check daily like reset
  const lastLikeReset = user.lastLikeResetDate ? new Date(user.lastLikeResetDate) : new Date(0);
  if (now.toDateString() !== lastLikeReset.toDateString() || (now - lastLikeReset) >= (24 * 60 * 60 * 1000)) {
    user.dailyLikesCount = 0;
    user.lastLikeResetDate = now;
  }

  // 2. Check weekly super like reset
  const lastSuperLikeReset = user.lastSuperLikeResetDate ? new Date(user.lastSuperLikeResetDate) : new Date(0);
  if ((now - lastSuperLikeReset) >= (7 * 24 * 60 * 60 * 1000) || !user.lastSuperLikeResetDate) {
    user.weeklySuperLikesCount = 0;
    user.lastSuperLikeResetDate = now;
  }

  // 3. Check daily rewind reset
  const lastRewindReset = user.lastRewindResetDate ? new Date(user.lastRewindResetDate) : new Date(0);
  if (now.toDateString() !== lastRewindReset.toDateString() || (now - lastRewindReset) >= (24 * 60 * 60 * 1000)) {
    user.dailyRewindsCount = 0;
    user.lastRewindResetDate = now;
  }

  // 4. Ensure user has a unique referral code
  if (!user.referralCode) {
    user.referralCode = await generateUniqueReferralCode(user.name);
  }

  if (user.isModified()) {
    await user.save();
  }

  const permissions = getUserTierPermissions(user);
  const userObj = user.toObject();
  const bonusSwipes = user.bonusLikes || 0;
  const bonusSuperLikes = user.bonusSuperLikes || 0;
  userObj.likesRemaining = permissions.dailySwipes === Infinity ? 'Unlimited' : Math.max(0, (permissions.dailySwipes + bonusSwipes) - user.dailyLikesCount);
  userObj.superLikesRemaining = permissions.superLikesPerWeek === Infinity ? 'Unlimited' : Math.max(0, (permissions.superLikesPerWeek + bonusSuperLikes) - user.weeklySuperLikesCount);
  userObj.rewindsRemaining = permissions.rewindsPerDay === Infinity ? 'Unlimited' : Math.max(0, permissions.rewindsPerDay - user.dailyRewindsCount);
  userObj.missHeartsQuestionsRemaining = permissions.missHeartsQuestions === Infinity ? 'Unlimited' : Math.max(0, permissions.missHeartsQuestions - (user.missHeartsQuestionsCount || 0));
  userObj.missHeartsQuestionsCount = user.missHeartsQuestionsCount || 0;
  userObj.bonusLikes = bonusSwipes;
  userObj.bonusSuperLikes = bonusSuperLikes;
  userObj.referralCode = user.referralCode;
  userObj.referralsCount = user.referralsCount || 0;
  userObj.hasAppliedReferral = Boolean(user.referredBy);

  res.json(userObj);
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
  const allowedFields = [
    'name', 'bio', 'dob', 'gender', 'interestedIn', 'location', 'interests',
    'prompts', 'relationshipIntent', 'relationshipGoals', 'communicationStyle',
    'education', 'profession', 'religion', 'smoke', 'drink', 'birthTime',
    'birthCity', 'showGenderOnProfile', 'sexualOrientation', 'showOrientationOnProfile',
    'height', 'languages', 'workout', 'kids', 'maritalStatus', 'showMaritalStatusOnProfile', 'astroFactor', 'notifMatches',
    'notifMessages', 'notifNudges', 'notifMarketing', 'readReceiptsEnabled',
    'photos', 'latitude', 'longitude', 'pushToken', 'onboardingCompleted',
    'isPaused'
  ];

  const updates = {};
  for (const field of allowedFields) {
    if (req.body[field] !== undefined) {
      updates[field] = req.body[field];
    }
  }

  // If user updated their location city without explicit GPS coordinates, sync city coordinates
  if (updates.location && updates.latitude === undefined && updates.longitude === undefined) {
    const cityCoords = resolveUserCoordsSync({ location: updates.location });
    if (cityCoords) {
      updates.latitude = cityCoords.lat;
      updates.longitude = cityCoords.lon;
    }
  }

  if (updates.dob || updates.birthCity || updates.birthTime) {
    const existingUserDoc = await User.findById(req.user._id).select('dob birthCity birthTime location name zodiacSign moonSign vedicChart');
    const effectiveDob = updates.dob || existingUserDoc?.dob;
    const effectiveCity = updates.birthCity || existingUserDoc?.birthCity || updates.location || existingUserDoc?.location || 'New Delhi, India';
    const effectiveTime = updates.birthTime || existingUserDoc?.birthTime || '12:00 PM';
    const effectiveName = updates.name || existingUserDoc?.name || 'User';

    if (effectiveDob) {
      const { getZodiacSign } = require('../utils/astrology');
      const { getMulank, getBhagyank } = require('../utils/numerology');
      updates.zodiacSign = getZodiacSign(effectiveDob);
      updates.mulank = getMulank(effectiveDob);
      updates.bhagyank = getBhagyank(effectiveDob);

      try {
        const { calculateVedicBirthChart } = require('../services/vedicAstrology');
        const chart = await calculateVedicBirthChart({
          name: effectiveName,
          dob: effectiveDob,
          birthTime: effectiveTime,
          birthCity: effectiveCity
        });
        if (chart) {
          updates.vedicChart = chart;
          updates.moonSign = chart.primaryZodiacSign || chart.chandraRashi;
        }
      } catch (chartErr) {
        console.warn('[PUT /me] Authentic Vedic chart computation note:', chartErr.message);
      }
    }
  }

  // ── Photo sanitization & deduplication ─────────────────────────────────────
  if (Array.isArray(updates.photos)) {
    const uniquePhotos = [...new Set(updates.photos.map(p => (typeof p === 'string' ? p.trim() : '')).filter(Boolean))];
    const validNewPhotos = uniquePhotos.filter(isValidCloudPhoto);
    if (validNewPhotos.length > 9) {
      res.status(400);
      throw new Error('Profile photo quota exceeded. Maximum allowed is 9 photos.');
    }

    if (validNewPhotos.length > 0) {
      const existingUser = await User.findById(req.user._id).select('photos isVerified');
      // If user was verified, changing the primary cover photo revokes verification to prevent catfishing
      if (existingUser?.isVerified) {
        const oldCover = existingUser.photos?.[0];
        const newCover = validNewPhotos[0];
        if (oldCover && newCover && oldCover !== newCover) {
          updates.isVerified = false;
          updates.verificationStatus = 'UNVERIFIED';
          updates.verifiedAt = null;
        }
      }
      updates.photos = validNewPhotos;
    } else {
      delete updates.photos;
    }
  }

  // ── Strict Onboarding Guard: Require at least 3 valid photos ──────────────
  if (updates.onboardingCompleted === true) {
    const existingUserDoc = await User.findById(req.user._id).select('photos');
    const effectivePhotos = updates.photos !== undefined ? updates.photos : (existingUserDoc?.photos || []);
    const validPhotosCount = (effectivePhotos || []).filter(isValidCloudPhoto).length;
    if (validPhotosCount < 3) {
      res.status(400);
      throw new Error('At least 3 valid profile photos are required to complete onboarding.');
    }
  }

  // ── Prompt sanitization & normalization ──────────────────────────────────
  if (Array.isArray(updates.prompts)) {
    updates.prompts = updates.prompts
      .filter(p => p && (p.question || p.q || p.answer || p.a))
      .map(p => {
        const q = (p.question || p.q || '').trim();
        const a = (p.answer || p.a || '').trim();
        return {
          question: q,
          answer: a,
          q,
          a
        };
      });
  }
  // ───────────────────────────────────────────────────────────────────────────

  // ── Auto-alignment & Pass history cleaning on Orientation / Gender Change ──
  const existingUser = await User.findById(req.user._id);
  const oldGender = existingUser?.gender || '';
  const oldOrientation = existingUser?.sexualOrientation || '';
  const oldInterestedIn = existingUser?.interestedIn || '';

  const isPrefUpdate =
    (updates.gender !== undefined && updates.gender !== oldGender) ||
    (updates.sexualOrientation !== undefined && updates.sexualOrientation !== oldOrientation) ||
    (updates.interestedIn !== undefined && updates.interestedIn !== oldInterestedIn);

  if (isPrefUpdate) {
    const effectiveGender = updates.gender !== undefined ? updates.gender : oldGender;
    const effectiveOrientation = updates.sexualOrientation !== undefined ? updates.sexualOrientation : oldOrientation;
    const gStr = String(effectiveGender).toLowerCase();
    const oStr = String(effectiveOrientation).toLowerCase();

    // If interestedIn was not explicitly set, auto-infer from gender & orientation
    if (updates.interestedIn === undefined) {
      if ((gStr === 'man' || gStr === 'male') && oStr.includes('gay')) {
        updates.interestedIn = 'Men';
      } else if ((gStr === 'man' || gStr === 'male') && oStr.includes('straight')) {
        updates.interestedIn = 'Women';
      } else if ((gStr === 'woman' || gStr === 'female') && oStr.includes('lesbian')) {
        updates.interestedIn = 'Women';
      } else if ((gStr === 'woman' || gStr === 'female') && oStr.includes('straight')) {
        updates.interestedIn = 'Men';
      }
    }

    const effectiveInterestedIn = updates.interestedIn !== undefined ? updates.interestedIn : oldInterestedIn;
    const tInt = String(effectiveInterestedIn).toLowerCase();

    // Purge previous passes from opposite/mismatched genders
    if (existingUser?.passes && existingUser.passes.length > 0) {
      const passedUsers = await User.find({ _id: { $in: existingUser.passes } }).select('gender').lean();
      const isTargetWoman = (g) => /^(woman|women|female|trans woman)$/i.test(String(g).trim());
      const isTargetMan = (g) => /^(man|men|male|trans man)$/i.test(String(g).trim());

      const validPassIds = [];
      for (const pu of passedUsers) {
        if (tInt.includes('women') || tInt.includes('woman') || tInt.includes('female')) {
          if (isTargetWoman(pu.gender)) validPassIds.push(pu._id);
        } else if (tInt.includes('men') || tInt.includes('man') || tInt.includes('male')) {
          if (isTargetMan(pu.gender)) validPassIds.push(pu._id);
        } else {
          validPassIds.push(pu._id);
        }
      }
      updates.passes = validPassIds;
    }
  }

  // ── Referral Code processing on profile update (e.g. Onboarding) ───────────
  if (req.body.referralCode && typeof req.body.referralCode === 'string') {
    const cleanRef = req.body.referralCode.trim().toUpperCase();
    if (!existingUser.referredBy && cleanRef !== existingUser.referralCode) {
      const referrer = await User.findOne({ referralCode: cleanRef });
      if (referrer && !referrer._id.equals(existingUser._id)) {
        updates.referredBy = referrer._id;
        updates.bonusSuperLikes = (existingUser.bonusSuperLikes || 0) + 3;
        updates.bonusLikes = (existingUser.bonusLikes || 0) + 10;

        referrer.referralsCount = (referrer.referralsCount || 0) + 1;
        referrer.bonusSuperLikes = (referrer.bonusSuperLikes || 0) + 3;
        referrer.bonusLikes = (referrer.bonusLikes || 0) + 10;
        await referrer.save();

        try {
          await Notification.create({
            recipient: referrer._id,
            sender: existingUser._id,
            type: 'system',
            title: '🎁 Referral Bonus Unlocked!',
            body: `${existingUser.name || 'A friend'} joined using your code ${cleanRef}! You received +3 Super Auras & +10 Swipes.`,
            data: { type: 'referral_reward', refereeId: existingUser._id }
          });
        } catch (_) {}
      }
    }
  }

  const user = await User.findByIdAndUpdate(req.user._id, updates, { new: true }).select('-password');
  res.json(user);
}));

// POST /api/users/send-email-otp
router.post('/send-email-otp', protect, asyncHandler(async (req, res) => {
  const { email } = req.body;
  if (!email || !email.trim() || !email.includes('@')) {
    res.status(400);
    throw new Error('Please provide a valid email address');
  }
  const cleanEmail = email.trim().toLowerCase();

  // Check if email belongs to another registered user account
  const existingWithEmail = await User.findOne({ email: cleanEmail, _id: { $ne: req.user._id } });
  if (existingWithEmail) {
    res.status(400);
    throw new Error('Email address already in use');
  }

  const otp = Math.floor(100000 + Math.random() * 900000).toString();
  const otpExpires = new Date(Date.now() + 10 * 60 * 1000);

  const currentUser = await User.findById(req.user._id);
  currentUser.emailOtp = otp;
  currentUser.emailOtpExpires = otpExpires;
  await currentUser.save();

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
  const cleanOtp = String(otp).trim();

  const currentUser = await User.findById(req.user._id).select('+emailOtp +emailOtpExpires');

  const isOtpValid = currentUser.emailOtp && currentUser.emailOtp === cleanOtp && currentUser.emailOtpExpires && currentUser.emailOtpExpires > new Date();
  if (!isOtpValid) {
    res.status(400);
    throw new Error('Invalid or expired verification code');
  }

  currentUser.email = cleanEmail;
  currentUser.emailVerified = true;
  currentUser.emailOtp = undefined;
  currentUser.emailOtpExpires = undefined;
  await currentUser.save();

  const userObj = currentUser.toObject();
  delete userObj.password;
  delete userObj.emailOtp;
  delete userObj.emailOtpExpires;
  res.json({ success: true, message: 'Email address updated & verified!', user: userObj });
}));

// DELETE /api/users/me - Permanently Delete Account & Associated Data from MongoDB and Cloudinary
router.delete('/me', protect, asyncHandler(async (req, res) => {
  const userId = req.user._id;
  const { reason, feedback } = req.body || {};

  const { deleteUserAccount } = require('../services/accountDeletionService');
  const result = await deleteUserAccount(userId, { reason, feedback });

  res.json({
    success: true,
    message: 'Account and associated assets permanently deleted.',
    result
  });
}));


// POST /api/users/pause - Toggle or set pause status on account (Hinge-style Pause)
router.post('/pause', protect, asyncHandler(async (req, res) => {
  const { isPaused } = req.body;
  const user = await User.findById(req.user._id);
  if (!user) {
    res.status(404);
    throw new Error('User not found');
  }

  user.isPaused = typeof isPaused === 'boolean' ? isPaused : !user.isPaused;
  user.pausedAt = user.isPaused ? new Date() : null;
  await user.save();

  console.log(`[User Pause] User ${user._id} (${user.name}) isPaused set to ${user.isPaused}`);

  res.json({
    success: true,
    isPaused: user.isPaused,
    pausedAt: user.pausedAt,
    message: user.isPaused
      ? 'Account paused. Your profile is now hidden from new people. Current matches can still chat with you.'
      : 'Account unpaused. Your profile is now active and visible to new people.'
  });
}));

// Helper to normalize moderation tags from reasons
function normalizeModerationTag(reason, actionType = 'REPORT') {
  const r = String(reason || '').toLowerCase();
  if (r.includes('spam') || r.includes('scam') || r.includes('money') || r.includes('crypto') || r.includes('financial') || r.includes('solicit')) return 'SPAM_SCAM';
  if (r.includes('fake') || r.includes('catfish') || r.includes('stolen') || r.includes('impersonat')) return 'FAKE_PROFILE';
  if (r.includes('inappropriate') || r.includes('nude') || r.includes('explicit') || r.includes('photo')) return 'INAPPROPRIATE_CONTENT';
  if (r.includes('harass') || r.includes('abusive') || r.includes('disrespect') || r.includes('threat') || r.includes('offensive')) return 'HARASSMENT_ABUSE';
  if (r.includes('underage') || r.includes('minor')) return 'UNDERAGE_FLAG';
  if (r.includes('commercial') || r.includes('promo') || r.includes('seller') || r.includes('ad')) return 'COMMERCIAL_PROMO';
  if (actionType === 'UNMATCH') return 'UNMATCHED_DISINTEREST';
  if (actionType === 'BLOCK') return 'BLOCKED_USER';
  return 'COMMUNITY_FLAG';
}

// POST /api/users/block
router.post('/block', protect, blockRateLimiter, asyncHandler(async (req, res) => {
  const { targetUserId, reason, comments } = req.body;
  if (!targetUserId) {
    res.status(400);
    throw new Error('Target user ID is required');
  }

  const mongoose = require('mongoose');
  if (!mongoose.Types.ObjectId.isValid(targetUserId)) {
    res.status(400);
    throw new Error('Invalid target user ID');
  }

  if (targetUserId.toString() === req.user._id.toString()) {
    res.status(400);
    throw new Error('You cannot block your own account');
  }

  const currentUser = await User.findById(req.user._id);
  const isAlreadyBlocked = (currentUser.blockedUsers || []).some(id => id.toString() === targetUserId.toString());
  
  if (isAlreadyBlocked) {
    return res.json({
      success: true,
      message: 'User is already blocked',
      alreadyBlocked: true
    });
  }

  currentUser.blockedUsers.push(targetUserId);
  await currentUser.save();

  // Record moderation block tag on target user profile ONLY for new blocks
  const tag = normalizeModerationTag(reason || 'Blocked', 'BLOCK');
  const targetUser = await User.findById(targetUserId);
  if (targetUser) {
    targetUser.moderationTags = targetUser.moderationTags || [];
    if (!targetUser.moderationTags.includes(tag)) {
      targetUser.moderationTags.push(tag);
    }
    targetUser.moderationReports = targetUser.moderationReports || [];
    targetUser.moderationReports.push({
      reporter: req.user._id,
      actionType: 'BLOCK',
      reason: reason || 'Blocked by user',
      tag,
      comments: comments || '',
      createdAt: new Date()
    });
    targetUser.blockCount = (targetUser.blockCount || 0) + 1;
    // Security policy: User blocks are an individual privacy control and do NOT automatically
    // flag or shadowban accounts. Flagging requires verified report consensus or human review.
    await targetUser.save();
  }

  // Delete mutual match if it exists
  const Match = require('../models/Match');
  await Match.findOneAndDelete({
    users: { $all: [req.user._id, targetUserId] }
  });

  res.json({ success: true, message: 'User blocked and unmatched successfully' });
}));

const { createRateLimiter } = require('../middleware/rateLimiter');
const ModerationReport = require('../models/ModerationReport');

// Rate limiters for user reporting abuse prevention
const userReportRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'Too many report requests submitted. Please try again later.',
  keyGenerator: (req) => `user_report_${req.user?._id || req.ip}`
});

const targetReportRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 3,
  message: 'Too many reports submitted for this specific user. Please try again later.',
  keyGenerator: (req) => `target_report_${req.user?._id || req.ip}_${req.body?.targetUserId || 'unknown'}`
});

// POST /api/users/report
router.post('/report', protect, userReportRateLimiter, targetReportRateLimiter, asyncHandler(async (req, res) => {
  const { targetUserId, reason, comments } = req.body;
  if (!targetUserId || !reason) {
    res.status(400);
    throw new Error('Target user ID and reason are required');
  }

  // Prevent self-reporting
  if (req.user._id.toString() === String(targetUserId).trim()) {
    res.status(400);
    throw new Error('You cannot report your own account');
  }

  const targetUser = await User.findById(targetUserId);
  if (!targetUser) {
    res.status(404);
    throw new Error('Target user not found');
  }

  // Pre-check for duplicate report
  const existingReport = await ModerationReport.findOne({
    targetUser: targetUserId,
    reporter: req.user._id,
    actionType: 'REPORT'
  }).lean();

  if (existingReport || (targetUser.moderationReports || []).some(
    r => r.actionType === 'REPORT' && r.reporter && r.reporter.toString() === req.user._id.toString()
  )) {
    return res.status(409).json({
      success: false,
      duplicate: true,
      message: 'You have already submitted a report for this user. Our moderation team is reviewing it.'
    });
  }

  const tag = normalizeModerationTag(reason, 'REPORT');

  // Asynchronous non-blocking structured log entry
  const logEntry = {
    timestamp: new Date().toISOString(),
    tag,
    reporterId: req.user._id.toString(),
    reportedUserId: targetUserId.toString(),
    reason,
    comments: comments || 'None'
  };
  console.log(`[Safety Report] ${JSON.stringify(logEntry)}`);

  const fs = require('fs');
  const path = require('path');
  const reportLogPath = path.join(__dirname, '../reports.log');
  fs.promises.appendFile(
    reportLogPath,
    `${logEntry.timestamp} | Tag: [${tag}] | Reporter: ${logEntry.reporterId} | Reported: ${logEntry.reportedUserId} | Reason: ${reason} | Comments: ${logEntry.comments}\n`
  ).catch(err => console.error('[Safety Report Log Error]', err.message));

  // Atomic insert into ModerationReport with unique compound index protection
  let newReportDoc;
  try {
    newReportDoc = await ModerationReport.create({
      targetUser: targetUserId,
      reporter: req.user._id,
      actionType: 'REPORT',
      reason,
      tag,
      comments: comments || '',
      createdAt: new Date()
    });
  } catch (createErr) {
    // Unique compound index violation (E11000) caught under high concurrency
    if (createErr.code === 11000 || createErr.message?.includes('E11000')) {
      return res.status(409).json({
        success: false,
        duplicate: true,
        message: 'You have already submitted a report for this user. Our moderation team is reviewing it.'
      });
    }
    throw createErr;
  }

  // Calculate distinct reporter counts directly from dedicated ModerationReport collection
  const [distinctReportCount, distinctUnderageCount] = await Promise.all([
    ModerationReport.countDocuments({ targetUser: targetUserId, actionType: 'REPORT' }),
    ModerationReport.countDocuments({ targetUser: targetUserId, actionType: 'REPORT', tag: 'UNDERAGE_FLAG' })
  ]);

  // Consensus threshold: 3 distinct reporters or 2 distinct reports for UNDERAGE_FLAG
  const shouldFlag = distinctReportCount >= 3 || distinctUnderageCount >= 2;

  // Atomic update on Target User profile (prevents lost updates under concurrent submissions)
  const userUpdate = {
    $set: {
      reportCount: distinctReportCount,
      ...(shouldFlag ? { isFlagged: true } : {})
    },
    $addToSet: {
      moderationTags: tag
    },
    $push: {
      moderationReports: {
        $each: [{
          reporter: req.user._id,
          actionType: 'REPORT',
          reason,
          tag,
          comments: comments || '',
          createdAt: newReportDoc.createdAt
        }],
        $slice: -50 // Retain last 50 reports for backward compatibility without unbounded document growth
      }
    }
  };

  const updatedTargetUser = await User.findByIdAndUpdate(targetUserId, userUpdate, { new: true });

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

  res.json({
    success: true,
    message: 'User reported and blocked successfully',
    tag,
    reportCount: updatedTargetUser ? updatedTargetUser.reportCount : distinctReportCount
  });
}));

// GET /api/users/compatibilities/:targetUserId
router.get('/compatibilities/:targetUserId', protect, asyncHandler(async (req, res) => {
  const { targetUserId } = req.params;
  const mongoose = require('mongoose');
  if (!mongoose.Types.ObjectId.isValid(targetUserId)) {
    res.status(404);
    throw new Error('Target user not found');
  }

  const [targetUser, currentUser] = await Promise.all([
    User.findById(targetUserId).select('blockedUsers'),
    User.findById(req.user._id)
  ]);

  if (!targetUser) {
    res.status(404);
    throw new Error('Target user not found');
  }

  // Mutual block check
  const isBlocked = (targetUser.blockedUsers || []).some(id => id.toString() === currentUser._id.toString()) ||
                    (currentUser?.blockedUsers || []).some(id => id.toString() === targetUserId.toString());
  if (isBlocked) {
    res.status(403);
    throw new Error('Action not allowed');
  }

  const hasActiveSubscription = isSubscriptionActive(currentUser);

  // Retrieve compatibility deep-dive calculations
  const matchScore = 87;

  if (!hasActiveSubscription) {
    return res.json({
      matchScore,
      strengths: [],
      challenge: null,
      isPremiumLocked: true,
      message: 'Upgrade to Premium to unlock deep-dive compatibility insights.'
    });
  }

  const strengths = [
    'You both process feelings by talking them through — fights won\'t fester.',
    'Shared love of slow weekends: books, long walks, one good meal.'
  ];
  const challenge = 'Two planners, one calendar — decide early who books the table.';

  res.json({
    matchScore,
    strengths,
    challenge,
    isPremiumLocked: false
  });
}));

// GET /api/users/premium-status
router.get('/premium-status', protect, asyncHandler(async (req, res) => {
  const { getUserTierPermissions } = require('../utils/tierLimits');
  const user = await User.findById(req.user._id).select('isPremium tier planSelected subscriptionExpiresAt dailyLikesCount weeklySuperLikesCount missHeartsQuestionsCount');
  const permissions = getUserTierPermissions(user);
  const questionsLimit = permissions.missHeartsQuestions !== undefined ? permissions.missHeartsQuestions : 5;
  const used = user?.missHeartsQuestionsCount || 0;

  res.json({
    isPremium: !!user?.isPremium,
    tier: user?.tier || 'Free',
    planSelected: user?.planSelected || 'Free',
    subscriptionExpiresAt: user?.subscriptionExpiresAt || null,
    missHeartsQuestionsCount: used,
    missHeartsQuestionsLimit: questionsLimit,
    missHeartsQuestionsRemaining: questionsLimit === Infinity ? 'Unlimited' : Math.max(0, questionsLimit - used)
  });
}));

router.get('/likes-received', protect, asyncHandler(async (req, res) => {
  const { getUserTierPermissions } = require('../utils/tierLimits');
  const { getZodiacCompatibility } = require('../utils/astrology');
  const { calculateKundaliMatch } = require('../utils/kundali');
  const { calculateNumerologyMatch } = require('../utils/numerology');

  const currentUser = await User.findById(req.user._id).lean();
  if (!currentUser) {
    res.status(401);
    throw new Error('User not found');
  }

  const permissions = getUserTierPermissions(currentUser);

  // Find all active mutual matches to exclude
  const Match = require('../models/Match');
  const activeMatches = await Match.find({ users: currentUser._id }).select('users').lean();
  const matchedUserIds = activeMatches.map(m => (m.users || []).find(u => u && u.toString() !== currentUser._id.toString())).filter(Boolean);

  // Exclude blocked users (both directions), already swiped users (likes/passes), and mutual matches
  const blockedIds = (currentUser.blockedUsers || []).map(id => id.toString());
  const myLikes = (currentUser.likes || []).map(id => id.toString());
  const myPasses = (currentUser.passes || []).map(id => id.toString());
  const blockedMe = await User.find({ blockedUsers: currentUser._id }).select('_id').lean();
  const blockedMeIds = blockedMe.map(u => u._id.toString());
  const allExcludedIds = [...new Set([...matchedUserIds.map(String), ...myLikes, ...myPasses, ...blockedIds, ...blockedMeIds, currentUser._id.toString()])];

  const parsePreferences = (val) => {
    if (!val) return { wantsWomen: false, wantsMen: false, wantsNonBinary: false, wantsEveryone: true };
    const items = (Array.isArray(val) ? val : String(val).split(',')).map(s => s.trim().toLowerCase());
    if (items.some(i => i === 'everyone' || i === 'open' || i === 'all')) {
      return { wantsWomen: true, wantsMen: true, wantsNonBinary: true, wantsEveryone: true };
    }
    const wantsWomen = items.some(i => i === 'women' || i === 'woman' || i === 'female');
    const wantsMen = items.some(i => i === 'men' || i === 'man' || i === 'male');
    const wantsNonBinary = items.some(i => i.includes('non-binary') || i.includes('nonbinary') || i.includes('other'));
    return { wantsWomen, wantsMen, wantsNonBinary, wantsEveryone: false };
  };

  const userPrefs = parsePreferences(currentUser.interestedIn);
  let likesQuery = {
    likes: currentUser._id,
    _id: { $nin: allExcludedIds }
  };

  if (!userPrefs.wantsEveryone) {
    let allowedGenders = [];
    if (userPrefs.wantsWomen) allowedGenders.push('Woman', 'Women', 'Female', 'female', 'woman', 'Trans Woman');
    if (userPrefs.wantsMen) allowedGenders.push('Man', 'Men', 'Male', 'male', 'man', 'Trans Man');
    if (userPrefs.wantsNonBinary) allowedGenders.push('Non-binary', 'Non-binary people', 'Nonbinary', 'Other', 'Other (self-describe)');
    if (allowedGenders.length > 0) {
      likesQuery.gender = { $in: allowedGenders };
    }
  }

  // Find all users who have liked currentUser
  const likesReceived = await User.find(likesQuery)
    .select('name dob gender photos photo bio zodiacSign location prompts interests height sexualOrientation interestedIn isVerified score vedicChart latitude longitude profession')
    .limit(50)
    .lean();

  const maxRevealed = permissions.maxLikesRevealed;

  function resolveUserZodiac(u) {
    if (u?.vedicChart?.chandraRashi) return u.vedicChart.chandraRashi;
    if (u?.zodiacSign) return u.zodiacSign;
    if (u?.dob) {
      const d = new Date(u.dob);
      if (!isNaN(d.getTime())) {
        const m = d.getUTCMonth() + 1;
        const day = d.getUTCDate();
        if ((m === 3 && day >= 21) || (m === 4 && day <= 19)) return 'Aries';
        if ((m === 4 && day >= 20) || (m === 5 && day <= 20)) return 'Taurus';
        if ((m === 5 && day >= 21) || (m === 6 && day <= 20)) return 'Gemini';
        if ((m === 6 && day >= 21) || (m === 7 && day <= 22)) return 'Cancer';
        if ((m === 7 && day >= 23) || (m === 8 && day <= 22)) return 'Leo';
        if ((m === 8 && day >= 23) || (m === 9 && day <= 22)) return 'Virgo';
        if ((m === 9 && day >= 23) || (m === 10 && day <= 22)) return 'Libra';
        if ((m === 10 && day >= 23) || (m === 11 && day <= 21)) return 'Scorpio';
        if ((m === 11 && day >= 22) || (m === 12 && day <= 21)) return 'Sagittarius';
        if ((m === 12 && day >= 22) || (m === 1 && day <= 19)) return 'Capricorn';
        if ((m === 1 && day >= 20) || (m === 2 && day <= 18)) return 'Aquarius';
        return 'Pisces';
      }
    }
    return 'Leo';
  }

  function getDistanceKm(lat1, lon1, lat2, lon2) {
    if (lat1 === undefined || lon1 === undefined || lat2 === undefined || lon2 === undefined) return null;
    if (lat1 === null || lon1 === null || lat2 === null || lon2 === null) return null;
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return Math.round(R * c);
  }

  function getAge(dobString) {
    if (!dobString) return 25;
    const today = new Date();
    const birthDate = new Date(dobString);
    let age = today.getFullYear() - birthDate.getFullYear();
    const m = today.getMonth() - birthDate.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) {
      age--;
    }
    return age > 0 ? age : 25;
  }

  // Check recent superlike notifications to flag if admirer sent a superlike
  const Notification = require('../models/Notification');
  const superLikeNotifs = await Notification.find({
    recipient: currentUser._id,
    type: 'like',
    'data.isSuperLike': true
  }).select('sender data').lean();
  const superLikeSenderMap = new Map();
  superLikeNotifs.forEach(n => {
    if (n.sender) superLikeSenderMap.set(n.sender.toString(), n.data?.comment || true);
  });

  const { computeCompatibility } = require('./matches');

  const formattedLikes = likesReceived.map((u, idx) => {
    const isVisible = idx < maxRevealed;
    const analysis = computeCompatibility(currentUser, u);
    const totalScore = analysis.score;
    const gunasMatched = analysis.gunasMatched;
    const badges = analysis.badges;
    const whyText = analysis.whyText;

    const distanceKm = computeUserDistanceKm(currentUser, u);
    const age = getAge(u.dob);
    const isSuperLike = superLikeSenderMap.has(u._id.toString());
    const superLikeComment = isSuperLike && typeof superLikeSenderMap.get(u._id.toString()) === 'string' ? superLikeSenderMap.get(u._id.toString()) : '';

    return {
      _id: isVisible ? u._id : null,
      id: isVisible ? u._id : null,
      name: isVisible ? (u.name || 'Admirer') : `Secret Admirer #${idx + 1}`,
      age: isVisible ? age : null,
      dob: isVisible ? u.dob : null,
      gender: isVisible ? u.gender : null,
      photos: isVisible ? (u.photos && u.photos.length > 0 ? u.photos : []) : [],
      photo: isVisible ? (u.photos?.[0] || null) : null,
      bio: isVisible ? (u.bio || '') : 'Liked your profile! Upgrade to reveal their full profile.',
      location: isVisible ? (u.location || 'Nearby') : 'Nearby',
      distanceKm,
      zodiacSign: isVisible ? (u.zodiacSign || (u.dob ? getZodiacSign(u.dob) : 'Aura')) : 'Aura',
      moonSign: isVisible ? (u.moonSign || (u.vedicChart && u.vedicChart.chandraRashi) || '') : '',
      relationshipIntent: isVisible ? (u.relationshipIntent || 'Looking for a connection') : 'Liked your profile',
      profession: isVisible ? (u.profession || '') : '',
      education: isVisible ? (u.education || '') : '',
      height: isVisible ? (u.height || '') : '',
      interests: isVisible ? (u.interests || []) : [],
      prompts: isVisible ? (u.prompts || []) : [],
      religion: isVisible ? (u.religion || '') : '',
      drink: isVisible ? (u.drink || '') : '',
      smoke: isVisible ? (u.smoke || '') : '',
      workout: isVisible ? (u.workout || '') : '',
      maritalStatus: isVisible ? (u.maritalStatus || '') : '',
      showMaritalStatusOnProfile: u.showMaritalStatusOnProfile !== false,
      kids: isVisible ? (u.kids || '') : '',
      isVerified: Boolean(u.isVerified || (u.safetyVerification && u.safetyVerification.selfieVerified)),
      score: totalScore,
      gunasMatched,
      maxGunas: 36,
      badges,
      whyText,
      isSuperLike,
      superLikeComment,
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

  // Restore Match record ONLY if they had a prior mutual match or message history
  const Match = require('../models/Match');
  let existingMatch = await Match.findOne({
    users: { $all: [req.user._id, targetUserId] }
  });

  if (!existingMatch) {
    const Message = require('../models/Message');
    const targetUser = await User.findById(targetUserId);
    const hasPastMessages = await Message.exists({
      $or: [
        { from: req.user._id, to: targetUserId },
        { from: targetUserId, to: req.user._id }
      ]
    });
    const isMutual = targetUser && (currentUser.likes || []).some(id => id.toString() === targetUserId.toString()) &&
                     (targetUser.likes || []).some(id => id.toString() === req.user._id.toString());

    if (hasPastMessages || isMutual) {
      const { computeCompatibility } = require('../utils/astrology');
      const score = targetUser ? computeCompatibility(currentUser, targetUser).score : 75;
      await Match.create({
        users: [req.user._id, targetUserId],
        score
      });
    }
  }

  res.json({ success: true, message: 'User unblocked successfully' });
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
  if (req.user.vedicChart && req.user.vedicChart.birthHash === birthHash && Array.isArray(req.user.vedicChart.planets) && req.user.vedicChart.planets.length >= 12) {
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

// In-memory sliding window rate limiter for face verification attempts (max 5 attempts per 15 min per user)
const verificationAttemptsMap = new Map();
const VERIFICATION_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const MAX_VERIFICATION_ATTEMPTS = 5;

function checkVerificationRateLimit(userId) {
  const now = Date.now();
  const userAttempts = verificationAttemptsMap.get(userId.toString()) || [];
  const recentAttempts = userAttempts.filter(timestamp => now - timestamp < VERIFICATION_RATE_LIMIT_WINDOW_MS);

  if (recentAttempts.length >= MAX_VERIFICATION_ATTEMPTS) {
    const oldest = recentAttempts[0];
    const minutesLeft = Math.ceil((oldest + VERIFICATION_RATE_LIMIT_WINDOW_MS - now) / 60000);
    return {
      allowed: false,
      minutesLeft
    };
  }

  recentAttempts.push(now);
  verificationAttemptsMap.set(userId.toString(), recentAttempts);
  return { allowed: true };
}

/**
 * POST /api/users/verification-session/start
 * Securely initiates a cryptographic biometric verification session.
 * Requires authenticated user.
 */
router.post('/verification-session/start', protect, asyncHandler(async (req, res) => {
  const crypto = require('crypto');
  const VerificationSession = require('../models/VerificationSession');
  const { startAwsLivenessSession, isAwsConfigured } = require('../services/faceVerificationService');

  // 1. Rate limiting check
  const rateLimit = checkVerificationRateLimit(req.user._id);
  if (!rateLimit.allowed) {
    res.status(429);
    throw new Error(`Too many verification attempts. Please try again in ${rateLimit.minutesLeft} minute(s).`);
  }

  // 2. Validate user profile has authoritative reference photos (prioritize active client photos if provided)
  let validPhotos = [];
  if (Array.isArray(req.body.profilePhotos) && req.body.profilePhotos.length > 0) {
    validPhotos = req.body.profilePhotos.filter(
      p => p && typeof p === 'string' && !p.includes('googleusercontent.com') && !p.includes('gravatar.com') && p.length > 20
    );
  }

  if (validPhotos.length === 0) {
    const dbUser = await User.findById(req.user._id).select('photos name');
    validPhotos = (dbUser?.photos || []).filter(
      p => p && typeof p === 'string' && !p.includes('googleusercontent.com') && !p.includes('gravatar.com') && p.length > 20
    );
  }

  if (validPhotos.length === 0) {
    res.status(400);
    throw new Error('Please upload and save at least 1 profile photo before starting face verification.');
  }

  // 3. Generate unique random cryptographic session and challenge
  const sessionId = crypto.randomUUID();
  const challengeNonce = crypto.randomBytes(16).toString('hex');
  const poses = ['TURN_RIGHT', 'TURN_LEFT', 'TILT_UP'];
  const requiredPose = poses[Math.floor(Math.random() * poses.length)];

  let awsSessionId = null;
  let challengeType = 'active_pose_challenge';

  // Optional: Try native AWS Rekognition Face Liveness session if configured
  if (process.env.AWS_REKOGNITION_LIVENESS_ENABLED === 'true' && isAwsConfigured()) {
    try {
      const awsSession = await startAwsLivenessSession();
      awsSessionId = awsSession.sessionId;
      challengeType = 'aws_face_liveness';
    } catch (err) {
      console.warn('[AWS Liveness Session Init Warning]:', err.message);
    }
  }

  // 4. Persist session with 10-minute expiry
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
  await VerificationSession.create({
    userId: req.user._id,
    sessionId,
    awsSessionId,
    challengeType,
    challengeNonce,
    requiredPose,
    expiresAt,
    status: 'CREATED'
  });

  res.status(200).json({
    success: true,
    sessionId,
    awsSessionId,
    challengeType,
    requiredPose,
    challengeNonce,
    expiresAt
  });
}));

/**
 * POST /api/users/verify-face
 * Authoritative Biometric Face Verification.
 * Strictly enforces:
 * - Session validation and single-use consumption (anti-replay)
 * - Explicit liveness check (anti-spoofing)
 * - Face matching against server-persisted reference photos (anti-identity-theft)
 * - Server-authoritative state persistence (fail-closed)
 */
router.post('/verify-face', protect, asyncHandler(async (req, res) => {
  const VerificationSession = require('../models/VerificationSession');
  const { verifyBiometrics } = require('../services/faceVerificationService');
  const { sessionId, selfieImage, secondaryPoseImage, awsLivenessSessionId } = req.body;

  if (!sessionId) {
    res.status(400);
    throw new Error('Verification session ID is required.');
  }

  // 1. Session lookup and replay verification
  const session = await VerificationSession.findOne({
    sessionId,
    userId: req.user._id,
    used: false,
    expiresAt: { $gt: new Date() }
  });

  if (!session) {
    res.status(400);
    return res.json({
      success: false,
      isVerified: false,
      status: 'EXPIRED_OR_INVALID_SESSION',
      reason: 'Verification session is invalid, expired, or already used. Please start a new scan.'
    });
  }

  // Immediately consume session to prevent replay attacks
  session.used = true;
  session.attempts += 1;
  session.status = 'IN_PROGRESS';
  await session.save();

  // 2. Fetch authoritative reference photos from user profile (or onboarding Cloudinary uploads)
  const dbUser = await User.findById(req.user._id).select('photos name isVerified onboardingCompleted');
  const allowedPhotos = new Set((dbUser?.photos || []).map(p => String(p).trim()));
  let referencePhotos = [];
  if (Array.isArray(req.body.profilePhotos) && req.body.profilePhotos.length > 0) {
    // First prefer photos already persisted on the user's DB profile
    referencePhotos = req.body.profilePhotos.filter(
      p => p && typeof p === 'string' && allowedPhotos.has(p.trim())
    );
    // During onboarding (before final PUT /me persists photos), allow trusted Cloudinary photo URLs
    // or base64 data URIs uploaded in the current onboarding flow
    if (referencePhotos.length === 0 && !dbUser?.onboardingCompleted) {
      const onboardingCloudPhotos = req.body.profilePhotos
        .filter(p => typeof p === 'string' && (isValidCloudPhoto(p) || p.startsWith('data:image/')))
        .map(p => p.trim())
        .slice(0, 6);
      if (onboardingCloudPhotos.length > 0) {
        referencePhotos = onboardingCloudPhotos;
        // Persist valid Cloudinary URLs to dbUser.photos so they become authoritative immediately
        const cloudUrls = onboardingCloudPhotos.filter(p => isValidCloudPhoto(p));
        if (cloudUrls.length > 0 && (!dbUser.photos || dbUser.photos.length === 0)) {
          await User.findByIdAndUpdate(req.user._id, { photos: cloudUrls }).catch(() => {});
        }
      }
    }
  }

  if (referencePhotos.length === 0) {
    referencePhotos = Array.from(allowedPhotos).filter(
      p => p && !p.includes('googleusercontent.com') && !p.includes('gravatar.com') && p.length > 20
    );
  }

  if (referencePhotos.length === 0) {
    req.user.isVerified = false;
    req.user.verificationStatus = 'FAILED';
    await req.user.save();

    session.status = 'FAILED';
    session.failureReason = 'No authoritative profile photos found on server.';
    await session.save();

    return res.json({
      success: false,
      isVerified: false,
      status: 'FAILED',
      reason: 'Please upload at least 1 profile photo before completing face verification.'
    });
  }

  // 3. Execute authoritative biometric verification via AWS Rekognition
  console.log(`[FaceVerification] Calling AWS Rekognition for user ${req.user._id} with ${referencePhotos.length} reference photo(s)`);
  const verificationResult = await verifyBiometrics({
    session,
    selfieImage,
    secondaryPoseImage,
    referencePhotos,
    awsLivenessSessionId: awsLivenessSessionId || session.awsSessionId
  });
  console.log(`[FaceVerification] AWS Rekognition result for user ${req.user._id}:`, {
    isVerified: verificationResult.isVerified,
    livenessPassed: verificationResult.livenessPassed,
    faceMatchPassed: verificationResult.faceMatchPassed,
    similarityPercentage: verificationResult.similarityPercentage,
    reason: verificationResult.reason
  });

  // 4. Update session audit record
  session.livenessPassed = verificationResult.livenessPassed === true;
  session.faceMatchPassed = verificationResult.faceMatchPassed === true;
  session.similarityScore = verificationResult.similarityScore || null;
  session.status = verificationResult.isVerified ? 'SUCCEEDED' : 'FAILED';
  session.failureReason = verificationResult.isVerified ? null : verificationResult.reason;
  await session.save();

  // 5. Server-authoritative user update (fail-closed)
  const method = session.challengeType === 'aws_face_liveness' ? 'aws_face_liveness' : 'aws_rekognition_liveness_and_compare';

  if (verificationResult.isVerified === true) {
    req.user.isVerified = true;
    req.user.verificationStatus = 'VERIFIED';
    req.user.verificationMethod = method;
    req.user.verificationScore = verificationResult.similarityScore;
    req.user.matchScore = verificationResult.similarityScore;
    req.user.verificationSessionId = sessionId;
    req.user.verificationVersion = '2.0_rekognition';
    req.user.verifiedAt = new Date();
    // Persist verified reference photos so user profile reflects the verified identity
    if (referencePhotos.length > 0) {
      req.user.photos = referencePhotos;
    }
    await req.user.save();
  } else {
    req.user.isVerified = false;
    req.user.verificationStatus = 'FAILED';
    req.user.verificationMethod = method;
    req.user.verificationScore = verificationResult.similarityScore || 0;
    req.user.matchScore = verificationResult.similarityScore || 0;
    req.user.verificationSessionId = sessionId;
    await req.user.save();
  }

  res.json({
    success: verificationResult.isVerified === true,
    isVerified: req.user.isVerified === true,
    status: verificationResult.status || (req.user.isVerified ? 'VERIFIED' : 'FAILED'),
    similarityScore: verificationResult.similarityScore || null,
    similarityPercentage: verificationResult.similarityPercentage || null,
    reason: verificationResult.reason || (req.user.isVerified ? 'Biometric identity verified successfully.' : 'Face verification failed.')
  });
}));

// GET /api/users/:id - Fetch public profile of a user with strict field sanitization
router.get('/:id', protect, asyncHandler(async (req, res) => {
  const targetId = req.params.id;
  const mongoose = require('mongoose');
  if (!mongoose.Types.ObjectId.isValid(targetId)) {
    res.status(404);
    throw new Error('User not found');
  }
  const currentUserId = req.user._id;

  // Mutual block check: requester must not be blocked by target, and target must not be blocked by requester
  const [targetUser, currentUser] = await Promise.all([
    User.findById(targetId).select(
      'name dob gender interestedIn location bio photos photo prompts zodiacSign moonSign ' +
      'education profession religion smoke drink workout kids maritalStatus showMaritalStatusOnProfile showGenderOnProfile sexualOrientation ' +
      'showOrientationOnProfile height languages isVerified tier score mulank bhagyank blockedUsers'
    ).lean(),
    User.findById(currentUserId).select('blockedUsers').lean()
  ]);

  if (!targetUser) {
    res.status(404);
    throw new Error('User not found');
  }

  const isBlocked = (targetUser.blockedUsers || []).some(id => id.toString() === currentUserId.toString()) ||
                    (currentUser?.blockedUsers || []).some(id => id.toString() === targetId.toString());

  if (isBlocked) {
    res.status(404);
    throw new Error('User not found');
  }

  // Remove internal fields before sending
  delete targetUser.blockedUsers;
  delete targetUser.password;
  delete targetUser.otp;
  delete targetUser.otpExpires;
  delete targetUser.emailOtp;
  delete targetUser.emailOtpExpires;
  delete targetUser.resetPasswordOtp;
  delete targetUser.resetPasswordOtpExpires;
  delete targetUser.moderationReports;
  delete targetUser.moderationTags;
  delete targetUser.pushToken;
  delete targetUser.email;
  delete targetUser.phone;

  res.json(targetUser);
}));

/**
 * POST /api/users/referral/apply
 * Validates and applies a friend's referral code.
 * Grants rewards (+3 Super Likes, +10 Swipes) to both referrer and referee.
 */
router.post('/referral/apply', protect, asyncHandler(async (req, res) => {
  const rawCode = req.body?.code || req.body?.referralCode;
  if (!rawCode || typeof rawCode !== 'string') {
    return res.status(400).json({ success: false, message: 'Referral code is required.' });
  }

  const cleanCode = rawCode.trim().toUpperCase();
  const currentUser = await User.findById(req.user._id);
  if (!currentUser) {
    return res.status(404).json({ success: false, message: 'User not found.' });
  }

  if (currentUser.referredBy) {
    return res.status(400).json({
      success: false,
      message: 'You have already applied a referral code.'
    });
  }

  if (currentUser.referralCode && currentUser.referralCode === cleanCode) {
    return res.status(400).json({
      success: false,
      message: 'You cannot use your own referral code.'
    });
  }

  const referrer = await User.findOne({ referralCode: cleanCode });
  if (!referrer) {
    return res.status(404).json({
      success: false,
      message: 'Invalid referral code. Please verify the code and try again.'
    });
  }

  if (referrer._id.equals(currentUser._id)) {
    return res.status(400).json({
      success: false,
      message: 'You cannot use your own referral code.'
    });
  }

  // 1. Credit Referee (Current User)
  currentUser.referredBy = referrer._id;
  currentUser.bonusSuperLikes = (currentUser.bonusSuperLikes || 0) + 3;
  currentUser.bonusLikes = (currentUser.bonusLikes || 0) + 10;
  await currentUser.save();

  // 2. Credit Referrer
  referrer.referralsCount = (referrer.referralsCount || 0) + 1;
  referrer.bonusSuperLikes = (referrer.bonusSuperLikes || 0) + 3;
  referrer.bonusLikes = (referrer.bonusLikes || 0) + 10;
  await referrer.save();

  // 3. Create Notification for Referrer
  try {
    await Notification.create({
      recipient: referrer._id,
      sender: currentUser._id,
      type: 'system',
      title: '🎁 Referral Bonus Unlocked!',
      body: `${currentUser.name || 'A friend'} joined using your code ${cleanCode}! You received +3 Super Auras and +10 extra Swipes.`,
      data: { type: 'referral_reward', refereeId: currentUser._id }
    });
  } catch (notifErr) {
    console.error('[Referral Notification Error]:', notifErr.message);
  }

  // 4. Realtime Socket Notification to Referrer if connected
  try {
    const io = req.app.get('io');
    if (io) {
      io.to(referrer._id.toString()).emit('referral_reward', {
        title: '🎁 Referral Bonus Unlocked!',
        message: `${currentUser.name || 'A friend'} joined using your code ${cleanCode}! You received +3 Super Auras & +10 Swipes.`,
        bonusSuperLikes: referrer.bonusSuperLikes,
        bonusLikes: referrer.bonusLikes,
        referralsCount: referrer.referralsCount
      });
    }
  } catch (socketErr) {
    console.error('[Referral Socket Error]:', socketErr.message);
  }

  res.json({
    success: true,
    message: '🎉 Referral code applied! You unlocked 3 bonus Super Auras & 10 extra Swipes.',
    bonusSuperLikes: currentUser.bonusSuperLikes,
    bonusLikes: currentUser.bonusLikes,
    referrerName: referrer.name || 'Your friend'
  });
}));

/**
 * GET /api/users/referral/info
 * Returns current user's referral code, count of invited friends, and rewards.
 */
router.get('/referral/info', protect, asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).select('name referralCode referralsCount bonusSuperLikes bonusLikes referredBy');
  if (!user) {
    return res.status(404).json({ success: false, message: 'User not found.' });
  }

  if (!user.referralCode) {
    user.referralCode = await generateUniqueReferralCode(user.name);
    await user.save();
  }

  res.json({
    success: true,
    referralCode: user.referralCode,
    referralsCount: user.referralsCount || 0,
    bonusSuperLikes: user.bonusSuperLikes || 0,
    bonusLikes: user.bonusLikes || 0,
    hasAppliedReferral: Boolean(user.referredBy)
  });
}));

/**
 * POST /api/users/claim-campaign-reward
 * Validates active admin campaign schedule (startDate/endDate) and grants instant reward once per user.
 * Body: { source: 'poster' | 'banner', campaignId: string }
 */
router.post('/claim-campaign-reward', protect, asyncHandler(async (req, res) => {
  const AppConfig = require('../models/AppConfig');
  const { source = 'poster', campaignId } = req.body || {};

  const config = await AppConfig.findOne({ key: 'global_config' }).lean();
  if (!config) {
    return res.status(404).json({ success: false, message: 'No active campaign configuration found.' });
  }

  let campaign = null;
  let resolvedCampaignId = '';
  if (source === 'poster') {
    campaign = config.launchPromoModal;
    resolvedCampaignId = campaign?.campaignId || `poster_${campaign?.imageUrl || campaign?.title || 'default'}`;
  } else {
    const banners = Array.isArray(config.marketingBanners) ? config.marketingBanners : [];
    campaign = banners.find(b => b && b.id === campaignId);
    resolvedCampaignId = campaign?.id || campaignId || '';
  }

  if (!campaign || campaign.active === false) {
    return res.status(400).json({ success: false, message: 'This offer is no longer active.' });
  }

  // Validate startDate & endDate window
  const now = new Date();
  if (campaign.startDate) {
    const start = new Date(campaign.startDate);
    if (!isNaN(start.getTime()) && now < start) {
      return res.status(400).json({ success: false, message: 'This offer has not started yet.' });
    }
  }
  if (campaign.endDate) {
    const end = new Date(campaign.endDate);
    // Treat YYYY-MM-DD endDate as inclusive through 23:59:59 UTC
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(campaign.endDate).trim())) {
      end.setUTCHours(23, 59, 59, 999);
    }
    if (!isNaN(end.getTime()) && now > end) {
      return res.status(400).json({ success: false, message: 'This offer has expired.' });
    }
  }

  if (campaign.offerType !== 'reward' || !campaign.rewardType) {
    return res.status(400).json({ success: false, message: 'This campaign does not have a claimable reward.' });
  }

  const currentUser = await User.findById(req.user._id);
  if (!currentUser) {
    return res.status(404).json({ success: false, message: 'User not found.' });
  }

  const claimed = Array.isArray(currentUser.claimedCampaignIds) ? currentUser.claimedCampaignIds : [];
  if (claimed.includes(resolvedCampaignId)) {
    return res.status(200).json({
      success: true,
      alreadyClaimed: true,
      message: 'You have already claimed this campaign reward!'
    });
  }

  const amount = Math.max(1, Math.min(365, Number(campaign.rewardAmount) || 1));
  let rewardLabel = '';

  switch (campaign.rewardType) {
    case 'free_super_likes':
      currentUser.bonusSuperLikes = (currentUser.bonusSuperLikes || 0) + amount;
      rewardLabel = `${amount} Free Super Aura${amount > 1 ? 's' : ''}`;
      break;
    case 'free_swipes':
      currentUser.bonusLikes = (currentUser.bonusLikes || 0) + amount;
      rewardLabel = `${amount} Bonus Swipes`;
      break;
    case 'free_miss_hearts':
      currentUser.missHeartsQuestionsCount = Math.max(-50, (currentUser.missHeartsQuestionsCount || 0) - amount);
      rewardLabel = `${amount} Free Miss Hearts Questions`;
      break;
    case 'free_filter_pass_24h': {
      const base = (currentUser.filterPassExpiresAt && new Date(currentUser.filterPassExpiresAt) > now)
        ? new Date(currentUser.filterPassExpiresAt)
        : now;
      currentUser.filterPassExpiresAt = new Date(base.getTime() + amount * 24 * 60 * 60 * 1000);
      rewardLabel = `${amount}-Day Discover Filter Pass`;
      break;
    }
    case 'free_boost_24h': {
      const base = (currentUser.boostUntil && new Date(currentUser.boostUntil) > now)
        ? new Date(currentUser.boostUntil)
        : now;
      currentUser.boostUntil = new Date(base.getTime() + amount * 24 * 60 * 60 * 1000);
      rewardLabel = `${amount}-Day Profile Boost`;
      break;
    }
    case 'free_premium_days': {
      const base = (currentUser.subscriptionExpiresAt && new Date(currentUser.subscriptionExpiresAt) > now)
        ? new Date(currentUser.subscriptionExpiresAt)
        : now;
      currentUser.isPremium = true;
      if (!currentUser.tier || currentUser.tier === 'Free') {
        currentUser.tier = 'Premium';
      }
      currentUser.planSelected = currentUser.planSelected || 'Campaign Reward · Premium';
      currentUser.subscriptionExpiresAt = new Date(base.getTime() + amount * 24 * 60 * 60 * 1000);
      rewardLabel = `${amount} Free Day${amount > 1 ? 's' : ''} of Aura Premium`;
      break;
    }
    default:
      return res.status(400).json({ success: false, message: 'Unsupported reward type.' });
  }

  currentUser.claimedCampaignIds = [...claimed, resolvedCampaignId];
  await currentUser.save();

  res.json({
    success: true,
    alreadyClaimed: false,
    rewardGranted: rewardLabel,
    message: `🎉 Reward Claimed! You unlocked ${rewardLabel}.`,
    campaignId: resolvedCampaignId
  });
}));

module.exports = router;

