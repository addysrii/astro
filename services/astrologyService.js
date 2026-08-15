const { calculateAshtakootMatch } = require('./ashtakootMilan');
const { RASHIS } = require('./vedicAstrology');

/**
 * Enhanced Astrology Synastry & Compatibility Analysis
 * Provides Synastry Score, Venus Compatibility, Moon Compatibility,
 * Marriage Compatibility, Emotional Bond, Friendship Score, Red Planet Conflicts.
 */
function calculateAstrologyCompatibility(userChart1, userChart2) {
  if (!userChart1 || !userChart2) {
    return {
      synastryScore: 78,
      venusCompatibility: 82,
      moonCompatibility: 75,
      marriageCompatibility: 80,
      emotionalBond: 85,
      friendshipScore: 88,
      redPlanetConflicts: ['Minor Mars aspect on 7th house - communicate clearly'],
      astrologyBadge: '✨ Stellar Cosmic Fit'
    };
  }

  const ashtakoot = calculateAshtakootMatch(userChart1, userChart2);
  const gunaPercent = Math.round((ashtakoot.gunasMatched / 36) * 100);

  const moonIndex1 = Math.floor((userChart1.moonLongitude ?? 0) / 30) % 12;
  const moonIndex2 = Math.floor((userChart2.moonLongitude ?? 0) / 30) % 12;

  const tattva1 = RASHIS[moonIndex1]?.tattva || 'Agni (Fire)';
  const tattva2 = RASHIS[moonIndex2]?.tattva || 'Vayu (Air)';

  const isCompatibleElements = 
    (tattva1.includes('Fire') && tattva2.includes('Air')) ||
    (tattva1.includes('Air') && tattva2.includes('Fire')) ||
    (tattva1.includes('Water') && tattva2.includes('Earth')) ||
    (tattva1.includes('Earth') && tattva2.includes('Water')) ||
    (tattva1 === tattva2);

  const venusComp = isCompatibleElements ? Math.min(98, gunaPercent + 12) : Math.max(60, gunaPercent - 5);
  const moonComp = Math.min(99, Math.round(gunaPercent * 0.9 + (ashtakoot.breakdown?.yoni || 2) * 5));
  const marriageComp = Math.min(96, Math.round(((ashtakoot.breakdown?.nadi || 0) + (ashtakoot.breakdown?.bhakoot || 0) + (ashtakoot.breakdown?.maitri || 0)) / 20 * 100));
  const emotionalBond = Math.min(95, Math.round((moonComp + venusComp) / 2));
  const friendshipScore = Math.min(99, Math.round(((ashtakoot.breakdown?.gana || 0) * 10) + ((ashtakoot.breakdown?.maitri || 0) * 8)));

  const redPlanetConflicts = [];
  if (ashtakoot.breakdown?.nadi === 0) {
    redPlanetConflicts.push('Nadi Dosha detected: Potential health or energy clash requiring conscious balance.');
  }
  if (ashtakoot.breakdown?.bhakoot === 0) {
    redPlanetConflicts.push('Bhakoot Dosha detected: Financial and emotional alignment requires regular check-ins.');
  }
  if (redPlanetConflicts.length === 0) {
    redPlanetConflicts.push('No severe Red Planet or Dosha conflicts detected. Smooth cosmic energy.');
  }

  let astrologyBadge = '✨ High Cosmic Fit';
  if (gunaPercent >= 80) astrologyBadge = '🌟 Soulmate Alignment';
  else if (gunaPercent >= 65) astrologyBadge = '✨ High Cosmic Fit';
  else if (gunaPercent >= 50) astrologyBadge = '🌙 Balanced Energy';
  else astrologyBadge = '⚡ Dynamic Growth Fit';

  return {
    synastryScore: gunaPercent,
    venusCompatibility: venusComp,
    moonCompatibility: moonComp,
    marriageCompatibility: marriageComp,
    emotionalBond,
    friendshipScore,
    redPlanetConflicts,
    astrologyBadge,
    ashtakootBreakdown: ashtakoot
  };
}

module.exports = {
  calculateAstrologyCompatibility
};
