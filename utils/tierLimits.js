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

function getUserTierPermissions(user) {
  if (!user || !user.isPremium) {
    return TIER_LIMITS.Free;
  }

  const rawTier = String(user.tier || user.planSelected || user.subscriptionTier || '').split('·')[0].trim().toLowerCase();

  if (rawTier.includes('black') || rawTier.includes('unlimited') || rawTier.includes('1399') || rawTier.includes('vip')) return TIER_LIMITS.Black;
  if (rawTier.includes('platinum') || rawTier.includes('max') || rawTier.includes('999')) return TIER_LIMITS.Platinum;
  if (rawTier.includes('elite') || rawTier.includes('pro') || rawTier.includes('499')) return TIER_LIMITS.Elite;
  if (rawTier.includes('premium') || rawTier.includes('starter') || rawTier.includes('299')) return TIER_LIMITS.Premium;

  return TIER_LIMITS.Premium;
}

module.exports = {
  TIER_LIMITS,
  getUserTierPermissions
};
