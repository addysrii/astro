const express = require('express');
const router = express.Router();
const asyncHandler = require('express-async-handler');
const Match = require('../models/Match');
const User = require('../models/User');
const KundaliMatch = require('../models/KundaliMatch');
const { protect } = require('../middleware/auth');
const { aiReportRateLimiter } = require('../middleware/rateLimiter');
const { getZodiacCompatibility, ELEMENTS } = require('../utils/astrology');
const { calculateKundaliMatch } = require('../utils/kundali');
const { calculateAshtakootMatch } = require('../services/ashtakootMilan');
const { calculateNumerologyMatch } = require('../utils/numerology');
const { getAiKundaliMatch } = require('../utils/aiAstrology');
const { createNotification } = require('../utils/notifications');
const { computeUserDistanceKm } = require('../services/locationService');

function formatMatchedUser(userDoc) {
  if (!userDoc) return null;
  const u = userDoc.toObject ? userDoc.toObject() : userDoc;
  return {
    _id: u._id,
    name: u.name,
    photo: u.photo,
    photos: u.photos || [],
    bio: u.bio,
    dob: u.dob,
    zodiacSign: u.zodiacSign,
    moonSign: u.moonSign,
    location: u.location,
    gender: u.gender,
    isVerified: !!u.isVerified,
    prompts: u.prompts || [],
    interests: u.interests || []
  };
}

function formatSafeMatch(matchDoc) {
  if (!matchDoc) return null;
  const m = matchDoc.toObject ? matchDoc.toObject() : matchDoc;
  return {
    _id: m._id,
    users: m.users,
    createdAt: m.createdAt,
    lastInteraction: m.lastInteraction
  };
}

function formatRecommendationUser(candidate) {
  if (!candidate) return null;
  const safe = { ...candidate };
  delete safe.latitude;
  delete safe.longitude;
  delete safe.likes;
  delete safe.passes;
  delete safe.blockedUsers;
  delete safe.isIncognito;
  delete safe.pushToken;
  delete safe.moderationReports;
  delete safe.moderationTags;
  delete safe.email;
  delete safe.phone;
  delete safe.password;
  delete safe.refreshToken;
  delete safe.birthTime;
  return safe;
}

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

// In-memory LRU Compatibility Cache to avoid repeated expensive Vedic synastry calculations
const compatibilityCache = new Map();
const MAX_COMPATIBILITY_CACHE = 50000;

function computeCompatibility(user, candidate, options = {}) {
  const uId = user?._id ? String(user._id) : null;
  const cId = candidate?._id ? String(candidate._id) : null;
  const cacheKey = (uId && cId) ? `${uId}_${cId}` : null;
  if (cacheKey && compatibilityCache.has(cacheKey)) {
    return compatibilityCache.get(cacheKey);
  }

  const result = _computeCompatibilityRaw(user, candidate, options);
  if (cacheKey) {
    if (compatibilityCache.size >= MAX_COMPATIBILITY_CACHE) {
      const iter = compatibilityCache.keys();
      for (let i = 0; i < 10000; i++) {
        const next = iter.next();
        if (next.done) break;
        compatibilityCache.delete(next.value);
      }
    }
    compatibilityCache.set(cacheKey, result);
  }
  return result;
}

// In-memory Short TTL Recommendation Feed Cache
const feedCache = new Map();
const FEED_CACHE_TTL_MS = 30000;

function getFeedCacheKey(userId, query) {
  return `${userId}_${JSON.stringify(query || {})}`;
}

function removeTargetFromFeedCache(userId, targetUserId) {
  if (!userId) return;
  const uIdStr = userId.toString();
  const tIdStr = targetUserId ? targetUserId.toString() : null;
  for (const [key, entry] of feedCache.entries()) {
    if (key.startsWith(uIdStr)) {
      if (tIdStr && entry.data && Array.isArray(entry.data)) {
        entry.data = entry.data.filter(item => item?.user?._id?.toString() !== tIdStr);
        if (entry.data.length === 0) {
          feedCache.delete(key);
        }
      } else {
        feedCache.delete(key);
      }
    }
  }
}

