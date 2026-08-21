const TIER_LIMITS = {
  Free: {
    tierName: 'Basic',
    dailySwipes: 20,
    superLikesPerWeek: 3,
    rewindsPerDay: 5,
    maxLikesRevealed: 5,
    hasIncognito: false,
    hasWeeklyBoost: false,
    hasAiCoach: false,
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
    hasAiCoach: false,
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
    hasAiCoach: false,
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
    hasAiCoach: false,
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
    hasAiCoach: false,
    hasVerifiedBadge: true,
    hasAstroScore: true,
    has36Guna: true,
  },
};

function getUserTierPermissions(user) {
  if (!user || !user.isPremium) {
    return TIER_LIMITS.Free;
  }

  const rawTier = (user.tier || user.planSelected || '').split('·')[0].trim();

  if (rawTier.includes('Black') || rawTier.includes('Unlimited') || rawTier.includes('1399')) return TIER_LIMITS.Black;
  if (rawTier.includes('Platinum') || rawTier.includes('Max') || rawTier.includes('999')) return TIER_LIMITS.Platinum;
  if (rawTier.includes('Elite') || rawTier.includes('Pro') || rawTier.includes('499')) return TIER_LIMITS.Elite;
  if (rawTier.includes('Premium') || rawTier.includes('Starter') || rawTier.includes('299')) return TIER_LIMITS.Premium;

  return TIER_LIMITS.Premium;
}

module.exports = {
  TIER_LIMITS,
  getUserTierPermissions
};
