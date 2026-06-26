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
  }

  const user = await User.findByIdAndUpdate(req.user._id, updates, { new: true }).select('-password');
  res.json(user);
}));

module.exports = router;
