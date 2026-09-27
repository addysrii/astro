const express = require('express');
const router = express.Router();
const asyncHandler = require('express-async-handler');
const Match = require('../models/Match');
const User = require('../models/User');
const KundaliMatch = require('../models/KundaliMatch');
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

// Helper to compute compatibility score and badges
function computeCompatibility(user, candidate) {
  const z1 = resolveUserZodiac(user);
  const z2 = resolveUserZodiac(candidate);

  const kundali = calculateKundaliMatch(z1, z2);
  const numerology = calculateNumerologyMatch(user.dob, candidate.dob, user.name, candidate.name);
  const astroScore = getZodiacCompatibility(z1, z2);

  let interestScore = 60;
  if (user.interests && candidate.interests && user.interests.length > 0 && candidate.interests.length > 0) {
    const sharedInterests = user.interests.filter(i => candidate.interests.includes(i));
    const totalUnique = new Set([...user.interests, ...candidate.interests]).size;
    interestScore = totalUnique > 0 ? Math.round((sharedInterests.length / totalUnique) * 100) : 60;
  }

  const totalScore = Math.min(99, Math.max(62, Math.round(
    (kundali.percentage * 0.40) +
    (numerology.score * 0.30) +
    (astroScore * 0.20) +
    (interestScore * 0.10)
  )));

  const badges = [
    `Kundali ${kundali.gunasMatched}/36 Gunas`,
    kundali.gunasMatched >= 24 ? 'Uttam Guna Match ✦' : 'Ashtakoot Sync',
    `Mulank ${numerology.mulank1} & ${numerology.mulank2}`
  ];

  const astroNote = `Kundali Match: ${kundali.gunasMatched}/36 Gunas (${kundali.recommendation}). Life Path ${numerology.bhagyank1} & ${numerology.bhagyank2} creates cosmic resonance between ${user.name || 'you'} and ${candidate.name || 'them'}.`;

  return {
    score: totalScore,
    gunasMatched: kundali.gunasMatched,
    maxGunas: 36,
    badges,
    whyText: astroNote,
    astroNote,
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
  const currentUserId = req.user._id;

  const [currentUser, blockedMe, matches] = await Promise.all([
    User.findById(currentUserId).select('blockedUsers').lean(),
    User.find({ blockedUsers: currentUserId }).select('_id').lean(),
    Match.find({ users: currentUserId })
      .populate('users', 'name photos photo dob bio zodiacSign moonSign vedicChart mulank bhagyank location height gender profession education relationshipGoals relationshipIntent lookingFor smoke drink workout diet pets interests languages isVerified isPremium')
      .sort({ createdAt: -1 })
      .lean()
  ]);

  const blockedIds = currentUser?.blockedUsers ? currentUser.blockedUsers.map(id => id.toString()) : [];
  const blockedMeIds = (blockedMe || []).map(u => u._id.toString());
  const allBlockedIds = new Set([...blockedIds, ...blockedMeIds]);

  const filteredMatches = (matches || []).filter(match => {
    return (match.users || []).every(u => u && u._id && !allBlockedIds.has(u._id.toString()));
  });

  const Message = require('../models/Message');

  const allMatchUserIds = [];
  filteredMatches.forEach(m => {
    const other = (m.users || []).find(u => u && u._id && u._id.toString() !== currentUserId.toString());
    if (other && other._id) allMatchUserIds.push(other._id);
  });

  // Fetch all recent messages for all matches in ONE single fast indexed query
  let latestMsgMap = new Map();
  if (allMatchUserIds.length > 0) {
    const recentMessages = await Message.find({
      $or: [
        { from: currentUserId, to: { $in: allMatchUserIds } },
        { to: currentUserId, from: { $in: allMatchUserIds } }
      ]
    })
    .select('text from to isRead createdAt')
    .sort({ createdAt: -1 })
    .lean();

    recentMessages.forEach(msg => {
      const otherId = msg.from.toString() === currentUserId.toString() ? msg.to.toString() : msg.from.toString();
      if (!latestMsgMap.has(otherId)) {
        latestMsgMap.set(otherId, msg);
      }
    });
  }

  const matchesWithMessages = filteredMatches.map(match => {
    const otherUser = (match.users || []).find(u => u && u._id && u._id.toString() !== currentUserId.toString());
    const otherId = otherUser ? otherUser._id.toString() : null;
    match.latestMessage = otherId ? (latestMsgMap.get(otherId) || null) : null;
    if (otherUser && req.user) {
      try {
        const comp = computeCompatibility(req.user, otherUser);
        match.score = match.score || comp.score;
        match.gunasMatched = match.gunasMatched !== undefined ? match.gunasMatched : comp.gunasMatched;
        match.astroNote = match.astroNote || comp.astroNote;
        match.badges = match.badges || comp.badges;
      } catch (e) { }
    }
    return match;
  });

  matchesWithMessages.sort((a, b) => {
    const timeA = a.latestMessage ? new Date(a.latestMessage.createdAt).getTime() : (a.createdAt ? new Date(a.createdAt).getTime() : 0);
    const timeB = b.latestMessage ? new Date(b.latestMessage.createdAt).getTime() : (b.createdAt ? new Date(b.createdAt).getTime() : 0);
    return timeB - timeA;
  });

  res.json(matchesWithMessages);
}));

