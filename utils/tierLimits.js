const TIER_LIMITS = {
  Free: {
    tierName: 'Basic',
    dailySwipes: 10,
    superLikesPerWeek: 1,
    rewindsPerDay: 0,
    maxLikesRevealed: 4,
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
    maxLikesRevealed: Infinity,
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
    maxLikesRevealed: Infinity,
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
    maxLikesRevealed: Infinity,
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

  if (rawTier.includes('Black')) return TIER_LIMITS.Black;
  if (rawTier.includes('Platinum')) return TIER_LIMITS.Platinum;
  if (rawTier.includes('Elite')) return TIER_LIMITS.Elite;
  if (rawTier.includes('Premium')) return TIER_LIMITS.Premium;

  return TIER_LIMITS.Premium;
}

module.exports = {
  TIER_LIMITS,
  getUserTierPermissions
};
