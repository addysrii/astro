const express = require('express');
const router = express.Router();
const asyncHandler = require('express-async-handler');
const Match = require('../models/Match');
const User = require('../models/User');
const { protect } = require('../middleware/auth');
const { getZodiacCompatibility, ELEMENTS } = require('../utils/astrology');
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
    const realDistance = getDistanceKm(currentUser.latitude, currentUser.longitude, candidate.latitude, candidate.longitude);
    const distanceKm = realDistance !== null ? realDistance : Math.round(5 + (parseInt(candidate._id.toString().substring(18, 24), 16) % 45));
    return {
      user: candidate,
      score: analysis.score,
      badges: analysis.badges,
      whyText: analysis.whyText,
      breakdown: analysis.breakdown,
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

  const { getMulank, getBhagyank, getNumerologyDetails } = require('../utils/numerology');
  
  // Calculate on-the-fly if not saved (for old documents)
  const user1Mulank = currentUser.mulank || getMulank(currentUser.dob);
  const user1Bhagyank = currentUser.bhagyank || getBhagyank(currentUser.dob);
  const user2Mulank = targetUser.mulank || getMulank(targetUser.dob);
  const user2Bhagyank = targetUser.bhagyank || getBhagyank(targetUser.dob);

  const u1Details = getNumerologyDetails(user1Mulank);
  const u2Details = getNumerologyDetails(user2Mulank);

  const openaiKey = process.env.OPENAI_API_KEY;

  if (openaiKey) {
    try {
      const prompt = `You are a professional astrologer and numerologist. Write a personalized, poetic, and insightful Cosmic Alignment Report between two individuals:
      Person 1: ${currentUser.name || 'User 1'}
      - Rashi (Moon Sign): ${currentUser.zodiacSign || 'Aries'}
      - Mulank (Psychic Number): ${user1Mulank} (Ruled by ${u1Details.planet})
      - Bhagyank (Destiny Number): ${user1Bhagyank}

      Person 2: ${targetUser.name || 'User 2'}
      - Rashi (Moon Sign): ${targetUser.zodiacSign || 'Aries'}
      - Mulank (Psychic Number): ${user2Mulank} (Ruled by ${u2Details.planet})
      - Bhagyank (Destiny Number): ${user2Bhagyank}

      Requirements:
      1. Write a short, engaging summary (2-3 sentences) of their overall compatibility.
      2. Explain how their Rashis (Moon Signs) complement or challenge each other (3-4 sentences).
      3. Explain how their Numerology (Mulank/Bhagyank) details align. (3-4 sentences).
      4. Offer a "Cosmic Tip" or advice for their connection (1-2 sentences).
      Keep the tone warm, modern, and exciting for a dating app. Do not use markdown headers or bullet points, just return a well-formatted string of paragraphs.`;

      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${openaiKey}`
        },
        body: JSON.stringify({
          model: 'gpt-3.5-turbo',
          messages: [
            { role: 'system', content: 'You are an expert Vedic astrologer and numerologist.' },
            { role: 'user', content: prompt }
          ],
          max_tokens: 500,
          temperature: 0.7
        })
      });

      if (response.ok) {
        const json = await response.json();
        const reportText = json.choices[0].message.content;
        return res.json({ success: true, report: reportText });
      } else {
        const errText = await response.text();
        console.error('OpenAI API returned error:', errText);
      }
    } catch (apiErr) {
      console.error('Failed to contact OpenAI API:', apiErr.message);
    }
  }

  // Fallback: Rich rule-based astrological compatibility synthesis
  const zodiacCompat = require('../utils/astrology').getZodiacCompatibility(currentUser.zodiacSign, targetUser.zodiacSign);
  const elements = require('../utils/astrology').ELEMENTS;
  
  const element1 = elements[currentUser.zodiacSign] || 'Unknown';
  const element2 = elements[targetUser.zodiacSign] || 'Unknown';

  const reportText = `The alignment between ${currentUser.name || 'you'} and ${targetUser.name || 'your match'} sparkles with unique cosmic potential! With your ${currentUser.zodiacSign || 'Aries'} Rashi (${element1} element) and their ${targetUser.zodiacSign || 'Aries'} Rashi (${element2} element), your compatibility score stands at a strong ${zodiacCompat}%. Astrologically, this creates a dynamic interplay where fire sparks air, or earth grounds water.

In Vedic Numerology, ${currentUser.name || 'you'} resonate with Mulank ${user1Mulank} (ruled by ${u1Details.planet}), bringing characteristics of ${u1Details.traits.toLowerCase()} Meanwhile, ${targetUser.name || 'your match'} carries the frequency of Mulank ${user2Mulank} (ruled by ${u2Details.planet}), expressing attributes of ${u2Details.traits.toLowerCase()} With Bhagyank values of ${user1Bhagyank} and ${user2Bhagyank} respectively, your destiny paths invite you to share key karmic lessons and grow together.

Cosmic Tip: Take time to understand each other's core elemental needs—balance your unique numbers to cultivate a deep, lasting connection.`;

  res.json({ success: true, report: reportText });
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

module.exports = router;
