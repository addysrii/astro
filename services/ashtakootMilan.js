// Authentic Ashtakoot Kundali Guna Milan (36 Gunas System)

const NAKSHATRA_YONI = [
  0, 1, 2, 3, 3, 4, 12, 2, 5, // Ashwini to Ashlesha
  6, 6, 7, 8, 9, 8, 9, 10, 10, // Magha to Jyeshtha
  4, 11, 11, 12, 13, 0, 12, 7, 1 // Mula to Revati
];

// Yoni Compatibility Matrix (14 x 14)
const YONI_MATRIX = [
  // 0:Horse 1:Eleph 2:Sheep 3:Serp 4:Dog 5:Cat 6:Rat 7:Cow 8:Buff 9:Tig 10:Deer 11:Mong 12:Monk 13:Lion
  [4, 2, 2, 3, 2, 2, 2, 2, 0, 1, 2, 2, 3, 2], // 0: Horse
  [2, 4, 3, 3, 2, 2, 2, 2, 3, 1, 2, 2, 2, 0], // 1: Elephant
  [2, 3, 4, 2, 1, 2, 1, 3, 3, 1, 2, 0, 2, 1], // 2: Sheep
  [3, 3, 2, 4, 2, 1, 1, 2, 2, 2, 2, 0, 2, 2], // 3: Serpent
  [2, 2, 1, 2, 4, 2, 1, 2, 2, 1, 0, 2, 2, 1], // 4: Dog
  [2, 2, 2, 1, 2, 4, 0, 2, 2, 1, 2, 2, 2, 2], // 5: Cat
  [2, 2, 1, 1, 1, 0, 4, 2, 2, 2, 2, 2, 2, 1], // 6: Rat
  [2, 2, 3, 2, 2, 2, 2, 4, 3, 0, 2, 2, 2, 1], // 7: Cow
  [0, 3, 3, 2, 2, 2, 2, 3, 4, 1, 2, 2, 2, 1], // 8: Buffalo
  [1, 1, 1, 2, 1, 1, 2, 0, 1, 4, 1, 1, 2, 1], // 9: Tiger
  [2, 2, 2, 2, 0, 2, 2, 2, 2, 1, 4, 2, 2, 2], // 10: Deer
  [2, 2, 0, 0, 2, 2, 2, 2, 2, 1, 2, 4, 2, 2], // 11: Mongoose
  [3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 4, 2], // 12: Monkey
  [2, 0, 1, 2, 1, 2, 1, 1, 1, 1, 2, 2, 2, 4]  // 13: Lion
];

const NAKSHATRA_GANA = [
  'Deva', 'Manushya', 'Rakshasa', 'Manushya', 'Deva', 'Rakshasa',
  'Deva', 'Deva', 'Rakshasa', 'Rakshasa', 'Manushya', 'Manushya',
  'Deva', 'Rakshasa', 'Deva', 'Rakshasa', 'Deva', 'Rakshasa',
  'Rakshasa', 'Manushya', 'Manushya', 'Deva', 'Rakshasa', 'Rakshasa',
  'Manushya', 'Manushya', 'Deva'
];

const NAKSHATRA_NADI = [
  'Adi', 'Madhya', 'Antya', 'Antya', 'Madhya', 'Adi',
  'Adi', 'Madhya', 'Antya', 'Antya', 'Madhya', 'Adi',
  'Adi', 'Madhya', 'Antya', 'Antya', 'Madhya', 'Adi',
  'Adi', 'Madhya', 'Antya', 'Antya', 'Madhya', 'Adi',
  'Adi', 'Madhya', 'Antya'
];

const RASHI_VARNA = [
  'Kshatriya', 'Vaishya', 'Shudra', 'Brahmin',
  'Kshatriya', 'Vaishya', 'Shudra', 'Brahmin',
  'Kshatriya', 'Vaishya', 'Shudra', 'Brahmin'
];

const VARNA_ORDER = { Brahmin: 4, Kshatriya: 3, Vaishya: 2, Shudra: 1 };

const PLANETARY_FRIENDSHIP = {
  Sun: { Sun: 5, Moon: 5, Mars: 5, Mercury: 4, Jupiter: 5, Venus: 0, Saturn: 0 },
  Moon: { Sun: 5, Moon: 5, Mars: 4, Mercury: 5, Jupiter: 4, Venus: 1, Saturn: 1 },
  Mars: { Sun: 5, Moon: 4, Mars: 5, Mercury: 0.5, Jupiter: 5, Venus: 3, Saturn: 1 },
  Mercury: { Sun: 4, Moon: 1, Mars: 1, Mercury: 5, Jupiter: 1, Venus: 5, Saturn: 4 },
  Jupiter: { Sun: 5, Moon: 5, Mars: 5, Mercury: 1, Jupiter: 5, Venus: 0.5, Saturn: 3 },
  Venus: { Sun: 0, Moon: 0.5, Mars: 3, Mercury: 5, Jupiter: 1, Venus: 5, Saturn: 5 },
  Saturn: { Sun: 0, Moon: 0, Mars: 0.5, Mercury: 4, Jupiter: 3, Venus: 5, Saturn: 5 }
};

