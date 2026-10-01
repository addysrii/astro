// Authentic Ashtakoot Kundali Guna Milan (36 Gunas System)
// Implements Classical Vedic Synastry (Brihat Parashara Hora Shastra & Muhurta Chintamani)

const NAKSHATRAS = [
  'Ashwini', 'Bharani', 'Krittika', 'Rohini', 'Mrigashira', 'Ardra',
  'Punarvasu', 'Pushya', 'Ashlesha', 'Magha', 'Purva Phalguni', 'Uttara Phalguni',
  'Hasta', 'Chitra', 'Swati', 'Vishakha', 'Anuradha', 'Jyeshtha',
  'Mula', 'Purva Ashadha', 'Uttara Ashadha', 'Shravana', 'Dhanishta', 'Shatabhisha',
  'Purva Bhadrapada', 'Uttara Bhadrapada', 'Revati'
];

const RASHI_NAMES = [
  { eng: 'Aries', san: 'Mesha' },
  { eng: 'Taurus', san: 'Vrishabha' },
  { eng: 'Gemini', san: 'Mithuna' },
  { eng: 'Cancer', san: 'Karka' },
  { eng: 'Leo', san: 'Simha' },
  { eng: 'Virgo', san: 'Kanya' },
  { eng: 'Libra', san: 'Tula' },
  { eng: 'Scorpio', san: 'Vrishchika' },
  { eng: 'Sagittarius', san: 'Dhanu' },
  { eng: 'Capricorn', san: 'Makara' },
  { eng: 'Aquarius', san: 'Kumbha' },
  { eng: 'Pisces', san: 'Meena' }
];

// 0:Horse 1:Elephant 2:Sheep 3:Serpent 4:Dog 5:Cat 6:Rat 7:Cow 8:Buffalo 9:Tiger 10:Deer 11:Mongoose 12:Monkey 13:Lion
const NAKSHATRA_YONI = [
  0,  // 0: Ashwini -> Horse
  1,  // 1: Bharani -> Elephant
  2,  // 2: Krittika -> Sheep/Goat
  3,  // 3: Rohini -> Serpent
  3,  // 4: Mrigashira -> Serpent
  4,  // 5: Ardra -> Dog
  5,  // 6: Punarvasu -> Cat
  2,  // 7: Pushya -> Sheep/Goat
  5,  // 8: Ashlesha -> Cat
  6,  // 9: Magha -> Rat
  6,  // 10: Purva Phalguni -> Rat
  7,  // 11: Uttara Phalguni -> Cow
  8,  // 12: Hasta -> Buffalo
  9,  // 13: Chitra -> Tiger
  8,  // 14: Swati -> Buffalo
  9,  // 15: Vishakha -> Tiger
  10, // 16: Anuradha -> Deer
  10, // 17: Jyeshtha -> Deer
  4,  // 18: Mula -> Dog
  12, // 19: Purva Ashadha -> Monkey
  11, // 20: Uttara Ashadha -> Mongoose
  12, // 21: Shravana -> Monkey
  13, // 22: Dhanishta -> Lion
  0,  // 23: Shatabhisha -> Horse
  13, // 24: Purva Bhadrapada -> Lion
  7,  // 25: Uttara Bhadrapada -> Cow
  1   // 26: Revati -> Elephant
];

// Classical Yoni Compatibility Matrix (14 x 14)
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
  'Deva',     // 0: Ashwini
  'Manushya', // 1: Bharani
  'Rakshasa', // 2: Krittika
  'Manushya', // 3: Rohini
  'Deva',     // 4: Mrigashira
  'Manushya', // 5: Ardra (Manushya in Brihat Parashara)
  'Deva',     // 6: Punarvasu
  'Deva',     // 7: Pushya
  'Rakshasa', // 8: Ashlesha
  'Rakshasa', // 9: Magha
  'Manushya', // 10: Purva Phalguni
  'Manushya', // 11: Uttara Phalguni
  'Deva',     // 12: Hasta
  'Rakshasa', // 13: Chitra
  'Deva',     // 14: Swati
  'Rakshasa', // 15: Vishakha
  'Deva',     // 16: Anuradha
  'Rakshasa', // 17: Jyeshtha
  'Rakshasa', // 18: Mula
  'Manushya', // 19: Purva Ashadha
  'Manushya', // 20: Uttara Ashadha
  'Deva',     // 21: Shravana
  'Rakshasa', // 22: Dhanishta
  'Rakshasa', // 23: Shatabhisha
  'Manushya', // 24: Purva Bhadrapada
  'Manushya', // 25: Uttara Bhadrapada
  'Deva'      // 26: Revati
];

