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
    const otherUser = (match.users || []).find(u => u && u._id && u._id.toString() !== req.user._id.toString());
    if (!otherUser) return false;
    return !allBlockedIds.includes(otherUser._id.toString());
  });

  const matchesWithMessages = await Promise.all(filteredMatches.map(async (match) => {
    const otherUser = (match.users || []).find(u => u && u._id && u._id.toString() !== req.user._id.toString());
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

  matchesWithMessages.sort((a, b) => {
    const timeA = a.latestMessage ? new Date(a.latestMessage.createdAt).getTime() : (a.createdAt ? new Date(a.createdAt).getTime() : 0);
    const timeB = b.latestMessage ? new Date(b.latestMessage.createdAt).getTime() : (b.createdAt ? new Date(b.createdAt).getTime() : 0);
    return timeB - timeA;
  });

  res.json(matchesWithMessages);
}));

// GET candidate matches (recommendations)
router.get('/recommendations', protect, asyncHandler(async (req, res) => {
  // Always fetch fresh from DB so likes/passes arrays are up-to-date
  const currentUser = await User.findById(req.user._id);
  if (!currentUser) {
    res.status(401);
    throw new Error('User not found');
  }

  const { minScore, elements, minAge, maxAge, interests, maxDistance, heightMin, heightMax, mulank, sign, zodiacSign, minGunas } = req.query;
  
  // Find users who have blocked the current user
  const blockedMe = await User.find({ blockedUsers: currentUser._id }).select('_id');
  const blockedMeIds = blockedMe.map(u => u._id);

  // IDs to always exclude (already swiped = likes + passes, blocked, self)
  const alwaysExcludeIds = [
    currentUser._id, 
    ...(currentUser.likes || []), 
    ...(currentUser.passes || []),
    ...(currentUser.blockedUsers || []),
    ...blockedMeIds
  ];
  
  let genderQuery = {};
  if (currentUser.interestedIn && currentUser.interestedIn !== 'Open') {
    const pref = String(currentUser.interestedIn).toLowerCase();
    if (pref.includes('woman') || pref.includes('women') || pref.includes('female')) {
      genderQuery.gender = { $in: ['Woman', 'Women', 'Female', 'female', 'woman'] };
    } else if (pref.includes('man') || pref.includes('men') || pref.includes('male')) {
      genderQuery.gender = { $in: ['Man', 'Men', 'Male', 'male', 'man'] };
    }
  }

  let candidates = await User.find({
    _id: { $nin: alwaysExcludeIds },
    isVerified: true,
    ...genderQuery
  }).select('-password');

  // Fallback: If gender filter yielded 0 results, drop gender filter but KEEP swiped users excluded and verified check
  if (candidates.length === 0) {
    candidates = await User.find({
      _id: { $nin: alwaysExcludeIds },
      isVerified: true
    }).select('-password');
  }

  // Compute scores using fast authentic Kundali & Numerology engine
  let suggestions = candidates.map(candidate => {
    const analysis = computeCompatibility(currentUser, candidate);
    const realDistance = getDistanceKm(currentUser.latitude, currentUser.longitude, candidate.latitude, candidate.longitude);
    const distanceKm = realDistance !== null ? realDistance : Math.round(5 + (parseInt(candidate._id.toString().substring(18, 24), 16) % 45));
    return {
      user: candidate,
      score: analysis.score || 85,
      badges: analysis.badges || ['High Compatibility'],
      whyText: analysis.whyText || 'Great cosmic connection',
      astroNote: analysis.whyText || 'Strong 36 Guna alignment',
      gunasMatched: analysis.gunasMatched || 26,
      distanceKm: distanceKm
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

  // Save fallback in case strict query parameters filter out all candidates
  const allSuggestions = [...suggestions];

  // Filter by Free Filters: Interest, Distance, Height
  if (interests) {
    const requiredInterests = interests.split(',').map(i => i.trim().toLowerCase());
    suggestions = suggestions.filter(s => {
      const candidateInterests = (s.user.interests || []).map(i => i.toLowerCase());
      return requiredInterests.some(reqInt => candidateInterests.includes(reqInt));
    });
  }

  if (maxDistance) {
    const maxDistVal = parseFloat(maxDistance);
    if (!isNaN(maxDistVal)) {
      suggestions = suggestions.filter(s => s.distanceKm <= maxDistVal);
    }
  }

  if (heightMin || heightMax) {
    const parseHeightCm = (hStr) => {
      if (!hStr) return 165;
      const num = parseInt(hStr.replace(/[^0-9]/g, ''), 10);
      if (isNaN(num)) return 165;
      if (num < 10) {
        // e.g. 5'8" or 5 feet 8 inches -> convert to approx cm
        return Math.round(num * 30.48);
      }
      return num;
    };
    const minH = heightMin ? parseInt(heightMin, 10) : 0;
    const maxH = heightMax ? parseInt(heightMax, 10) : 250;
    suggestions = suggestions.filter(s => {
      const candidateH = parseHeightCm(s.user.height);
      return candidateH >= minH && candidateH <= maxH;
    });
  }

  // Filter by Paid Filters: Mulank, Sign, Min Gunas
  if (mulank) {
    const targetMulank = parseInt(mulank, 10);
    if (!isNaN(targetMulank)) {
      suggestions = suggestions.filter(s => {
        const cMulank = s.user.mulank || s.user.vedicChart?.mulank;
        return cMulank === targetMulank;
      });
    }
  }

  const signFilter = sign || zodiacSign;
  if (signFilter) {
    const targetSigns = signFilter.split(',').map(s => s.trim().toLowerCase());
    suggestions = suggestions.filter(s => {
      const cSunSign = (s.user.zodiacSign || s.user.vedicChart?.suryaRashi || '').toLowerCase();
      const cMoonSign = (s.user.moonSign || s.user.vedicChart?.chandraRashi || '').toLowerCase();
      return targetSigns.some(ts => cSunSign.includes(ts) || cMoonSign.includes(ts) || ts.includes(cSunSign) || ts.includes(cMoonSign));
    });
  }

  if (minGunas) {
    const targetGunas = parseFloat(minGunas);
    if (!isNaN(targetGunas)) {
      suggestions = suggestions.filter(s => (s.gunasMatched || 0) >= targetGunas);
    }
  }

  // Fallback: If strict query parameters yielded 0 items, return allSuggestions
  if (suggestions.length === 0) {
    suggestions = allSuggestions;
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
  let wasLikedAlready = (currentUser.likes || []).some(id => id.toString() === targetUserId.toString());
  if (!wasLikedAlready) {
    currentUser.likes.push(targetUserId);
    await currentUser.save();
  }

  // Check if target user likes current user (mutual match)
  const isMutual = (targetUser.likes || []).some(id => id.toString() === currentUser._id.toString());
  let match = null;
  let isNewMatchCreated = false;

  if (isMutual) {
    // Check if Match document already exists
    match = await Match.findOne({
      users: { $all: [currentUser._id, targetUserId] }
    });

    if (!match) {
      isNewMatchCreated = true;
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
        title: "It's a Cosmic Match!",
        body: `The stars aligned between you and ${currentUser.name || 'someone'}. Connect now!`,
        data: { matchId: match._id.toString() }
      });
      await createNotification({
        recipient: currentUser._id,
        sender: targetUserId,
        type: 'match',
        title: "It's a Cosmic Match!",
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
      title: 'Someone Liked Your Profile!',
      body: `Someone liked your profile! Upgrade to Premium to see who liked you`,
      data: { likerId: currentUser._id.toString() }
    });
  }

  res.json({
    matched: isMutual,
    isNewMatch: isNewMatchCreated,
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

  const aiResult = await getAiKundaliMatch(currentUser, targetUser, { useLlm: true });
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
  const wasPassedAlready = (currentUser.passes || []).some(id => id.toString() === targetUserId.toString());
  if (!wasPassedAlready) {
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

  const result = await getAiKundaliMatch(currentUser, otherUser, { useLlm: true });
  res.json({ success: true, ...result });
}));

module.exports = router;