// Advanced Multi-Factor Compatibility Scoring Engine
// Incorporates:
// 1. Classical Vedic Ashtakoot 36 Guna Milan (Moon Signs / Nakshatras) (35%)
// 2. Vedic Numerology (Mulank, Bhagyank, Namank) Planetary Friendships (20%)
// 3. Relationship Intent & Core Life Goals Alignment (20%)
// 4. Western Solar / Elemental Complementarity (Agni, Prithvi, Vayu, Jala) (15%)
// 5. Lifestyle, Habits & Shared Passions Synergy (10%)
function _computeCompatibilityRaw(user, candidate, options = {}) {
  // 1. Authentic Vedic Astrological Compatibility (Ashtakoot 36 Gunas Milan on Moon Signs)
  const chart1 = user?.vedicChart || {
    chandraRashi: user?.moonSign || user?.vedicChart?.chandraRashi || user?.zodiacSign,
    primaryZodiacSign: user?.zodiacSign,
    dob: user?.dob
  };
  const chart2 = candidate?.vedicChart || {
    chandraRashi: candidate?.moonSign || candidate?.vedicChart?.chandraRashi || candidate?.zodiacSign,
    primaryZodiacSign: candidate?.zodiacSign,
    dob: candidate?.dob
  };

  let ashtakoot = null;
  try {
    ashtakoot = calculateAshtakootMatch(chart1, chart2);
  } catch (err) {
    // Graceful fallback to basic Kundali calculation if chart data malformed
  }

  const z1 = resolveUserZodiac(user);
  const z2 = resolveUserZodiac(candidate);
  const fallbackKundali = calculateKundaliMatch(z1, z2);

  const gunasMatched = (ashtakoot && typeof ashtakoot.gunasMatched === 'number')
    ? ashtakoot.gunasMatched
    : (fallbackKundali.gunasMatched || 26);
  const kundaliRecommendation = ashtakoot?.recommendation || fallbackKundali.recommendation || 'Uttam Guna Match';
  const kundaliPercentage = Math.round((gunasMatched / 36) * 100);

  // Western Solar & Elemental Synergy
  const astroScore = getZodiacCompatibility(z1, z2);
  const e1 = ELEMENTS[z1] || 'Fire';
  const e2 = ELEMENTS[z2] || 'Air';

  // 2. Vedic Numerology (Mulank, Bhagyank, Namank) Planetary Friendships
  const numerology = calculateNumerologyMatch(user?.dob, candidate?.dob, user?.name, candidate?.name);

  // 3. Relationship Intent & Core Life Goals Alignment
  const normalizeIntent = (intentStr) => {
    if (!intentStr) return 'unspecified';
    const s = String(intentStr).toLowerCase().trim();
    if (s.includes('marriage') || s.includes('long-term') || s.includes('long term') || s.includes('life partner')) return 'long_term';
    if (s.includes('open') || s.includes('exploring') || s.includes('dating')) return 'open_minded';
    if (s.includes('short') || s.includes('casual') || s.includes('hookup')) return 'casual';
    if (s.includes('friend')) return 'friendship';
    return 'open_minded';
  };

  const intent1 = normalizeIntent(user?.relationshipIntent || user?.relationshipGoals || user?.lookingFor);
  const intent2 = normalizeIntent(candidate?.relationshipIntent || candidate?.relationshipGoals || candidate?.lookingFor);

  let intentScore = 75; // Neutral baseline
  let intentMatched = false;
  if (intent1 !== 'unspecified' && intent2 !== 'unspecified') {
    if (intent1 === intent2) {
      intentMatched = true;
      intentScore = intent1 === 'long_term' ? 98 : 92;
    } else if ((intent1 === 'long_term' && intent2 === 'open_minded') || (intent1 === 'open_minded' && intent2 === 'long_term')) {
      intentScore = 86;
    } else if ((intent1 === 'casual' && intent2 === 'open_minded') || (intent1 === 'open_minded' && intent2 === 'casual')) {
      intentScore = 84;
    } else if ((intent1 === 'long_term' && intent2 === 'casual') || (intent1 === 'casual' && intent2 === 'long_term')) {
      intentScore = 42; // Strong intent clash
    }
  }

  // 4. Lifestyle, Habits & Shared Passions
  let sharedInterests = [];
  let interestScore = 65;
  if (user?.interests && candidate?.interests && user.interests.length > 0 && candidate.interests.length > 0) {
    const candLower = candidate.interests.map(i => String(i).toLowerCase().trim());
    sharedInterests = user.interests.filter(i => candLower.includes(String(i).toLowerCase().trim()));
    const totalUnique = new Set([...user.interests, ...candidate.interests]).size;
    const jaccard = totalUnique > 0 ? (sharedInterests.length / totalUnique) : 0;
    interestScore = Math.min(98, Math.round(60 + (jaccard * 40) + (sharedInterests.length * 5)));
  }

  // Habits (Smoking, Drinking, Workout, Languages)
  let habitScore = 75;
  let habitBonuses = 0;
  const s1 = String(user?.smoke || '').toLowerCase();
  const s2 = String(candidate?.smoke || '').toLowerCase();
  if ((s1.includes('no') || s1.includes('never')) && (s2.includes('no') || s2.includes('never'))) {
    habitBonuses += 6;
  } else if ((s1.includes('no') && s2.includes('yes')) || (s1.includes('yes') && s2.includes('no'))) {
    habitBonuses -= 8;
  }
  const w1 = String(user?.workout || '').toLowerCase();
  const w2 = String(candidate?.workout || '').toLowerCase();
  if ((w1.includes('active') || w1.includes('daily') || w1.includes('often')) &&
      (w2.includes('active') || w2.includes('daily') || w2.includes('often'))) {
    habitBonuses += 8;
  }
  if (Array.isArray(user?.languages) && Array.isArray(candidate?.languages) && user.languages.length > 0 && candidate.languages.length > 0) {
    const cLangs = candidate.languages.map(l => String(l).toLowerCase().trim());
    const commonLang = user.languages.some(l => cLangs.includes(String(l).toLowerCase().trim()));
    if (commonLang) habitBonuses += 6;
  }
  habitScore = Math.max(40, Math.min(98, habitScore + habitBonuses));
  const lifestyleScore = Math.round((interestScore * 0.6) + (habitScore * 0.4));

  // 5. Composite Final Score Calculation
  // Vedic Kundali (35%), Numerology (20%), Intent (20%), Western Astro (15%), Lifestyle (10%)
  const totalScore = Math.min(99, Math.max(68, Math.round(
    (kundaliPercentage * 0.35) +
    (numerology.score * 0.20) +
    (intentScore * 0.20) +
    (astroScore * 0.15) +
    (lifestyleScore * 0.10)
  )));

  // Dynamic Badges
  const badges = [];
  if (gunasMatched >= 28) {
    badges.push(`✨ Shrestha ${gunasMatched}/36 Guna Bond`);
  } else if (gunasMatched >= 24) {
    badges.push(`✦ Uttam Kundali Sync (${gunasMatched}/36)`);
  } else {
    badges.push(`🪐 Ashtakoot ${gunasMatched}/36 Gunas`);
  }

  if (intentMatched && intent1 === 'long_term') {
    badges.push('💍 Aligned Intent: Long-Term');
  } else if (intentMatched) {
    badges.push('💫 Synced Life Vision');
  }

  if (numerology.mulank1 === numerology.mulank2 || ([1, 9, 3, 5, 6].includes(numerology.mulank1) && [1, 9, 3, 5, 6].includes(numerology.mulank2))) {
    badges.push(`🪐 Mulank ${numerology.mulank1} & ${numerology.mulank2} Harmony`);
  } else {
    badges.push(`♾️ Life Path ${numerology.bhagyank1} & ${numerology.bhagyank2}`);
  }

  if (sharedInterests.length >= 2) {
    badges.push(`🎨 ${sharedInterests.length} Shared Passions`);
  } else if ((e1 === 'Fire' && e2 === 'Air') || (e1 === 'Air' && e2 === 'Fire') || (e1 === 'Earth' && e2 === 'Water') || (e1 === 'Water' && e2 === 'Earth')) {
    badges.push(`✨ ${e1} & ${e2} Harmony`);
  }

  // Construct Personalized Cosmic Explanation
  let astroNote = `${totalScore}% Cosmic Resonance: ${gunasMatched}/36 Ashtakoot Gunas (${kundaliRecommendation}). `;
  if (intentMatched && intent1 === 'long_term') {
    astroNote += `Both aligned in seeking a long-term partnership. `;
  }
  if (sharedInterests.length > 0) {
    const listStr = sharedInterests.slice(0, 3).join(', ');
    astroNote += `Shared passions in ${listStr}. `;
  }
  astroNote += `Life Path ${numerology.bhagyank1} & ${numerology.bhagyank2} creates a deep celestial connection between ${user?.name ? user.name.split(' ')[0] : 'you'} and ${candidate?.name ? candidate.name.split(' ')[0] : 'them'}.`;

  return {
    score: totalScore,
    gunasMatched,
    maxGunas: 36,
    badges: badges.slice(0, 3),
    whyText: astroNote,
    astroNote,
    breakdown: {
      kundaliGunas: gunasMatched,
      kundaliPercentage,
      numerologyScore: numerology.score,
      mulank1: numerology.mulank1,
      mulank2: numerology.mulank2,
      bhagyank1: numerology.bhagyank1,
      bhagyank2: numerology.bhagyank2,
      astrologyScore: astroScore,
      intentScore,
      lifestyleScore,
      sharedInterestsCount: sharedInterests.length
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

// GET candidate matches (recommendations)
router.get('/recommendations', protect, asyncHandler(async (req, res) => {
  const cacheKey = getFeedCacheKey(req.user._id, req.query);
  const cachedFeed = feedCache.get(cacheKey);
  if (cachedFeed && (Date.now() - cachedFeed.timestamp < FEED_CACHE_TTL_MS)) {
    return res.json(cachedFeed.data);
  }

  // Parallelize initial MongoDB lookups to minimize round-trip Atlas network latency
  const [currentUser, blockedMe, existingMatches] = await Promise.all([
    User.findById(req.user._id)
      .select('gender interestedIn sexualOrientation likes passes blockedUsers isPaused latitude longitude location birthCity zodiacSign moonSign dob name relationshipIntent relationshipGoals lookingFor interests smoke drink workout languages vedicChart mulank bhagyank tier planSelected isPremium subscriptionExpiresAt filterPassExpiresAt')
      .lean(),
    User.find({ blockedUsers: req.user._id }).select('_id').lean(),
    Match.find({ users: req.user._id }).select('users').lean()
  ]);

  if (!currentUser) {
    res.status(401);
    throw new Error('User not found');
  }

  // If user account is paused, pause new discovery flow
  if (currentUser.isPaused) {
    return res.json([]);
  }

  const { minScore, elements, minAge, maxAge, interests, maxDistance, heightMin, heightMax, mulank, sign, zodiacSign, minGunas } = req.query;

  const blockedMeIds = blockedMe.map(u => u._id);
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

  const requestedLimit = parseInt(req.query.limit, 10);
  const deckBatchLimit = (!isNaN(requestedLimit) && requestedLimit > 0) ? Math.min(requestedLimit, 100) : 40;

  let candidates = await User.find(query)
    .select('name dob birthTime birthCity gender photos photo bio zodiacSign moonSign mulank bhagyank location height sexualOrientation interestedIn relationshipIntent relationshipGoals lookingFor profession education smoke drink workout diet languages interests prompts isVerified score vedicChart latitude longitude isIncognito likes tier planSelected boostUntil solarRadiance isPremium maritalStatus showMaritalStatusOnProfile kids')
    .limit(deckBatchLimit * 2)
    .lean();

  // Filter candidates for MUTUAL SEXUAL ORIENTATION & GENDER PREFERENCE ALIGNMENT:
  candidates = candidates.filter(candidate => {
    if (!candidate.gender) return false;

    // Incognito privacy filter: if candidate enabled Incognito, currentUser can only see them if candidate already liked currentUser
    if (candidate.isIncognito) {
      const candLikes = (candidate.likes || []).map(id => id.toString());
      if (!candLikes.includes(currentUser._id.toString())) {
        return false;
      }
    }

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

    const distanceKm = computeUserDistanceKm(currentUser, candidate);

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

  // Filter by Free Lifestyle Filters: Interest, Distance
  if (interests) {
    const requiredInterests = interests.split(',').map(i => i.trim().toLowerCase());
    suggestions = suggestions.filter(s => {
      const candidateInterests = (s.user.interests || []).map(i => i.toLowerCase());
      return requiredInterests.some(reqInt => candidateInterests.includes(reqInt));
    });
  }

  if (maxDistance) {
    const maxDistVal = parseFloat(maxDistance);
    if (!isNaN(maxDistVal) && maxDistVal < 500) {
      suggestions = suggestions.filter(s => s.distanceKm !== null && s.distanceKm !== undefined && s.distanceKm <= maxDistVal);
    }
  }

  // Filter by VIP / Advanced Filters (Requires Subscription or Filter Pass):
  // 1. Stature & Stance (Height)
  // 2. Mulank (Numerology)
  // 3. Chandra Rashi (Vedic Moon Sign)
  // 4. Min 36 Guna Ashtakoot Score
  const { canUseAdvancedFilters } = require('../utils/tierLimits');
  const userHasAdvancedFilters = canUseAdvancedFilters(currentUser, { allowMissingExpiry: true });

  if (userHasAdvancedFilters) {
    if (heightMin || heightMax) {
      const parseHeightCm = (hStr) => {
        if (!hStr) return null;
        const str = String(hStr).trim();
        if (!str) return null;
        const cmMatch = str.match(/(\d{3})\s*cm/i);
        if (cmMatch) return parseInt(cmMatch[1], 10);
        const ftInMatch = str.match(/(\d)\s*(?:'|ft|feet|\.)\s*(\d{1,2})?/i);
        if (ftInMatch) {
          const ft = parseInt(ftInMatch[1], 10);
          const inches = ftInMatch[2] ? parseInt(ftInMatch[2], 10) : 0;
          return Math.round(ft * 30.48 + inches * 2.54);
        }
        const num = parseInt(str.replace(/[^0-9]/g, ''), 10);
        if (isNaN(num)) return null;
        if (num < 10) {
          return Math.round(num * 30.48);
        }
        return num;
      };
      const minH = heightMin ? parseInt(heightMin, 10) : 0;
      const maxH = heightMax ? parseInt(heightMax, 10) : 250;
      suggestions = suggestions.filter(s => {
        const candidateH = parseHeightCm(s.user.height);
        return candidateH !== null && candidateH >= minH && candidateH <= maxH;
      });
    }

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
      const { calculateVedicBirthChart } = require('../services/vedicAstrology');
      const RASHI_ALIASES = [
        ['aries', 'mesha'],
        ['taurus', 'vrishabha', 'vrish'],
        ['gemini', 'mithuna', 'mithun'],
        ['cancer', 'karka', 'karkata', 'kark'],
        ['leo', 'simha', 'singh'],
        ['virgo', 'kanya'],
        ['libra', 'tula'],
        ['scorpio', 'vrishchika', 'vrischika', 'vrishchik'],
        ['sagittarius', 'dhanu', 'dhanus'],
        ['capricorn', 'makara', 'makar'],
        ['aquarius', 'kumbha', 'kumbh'],
        ['pisces', 'meena', 'meen']
      ];
      const toRashiIndex = (raw) => {
        const str = String(raw || '').trim().toLowerCase();
        if (!str) return -1;
        return RASHI_ALIASES.findIndex(aliases => aliases.some(a => str.includes(a)));
      };

      const targetIndices = signFilter
        .split(',')
        .map(s => toRashiIndex(s))
        .filter(idx => idx >= 0);

      if (targetIndices.length > 0) {
        suggestions = suggestions.filter(s => {
          // Match strictly by Vedic Moon Sign (Chandra Rashi), matching the Discover card's ☽ badge
          let rawMoon = s.user.moonSign || s.user.vedicChart?.chandraRashi || '';
          if (!rawMoon && s.user.dob) {
            try {
              const chart = calculateVedicBirthChart({
                dob: s.user.dob,
                birthTime: s.user.birthTime || '12:00',
                birthCity: s.user.birthCity || s.user.location || 'New Delhi, India'
              });
              rawMoon = chart?.chandraRashi || '';
            } catch (_) {}
          }
          const candMoonIdx = toRashiIndex(rawMoon);
          return candMoonIdx >= 0 && targetIndices.includes(candMoonIdx);
        });
      }
    }

    if (minGunas) {
      const targetGunas = parseFloat(minGunas);
      if (!isNaN(targetGunas)) {
        suggestions = suggestions.filter(s => (s.gunasMatched || 0) >= targetGunas);
      }
    }
  }

  // Multi-tier intelligent discovery deck ranking:
  // 1. Composite Compatibility Score (68-99)
  // 2. High Ashtakoot Gunas boost (>= 28 gunas: +4, >= 24 gunas: +2)
  // 3. Proximity orbit bonus (<= 15 km: +3, <= 35 km: +2, <= 60 km: +1)
  // 4. Intent synergy bonus (+3 for matching long_term)
  // 5. Profile quality & verification bonus (+2 for verified, +1 for 3+ photos, +1 for 2+ prompts)
  suggestions.sort((a, b) => {
    const getDiscoveryRank = (item) => {
      let rank = item.score || 70;
      if (item.gunasMatched >= 28) rank += 4;
      else if (item.gunasMatched >= 24) rank += 2;

      if (item.distanceKm !== null && item.distanceKm !== undefined) {
        if (item.distanceKm <= 15) rank += 3;
        else if (item.distanceKm <= 35) rank += 2;
        else if (item.distanceKm <= 60) rank += 1;
      }

      if (item.user?.isVerified) rank += 2;
      if (item.user?.photos && item.user.photos.length >= 3) rank += 1;
      if (item.user?.prompts && item.user.prompts.length >= 2) rank += 1;

      // Tier stack elevation boosts:
      // Black VIP Tier: +15 rank (Permanent maximum visibility boost)
      // Platinum Weekly Boost or Active Boost: +10 rank (10x discovery reach)
      // Elite Priority Delivery: +3 rank (Priority delivery in discovery stack)
      const candTier = String(item.user?.tier || item.user?.planSelected || '').toLowerCase();
      const isCandBoosted = item.user?.boostUntil && new Date(item.user.boostUntil) > new Date();
      if (candTier.includes('black')) {
        rank += 15;
      } else if (isCandBoosted || candTier.includes('platinum')) {
        rank += 10;
      } else if (candTier.includes('elite')) {
        rank += 3;
      }

      // Solar Radiance Boost from Gifts Received:
      const candRadiancePts = item.user?.solarRadiance?.points || 0;
      const isRadianceActive = item.user?.solarRadiance?.boostExpiresAt && new Date(item.user.solarRadiance.boostExpiresAt) > new Date();
      if (candRadiancePts > 0 && isRadianceActive) {
        rank += Math.min(15, Math.floor(Math.log10(1 + candRadiancePts) * 5) + 3);
      }

      return rank;
    };

    return getDiscoveryRank(b) - getDiscoveryRank(a);
  });
  
  const responseData = suggestions.slice(0, deckBatchLimit).map(item => ({
    ...item,
    user: formatRecommendationUser(item.user)
  }));
  if (feedCache.size > 5000) {
    const now = Date.now();
    for (const [k, v] of feedCache.entries()) {
      if (now - v.timestamp > FEED_CACHE_TTL_MS) feedCache.delete(k);
    }
  }
  feedCache.set(cacheKey, { timestamp: Date.now(), data: responseData });
  res.json(responseData);
}));

/**
 * Deterministically obfuscate coordinates to protect exact home/residential coordinates (Section 8: Privacy & Safety)
 * Adds an approximate 350m - 750m displacement so exact location is never exposed on the map.
 */
function getObfuscatedCoordinates(lat, lon, id) {
  if (typeof lat !== 'number' || typeof lon !== 'number' || isNaN(lat) || isNaN(lon)) return null;
  const hash = String(id).split('').reduce((acc, c) => ((acc << 5) - acc) + c.charCodeAt(0), 0);
  const angle = (Math.abs(hash) % 360) * (Math.PI / 180);
  const offsetMeters = 350 + (Math.abs(hash >> 3) % 400);
  const earthRadius = 6371000;
  const dLat = (offsetMeters * Math.cos(angle)) / earthRadius * (180 / Math.PI);
  const dLon = (offsetMeters * Math.sin(angle)) / (earthRadius * Math.cos((lat * Math.PI) / 180)) * (180 / Math.PI);
  return {
    latitude: Number((lat + dLat).toFixed(5)),
    longitude: Number((lon + dLon).toFixed(5)),
  };
}

// GET /api/matches/explore - Aura Explore location-based map discovery endpoint
router.get('/explore', protect, asyncHandler(async (req, res) => {
  const [currentUser, blockedMe, existingMatches] = await Promise.all([
    User.findById(req.user._id)
      .select('gender interestedIn sexualOrientation likes passes blockedUsers isPaused latitude longitude location birthCity zodiacSign moonSign dob name tier planSelected isPremium vedicChart mulank bhagyank')
      .lean(),
    User.find({ blockedUsers: req.user._id }).select('_id').lean(),
    Match.find({ users: req.user._id }).select('users').lean(),
  ]);

  if (!currentUser) {
    res.status(401);
    throw new Error('User not found');
  }

  if (currentUser.isPaused) {
    return res.json({ success: true, count: 0, profiles: [], message: 'Your profile is currently paused.' });
  }

  const { resolveLocation } = require('../services/locationService');

  // Resolve Map Viewport Center
  let centerLat = parseFloat(req.query.lat);
  let centerLng = parseFloat(req.query.lng);

  if (isNaN(centerLat) || isNaN(centerLng)) {
    if (typeof currentUser.latitude === 'number' && typeof currentUser.longitude === 'number') {
      centerLat = currentUser.latitude;
      centerLng = currentUser.longitude;
    } else {
      const locResolved = await resolveLocation(currentUser.location || currentUser.birthCity || 'New Delhi');
      centerLat = locResolved.lat || 28.6139;
      centerLng = locResolved.lon || 77.2090;
    }
  }

  const radiusKm = Math.min(Math.max(parseFloat(req.query.radiusKm) || 50, 5), 200);
  const minAge = parseInt(req.query.minAge, 10) || 18;
  const maxAge = parseInt(req.query.maxAge, 10) || 75;
  const filterGender = req.query.gender; // 'women', 'men', 'everyone'
  const verifiedOnly = req.query.isVerified === 'true';
  const minGunasVal = parseFloat(req.query.minGunas) || 0;
  const zodiacFilter = req.query.zodiacSign;
  const limit = Math.min(parseInt(req.query.limit, 10) || 60, 100);

  const blockedMeIds = blockedMe.map((u) => u._id);
  const matchedUserIds = existingMatches.flatMap((m) =>
    (m.users || []).filter((u) => u.toString() !== currentUser._id.toString())
  );

  const excludeIds = [
    currentUser._id,
    ...(currentUser.blockedUsers || []),
    ...blockedMeIds,
    ...matchedUserIds,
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
    const items = (Array.isArray(val) ? val : String(val).split(',')).map((s) => s.trim().toLowerCase());
    if (items.some((i) => i === 'everyone' || i === 'open' || i === 'all')) {
      return { wantsWomen: true, wantsMen: true, wantsNonBinary: true, wantsEveryone: true };
    }
    const wantsWomen = items.some((i) => i === 'women' || i === 'woman' || i === 'female');
    const wantsMen = items.some((i) => i === 'men' || i === 'man' || i === 'male');
    const wantsNonBinary = items.some((i) => i.includes('non-binary') || i.includes('nonbinary') || i.includes('other'));
    return { wantsWomen, wantsMen, wantsNonBinary, wantsEveryone: false };
  };

  const currentUserGender = currentUser.gender || '';
  const currentUserOrientations = (
    Array.isArray(currentUser.sexualOrientation)
      ? currentUser.sexualOrientation
      : [currentUser.sexualOrientation || 'Straight']
  ).map((o) => String(o).toLowerCase());
  const currentUserPrefs = parsePreferences(filterGender || currentUser.interestedIn);

  let targetGenderRegexes = [];
  if (!currentUserPrefs.wantsEveryone) {
    if (currentUserPrefs.wantsWomen) targetGenderRegexes.push(/^(woman|women|female|trans woman)$/i);
    if (currentUserPrefs.wantsMen) targetGenderRegexes.push(/^(man|men|male|trans man)$/i);
    if (currentUserPrefs.wantsNonBinary) targetGenderRegexes.push(/^(non-binary|nonbinary|other|non-binary people)$/i);
  }

  const query = {
    _id: { $nin: excludeIds },
    gender: { $exists: true, $ne: null, $nin: ['', 'undefined'] },
    isPaused: { $ne: true },
  };
  if (targetGenderRegexes.length > 0) {
    query.gender = { $in: targetGenderRegexes };
  }
  if (verifiedOnly) {
    query.isVerified = true;
  }

  // Fetch candidates from DB
  let candidates = await User.find(query)
    .select(
      'name dob gender photos photo bio zodiacSign moonSign mulank bhagyank location height ' +
      'sexualOrientation interestedIn relationshipIntent relationshipGoals lookingFor profession ' +
      'education languages interests prompts isVerified score vedicChart latitude longitude isIncognito ' +
      'likes tier planSelected'
    )
    .limit(limit * 3)
    .lean();

  const getAge = (dobString) => {
    if (!dobString) return 25;
    const today = new Date();
    const birthDate = new Date(dobString);
    let age = today.getFullYear() - birthDate.getFullYear();
    const m = today.getMonth() - birthDate.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) age--;
    return age;
  };

  // Filter candidates for mutual orientation & incognito rules
  candidates = candidates.filter((candidate) => {
    if (!candidate.gender) return false;
    const candAge = getAge(candidate.dob);
    if (candAge < minAge || candAge > maxAge) return false;

    if (candidate.isIncognito) {
      const candLikes = (candidate.likes || []).map((id) => id.toString());
      if (!candLikes.includes(currentUser._id.toString())) return false;
    }

    const candGender = candidate.gender;
    const candOrientations = (
      Array.isArray(candidate.sexualOrientation)
        ? candidate.sexualOrientation
        : [candidate.sexualOrientation || 'Straight']
    ).map((o) => String(o).toLowerCase());
    const candPrefs = parsePreferences(candidate.interestedIn);

    if (!candPrefs.wantsEveryone) {
      if (isMan(currentUserGender) && !candPrefs.wantsMen) return false;
      if (isWoman(currentUserGender) && !candPrefs.wantsWomen) return false;
      if (isNonBinary(currentUserGender) && !candPrefs.wantsNonBinary) return false;
    }

    if (isMan(currentUserGender)) {
      if (isWoman(candGender) && candOrientations.some((o) => o.includes('lesbian'))) return false;
      if (isMan(candGender) && !candOrientations.some((o) => o.includes('gay') || o.includes('bisexual') || o.includes('pansexual')) && !candPrefs.wantsMen) return false;
    } else if (isWoman(currentUserGender)) {
      if (isMan(candGender) && candOrientations.some((o) => o.includes('gay'))) return false;
      if (isWoman(candGender) && !candOrientations.some((o) => o.includes('lesbian') || o.includes('bisexual') || o.includes('pansexual')) && !candPrefs.wantsWomen) return false;
    }

    return true;
  });

  const exploreProfiles = [];

  for (const candidate of candidates) {
    let candLat = candidate.latitude;
    let candLng = candidate.longitude;

    // If candidate has no lat/lng, generate realistic city-based dispersion
    if (typeof candLat !== 'number' || typeof candLng !== 'number' || isNaN(candLat) || isNaN(candLng)) {
      const candCityStr = candidate.location || candidate.birthCity || '';
      const resolved = await resolveLocation(candCityStr || 'New Delhi');
      if (resolved && resolved.lat && resolved.lon) {
        // Disperse organically across the city neighborhood
        const seed = parseInt(String(candidate._id).substring(18, 24), 16) || 42;
        const radiusSpreadMeters = 1000 + (seed % 10000); // 1 to 11 km
        const angle = (seed % 360) * (Math.PI / 180);
        const earthR = 6371000;
        candLat = resolved.lat + (radiusSpreadMeters * Math.cos(angle)) / earthR * (180 / Math.PI);
        candLng = resolved.lon + (radiusSpreadMeters * Math.sin(angle)) / (earthR * Math.cos((resolved.lat * Math.PI) / 180)) * (180 / Math.PI);
      } else {
        candLat = centerLat;
        candLng = centerLng;
      }
    }

    const dist = getDistanceKm(centerLat, centerLng, candLat, candLng);
    if (dist !== null && dist > radiusKm) continue;

    const obfuscated = getObfuscatedCoordinates(candLat, candLng, candidate._id);
    if (!obfuscated) continue;

    const comp = computeCompatibility(currentUser, candidate);
    if (minGunasVal > 0 && (comp.gunaPoints || 0) < minGunasVal) continue;

    if (zodiacFilter) {
      const zArr = zodiacFilter.split(',').map((z) => z.trim().toLowerCase());
      const candSign = (candidate.zodiacSign || '').toLowerCase();
      if (!zArr.some((z) => candSign.includes(z) || z.includes(candSign))) continue;
    }

    const photos = Array.isArray(candidate.photos) && candidate.photos.length > 0 ? candidate.photos : (candidate.photo ? [candidate.photo] : []);

    exploreProfiles.push({
      _id: candidate._id,
      name: candidate.name || 'Member',
      age: getAge(candidate.dob),
      gender: candidate.gender,
      photos,
      photo: photos[0] || null,
      bio: candidate.bio || '',
      prompts: candidate.prompts || [],
      isVerified: Boolean(candidate.isVerified),
      location: candidate.location || 'Nearby',
      distanceKm: dist !== null ? Math.max(dist, 1) : 2,
      coordinates: obfuscated,
      zodiacSign: candidate.zodiacSign || 'Aura',
      moonSign: candidate.moonSign || candidate.vedicChart?.chandraRashi || '',
      profession: candidate.profession || '',
      relationshipIntent: candidate.relationshipIntent || '',
      compatibility: {
        score: comp.score || 80,
        gunaPoints: comp.gunaPoints || 24,
        whyText: comp.whyText || 'Harmonious elemental alignment',
      },
    });

    if (exploreProfiles.length >= limit) break;
  }

  // Sort by highest compatibility score first, then closest distance
  exploreProfiles.sort((a, b) => {
    if (b.compatibility.score !== a.compatibility.score) {
      return b.compatibility.score - a.compatibility.score;
    }
    return a.distanceKm - b.distanceKm;
  });

  res.json({
    success: true,
    center: { latitude: centerLat, longitude: centerLng },
    radiusKm,
    count: exploreProfiles.length,
    profiles: exploreProfiles,
  });
}));

// POST like target user
router.post('/like', protect, asyncHandler(async (req, res) => {
  const { targetUserId } = req.body;
  if (!targetUserId) {
    res.status(400);
    throw new Error('Target user ID is required');
  }
  removeTargetFromFeedCache(req.user._id, targetUserId);

  const { getUserTierPermissions } = require('../utils/tierLimits');
  const [currentUser, targetUser, existingMatch] = await Promise.all([
    User.findById(req.user._id).select('isPaused tier planSelected isPremium dailyLikesCount lastLikeResetDate likes name zodiacSign moonSign dob vedicChart bonusLikes bonusSuperLikes blockedUsers').lean(),
    User.findById(targetUserId).select('likes name isPaused zodiacSign moonSign dob vedicChart blockedUsers').lean(),
    Match.findOne({ users: { $all: [req.user._id, targetUserId] } }).lean()
  ]);

  if (!targetUser) {
    res.status(404);
    throw new Error('Target user not found');
  }

  const isBlocked = (currentUser.blockedUsers || []).some(id => id.toString() === targetUserId.toString()) ||
                    (targetUser.blockedUsers || []).some(id => id.toString() === currentUser._id.toString());
  if (isBlocked) {
    res.status(403);
    throw new Error('Cannot interact with a blocked user');
  }

  // Prevent liking if already mutually matched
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

  const totalDailySwipes = permissions.dailySwipes === Infinity ? Infinity : (permissions.dailySwipes + (currentUser.bonusLikes || 0));

  if (currentUser.dailyLikesCount >= totalDailySwipes) {
    return res.status(403).json({
      limitReached: true,
      message: `You have reached your daily limit of ${totalDailySwipes} likes. Upgrade or refer friends for more Swipes!`,
      tierRequired: 'Premium',
      dailyLimit: totalDailySwipes,
      usedToday: currentUser.dailyLikesCount
    });
  }

  const wasLikedAlready = (currentUser.likes || []).some(id => id.toString() === targetUserId.toString());

  // Fast atomic in-place update avoids document write serialization lock and version conflict
  const updateOp = isDifferentDay
    ? {
        $addToSet: { likes: targetUserId },
        $pull: { passes: targetUserId },
        $set: { dailyLikesCount: 1, lastLikeResetDate: now }
      }
    : {
        $addToSet: { likes: targetUserId },
        $pull: { passes: targetUserId },
        $inc: { dailyLikesCount: 1 }
      };
  await User.updateOne({ _id: currentUser._id }, updateOp);
  currentUser.dailyLikesCount = isDifferentDay ? 1 : ((currentUser.dailyLikesCount || 0) + 1);

  // Check if target user likes current user (mutual match)
  const isMutual = (targetUser.likes || []).some(id => id.toString() === currentUser._id.toString());
  let match = null;
  let isNewMatchCreated = false;

  if (isMutual) {
    match = existingMatch;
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
        io.to(targetUserId.toString()).emit('new_match', {
          matchId: match._id,
          match: formatSafeMatch(match),
          matchedUser: formatMatchedUser(currentUser)
        });
        io.to(currentUser._id.toString()).emit('new_match', {
          matchId: match._id,
          match: formatSafeMatch(match),
          matchedUser: formatMatchedUser(targetUser)
        });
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
    match: (match && typeof match.populate === 'function') ? await match.populate('users', 'name photos dob bio zodiacSign location prompts') : match,
    likesRemaining: totalDailySwipes === Infinity ? 'Unlimited' : Math.max(0, totalDailySwipes - currentUser.dailyLikesCount)
  });
}));

// POST Super Like target user
router.post('/superlike', protect, asyncHandler(async (req, res) => {
  const { targetUserId } = req.body;
  if (!targetUserId) {
    res.status(400);
    throw new Error('Target user ID is required');
  }
  removeTargetFromFeedCache(req.user._id, targetUserId);

  const { getUserTierPermissions } = require('../utils/tierLimits');
  const [currentUser, targetUser] = await Promise.all([
    User.findById(req.user._id),
    User.findById(targetUserId)
  ]);

  if (!targetUser) {
    res.status(404);
    throw new Error('Target user not found');
  }

  const isBlocked = (currentUser.blockedUsers || []).some(id => id.toString() === targetUserId.toString()) ||
                    (targetUser.blockedUsers || []).some(id => id.toString() === currentUser._id.toString());
  if (isBlocked) {
    res.status(403);
    throw new Error('Cannot interact with a blocked user');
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

  const totalSuperLikesAllowed = permissions.superLikesPerWeek === Infinity ? Infinity : (permissions.superLikesPerWeek + (currentUser.bonusSuperLikes || 0));

  if (currentUser.weeklySuperLikesCount >= totalSuperLikesAllowed) {
    return res.status(403).json({
      limitReached: true,
      message: `You have used your ${totalSuperLikesAllowed} Super Auras for this week. Upgrade or refer friends to get more Super Auras!`,
      tierRequired: permissions.tierName === 'Free' ? 'Premium' : 'Platinum',
      weeklyLimit: totalSuperLikesAllowed,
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
          text: `⭐ Super Aura: "${comment}"`,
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
        title: "⭐ It's a Cosmic Super Aura Match!",
        body: `${currentUser.name || 'Someone'} sent a Super Aura to your profile: "${comment || 'Stars aligned!'}"`,
        data: { matchId: match._id.toString() }
      }).catch(e => console.error('[Notif error]:', e.message));

      createNotification({
        recipient: currentUser._id,
        sender: targetUserId,
        type: 'match',
        title: "⭐ It's a Cosmic Match!",
        body: `You and ${targetUser.name || 'someone'} matched via Super Aura!`,
        data: { matchId: match._id.toString() }
      }).catch(e => console.error('[Notif error]:', e.message));

      const io = req.app.get('io');
      if (io) {
        io.to(targetUserId.toString()).emit('new_story', { matchId: match._id });
        io.to(currentUser._id.toString()).emit('new_story', { matchId: match._id });
        io.to(targetUserId.toString()).emit('new_match', {
          matchId: match._id,
          match: formatSafeMatch(match),
          matchedUser: formatMatchedUser(currentUser)
        });
        io.to(currentUser._id.toString()).emit('new_match', {
          matchId: match._id,
          match: formatSafeMatch(match),
          matchedUser: formatMatchedUser(targetUser)
        });
      }
    }
  } else if (!wasLikedAlready) {
    // Send high-priority Super Aura notification asynchronously
    createNotification({
      recipient: targetUserId,
      sender: currentUser._id,
      type: 'like',
      title: '⭐ Super Aura Received!',
      body: comment ? `${currentUser.name || 'Someone'} commented on your profile: "${comment}"` : `${currentUser.name || 'Someone'} sent a Super Aura to your profile!`,
      data: { likerId: currentUser._id.toString(), isSuperLike: true, comment }
    }).catch(e => console.error('[Notif error]:', e.message));
  }

  res.json({
    success: true,
    matched: isMutual,
    isNewMatch: isNewMatchCreated,
    message: isMutual ? "It's a Cosmic Match!" : 'Super Aura sent successfully!',
    match: (match && typeof match.populate === 'function') ? await match.populate('users', 'name photos dob bio zodiacSign location prompts') : match,
    superLikesRemaining: permissions.superLikesPerWeek === Infinity ? 'Unlimited' : Math.max(0, totalSuperLikesAllowed - currentUser.weeklySuperLikesCount)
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
router.get('/:targetUserId/ai-report', protect, aiReportRateLimiter, asyncHandler(async (req, res) => {
  const { targetUserId } = req.params;
  const currentUserId = req.user._id;

  const mongoose = require('mongoose');
  if (!mongoose.Types.ObjectId.isValid(targetUserId)) {
    res.status(400);
    throw new Error('Invalid target user ID');
  }

  if (targetUserId.toString() === currentUserId.toString()) {
    res.status(400);
    throw new Error('Cannot generate alignment report for yourself');
  }
  
  const [currentUser, targetUser] = await Promise.all([
    User.findById(currentUserId),
    User.findById(targetUserId)
  ]);

  if (!targetUser) {
    res.status(404);
    throw new Error('Target user not found');
  }

  // 1. Mutual block check
  const isBlocked = (targetUser.blockedUsers || []).some(id => id.toString() === currentUserId.toString()) ||
                    (currentUser?.blockedUsers || []).some(id => id.toString() === targetUserId.toString());
  if (isBlocked) {
    return res.status(403).json({
      success: false,
      message: 'Cannot access alignment report for blocked user'
    });
  }

  // 2. Active Match verification
  const isMatched = await Match.exists({
    users: { $all: [currentUserId, targetUserId] }
  });

  if (!isMatched) {
    return res.status(403).json({
      success: false,
      message: 'AI alignment reports are only accessible between mutual active matches'
    });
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
  removeTargetFromFeedCache(req.user._id, targetUserId);

  // Fast atomic in-place update without loading or re-saving full document
  await User.updateOne(
    { _id: req.user._id },
    { $addToSet: { passes: targetUserId } }
  );

  res.json({ success: true });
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

  const mongoose = require('mongoose');
  if (!mongoose.Types.ObjectId.isValid(resolvedTargetId)) {
    res.status(400);
    throw new Error('Invalid target user ID');
  }

  if (resolvedTargetId.toString() === currentUserId.toString()) {
    res.status(400);
    throw new Error('Cannot unmatch yourself');
  }

  // 1. Delete Match record strictly requiring current user to be a participant
  const deletedMatch = await Match.findOneAndDelete({
    users: { $all: [currentUserId, resolvedTargetId] }
  });

  if (!deletedMatch) {
    return res.status(404).json({
      success: false,
      message: 'Active match not found or already unmatched'
    });
  }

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
router.post('/ai-kundali-sync', protect, aiReportRateLimiter, asyncHandler(async (req, res) => {
  const rawOther = req.body.otherUser || {};
  const targetId = rawOther._id || rawOther.id || req.body.targetUserId;

  const mongoose = require('mongoose');
  if (!targetId || !mongoose.Types.ObjectId.isValid(targetId)) {
    return res.status(400).json({ success: false, message: 'Valid target user ID is required' });
  }

  if (targetId.toString() === req.user._id.toString()) {
    return res.status(400).json({ success: false, message: 'Cannot compute Kundali sync with yourself' });
  }

  const [currentUser, targetUserDoc] = await Promise.all([
    User.findById(req.user._id),
    User.findById(targetId)
  ]);

  if (!targetUserDoc) {
    return res.status(404).json({ success: false, message: 'Target user not found' });
  }

  // 1. Mutual block check
  const isBlocked = (targetUserDoc.blockedUsers || []).some(id => id.toString() === req.user._id.toString()) ||
                    (currentUser?.blockedUsers || []).some(id => id.toString() === targetId.toString());
  if (isBlocked) {
    return res.status(403).json({ success: false, message: 'Cannot access Kundali sync for blocked user' });
  }

  // 2. Active Match verification
  const isMatched = await Match.exists({
    users: { $all: [req.user._id, targetId] }
  });
  if (!isMatched) {
    return res.status(403).json({
      success: false,
      message: 'AI Kundali synchronization is only accessible between mutual active matches'
    });
  }

  const user1 = {
    ...currentUser?.toObject?.() || currentUser,
    _id: currentUser?._id,
    name: currentUser?.name || 'You',
    dob: currentUser?.dob || new Date('1998-06-15'),
    birthTime: currentUser?.birthTime || '12:00 PM',
    birthCity: currentUser?.birthCity || currentUser?.location || 'New Delhi, India'
  };

  const user2 = {
    ...targetUserDoc?.toObject?.() || targetUserDoc,
    _id: targetUserDoc._id,
    name: targetUserDoc.name || 'Match',
    dob: targetUserDoc.dob || new Date('1998-08-20'),
    birthTime: targetUserDoc.birthTime || '12:00 PM',
    birthCity: targetUserDoc.birthCity || targetUserDoc.location || 'New Delhi, India'
  };

  const dob1 = typeof user1.dob === 'string' ? user1.dob.substring(0, 10) : new Date(user1.dob).toISOString().substring(0, 10);
  const dob2 = typeof user2.dob === 'string' ? user2.dob.substring(0, 10) : new Date(user2.dob).toISOString().substring(0, 10);
  
  const id1 = String(user1._id);
  const id2 = String(user2._id);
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
          doshaInfo: existingMatch.doshaInfo,
          astronomicalDetails: existingMatch.astronomicalDetails,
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
        doshaInfo: result.doshaInfo,
        astronomicalDetails: result.astronomicalDetails,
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

router.computeCompatibility = computeCompatibility;
module.exports = router;