// Classical Nadi assignment across the 27 Nakshatras:
// Adi (Vata), Madhya (Pitta), Antya (Kapha)
const NAKSHATRA_NADI = [
  'Adi',    // 0: Ashwini
  'Madhya', // 1: Bharani
  'Antya',  // 2: Krittika
  'Antya',  // 3: Rohini
  'Madhya', // 4: Mrigashira
  'Adi',    // 5: Ardra
  'Adi',    // 6: Punarvasu
  'Madhya', // 7: Pushya
  'Antya',  // 8: Ashlesha
  'Antya',  // 9: Magha
  'Madhya', // 10: Purva Phalguni
  'Adi',    // 11: Uttara Phalguni
  'Adi',    // 12: Hasta
  'Madhya', // 13: Chitra
  'Antya',  // 14: Swati
  'Antya',  // 15: Vishakha
  'Madhya', // 16: Anuradha
  'Adi',    // 17: Jyeshtha
  'Adi',    // 18: Mula
  'Madhya', // 19: Purva Ashadha
  'Antya',  // 20: Uttara Ashadha
  'Antya',  // 21: Shravana
  'Madhya', // 22: Dhanishta
  'Adi',    // 23: Shatabhisha
  'Adi',    // 24: Purva Bhadrapada
  'Madhya', // 25: Uttara Bhadrapada
  'Antya'   // 26: Revati
];

// Varna assigned by Rashi (Water: Brahmin, Fire: Kshatriya, Earth: Vaishya, Air: Shudra)
const RASHI_VARNA = [
  'Kshatriya', // 0: Aries (Fire)
  'Vaishya',   // 1: Taurus (Earth)
  'Shudra',    // 2: Gemini (Air)
  'Brahmin',   // 3: Cancer (Water)
  'Kshatriya', // 4: Leo (Fire)
  'Vaishya',   // 5: Virgo (Earth)
  'Shudra',    // 6: Libra (Air)
  'Brahmin',   // 7: Scorpio (Water)
  'Kshatriya', // 8: Sagittarius (Fire)
  'Vaishya',   // 9: Capricorn (Earth)
  'Shudra',    // 10: Aquarius (Air)
  'Brahmin'    // 11: Pisces (Water)
];

const VARNA_ORDER = { Brahmin: 4, Kshatriya: 3, Vaishya: 2, Shudra: 1 };

// Planetary rulers of the 12 Rashis
const RASHI_LORDS = [
  'Mars',    // 0: Aries
  'Venus',   // 1: Taurus
  'Mercury', // 2: Gemini
  'Moon',    // 3: Cancer
  'Sun',     // 4: Leo
  'Mercury', // 5: Virgo
  'Venus',   // 6: Libra
  'Mars',    // 7: Scorpio
  'Jupiter', // 8: Sagittarius
  'Saturn',  // 9: Capricorn
  'Saturn',  // 10: Aquarius
  'Jupiter'  // 11: Pisces
];

// Classical Natural Planetary Friendship (Naisargika Maitri)
const PLANETARY_FRIENDSHIP = {
  Sun:     { Sun: 5, Moon: 5, Mars: 5, Mercury: 4, Jupiter: 5, Venus: 0, Saturn: 0 },
  Moon:    { Sun: 5, Moon: 5, Mars: 4, Mercury: 5, Jupiter: 4, Venus: 1, Saturn: 1 },
  Mars:    { Sun: 5, Moon: 4, Mars: 5, Mercury: 0.5, Jupiter: 5, Venus: 3, Saturn: 1 },
  Mercury: { Sun: 4, Moon: 1, Mars: 1, Mercury: 5, Jupiter: 1, Venus: 5, Saturn: 4 },
  Jupiter: { Sun: 5, Moon: 5, Mars: 5, Mercury: 1, Jupiter: 5, Venus: 0.5, Saturn: 3 },
  Venus:   { Sun: 0, Moon: 0.5, Mars: 3, Mercury: 5, Jupiter: 1, Venus: 5, Saturn: 5 },
  Saturn:  { Sun: 0, Moon: 0, Mars: 0.5, Mercury: 4, Jupiter: 3, Venus: 5, Saturn: 5 }
};

