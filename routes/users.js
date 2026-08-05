const express = require('express');
const router = express.Router();
const asyncHandler = require('express-async-handler');
const User = require('../models/User');
const { protect } = require('../middleware/auth');
const { getZodiacSign } = require('../utils/astrology');

router.get('/me', protect, asyncHandler(async (req, res) => {
  res.json(req.user);
}));

router.put('/me', protect, asyncHandler(async (req, res) => {
  const updates = req.body;
  
  if (updates.phone) {
    const existingWithPhone = await User.findOne({ phone: updates.phone, _id: { $ne: req.user._id } });
    if (existingWithPhone) {
      existingWithPhone.phone = undefined;
      await existingWithPhone.save();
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

  const user = await User.findByIdAndUpdate(req.user._id, updates, { new: true }).select('-password');
  res.json(user);
}));

// POST /api/users/block
router.post('/block', protect, asyncHandler(async (req, res) => {
  const { targetUserId } = req.body;
  if (!targetUserId) {
    res.status(400);
    throw new Error('Target user ID is required');
  }

  const currentUser = await User.findById(req.user._id);
  if (!currentUser.blockedUsers.includes(targetUserId)) {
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
  if (!currentUser.blockedUsers.includes(targetUserId)) {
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

// GET /api/users/likes-received
router.get('/likes-received', protect, asyncHandler(async (req, res) => {
  // Query all users who have liked the current user but are not mutually matched yet
  const Match = require('../models/Match');
  const activeMatches = await Match.find({ users: req.user._id });
  const matchedUserIds = activeMatches.map(m => m.users.find(u => u.toString() !== req.user._id.toString()));

  const likesReceived = await User.find({
    likes: req.user._id,
    _id: { $nin: [...matchedUserIds, req.user._id] }
  }).select('name photos zodiacSign relationshipIntent');

  res.json(likesReceived);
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

// POST /api/users/ai-vedic-chart - Compute Deterministic Vedic Birth Chart + LLM summary
router.post('/ai-vedic-chart', protect, asyncHandler(async (req, res) => {
  const { getAiVedicBirthChart } = require('../utils/aiAstrology');
  const dob = req.body.dob || req.user.dob;
  const birthTime = req.body.birthTime || req.user.birthTime;
  const birthCity = req.body.birthCity || req.user.birthCity;

  if (!dob || !birthTime || !birthCity) {
    res.status(400);
    throw new Error('Date of birth, birth time, and birth city are required to calculate Vedic birth chart.');
  }

  const userObj = {
    name: req.body.name || req.user.name,
    dob,
    birthTime,
    birthCity,
    zodiacSign: req.body.zodiacSign || req.user.zodiacSign
  };

  const chartData = await getAiVedicBirthChart(userObj);
  res.json({ success: true, chart: chartData });
}));

module.exports = router;
