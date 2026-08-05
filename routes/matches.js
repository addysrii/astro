const express = require('express');
const router = express.Router();
const asyncHandler = require('express-async-handler');
const Match = require('../models/Match');
const User = require('../models/User');
const { protect } = require('../middleware/auth');
const { getZodiacCompatibility, ELEMENTS } = require('../utils/astrology');
const { calculateKundaliMatch } = require('../utils/kundali');
const { calculateNumerologyMatch } = require('../utils/numerology');
const { getAiKundaliMatch } = require('../utils/aiAstrology');
const { createNotification } = require('../utils/notifications');

function getDistanceKm(lat1, lon1, lat2, lon2) {
  if (lat1 === undefined || lon1 === undefined || lat2 === undefined || lon2 === undefined) return null;
  if (lat1 === null || lon1 === null || lat2 === null || lon2 === null) return null;
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = 
    Math.sin(dLat/2) * Math.sin(dLat/2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * 
    Math.sin(dLon/2) * Math.sin(dLon/2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
  return Math.round(R * c);
}

// Helper to compute compatibility score and badges
function computeCompatibility(user, candidate) {
  // 1. Vedic Kundali 36 Guna Milan
  const kundali = calculateKundaliMatch(user.zodiacSign || 'Pisces', candidate.zodiacSign || 'Cancer');

  // 2. Numerology Match (Mulank, Bhagyank, Namank)
  const numerology = calculateNumerologyMatch(user.dob, candidate.dob, user.name, candidate.name);

  // 3. Zodiac Element Alignment (15%)
  const astroScore = getZodiacCompatibility(user.zodiacSign || 'Pisces', candidate.zodiacSign || 'Cancer');

  // 4. Interests & Preferences
  let interestScore = 60;
  const sharedInterests = [];
  if (user.interests && candidate.interests && user.interests.length > 0 && candidate.interests.length > 0) {
    user.interests.forEach(interest => {
      if (candidate.interests.includes(interest)) {
        sharedInterests.push(interest);
      }
    });
    const totalUnique = new Set([...user.interests, ...candidate.interests]).size;
    interestScore = totalUnique > 0 ? Math.round((sharedInterests.length / totalUnique) * 100) : 60;
  }

  // Real Authentic Composite Score:
  // Kundali Guna Milan (40%) + Numerology (30%) + Zodiac Element (20%) + Interests (10%)
  const totalScore = Math.min(99, Math.max(62, Math.round(
    (kundali.percentage * 0.40) +
    (numerology.score * 0.30) +
    (astroScore * 0.20) +
    (interestScore * 0.10)
  )));

  // Generate badges and explainability text
  const badges = [];
  const reasons = [];

  badges.push(`Kundali ${kundali.gunasMatched}/36 Gunas`);
  if (kundali.gunasMatched >= 24) {
    badges.push('Uttam Guna Match ✦');
  }
  badges.push(`Mulank ${numerology.mulank1} & ${numerology.mulank2}`);

  reasons.push(
    `Kundali Match: ${kundali.gunasMatched}/36 Gunas (${kundali.recommendation}). ` +
    `Life Path ${numerology.bhagyank1} & ${numerology.bhagyank2} creates cosmic resonance. ` +
    `Your ${user.zodiacSign || 'Pisces'} alignment syncs naturally with their ${candidate.zodiacSign || 'Cancer'} energy.`
  );

  return {
    score: totalScore,
    gunasMatched: kundali.gunasMatched,
    maxGunas: 36,
    badges,
    whyText: reasons.join(' '),
    breakdown: {
      kundaliGunas: kundali.gunasMatched,
      kundaliPercentage: kundali.percentage,
      numerologyScore: numerology.score,
      mulank1: numerology.mulank1,
      mulank2: numerology.mulank2,
      astrologyScore: astroScore,
      interestsScore: interestScore
    }
  };
}

// GET active matches for the user
router.get('/', protect, asyncHandler(async (req, res) => {
  const currentUser = await User.findById(req.user._id);
  const blockedIds = currentUser.blockedUsers ? currentUser.blockedUsers.map(id => id.toString()) : [];
  
  // Find users who have blocked current user
  const blockedMe = await User.find({ blockedUsers: req.user._id }).select('_id');
  const blockedMeIds = blockedMe.map(u => u._id.toString());
  
  const allBlockedIds = [...blockedIds, ...blockedMeIds];

  const matches = await Match.find({ users: req.user._id }).populate('users', 'name photos dob bio zodiacSign location prompts');
  const Message = require('../models/Message');

  const filteredMatches = matches.filter(match => {
    const otherUser = match.users.find(u => u._id.toString() !== req.user._id.toString());
    if (!otherUser) return false;
    return !allBlockedIds.includes(otherUser._id.toString());
  });

  const matchesWithMessages = await Promise.all(filteredMatches.map(async (match) => {
    const otherUser = match.users.find(u => u._id.toString() !== req.user._id.toString());
    let latestMessage = null;
    if (otherUser) {
      latestMessage = await Message.findOne({
        $or: [
          { from: req.user._id, to: otherUser._id },
          { from: otherUser._id, to: req.user._id }
        ]
      }).sort({ createdAt: -1 });
    }
    const matchObj = match.toObject();
    matchObj.latestMessage = latestMessage;
    return matchObj;
  }));

  res.json(matchesWithMessages);
}));

// GET candidate matches (recommendations)
router.get('/recommendations', protect, asyncHandler(async (req, res) => {
  const currentUser = req.user;
  const { minScore, elements, minAge, maxAge } = req.query;
  
  // Find users who have blocked the current user
  const blockedMe = await User.find({ blockedUsers: currentUser._id }).select('_id');
  const blockedMeIds = blockedMe.map(u => u._id);

  // Find candidates excluding user, already liked, already passed, blocked users, or users who blocked current user
  const excludedIds = [
    currentUser._id, 
    ...(currentUser.likes || []), 
    ...(currentUser.passes || []),
    ...(currentUser.blockedUsers || []),
    ...blockedMeIds
  ];
  
  let genderQuery = {};
  if (currentUser.interestedIn && currentUser.interestedIn !== 'Open') {
    genderQuery.gender = currentUser.interestedIn;
  }

  let candidates = await User.find({
    _id: { $nin: excludedIds },
    ...genderQuery
  }).select('-password');

  // Compute scores using AI Kundali & Numerology engine
  let suggestions = await Promise.all(candidates.map(async candidate => {
    const analysis = await getAiKundaliMatch(currentUser, candidate);
    const realDistance = getDistanceKm(currentUser.latitude, currentUser.longitude, candidate.latitude, candidate.longitude);
    const distanceKm = realDistance !== null ? realDistance : Math.round(5 + (parseInt(candidate._id.toString().substring(18, 24), 16) % 45));
    return {
      user: candidate,
      score: analysis.score,
      badges: analysis.badges,
      whyText: analysis.whyText,
      astroNote: analysis.astroNote,
      gunasMatched: analysis.gunasMatched,
      distanceKm: distanceKm
    };
  }));

  // Filter by minScore
  if (minScore) {
    const minVal = parseInt(minScore);
    suggestions = suggestions.filter(s => s.score >= minVal);
  }

  // Filter by elements
  if (elements) {
    const elementList = elements.split(',').map(e => e.trim());
    suggestions = suggestions.filter(s => {
      const candidateElement = ELEMENTS[s.user.zodiacSign] || 'Unknown';
      return elementList.includes(candidateElement);
    });
  }

  // Filter by age
  if (minAge || maxAge) {
    const getAge = (dobString) => {
      if (!dobString) return 25;
      const today = new Date();
      const birthDate = new Date(dobString);
      let age = today.getFullYear() - birthDate.getFullYear();
      const m = today.getMonth() - birthDate.getMonth();
      if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) {
        age--;
      }
      return age;
    };
    suggestions = suggestions.filter(s => {
      const age = getAge(s.user.dob);
      const min = minAge ? parseInt(minAge) : 18;
      const max = maxAge ? parseInt(maxAge) : 100;
      return age >= min && age <= max;
    });
  }

  // Sort by score descending
  suggestions.sort((a, b) => b.score - a.score);
  
  res.json(suggestions);
}));

// POST like target user
router.post('/like', protect, asyncHandler(async (req, res) => {
  const { targetUserId } = req.body;
  if (!targetUserId) {
    res.status(400);
    throw new Error('Target user ID is required');
  }

  const currentUser = await User.findById(req.user._id);
  const targetUser = await User.findById(targetUserId);

  if (!targetUser) {
    res.status(404);
    throw new Error('Target user not found');
  }

  // Add to likes if not already liked
  let wasLikedAlready = currentUser.likes.includes(targetUserId);
  if (!wasLikedAlready) {
    currentUser.likes.push(targetUserId);
    await currentUser.save();
  }

  // Check if target user likes current user (mutual match)
  const isMutual = targetUser.likes.includes(currentUser._id);
  let match = null;

  if (isMutual) {
    // Check if Match document already exists
    match = await Match.findOne({
      users: { $all: [currentUser._id, targetUserId] }
    });

    if (!match) {
      // Calculate final match score
      const analysis = computeCompatibility(currentUser, targetUser);
      match = await Match.create({
        users: [currentUser._id, targetUserId],
        score: analysis.score
      });

      // Send cosmic match notifications to both users
      await createNotification({
        recipient: targetUserId,
        sender: currentUser._id,
        type: 'match',
        title: "It's a Cosmic Match! 🌟",
        body: `The stars aligned between you and ${currentUser.name || 'someone'}. Connect now!`,
        data: { matchId: match._id.toString() }
      });
      await createNotification({
        recipient: currentUser._id,
        sender: targetUserId,
        type: 'match',
        title: "It's a Cosmic Match! 🌟",
        body: `The stars aligned between you and ${targetUser.name || 'someone'}. Connect now!`,
        data: { matchId: match._id.toString() }
      });
    }
  } else if (!wasLikedAlready) {
    // Send alignment interest/like notification
    await createNotification({
      recipient: targetUserId,
      sender: currentUser._id,
      type: 'like',
      title: 'Celestial Attraction! ✨',
      body: `Someone is drawn to your stars. Open Aura to see who!`,
      data: { likerId: currentUser._id.toString() }
    });
  }

  res.json({
    matched: isMutual,
    match: match ? await match.populate('users', 'name photos dob bio zodiacSign location prompts') : null
  });
}));

// GET dynamic AI Astrology/Numerology Alignment Report
router.get('/:targetUserId/ai-report', protect, asyncHandler(async (req, res) => {
  const { targetUserId } = req.params;
  const currentUser = req.user;
  
  const targetUser = await User.findById(targetUserId);
  if (!targetUser) {
    res.status(404);
    throw new Error('Target user not found');
  }

  const aiResult = await getAiKundaliMatch(currentUser, targetUser);
  res.json({
    success: true,
    report: aiResult.astroNote || aiResult.whyText,
    gunasMatched: aiResult.gunasMatched,
    score: aiResult.score
  });
}));

router.post('/pass', protect, asyncHandler(async (req, res) => {
  const { targetUserId } = req.body;
  if (!targetUserId) {
    res.status(400);
    throw new Error('Target user ID is required');
  }

  const currentUser = await User.findById(req.user._id);
  if (!currentUser.passes.includes(targetUserId)) {
    currentUser.passes.push(targetUserId);
    await currentUser.save();
  }

  res.json({ success: true });
}));

// POST /api/matches/ai-kundali-sync - Compute Deterministic Ashtakoot 36 Guna Milan + LLM explanation
router.post('/ai-kundali-sync', protect, asyncHandler(async (req, res) => {
  const currentUser = await User.findById(req.user._id);
  const otherUser = req.body.otherUser || {};
  
  if (!currentUser?.dob || !otherUser?.dob) {
    res.status(400);
    throw new Error('Both users must have a valid date of birth (dob) for Ashtakoot Kundali matching.');
  }

  const result = await getAiKundaliMatch(currentUser, otherUser);
  res.json({ success: true, ...result });
}));

module.exports = router;
