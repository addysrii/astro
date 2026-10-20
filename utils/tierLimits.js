const TIER_LIMITS = {
  Free: {
    tierName: 'Basic',
    dailySwipes: 10,
    superLikesPerWeek: 1,
    rewindsPerDay: 0,
    maxLikesRevealed: 5,
    hasIncognito: false,
    hasWeeklyBoost: false,
    hasAiCoach: false,
    missHeartsQuestions: 5,
    hasVerifiedBadge: false,
    hasAstroScore: false,
    has36Guna: false,
  },
  Premium: {
    tierName: 'Premium',
    dailySwipes: Infinity,
    superLikesPerWeek: 5,
    rewindsPerDay: 5,
    maxLikesRevealed: 10,
    hasIncognito: false,
    hasWeeklyBoost: false,
    hasAiCoach: true,
    missHeartsQuestions: Infinity,
    hasVerifiedBadge: false,
    hasAstroScore: true,
    has36Guna: true,
  },
  Elite: {
    tierName: 'Elite',
    dailySwipes: Infinity,
    superLikesPerWeek: 10,
    rewindsPerDay: 10,
    maxLikesRevealed: 15,
    hasIncognito: false,
    hasWeeklyBoost: false,
    hasAiCoach: true,
    missHeartsQuestions: Infinity,
    hasVerifiedBadge: false,
    hasAstroScore: true,
    has36Guna: true,
  },
  Platinum: {
    tierName: 'Platinum',
    dailySwipes: Infinity,
    superLikesPerWeek: 20,
    rewindsPerDay: Infinity,
    maxLikesRevealed: 20,
    hasIncognito: true,
    hasWeeklyBoost: true,
    hasAiCoach: true,
    missHeartsQuestions: Infinity,
    hasVerifiedBadge: true,
    hasAstroScore: true,
    has36Guna: true,
  },
  Black: {
    tierName: 'Black',
    dailySwipes: Infinity,
    superLikesPerWeek: Infinity,
    rewindsPerDay: Infinity,
    maxLikesRevealed: Infinity,
    hasIncognito: true,
    hasWeeklyBoost: true,
    hasAiCoach: true,
    missHeartsQuestions: Infinity,
    hasVerifiedBadge: true,
    hasAstroScore: true,
    has36Guna: true,
  },
};

/**
 * Evaluates whether a user's subscription entitlement is currently active.
 *
 * Rules:
 * 1. user.isPremium must be strictly true.
 * 2. Explicit lifetime tiers ('Forever', 'Infinite') never expire.
 * 3. Regular subscriptions MUST have a valid future expiration timestamp (UTC).
 * 4. Missing, null, or invalid expiration dates do not grant active access (unless explicitly permitted).
 * 5. Expired timestamps (or exact boundary now >= expiry) resolve to false.
 *
 * @param {Object} user 
 * @param {Object} [options]
 * @param {Date|number} [options.now=Date.now()]
 * @param {boolean} [options.allowMissingExpiry=false]
 * @returns {boolean}
 */
function isSubscriptionActive(user, options = {}) {
  if (!user || !user.isPremium) return false;

  const rawTier = String(user.tier || user.planSelected || user.subscriptionTier || '').toLowerCase();
  // Lifetime tiers (Forever / Infinite) never expire
  if (rawTier.includes('forever') || rawTier.includes('infinite') || rawTier.includes('lifetime')) {
    return true;
  }

  // Missing or absent expiry date
  if (user.subscriptionExpiresAt === undefined || user.subscriptionExpiresAt === null) {
    if (options.allowMissingExpiry) {
      return true;
    }
    return false;
  }

  const expiry = new Date(user.subscriptionExpiresAt).getTime();
  const now = options.now !== undefined ? new Date(options.now).getTime() : Date.now();

  // Invalid date or boundary/past date
  if (isNaN(expiry) || expiry <= now) {
    return false;
  }

  return true;
}

function getUserTierPermissions(user, options = {}) {
  if (!user || !user.isPremium) {
    return TIER_LIMITS.Free;
  }

  if (!isSubscriptionActive(user, options)) {
    return TIER_LIMITS.Free;
  }

  const rawTier = String(user.tier || user.planSelected || user.subscriptionTier || '').split('·')[0].trim().toLowerCase();

  if (rawTier.includes('black') || rawTier.includes('unlimited') || rawTier.includes('1399') || rawTier.includes('vip')) return TIER_LIMITS.Black;
  if (rawTier.includes('platinum') || rawTier.includes('max') || rawTier.includes('999')) return TIER_LIMITS.Platinum;
  if (rawTier.includes('elite') || rawTier.includes('pro') || rawTier.includes('499')) return TIER_LIMITS.Elite;
  if (rawTier.includes('premium') || rawTier.includes('starter') || rawTier.includes('299')) return TIER_LIMITS.Premium;

  return TIER_LIMITS.Premium;
}

const A_LA_CARTE_PRODUCTS = {
  SingleSynastry: {
    id: 'single_synastry',
    sku: 'aura_synastry_report_single',
    title: 'Single Synastry Report',
    price: 99,
    type: 'one_time'
  },
  FilterPass24h: {
    id: 'filter_pass_24h',
    sku: 'aura_filter_pass_24h',
    title: '24-Hour Discover Filter Pass',
    price: 49,
    durationHours: 24,
    type: 'pass'
  },
  FilterPass7d: {
    id: 'filter_pass_7d',
    sku: 'aura_filter_pass_7d',
    title: '7-Day Discover Filter Pass',
    price: 149,
    durationDays: 7,
    type: 'pass'
  },
  CosmicBoost: {
    id: 'cosmic_boost',
    sku: 'aura_boost_1h',
    title: 'Cosmic Profile Boost',
    price: 99,
    type: 'consumable'
  },
  SuperLikes5: {
    id: 'superlikes_5',
    sku: 'aura_superlikes_5',
    title: '5 Super Auras Pack',
    price: 79,
    type: 'consumable'
  }
};

function canAccessSynastry(user, targetUserId, options = {}) {
  if (!user) return false;
  const permissions = getUserTierPermissions(user, options);
  if (isSubscriptionActive(user, options) || permissions.has36Guna) {
    return true;
  }
  if (!targetUserId) return false;
  const targetIdStr = String(targetUserId);
  const unlocked = user.unlockedSynastryUserIds || user.unlockedSynastry || [];
  if (Array.isArray(unlocked)) {
    return unlocked.some(id => String(id) === targetIdStr);
  }
  return false;
}

/**
 * Check whether a user can use advanced discovery filters:
 * - Stature & Stance (Height range)
 * - Chandra Rashi (Vedic Moon Signs)
 * - Mulank (Numerology)
 * - 36 Guna Ashtakoot Milan
 * 
 * @param {Object} user 
 * @param {Object} [options]
 * @returns {boolean}
 */
function canUseAdvancedFilters(user, options = {}) {
  if (!user) return false;
  if (isSubscriptionActive(user, options)) return true;

  if (user.filterPassExpiresAt) {
    const expires = new Date(user.filterPassExpiresAt).getTime();
    const now = options.now !== undefined ? new Date(options.now).getTime() : Date.now();
    if (!isNaN(expires) && expires > now) {
      return true;
    }
  }

  return false;
}

module.exports = {
  TIER_LIMITS,
  isSubscriptionActive,
  getUserTierPermissions,
  A_LA_CARTE_PRODUCTS,
  canAccessSynastry,
  canUseAdvancedFilters
};