// Vashya Classification for the 12 Rashis:
// Chatushpada (0), Manava (1), Jalachara (2), Vanachara (3), Keeta (4)
const RASHI_VASHYA = [
  0, // 0: Aries -> Chatushpada
  0, // 1: Taurus -> Chatushpada
  1, // 2: Gemini -> Manava
  2, // 3: Cancer -> Jalachara
  3, // 4: Leo -> Vanachara
  1, // 5: Virgo -> Manava
  1, // 6: Libra -> Manava
  4, // 7: Scorpio -> Keeta
  1, // 8: Sagittarius (1st half Manava)
  0, // 9: Capricorn (1st half Chatushpada)
  1, // 10: Aquarius -> Manava
  2  // 11: Pisces -> Jalachara
];

/**
 * Robustly resolves Rashi index (0..11) from chart object
 */
function resolveRashiIndex(chart) {
  if (!chart) return 0;
  if (typeof chart.chandraIndex === 'number' && chart.chandraIndex >= 0 && chart.chandraIndex < 12) {
    return chart.chandraIndex;
  }
  if (typeof chart.moonLongitude === 'number' && !isNaN(chart.moonLongitude)) {
    return Math.floor(((chart.moonLongitude % 360) + 360) % 360 / 30);
  }
  if (typeof chart.rashiIndex === 'number' && chart.rashiIndex >= 0 && chart.rashiIndex < 12) {
    return chart.rashiIndex;
  }
  const rStr = String(chart.chandraRashi || chart.moonSign || chart.primaryZodiacSign || chart.zodiacSign || '').toLowerCase();
  for (let i = 0; i < RASHI_NAMES.length; i++) {
    if (rStr.includes(RASHI_NAMES[i].eng.toLowerCase()) || rStr.includes(RASHI_NAMES[i].san.toLowerCase())) {
      return i;
    }
  }
  return 0;
}

/**
 * Robustly resolves Nakshatra index (0..26) from chart object
 */
function resolveNakshatraIndex(chart) {
  if (!chart) return 0;
  if (typeof chart.nakshatraIndex === 'number' && chart.nakshatraIndex >= 0 && chart.nakshatraIndex < 27) {
    return chart.nakshatraIndex;
  }
  if (typeof chart.moonLongitude === 'number' && !isNaN(chart.moonLongitude)) {
    const span = 360 / 27;
    return Math.floor(((chart.moonLongitude % 360) + 360) % 360 / span) % 27;
  }
  const nStr = String(chart.nakshatra || '').toLowerCase().trim();
  if (nStr) {
    for (let i = 0; i < NAKSHATRAS.length; i++) {
      if (nStr.includes(NAKSHATRAS[i].toLowerCase())) {
        return i;
      }
    }
  }
  return 0;
}

/**
 * Calculates authentic Ashtakoot 36 Guna Milan between two birth charts
 * Handles edge cases, missing data fallbacks, and Dosha Parihars.
 */
