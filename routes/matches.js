const express = require('express');
const router = express.Router();
const asyncHandler = require('express-async-handler');
const Match = require('../models/Match');
const User = require('../models/User');
const { protect } = require('../middleware/auth');
const { getZodiacCompatibility, ELEMENTS } = require('../utils/astrology');

// Helper to compute compatibility score and badges
function computeCompatibility(user, candidate) {
  // 1. Astrology Score (15%)
  const astroScore = getZodiacCompatibility(user.zodiacSign, candidate.zodiacSign);

  // 2. Interests Overlap (20%)
  let interestScore = 50;
  const sharedInterests = [];
  if (user.interests && candidate.interests && user.interests.length > 0 && candidate.interests.length > 0) {
    user.interests.forEach(interest => {
      if (candidate.interests.includes(interest)) {
        sharedInterests.push(interest);
      }
    });
    const totalUnique = new Set([...user.interests, ...candidate.interests]).size;
    interestScore = totalUnique > 0 ? Math.round((sharedInterests.length / totalUnique) * 100) : 50;
  }

  // 3. Relationship Intent (15%)
  let intentScore = 50;
  if (user.relationshipIntent && candidate.relationshipIntent) {
    if (user.relationshipIntent === candidate.relationshipIntent) {
      intentScore = 100;
    } else if (
      (user.relationshipIntent === 'Casual' && candidate.relationshipIntent === 'Long-term') ||
      (user.relationshipIntent === 'Long-term' && candidate.relationshipIntent === 'Casual')
    ) {
      intentScore = 20;
    } else {
      intentScore = 60;
    }
  }

  // 4. Communication Style (10%)
  let commScore = 50;
  if (user.communicationStyle && candidate.communicationStyle) {
    commScore = user.communicationStyle === candidate.communicationStyle ? 100 : 60;
  }

  // 5. Location Match (10%)
  let locScore = 70;
  if (user.location && candidate.location) {
    locScore = user.location.toLowerCase() === candidate.location.toLowerCase() ? 100 : 60;
  }

  // 6. Personality/Prompts Similarity (30%)
  // Simple heuristic based on bio lengths or default
  let personalityScore = 75;
  if (user.bio && candidate.bio) {
    const lenDiff = Math.abs(user.bio.length - candidate.bio.length);
    personalityScore = Math.max(50, Math.min(100, 100 - lenDiff));
  }

  // Weighted total score
  const totalScore = Math.round(
    (personalityScore * 0.30) +
    (interestScore * 0.20) +
    (intentScore * 0.15) +
    (commScore * 0.10) +
    (locScore * 0.10) +
    (astroScore * 0.15)
  );

  // Generate badges and explainability text
  const badges = [];
  const reasons = [];

  if (astroScore >= 80) {
    badges.push('Cosmic Spark');
    reasons.push(`Your ${user.zodiacSign || 'Aries'} Sun matches their ${candidate.zodiacSign || 'Aries'} Sun perfectly.`);
  }
  if (sharedInterests.length > 0) {
    badges.push('Shared Passions');
    reasons.push(`You both love ${sharedInterests.slice(0, 2).join(' & ')}.`);
  }
  if (intentScore === 100) {
    badges.push('Aligned Goals');
    reasons.push(`Both of you are looking for ${user.relationshipIntent || 'something meaningful'}.`);
  }
  if (commScore === 100) {
    badges.push('Same Vibe');
    reasons.push(`You share a ${user.communicationStyle || 'similar'} communication style.`);
  }

  // Fallback explainability
  if (reasons.length === 0) {
    reasons.push('You have complementary profile attributes and values.');
  }

  return {
    score: totalScore,
    badges,
    whyText: reasons.join(' '),
    breakdown: {
      personality: personalityScore,
      interests: interestScore,
      intent: intentScore,
      communication: commScore,
      location: locScore,
      astrology: astroScore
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

  const candidates = await User.find({
    _id: { $nin: excludedIds },
    ...genderQuery
  }).select('-password');

  // Compute scores
  let suggestions = candidates.map(candidate => {
    const analysis = computeCompatibility(currentUser, candidate);
    return {
      user: candidate,
      score: analysis.score,
      badges: analysis.badges,
      whyText: analysis.whyText,
      breakdown: analysis.breakdown
    };
  });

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
  if (!currentUser.likes.includes(targetUserId)) {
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
    }
  }

  res.json({
    matched: isMutual,
    match: match ? await match.populate('users', 'name photos dob bio zodiacSign location prompts') : null
  });
}));

// POST pass target user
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

module.exports = router;
