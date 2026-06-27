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

module.exports = router;