const RASHI_LORDS = ['Mars', 'Venus', 'Mercury', 'Moon', 'Sun', 'Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn', 'Saturn', 'Jupiter'];

/**
 * Calculates authentic Ashtakoot 36 Guna Milan between two birth charts
 */
function calculateAshtakootMatch(chart1, chart2) {
  const nak1 = chart1.nakshatraIndex ?? 0;
  const nak2 = chart2.nakshatraIndex ?? 0;

  const rashi1 = Math.floor((chart1.moonLongitude ?? 0) / 30) % 12;
  const rashi2 = Math.floor((chart2.moonLongitude ?? 0) / 30) % 12;

  // 1. Varna Guna (Max 1)
  const v1 = VARNA_ORDER[RASHI_VARNA[rashi1]] || 1;
  const v2 = VARNA_ORDER[RASHI_VARNA[rashi2]] || 1;
  const varnaPts = (v1 >= v2) ? 1 : 0;

  // 2. Vashya Guna (Max 2)
  let vashyaPts = (rashi1 === rashi2) ? 2 : 1;
  if ((rashi1 === 3 && rashi2 === 7) || (rashi1 === 7 && rashi2 === 3)) vashyaPts = 0; // Cancer vs Scorpio keeta

  // 3. Tara Guna (Max 3)
  const count1 = ((nak2 - nak1 + 27) % 9) + 1;
  const count2 = ((nak1 - nak2 + 27) % 9) + 1;
  const badTaras = [3, 5, 7];
  const t1Pts = badTaras.includes(count1) ? 0 : 1.5;
  const t2Pts = badTaras.includes(count2) ? 0 : 1.5;
  const taraPts = t1Pts + t2Pts;

  // 4. Yoni Guna (Max 4)
  const yoni1 = NAKSHATRA_YONI[nak1] ?? 0;
  const yoni2 = NAKSHATRA_YONI[nak2] ?? 0;
  const yoniPts = YONI_MATRIX[yoni1]?.[yoni2] ?? 2;

  // 5. Graha Maitri Guna (Max 5)
  const lord1 = RASHI_LORDS[rashi1];
  const lord2 = RASHI_LORDS[rashi2];
  const maitriPts = PLANETARY_FRIENDSHIP[lord1]?.[lord2] ?? 2.5;

  // 6. Gana Guna (Max 6)
  const gana1 = NAKSHATRA_GANA[nak1] || 'Deva';
  const gana2 = NAKSHATRA_GANA[nak2] || 'Deva';
  let ganaPts = 0;
  if (gana1 === gana2) {
    ganaPts = 6;
  } else if ((gana1 === 'Deva' && gana2 === 'Manushya') || (gana1 === 'Manushya' && gana2 === 'Deva')) {
    ganaPts = 5;
  } else if ((gana1 === 'Deva' && gana2 === 'Rakshasa') || (gana1 === 'Rakshasa' && gana2 === 'Deva')) {
    ganaPts = 1;
  } else {
    ganaPts = 0;
  }

  // 7. Bhakoot Guna (Max 7)
  const diff = Math.abs(rashi1 - rashi2);
  let bhakootPts = 7;
  if (diff === 1 || diff === 11 || diff === 5 || diff === 7) { // 2/12 or 6/8
    bhakootPts = (maitriPts >= 4) ? 4 : 0; // Cancelled if Graha Maitri is high
  }

  // 8. Nadi Guna (Max 8)
  const nadi1 = NAKSHATRA_NADI[nak1];
  const nadi2 = NAKSHATRA_NADI[nak2];
  const nadiPts = (nadi1 !== nadi2) ? 8 : 0;

  const gunasMatched = varnaPts + vashyaPts + taraPts + yoniPts + maitriPts + ganaPts + bhakootPts + nadiPts;

  let recommendation = 'Requires Remedies';
  if (gunasMatched >= 28) recommendation = 'Uttam (Excellent) Guna Milan';
  else if (gunasMatched >= 20) recommendation = 'Madhyam (Good) Guna Milan';
  else if (gunasMatched >= 18) recommendation = 'Satisfactory Guna Match';

  return {
    gunasMatched: Math.round(gunasMatched * 10) / 10,
    maxGunas: 36,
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
  calculateAshtakootMatch
};