// GET /api/matches/timeline-oversight - Miss Minutes Omniscient Sacred Timeline Oversight
router.get('/timeline-oversight', protect, asyncHandler(async (req, res) => {
  const currentUserId = req.user._id;
  const Message = require('../models/Message');

  const [currentUser, matches] = await Promise.all([
    User.findById(currentUserId).lean(),
    Match.find({ users: currentUserId })
      .populate('users', 'name photos photo dob bio zodiacSign moonSign vedicChart location interests profession relationshipIntent')
      .lean()
  ]);

  const otherUserIds = [];
  const validMatches = (matches || []).filter(m => {
    const other = (m.users || []).find(u => u && String(u._id) !== String(currentUserId));
    if (other && other._id) {
      otherUserIds.push(other._id);
      return true;
    }
    return false;
  });

  const recentMessages = await Message.find({
    $or: [
      { from: currentUserId, to: { $in: otherUserIds } },
      { from: { $in: otherUserIds }, to: currentUserId }
    ]
  }).sort({ createdAt: -1 }).lean();

  const latestMsgMap = new Map();
  const threadCountMap = new Map();

  recentMessages.forEach(msg => {
    const otherId = String(msg.from) === String(currentUserId) ? String(msg.to) : String(msg.from);
    if (!latestMsgMap.has(otherId)) {
      latestMsgMap.set(otherId, msg);
    }
    threadCountMap.set(otherId, (threadCountMap.get(otherId) || 0) + 1);
  });

  let needsReplyCount = 0;
  let waitingReplyCount = 0;
  let highHeatCount = 0;
  let dormantCount = 0;

  const alerts = [];
  const threads = validMatches.map(m => {
    const other = (m.users || []).find(u => u && String(u._id) !== String(currentUserId));
    const otherId = String(other._id);
    const lastMsg = latestMsgMap.get(otherId) || null;
    const msgCount = threadCountMap.get(otherId) || 0;

    const targetName = other?.name ? other.name.split(' ')[0] : 'Match';
    const targetZodiac = other?.zodiacSign || 'stars';
    const otherPhoto = (Array.isArray(other?.photos) && other.photos[0]) || other?.photo || null;

    let status = 'fresh';
    let heat = 'moderate';
    let heatLabel = '✨ New Nexus Event';
    let advice = `Fresh timeline branch! Send a witty, celestial opener to ${targetName} before the moment cools.`;
    let isAwaitingMe = false;
    let timeAgo = 'Just matched';
    let hoursAgo = 0;

    if (lastMsg) {
      const msgTime = new Date(lastMsg.createdAt).getTime();
      const diffMs = Date.now() - msgTime;
      hoursAgo = Math.floor(diffMs / (1000 * 60 * 60));
      const daysAgo = Math.floor(hoursAgo / 24);

      if (hoursAgo < 1) {
        timeAgo = 'Just now';
      } else if (hoursAgo < 24) {
        timeAgo = `${hoursAgo}h ago`;
      } else {
        timeAgo = `${daysAgo}d ago`;
      }

      const isFromOther = String(lastMsg.from) === otherId;

      if (isFromOther) {
        isAwaitingMe = true;
        needsReplyCount++;
        if (hoursAgo <= 6 && msgCount >= 4) {
          status = 'high_heat';
          heat = 'high';
          heatLabel = '🔥 Peak Heat';
          advice = `You and ${targetName} are in high cosmic sync! Reply promptly and pivot towards drinks this week.`;
          highHeatCount++;
        } else {
          status = 'needs_reply';
          heat = 'moderate';
          heatLabel = '⚡ Ball In Your Court';
          advice = `${targetName} sent you a message. Don't leave the sacred timeline hanging, darling!`;
        }

        alerts.push({
          id: `alert-${otherId}`,
          type: 'needs_reply',
          targetName,
          targetPhoto: otherPhoto,
          matchId: m._id,
          title: `⚡ Action Required: ${targetName}`,
          message: `${targetName} is waiting on your reply (${timeAgo}). Keep the momentum burning! ✦`
        });
      } else {
        // Last message was from current user
        waitingReplyCount++;
        if (hoursAgo <= 24) {
          status = 'holding_frame';
          heat = 'moderate';
          heatLabel = '⏳ Hold Your Frame';
          advice = `You sent the last message to ${targetName}. Let the timeline breathe—high-status energy never double-texts, sugar.`;
        } else if (hoursAgo <= 72) {
          status = 'left_on_read';
          heat = 'simmering';
          heatLabel = '👀 Left On Read';
          advice = `${targetName} hasn't replied in ${daysAgo || 1} day(s). Stay patient; your worth is written in the stars.`;
        } else {
          status = 'dormant';
          heat = 'cold';
          heatLabel = '❄️ Branch Fading';
          advice = `This connection has gone cold (${timeAgo}). Aura can help you send a high-stakes cosmic revival or let it fade.`;
          dormantCount++;
        }
      }
    }

    // Compute compatibility if not set
    let score = m.score || 88;
    let gunas = m.gunasMatched;
    try {
      if (req.user && other) {
        const comp = computeCompatibility(req.user, other);
        score = comp.score;
        gunas = comp.gunasMatched;
      }
    } catch (e) {}

    return {
      matchId: m._id,
      targetUser: {
        _id: otherId,
        name: other?.name || 'Match',
        photo: otherPhoto,
        zodiacSign: targetZodiac,
        moonSign: other?.moonSign,
        bio: other?.bio,
        interests: other?.interests || [],
        score,
        gunasMatched: gunas
      },
      lastMessage: lastMsg ? {
        text: lastMsg.text,
        createdAt: lastMsg.createdAt,
        isFromOther: String(lastMsg.from) === otherId
      } : null,
      status,
      heat,
      heatLabel,
      advice,
      isAwaitingMe,
      timeAgo,
      hoursAgo
    };
  });

  // Sort threads: actionable (needs reply) first, then high heat, then newest
  threads.sort((a, b) => {
    if (a.isAwaitingMe && !b.isAwaitingMe) return -1;
    if (!a.isAwaitingMe && b.isAwaitingMe) return 1;
    if (a.heat === 'high' && b.heat !== 'high') return -1;
    if (a.heat !== 'high' && b.heat === 'high') return 1;
    return a.hoursAgo - b.hoursAgo;
  });

  // Directives (Sacred Missions)
  const directives = [
    {
      id: 'dir-1',
      title: 'Maintain Cosmic Momentum',
      description: needsReplyCount > 0
        ? `Respond to ${needsReplyCount} waiting match(es) before the timeline cools down.`
        : 'All conversations are currently up to date! Great timeline discipline.',
      completed: needsReplyCount === 0,
      icon: '⚡'
    },
    {
      id: 'dir-2',
      title: 'Hold Your Frame',
      description: waitingReplyCount > 0
        ? `You have ${waitingReplyCount} pending message(s). Resist the urge to double-text—let anticipation build.`
        : 'Keep your conversational equilibrium balanced.',
      completed: true,
      icon: '⏳'
    },
    {
      id: 'dir-3',
      title: 'Secure The Real-World Date',
      description: highHeatCount > 0
        ? 'High chemistry detected! Transition your hottest match from digital chat to drinks.'
        : 'Deepen mutual curiosity to unlock an in-person date window.',
      completed: false,
      icon: '🥂'
    }
  ];

  const timelineHealth = Math.min(100, Math.max(70, Math.round(85 + (highHeatCount * 5) - (dormantCount * 3))));

  res.json({
    success: true,
    overview: {
      totalMatches: validMatches.length,
      needsReplyCount,
      waitingReplyCount,
      highHeatCount,
      dormantCount,
      timelineHealth
    },
    alerts: alerts.slice(0, 3),
    threads,
    directives
  });
}));