function calculateAshtakootMatch(chart1, chart2, options = {}) {
  const nak1 = resolveNakshatraIndex(chart1);
  const nak2 = resolveNakshatraIndex(chart2);

  const rashi1 = resolveRashiIndex(chart1);
  const rashi2 = resolveRashiIndex(chart2);

  // 1. Varna Guna (Max 1)
  const v1 = VARNA_ORDER[RASHI_VARNA[rashi1]] || 1;
  const v2 = VARNA_ORDER[RASHI_VARNA[rashi2]] || 1;
  let varnaPts = 1;
  // If gender is known: groom's varna >= bride's varna gives 1 point
  const isGroom1 = (chart1?.gender || options?.gender1 || '').toLowerCase() === 'man';
  const isBride2 = (chart2?.gender || options?.gender2 || '').toLowerCase() === 'woman';
  if (isGroom1 && isBride2) {
    varnaPts = (v1 >= v2) ? 1 : 0;
  } else if ((chart2?.gender || '').toLowerCase() === 'man' && (chart1?.gender || '').toLowerCase() === 'woman') {
    varnaPts = (v2 >= v1) ? 1 : 0;
  } else {
    // General or same-gender mutual harmony: same or adjacent varna receives 1 point
    varnaPts = (v1 === v2 || Math.abs(v1 - v2) <= 1) ? 1 : 0;
  }

  // 2. Vashya Guna (Max 2)
  const vashya1 = RASHI_VASHYA[rashi1] ?? 1;
  const vashya2 = RASHI_VASHYA[rashi2] ?? 1;
  let vashyaPts = 1;
  if (rashi1 === rashi2) {
    vashyaPts = 2;
  } else if (vashya1 === vashya2) {
    vashyaPts = 2;
  } else if ((vashya1 === 3 && vashya2 !== 3) || (vashya2 === 3 && vashya1 !== 3)) {
    // Vanachara (Lion) with other vashyas is incompatible
    vashyaPts = 0;
  } else if ((rashi1 === 3 && rashi2 === 7) || (rashi1 === 7 && rashi2 === 3)) {
    // Cancer vs Scorpio keeta exception
    vashyaPts = 0;
  } else {
    vashyaPts = 1;
  }

  // 3. Tara Guna (Max 3)
  const count1 = ((nak2 - nak1 + 27) % 9) + 1;
  const count2 = ((nak1 - nak2 + 27) % 9) + 1;
  const badTaras = [3, 5, 7]; // Vipat, Pratyak, Naidhana (Vadha)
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
  let maitriPts = 2.5;
  if (lord1 === lord2) {
    maitriPts = 5;
  } else {
    maitriPts = PLANETARY_FRIENDSHIP[lord1]?.[lord2] ?? 2.5;
  }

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
  let bhakootDosha = false;
  let bhakootParihar = false;

  if (diff === 1 || diff === 11) {
    // 2/12 (Dwidwadash)
    bhakootDosha = true;
    // Parihar: cancelled if same lord (e.g. Taurus-Libra, Aries-Scorpio) or mutual friends
    if (lord1 === lord2 || maitriPts >= 4) {
      bhakootPts = 7;
      bhakootParihar = true;
    } else {
      bhakootPts = 0;
    }
  } else if (diff === 5 || diff === 7) {
    // 6/8 (Shadashtaka)
    bhakootDosha = true;
    // Parihar: cancelled if same lord (Aries-Scorpio: Mars, Taurus-Libra: Venus) or friendly
    if (lord1 === lord2 || maitriPts >= 4) {
      bhakootPts = 7;
      bhakootParihar = true;
    } else {
      bhakootPts = 0;
    }
  }

  // 8. Nadi Guna (Max 8)
  const nadi1 = NAKSHATRA_NADI[nak1];
  const nadi2 = NAKSHATRA_NADI[nak2];
  let nadiPts = 0;
  let nadiDosha = false;
  let nadiParihar = false;

  if (nadi1 !== nadi2) {
    nadiPts = 8;
  } else {
    // Same Nadi creates Nadi Dosha unless cancelled by Parihar
    nadiDosha = true;
    // Classical Parihars:
    // a) Same Nakshatra but different Padas
    const pada1 = chart1?.nakshatraPada || 1;
    const pada2 = chart2?.nakshatraPada || 1;
    if (nak1 === nak2 && pada1 !== pada2) {
      nadiParihar = true;
      nadiPts = 8;
    } else if (rashi1 !== rashi2 && (lord1 === lord2 || maitriPts >= 4)) {
      // b) Different Moon signs with same lord or friendly lords
      nadiParihar = true;
      nadiPts = 8;
    } else {
      nadiPts = 0;
    }
  }

  const rawTotal = varnaPts + vashyaPts + taraPts + yoniPts + maitriPts + ganaPts + bhakootPts + nadiPts;
  const gunasMatched = Math.round(rawTotal * 10) / 10;

  let recommendation = 'Requires Remedies';
  if (gunasMatched >= 28) recommendation = 'Uttam (Excellent) Guna Milan';
  else if (gunasMatched >= 21) recommendation = 'Shreshtha (Good) Guna Milan';
  else if (gunasMatched >= 18) recommendation = 'Madhyam (Satisfactory) Guna Milan';

  return {
    gunasMatched,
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
    },
    doshaInfo: {
      nadiDosha,
      nadiParihar,
      bhakootDosha,
      bhakootParihar,
      ganaDosha: ganaPts === 0
    },
    astronomicalDetails: {
      person1: {
        rashiIndex: rashi1,
        rashiName: RASHI_NAMES[rashi1]?.eng,
        rashiSanskrit: RASHI_NAMES[rashi1]?.san,
        rashiLord: lord1,
        nakshatraIndex: nak1,
        nakshatraName: NAKSHATRAS[nak1],
        nadi: nadi1,
        gana: gana1
      },
      person2: {
        rashiIndex: rashi2,
        rashiName: RASHI_NAMES[rashi2]?.eng,
        rashiSanskrit: RASHI_NAMES[rashi2]?.san,
        rashiLord: lord2,
        nakshatraIndex: nak2,
        nakshatraName: NAKSHATRAS[nak2],
        nadi: nadi2,
        gana: gana2
      }
    }
  };
}

module.exports = {
  calculateAshtakootMatch,
  resolveRashiIndex,
  resolveNakshatraIndex,
  NAKSHATRAS,
  RASHI_NAMES
};
