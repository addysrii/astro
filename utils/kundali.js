// Vedic Kundali Guna Milan (36 Gunas System)

const RASHI_DATA = {
  Aries: { rashi: 'Mesha', element: 'Fire', lord: 'Mars', gana: 'Deva', varna: 'Kshatriya', nadi: 'Adi' },
  Taurus: { rashi: 'Vrishabha', element: 'Earth', lord: 'Venus', gana: 'Deva', varna: 'Vaishya', nadi: 'Madhya' },
  Gemini: { rashi: 'Mithuna', element: 'Air', lord: 'Mercury', gana: 'Manushya', varna: 'Shudra', nadi: 'Antya' },
  Cancer: { rashi: 'Karka', element: 'Water', lord: 'Moon', gana: 'Deva', varna: 'Brahmin', nadi: 'Adi' },
  Leo: { rashi: 'Simha', element: 'Fire', lord: 'Sun', gana: 'Manushya', varna: 'Kshatriya', nadi: 'Madhya' },
  Virgo: { rashi: 'Kanya', element: 'Earth', lord: 'Mercury', gana: 'Deva', varna: 'Vaishya', nadi: 'Antya' },
  Libra: { rashi: 'Tula', element: 'Air', lord: 'Venus', gana: 'Deva', varna: 'Shudra', nadi: 'Adi' },
  Scorpio: { rashi: 'Vrishchika', element: 'Water', lord: 'Mars', gana: 'Manushya', varna: 'Brahmin', nadi: 'Madhya' },
  Sagittarius: { rashi: 'Dhanu', element: 'Fire', lord: 'Jupiter', gana: 'Deva', varna: 'Kshatriya', nadi: 'Antya' },
  Capricorn: { rashi: 'Makara', element: 'Earth', lord: 'Saturn', gana: 'Rakshasa', varna: 'Vaishya', nadi: 'Adi' },
  Aquarius: { rashi: 'Kumbha', element: 'Air', lord: 'Saturn', gana: 'Rakshasa', varna: 'Shudra', nadi: 'Madhya' },
  Pisces: { rashi: 'Meena', element: 'Water', lord: 'Jupiter', gana: 'Deva', varna: 'Brahmin', nadi: 'Antya' }
};

const PLANETARY_FRIENDS = {
  Sun: ['Moon', 'Mars', 'Jupiter'],
  Moon: ['Sun', 'Mercury'],
  Mars: ['Sun', 'Moon', 'Jupiter'],
  Mercury: ['Sun', 'Venus'],
  Jupiter: ['Sun', 'Moon', 'Mars'],
  Venus: ['Mercury', 'Saturn'],
  Saturn: ['Mercury', 'Venus']
};

/**
 * Calculates Kundali Guna Milan (36 Points System) between two individuals
 */
function calculateKundaliMatch(zodiac1, zodiac2) {
  const p1 = RASHI_DATA[zodiac1] || RASHI_DATA['Aries'];
  const p2 = RASHI_DATA[zodiac2] || RASHI_DATA['Taurus'];

  let totalGunas = 0;

  // 1. Varna Guna (1 Point) - Spiritual orientation
  let varnaPts = 0;
  const varnaOrder = { Brahmin: 4, Kshatriya: 3, Vaishya: 2, Shudra: 1 };
  if (varnaOrder[p1.varna] >= varnaOrder[p2.varna]) {
    varnaPts = 1;
  } else {
    varnaPts = 0.5;
  }
  totalGunas += varnaPts;

  // 2. Vashya Guna (2 Points) - Mutual attraction & harmony
  let vashyaPts = p1.element === p2.element ? 2 : (
    (p1.element === 'Fire' && p2.element === 'Air') || (p1.element === 'Water' && p2.element === 'Earth') ? 1.5 : 1
  );
  totalGunas += vashyaPts;

  // 3. Tara Guna (3 Points) - Health & Destiny sync
  let taraPts = (p1.nadi === p2.nadi) ? 1.5 : 3;
  totalGunas += taraPts;

  // 4. Yoni Guna (4 Points) - Intimacy & physical rapport
  let yoniPts = p1.element === p2.element ? 4 : 2.5;
  totalGunas += yoniPts;

  // 5. Graha Maitri Guna (5 Points) - Mental & psychological friendship
  let maitriPts = 0;
  if (p1.lord === p2.lord) {
    maitriPts = 5;
  } else if (PLANETARY_FRIENDS[p1.lord]?.includes(p2.lord) || PLANETARY_FRIENDS[p2.lord]?.includes(p1.lord)) {
    maitriPts = 4;
  } else {
    maitriPts = 2.5;
  }
  totalGunas += maitriPts;

  // 6. Gana Guna (6 Points) - Temperament match (Deva, Manushya, Rakshasa)
  let ganaPts = 0;
  if (p1.gana === p2.gana) {
    ganaPts = 6;
  } else if ((p1.gana === 'Deva' && p2.gana === 'Manushya') || (p1.gana === 'Manushya' && p2.gana === 'Deva')) {
    ganaPts = 5;
  } else {
    ganaPts = 2;
  }
  totalGunas += ganaPts;

  // 7. Bhakoot Guna (7 Points) - Emotional & economic prosperity
  const rashiList = Object.keys(RASHI_DATA);
  const idx1 = rashiList.indexOf(zodiac1);
  const idx2 = rashiList.indexOf(zodiac2);
  const diff = Math.abs(idx1 - idx2);

  let bhakootPts = 7;
  if (diff === 1 || diff === 5 || diff === 6) {
    // 2/12 or 6/8 positions
    bhakootPts = (maitriPts >= 4) ? 4 : 1; // Bhakoot Dosha cancelled by Graha Maitri!
  }
  totalGunas += bhakootPts;

  // 8. Nadi Guna (8 Points) - Genetic compatibility & longevity
  let nadiPts = (p1.nadi !== p2.nadi) ? 8 : 2; // Different Nadi gives full 8 points!
  totalGunas += nadiPts;

  const gunasMatched = Math.round(totalGunas * 10) / 10;
  const percentage = Math.round((gunasMatched / 36) * 100);

  let recommendation = 'High Compatibility';
  if (gunasMatched >= 28) recommendation = 'Excellent (Uttam) Guna Milan';
  else if (gunasMatched >= 20) recommendation = 'Good (Madhyam) Guna Milan';
  else if (gunasMatched >= 18) recommendation = 'Satisfactory Guna Match';
  else recommendation = 'Requires Remedies';

  return {
    gunasMatched,
    maxGunas: 36,
    percentage,
    recommendation,
    breakdown: {
      varna: varnaPts,
      vashya: vashyaPts,
      tara: taraPts,
      yoni: yoniPts,
      maitri: maitriPts,
      gana: ganaPts,
      bhakoot: bhakootPts,
      nadi: nadiPts
    }
  };
}

module.exports = {
  calculateKundaliMatch,
  RASHI_DATA
};