// GET candidate matches (recommendations)
router.get('/recommendations', protect, asyncHandler(async (req, res) => {
  // Always fetch fresh from DB so likes/passes arrays are up-to-date
  const currentUser = await User.findById(req.user._id).lean();
  if (!currentUser) {
    res.status(401);
    throw new Error('User not found');
  }

  // If user account is paused, pause new discovery flow
  if (currentUser.isPaused) {
    return res.json([]);
  }

  const { minScore, elements, minAge, maxAge, interests, maxDistance, heightMin, heightMax, mulank, sign, zodiacSign, minGunas } = req.query;
  
  // Find users who have blocked the current user
  const blockedMe = await User.find({ blockedUsers: currentUser._id }).select('_id').lean();
  const blockedMeIds = blockedMe.map(u => u._id);

  // Find users who are already matched with current user (mutual matches)
  const existingMatches = await Match.find({ users: currentUser._id }).select('users').lean();
  const matchedUserIds = existingMatches.flatMap(m => (m.users || []).filter(u => u.toString() !== currentUser._id.toString()));

  // IDs to always exclude (already swiped = likes + passes, blocked, matched, self)
  const alwaysExcludeIds = [
    currentUser._id, 
    ...(currentUser.likes || []), 
    ...(currentUser.passes || []),
    ...(currentUser.blockedUsers || []),
    ...blockedMeIds,
    ...matchedUserIds
  ];
  
  // Helper functions for precise gender classification
  const isMan = (g) => {
    if (!g) return false;
    const s = String(g).trim().toLowerCase();
    return s === 'man' || s === 'men' || s === 'male' || s === 'trans man';
  };
  const isWoman = (g) => {
    if (!g) return false;
    const s = String(g).trim().toLowerCase();
    return s === 'woman' || s === 'women' || s === 'female' || s === 'trans woman';
  };
  const isNonBinary = (g) => {
    if (!g) return false;
    const s = String(g).trim().toLowerCase();
    return s.includes('non-binary') || s.includes('nonbinary') || s.includes('other');
  };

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

  const currentUserGender = currentUser.gender || '';
  const currentUserOrientations = (Array.isArray(currentUser.sexualOrientation) ? currentUser.sexualOrientation : [currentUser.sexualOrientation || 'Straight']).map(o => String(o).toLowerCase());
  const currentUserPrefs = parsePreferences(currentUser.interestedIn);

  let targetGenderRegexes = [];

  if (!currentUserPrefs.wantsEveryone) {
    if (currentUserPrefs.wantsWomen) {
      targetGenderRegexes.push(/^(woman|women|female|trans woman)$/i);
    }
    if (currentUserPrefs.wantsMen) {
      targetGenderRegexes.push(/^(man|men|male|trans man)$/i);
    }
    if (currentUserPrefs.wantsNonBinary) {
      targetGenderRegexes.push(/^(non-binary|nonbinary|other|non-binary people)$/i);
    }
  } else if (!currentUser.interestedIn) {
    // If user has not set interestedIn yet, infer from gender & sexual orientation
    if (isMan(currentUserGender)) {
      if (currentUserOrientations.some(o => o.includes('gay'))) {
        targetGenderRegexes.push(/^(man|men|male|trans man)$/i);
      } else if (currentUserOrientations.some(o => o.includes('bisexual') || o.includes('pansexual'))) {
        targetGenderRegexes.push(/^(woman|women|female|trans woman|man|men|male|trans man|non-binary|other)$/i);
      } else {
        targetGenderRegexes.push(/^(woman|women|female|trans woman)$/i);
      }
    } else if (isWoman(currentUserGender)) {
      if (currentUserOrientations.some(o => o.includes('lesbian'))) {
        targetGenderRegexes.push(/^(woman|women|female|trans woman)$/i);
      } else if (currentUserOrientations.some(o => o.includes('bisexual') || o.includes('pansexual'))) {
        targetGenderRegexes.push(/^(woman|women|female|trans woman|man|men|male|trans man|non-binary|other)$/i);
      } else {
        targetGenderRegexes.push(/^(man|men|male|trans man)$/i);
      }
    }
  }

  let query = {
    _id: { $nin: alwaysExcludeIds },
    gender: { $exists: true, $ne: null, $nin: ['', 'undefined'] },
    isPaused: { $ne: true }
  };
  if (targetGenderRegexes.length > 0) {
    query.gender = { $in: targetGenderRegexes };
  }

  let candidates = await User.find(query)
    .select('name dob gender photos photo bio zodiacSign location prompts interests height sexualOrientation interestedIn isVerified score vedicChart latitude longitude')
    .limit(60)
    .lean();

  // Filter candidates for MUTUAL SEXUAL ORIENTATION & GENDER PREFERENCE ALIGNMENT:
  candidates = candidates.filter(candidate => {
    if (!candidate.gender) return false;

    const candGender = candidate.gender;
    const candOrientations = (Array.isArray(candidate.sexualOrientation) ? candidate.sexualOrientation : [candidate.sexualOrientation || 'Straight']).map(o => String(o).toLowerCase());
    const candPrefs = parsePreferences(candidate.interestedIn);

    // 1. Verify candidate wants currentUser's gender
    if (!candPrefs.wantsEveryone) {
      if (isMan(currentUserGender) && !candPrefs.wantsMen) return false;
      if (isWoman(currentUserGender) && !candPrefs.wantsWomen) return false;
      if (isNonBinary(currentUserGender) && !candPrefs.wantsNonBinary) return false;
    }

    // 2. Verify sexual orientation alignment
    if (isMan(currentUserGender)) {
      if (isWoman(candGender)) {
        if (candOrientations.some(o => o.includes('lesbian'))) return false;
      } else if (isMan(candGender)) {
        const isCandidateQueer = candOrientations.some(o => o.includes('gay') || o.includes('bisexual') || o.includes('pansexual'));
        if (!isCandidateQueer && !candPrefs.wantsMen) return false;
      }
    } else if (isWoman(currentUserGender)) {
      if (isMan(candGender)) {
        if (candOrientations.some(o => o.includes('gay'))) return false;
      } else if (isWoman(candGender)) {
        const isCandidateQueer = candOrientations.some(o => o.includes('lesbian') || o.includes('bisexual') || o.includes('pansexual'));
        if (!isCandidateQueer && !candPrefs.wantsWomen) return false;
      }
    }
    return true;
  });

  // Compute scores using fast authentic Kundali & Numerology engine
  let suggestions = candidates.map(candidate => {
    const analysis = computeCompatibility(currentUser, candidate);

    const realDist = getDistanceKm(currentUser.latitude, currentUser.longitude, candidate.latitude, candidate.longitude);
    let distanceKm = realDist;

    if (distanceKm === null || distanceKm === 0) {
      const myLoc = String(currentUser.location || currentUser.birthCity || 'Delhi').toLowerCase().trim();
      const candLoc = String(candidate.location || candidate.birthCity || 'Delhi').toLowerCase().trim();

      const myCity = myLoc.split(',')[0].trim();
      const candCity = candLoc.split(',')[0].trim();

      if (myCity && candCity && (myCity.includes(candCity) || candCity.includes(myCity))) {
        const seed = parseInt(String(candidate._id || '123456789012345678901234').substring(18, 24), 16) || 42;
        distanceKm = (seed % 6) + 2;
      } else {
        const seed = parseInt(String(candidate._id || '123456789012345678901234').substring(18, 24), 16) || 42;
        distanceKm = (seed % 14) + 6;
      }
    }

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

  const hasUserAppliedFilters = Boolean(interests || maxDistance || heightMin || heightMax || mulank || sign || zodiacSign || minGunas);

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
    if (!isNaN(maxDistVal) && maxDistVal < 100) {
      suggestions = suggestions.filter(s => s.distanceKm <= maxDistVal);
    }
  }

  if (heightMin || heightMax) {
    const parseHeightCm = (hStr) => {
      if (!hStr) return 165;
      const num = parseInt(hStr.replace(/[^0-9]/g, ''), 10);
      if (isNaN(num)) return 165;
      if (num < 10) {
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
    const { getMulank } = require('../utils/numerology');
    if (!isNaN(targetMulank)) {
      suggestions = suggestions.filter(s => {
        const cMulank = s.user.mulank || s.user.vedicChart?.mulank || (s.user.dob ? getMulank(s.user.dob) : null);
        return Number(cMulank) === targetMulank;
      });
    }
  }

  const signFilter = sign || zodiacSign;
  if (signFilter) {
    const targetSigns = signFilter.split(',').map(s => s.trim().toLowerCase());
    suggestions = suggestions.filter(s => {
      const cSunSign = (s.user.zodiacSign || s.user.vedicChart?.suryaRashi || (s.user.dob ? resolveUserZodiac(s.user) : '') || '').toLowerCase();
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

  const { getUserTierPermissions } = require('../utils/tierLimits');
  const currentUser = await User.findById(req.user._id);
  const targetUser = await User.findById(targetUserId);

  if (!targetUser) {
    res.status(404);
    throw new Error('Target user not found');
  }

  // Prevent liking if already mutually matched
  const existingMatch = await Match.findOne({
    users: { $all: [currentUser._id, targetUserId] }
  }).populate('users', 'name photos photo dob gender zodiacSign location profession bio mulank');

  if (existingMatch) {
    return res.json({
      success: true,
      isMatch: true,
      alreadyMatched: true,
      match: existingMatch,
      message: 'You are already matched with this profile.'
    });
  }

  // Block sending likes if account is currently paused
  if (currentUser.isPaused) {
    return res.status(400).json({
      error: 'ACCOUNT_PAUSED',
      isPaused: true,
      message: 'Your account is currently paused. Please unpause your account to send likes to new profiles.'
    });
  }

  const permissions = getUserTierPermissions(currentUser);

  // Check calendar-day daily swipe limit
  const now = new Date();
  const lastReset = currentUser.lastLikeResetDate ? new Date(currentUser.lastLikeResetDate) : new Date(0);
  const isDifferentDay = now.toDateString() !== lastReset.toDateString() || (now - lastReset) >= (24 * 60 * 60 * 1000);

  if (isDifferentDay) {
    currentUser.dailyLikesCount = 0;
    currentUser.lastLikeResetDate = now;
  }

  if (currentUser.dailyLikesCount >= permissions.dailySwipes) {
    return res.status(403).json({
      limitReached: true,
      message: `You have reached your daily limit of ${permissions.dailySwipes} likes. Upgrade to Premium for Unlimited Swipes!`,
      tierRequired: 'Premium',
      dailyLimit: permissions.dailySwipes,
      usedToday: currentUser.dailyLikesCount
    });
  }

  // Increment like counter
  currentUser.dailyLikesCount = (currentUser.dailyLikesCount || 0) + 1;

  // Add to likes if not already liked and remove from passes
  let wasLikedAlready = (currentUser.likes || []).some(id => id.toString() === targetUserId.toString());
  if (!wasLikedAlready) {
    currentUser.likes.push(targetUserId);
  }
  currentUser.passes = (currentUser.passes || []).filter(id => id && id.toString() !== targetUserId.toString());
  await currentUser.save();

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

      // Send cosmic match notifications asynchronously
      createNotification({
        recipient: targetUserId,
        sender: currentUser._id,
        type: 'match',
        title: "It's a Cosmic Match!",
        body: `The stars aligned between you and ${currentUser.name || 'someone'}. Connect now!`,
        data: { matchId: match._id.toString() }
      }).catch(e => console.error('[Notif error]:', e.message));

      createNotification({
        recipient: currentUser._id,
        sender: targetUserId,
        type: 'match',
        title: "It's a Cosmic Match!",
        body: `The stars aligned between you and ${targetUser.name || 'someone'}. Connect now!`,
        data: { matchId: match._id.toString() }
      }).catch(e => console.error('[Notif error]:', e.message));

      const io = req.app.get('io');
      if (io) {
        io.to(targetUserId.toString()).emit('new_story', { matchId: match._id });
        io.to(currentUser._id.toString()).emit('new_story', { matchId: match._id });
      }
    }
  } else if (!wasLikedAlready) {
    // Send alignment interest/like notification asynchronously
    createNotification({
      recipient: targetUserId,
      sender: currentUser._id,
      type: 'like',
      title: 'Someone Liked Your Profile!',
      body: `Someone liked your profile! Upgrade to Premium to see who liked you`,
      data: { likerId: currentUser._id.toString() }
    }).catch(e => console.error('[Notif error]:', e.message));
  }

  const isAlreadyMatched = isMutual && !isNewMatchCreated;

  res.json({
    matched: isMutual,
    isNewMatch: isNewMatchCreated,
    alreadyMatched: isAlreadyMatched,
    message: isAlreadyMatched ? 'You are already a match!' : (isNewMatchCreated ? "It's a Cosmic Match!" : 'Like sent!'),
    match: match ? await match.populate('users', 'name photos dob bio zodiacSign location prompts') : null,
    likesRemaining: permissions.dailySwipes === Infinity ? 'Unlimited' : Math.max(0, permissions.dailySwipes - currentUser.dailyLikesCount)
  });
}));

// POST Super Like target user
router.post('/superlike', protect, asyncHandler(async (req, res) => {
  const { targetUserId } = req.body;
  if (!targetUserId) {
    res.status(400);
    throw new Error('Target user ID is required');
  }

  const { getUserTierPermissions } = require('../utils/tierLimits');
  const currentUser = await User.findById(req.user._id);
  const targetUser = await User.findById(targetUserId);

  if (!targetUser) {
    res.status(404);
    throw new Error('Target user not found');
  }

  // Block sending superlikes if account is currently paused
  if (currentUser.isPaused) {
    return res.status(400).json({
      error: 'ACCOUNT_PAUSED',
      isPaused: true,
      message: 'Your account is currently paused. Please unpause your account to send superlikes to new profiles.'
    });
  }

  const permissions = getUserTierPermissions(currentUser);

  // Check 7-day weekly superlike limit
  const now = new Date();
  const lastReset = currentUser.lastSuperLikeResetDate ? new Date(currentUser.lastSuperLikeResetDate) : new Date(0);
  const isDifferentWeek = (now - lastReset) >= (7 * 24 * 60 * 60 * 1000) || !currentUser.lastSuperLikeResetDate;

  if (isDifferentWeek) {
    currentUser.weeklySuperLikesCount = 0;
    currentUser.lastSuperLikeResetDate = now;
  }

  if (currentUser.weeklySuperLikesCount >= permissions.superLikesPerWeek) {
    return res.status(403).json({
      limitReached: true,
      message: `You have used your ${permissions.superLikesPerWeek} Super Likes for this week. Upgrade to get more Super Likes!`,
      tierRequired: permissions.tierName === 'Free' ? 'Premium' : 'Platinum',
      weeklyLimit: permissions.superLikesPerWeek,
      usedThisWeek: currentUser.weeklySuperLikesCount
    });
  }

  const { comment = '' } = req.body;

  currentUser.weeklySuperLikesCount = (currentUser.weeklySuperLikesCount || 0) + 1;
  let wasLikedAlready = (currentUser.likes || []).some(id => id.toString() === targetUserId.toString());
  if (!wasLikedAlready) {
    currentUser.likes.push(targetUserId);
  }
  currentUser.passes = (currentUser.passes || []).filter(id => id && id.toString() !== targetUserId.toString());
  await currentUser.save();

  // Check if target user already likes current user (mutual match)
  const isMutual = (targetUser.likes || []).some(id => id.toString() === currentUser._id.toString());
  let match = null;
  let isNewMatchCreated = false;

  if (isMutual) {
    match = await Match.findOne({
      users: { $all: [currentUser._id, targetUserId] }
    });

    if (!match) {
      isNewMatchCreated = true;
      const analysis = computeCompatibility(currentUser, targetUser);
      match = await Match.create({
        users: [currentUser._id, targetUserId],
        score: analysis.score,
        latestMessage: comment ? {
          from: currentUser._id,
          text: `⭐ Super Like: "${comment}"`,
          timestamp: new Date(),
          isRead: false
        } : undefined
      });

      // Save initial message to Message collection if comment was provided
      if (comment) {
        try {
          const Message = require('../models/Message');
          await Message.create({
            match: match._id,
            from: currentUser._id,
            to: targetUserId,
            text: comment
          });
        } catch (mErr) {}
      }

      createNotification({
        recipient: targetUserId,
        sender: currentUser._id,
        type: 'match',
        title: "⭐ It's a Cosmic Super Match!",
        body: `${currentUser.name || 'Someone'} Super Liked your profile: "${comment || 'Stars aligned!'}"`,
        data: { matchId: match._id.toString() }
      }).catch(e => console.error('[Notif error]:', e.message));

      createNotification({
        recipient: currentUser._id,
        sender: targetUserId,
        type: 'match',
        title: "⭐ It's a Cosmic Match!",
        body: `You and ${targetUser.name || 'someone'} matched via Super Like!`,
        data: { matchId: match._id.toString() }
      }).catch(e => console.error('[Notif error]:', e.message));

      const io = req.app.get('io');
      if (io) {
        io.to(targetUserId.toString()).emit('new_story', { matchId: match._id });
        io.to(currentUser._id.toString()).emit('new_story', { matchId: match._id });
      }
    }
  } else if (!wasLikedAlready) {
    // Send high-priority Super Like notification asynchronously
    createNotification({
      recipient: targetUserId,
      sender: currentUser._id,
      type: 'like',
      title: '⭐ Super Like Received!',
      body: comment ? `${currentUser.name || 'Someone'} commented on your profile: "${comment}"` : `${currentUser.name || 'Someone'} Super Liked your profile!`,
      data: { likerId: currentUser._id.toString(), isSuperLike: true, comment }
    }).catch(e => console.error('[Notif error]:', e.message));
  }

  res.json({
    success: true,
    matched: isMutual,
    isNewMatch: isNewMatchCreated,
    message: isMutual ? "It's a Cosmic Match!" : 'Super Like sent successfully!',
    match: match ? await match.populate('users', 'name photos dob bio zodiacSign location prompts') : null,
    superLikesRemaining: permissions.superLikesPerWeek === Infinity ? 'Unlimited' : Math.max(0, permissions.superLikesPerWeek - currentUser.weeklySuperLikesCount)
  });
}));

// POST Revisit passes / clear pass history
router.post('/revisit', protect, asyncHandler(async (req, res) => {
  const currentUser = await User.findById(req.user._id);
  if (!currentUser) {
    res.status(404);
    throw new Error('User not found');
  }

  // Clear passes so user can re-explore previously passed profiles
  currentUser.passes = [];
  await currentUser.save();

  res.json({
    success: true,
    message: 'Pass history reset! Re-exploring profiles.'
  });
}));

// POST Rewind last passed user
router.post('/rewind', protect, asyncHandler(async (req, res) => {
  const { getUserTierPermissions } = require('../utils/tierLimits');
  const currentUser = await User.findById(req.user._id);
  const permissions = getUserTierPermissions(currentUser);

  if (permissions.rewindsPerDay <= 0) {
    return res.status(403).json({
      limitReached: true,
      message: 'Rewind is available on Premium plans and above. Upgrade to rewind your last pass!',
      tierRequired: 'Premium'
    });
  }

  const now = new Date();
  const lastReset = currentUser.lastRewindResetDate ? new Date(currentUser.lastRewindResetDate) : new Date(0);
  const isDifferentDay = now.toDateString() !== lastReset.toDateString() || (now - lastReset) >= (24 * 60 * 60 * 1000);

  if (isDifferentDay) {
    currentUser.dailyRewindsCount = 0;
    currentUser.lastRewindResetDate = now;
  }

  if (currentUser.dailyRewindsCount >= permissions.rewindsPerDay) {
    return res.status(403).json({
      limitReached: true,
      message: `You have used your ${permissions.rewindsPerDay} daily rewinds. Upgrade to Platinum for Unlimited Rewinds!`,
      tierRequired: 'Platinum'
    });
  }

  if (!currentUser.passes || currentUser.passes.length === 0) {
    return res.status(400).json({
      success: false,
      message: 'No passed profiles to rewind'
    });
  }

  // Helper functions for rewind gender verification
  const isMan = (g) => {
    if (!g) return false;
    const s = String(g).trim().toLowerCase();
    return s === 'man' || s === 'men' || s === 'male' || s === 'trans man';
  };
  const isWoman = (g) => {
    if (!g) return false;
    const s = String(g).trim().toLowerCase();
    return s === 'woman' || s === 'women' || s === 'female' || s === 'trans woman';
  };
  const isNonBinary = (g) => {
    if (!g) return false;
    const s = String(g).trim().toLowerCase();
    return s.includes('non-binary') || s.includes('nonbinary') || s.includes('other');
  };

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

  const currentUserPrefs = parsePreferences(currentUser.interestedIn);
  let foundIndex = -1;
  let restoredUser = null;

  const likedIds = (currentUser.likes || []).map(id => id.toString());
  const blockedIds = (currentUser.blockedUsers || []).map(id => id.toString());
  const existingMatches = await Match.find({ users: currentUser._id }).select('users');
  const matchedIds = existingMatches.flatMap(m => (m.users || []).filter(u => u.toString() !== currentUser._id.toString()).map(u => u.toString()));

  // Search backwards in passes for the most recent profile matching user's active gender preferences
  // and ensure they are NOT already liked, blocked, or matched
  for (let i = currentUser.passes.length - 1; i >= 0; i--) {
    const candidateId = currentUser.passes[i];
    if (!candidateId) continue;
    const candIdStr = candidateId.toString();

    // If candidate is already liked, blocked, or matched, purge from passes and skip
    if (likedIds.includes(candIdStr) || blockedIds.includes(candIdStr) || matchedIds.includes(candIdStr)) {
      currentUser.passes.splice(i, 1);
      continue;
    }

    const candidate = await User.findById(candidateId).select('-password');
    if (!candidate) {
      currentUser.passes.splice(i, 1);
      continue;
    }

    const candGender = candidate.gender || '';
    const genderMatches = currentUserPrefs.wantsEveryone ||
      (!currentUser.interestedIn) ||
      (currentUserPrefs.wantsWomen && isWoman(candGender)) ||
      (currentUserPrefs.wantsMen && isMan(candGender)) ||
      (currentUserPrefs.wantsNonBinary && isNonBinary(candGender));

    if (genderMatches) {
      foundIndex = i;
      restoredUser = candidate;
      break;
    } else {
      // Profile from previous orientation/gender preferences - purge from passes
      currentUser.passes.splice(i, 1);
    }
  }

  if (foundIndex === -1 || !restoredUser) {
    if (currentUser.isModified('passes')) {
      await currentUser.save();
    }
    return res.status(400).json({
      success: false,
      message: 'No passed profiles matching your current preference to rewind'
    });
  }

  // Remove the restored candidate from passes array
  currentUser.passes.splice(foundIndex, 1);
  currentUser.dailyRewindsCount = (currentUser.dailyRewindsCount || 0) + 1;
  await currentUser.save();

  res.json({
    success: true,
    message: 'Profile rewound successfully!',
    restoredUser,
    rewindsRemaining: permissions.rewindsPerDay === Infinity ? 'Unlimited' : Math.max(0, permissions.rewindsPerDay - currentUser.dailyRewindsCount)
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

  res.json({ success: true, passCount: currentUser.passes.length });
}));

// POST /api/matches/unmatch - Unmatch a user, cleanup match record, messages, and notify in real-time
router.post('/unmatch', protect, asyncHandler(async (req, res) => {
  const { targetUserId, matchId, reason, comments } = req.body;
  const currentUserId = req.user._id;

  let resolvedTargetId = targetUserId;

  if (!resolvedTargetId && matchId) {
    const existingMatch = await Match.findById(matchId);
    if (existingMatch && existingMatch.users) {
      const isParticipant = existingMatch.users.some(id => id.toString() === currentUserId.toString());
      if (!isParticipant) {
        res.status(403);
        throw new Error('Unauthorized: You are not a participant in this match');
      }
      const other = existingMatch.users.find(id => id.toString() !== currentUserId.toString());
      if (other) resolvedTargetId = other.toString();
    }
  }

  if (!resolvedTargetId) {
    res.status(400);
    throw new Error('Target user ID or Match ID is required');
  }

  // 1. Delete Match record strictly requiring current user to be a participant
  const deletedMatch = await Match.findOneAndDelete({
    users: { $all: [currentUserId, resolvedTargetId] }
  });

  // 2. Update current user: Remove from likes, add to passes so they don't reappear immediately
  const [currentUser, targetUser] = await Promise.all([
    User.findById(currentUserId),
    User.findById(resolvedTargetId)
  ]);

  if (currentUser) {
    currentUser.likes = (currentUser.likes || []).filter(id => id.toString() !== resolvedTargetId.toString());
    const wasPassed = (currentUser.passes || []).some(id => id.toString() === resolvedTargetId.toString());
    if (!wasPassed) {
      currentUser.passes = currentUser.passes || [];
      currentUser.passes.push(resolvedTargetId);
    }
    await currentUser.save();
  }

  // 3. Update target user: Remove current user from their likes
  if (targetUser) {
    targetUser.likes = (targetUser.likes || []).filter(id => id.toString() !== currentUserId.toString());
    await targetUser.save();
  }

  // 4. Delete messages between these two users
  const Message = require('../models/Message');
  await Message.deleteMany({
    $or: [
      { from: currentUserId, to: resolvedTargetId },
      { from: resolvedTargetId, to: currentUserId }
    ]
  });

  // 5. If reason provided, log to safety reports and save moderation tags to target user profile
  if (reason) {
    try {
      const r = String(reason || '').toLowerCase();
      let tag = 'UNMATCHED_DISINTEREST';
      if (r.includes('spam') || r.includes('scam') || r.includes('money') || r.includes('crypto')) tag = 'SPAM_SCAM';
      else if (r.includes('fake') || r.includes('catfish') || r.includes('stolen')) tag = 'FAKE_PROFILE';
      else if (r.includes('inappropriate') || r.includes('nude') || r.includes('explicit')) tag = 'INAPPROPRIATE_CONTENT';
      else if (r.includes('harass') || r.includes('abusive') || r.includes('offensive')) tag = 'HARASSMENT_ABUSE';
      else if (r.includes('underage')) tag = 'UNDERAGE_FLAG';

      const fs = require('fs');
      const path = require('path');
      const logPath = path.join(__dirname, '../reports.log');
      const entry = `${new Date().toISOString()} | Tag: [${tag}] | UNMATCH | User: ${currentUserId} | Target: ${resolvedTargetId} | Reason: ${reason} | Comments: ${comments || 'None'}\n`;
      fs.appendFileSync(logPath, entry);

      if (targetUser) {
        targetUser.moderationTags = targetUser.moderationTags || [];
        if (!targetUser.moderationTags.includes(tag)) {
          targetUser.moderationTags.push(tag);
        }
        targetUser.moderationReports = targetUser.moderationReports || [];
        targetUser.moderationReports.push({
          reporter: currentUserId,
          actionType: 'UNMATCH',
          reason,
          tag,
          comments: comments || '',
          createdAt: new Date()
        });
        targetUser.unmatchCount = (targetUser.unmatchCount || 0) + 1;
        if (['SPAM_SCAM', 'FAKE_PROFILE', 'HARASSMENT_ABUSE'].includes(tag)) {
          targetUser.reportCount = (targetUser.reportCount || 0) + 1;
          if (targetUser.reportCount >= 3) targetUser.isFlagged = true;
        }
        await targetUser.save();
      }
    } catch (e) {}
  }

  // 6. Real-time Socket.IO notification to both users
  const io = req.app.get('io');
  if (io) {
    io.to(resolvedTargetId.toString()).emit('unmatched', {
      unmatcherId: currentUserId.toString(),
      targetUserId: resolvedTargetId.toString(),
      reason: reason || 'Unmatched'
    });
    io.to(currentUserId.toString()).emit('unmatched', {
      unmatcherId: currentUserId.toString(),
      targetUserId: resolvedTargetId.toString(),
      reason: reason || 'Unmatched'
    });
  }

  res.json({
    success: true,
    message: 'Successfully unmatched',
    targetUserId: resolvedTargetId
  });
}));

// In-memory cache for deterministic 36 Guna calculations
const kundaliCalculationCache = new Map();

// POST /api/matches/ai-kundali-sync - Compute Deterministic Ashtakoot 36 Guna Milan + LLM explanation
router.post('/ai-kundali-sync', protect, asyncHandler(async (req, res) => {
  const currentUser = await User.findById(req.user._id);
  const rawOther = req.body.otherUser || {};
  const targetId = rawOther._id || rawOther.id;

  let targetUserDoc = null;
  if (targetId) {
    try {
      targetUserDoc = await User.findById(targetId).lean();
    } catch (e) {}
  }
  const resolvedOther = targetUserDoc || rawOther;

  const user1 = {
    ...currentUser?.toObject?.() || currentUser,
    _id: currentUser?._id,
    name: currentUser?.name || 'You',
    dob: currentUser?.dob || new Date('1998-06-15'),
    birthTime: currentUser?.birthTime || '12:00 PM',
    birthCity: currentUser?.birthCity || currentUser?.location || 'New Delhi, India'
  };

  const user2 = {
    ...resolvedOther,
    _id: resolvedOther._id || resolvedOther.id || null,
    name: resolvedOther?.name || 'Match',
    dob: resolvedOther?.dob || new Date('1998-08-20'),
    birthTime: resolvedOther?.birthTime || '12:00 PM',
    birthCity: resolvedOther?.birthCity || resolvedOther?.location || 'New Delhi, India'
  };

  const dob1 = typeof user1.dob === 'string' ? user1.dob.substring(0, 10) : new Date(user1.dob).toISOString().substring(0, 10);
  const dob2 = typeof user2.dob === 'string' ? user2.dob.substring(0, 10) : new Date(user2.dob).toISOString().substring(0, 10);
  
  const id1 = String(user1._id || 'me');
  const id2 = String(user2._id || user2.name || 'target');
  const pairKey = [id1, id2].sort().join('__');
  const birthHash = `${dob1}_${user1.birthTime}_${user1.birthCity}__${dob2}_${user2.birthTime}_${user2.birthCity}`.toLowerCase().replace(/[^a-z0-9_]/g, '');

  const forceRecalculate = req.body.forceRecalculate === true;

  // 1. Check MongoDB persistent storage for exact match with these birth details (unless force recalculating)
  if (!forceRecalculate) {
    try {
      const existingMatch = await KundaliMatch.findOne({ pairKey, birthHash });
      if (existingMatch) {
        return res.json({
          success: true,
          score: existingMatch.score,
          gunasMatched: existingMatch.gunasMatched,
          maxGunas: existingMatch.maxGunas || 36,
          recommendation: existingMatch.recommendation,
          breakdown: existingMatch.breakdown,
          astroNote: existingMatch.astroNote,
          badges: existingMatch.badges,
          whyText: existingMatch.whyText,
          cached: true,
          fromDb: true
        });
      }
    } catch (dbErr) {
      console.warn('[matches.js] DB cache lookup warning:', dbErr.message);
    }
  }

  // 2. Perform deep Kundali Milan via GPT
  const result = await getAiKundaliMatch(user1, user2, { useLlm: true });

  // 3. Persist to MongoDB for instant future renders
  try {
    await KundaliMatch.findOneAndUpdate(
      { pairKey, birthHash },
      {
        pairKey,
        birthHash,
        user1: currentUser?._id,
        user2: rawOther._id || rawOther.id || null,
        score: result.score,
        gunasMatched: result.gunasMatched,
        maxGunas: result.maxGunas || 36,
        recommendation: result.recommendation,
        breakdown: result.breakdown,
        astroNote: result.astroNote,
        badges: result.badges,
        whyText: result.whyText,
        calculatedBy: 'GPT',
        updatedAt: new Date()
      },
      { upsert: true, new: true }
    );
  } catch (saveErr) {
    console.warn('[matches.js] DB save warning:', saveErr.message);
  }

  res.json({ success: true, ...result, cached: false });
}));

module.exports = router;
