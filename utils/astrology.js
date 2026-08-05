// Indian (Vedic / Sidereal) Astrology Calculation Utility

const VEDIC_ZODIAC_SIGNS = [
  { name: 'Aries', rashi: 'Mesha', hindi: 'मेष', lord: 'Mangal (Mars)', tattva: 'Agni (Fire)', startMonth: 4, startDay: 14, endMonth: 5, endDay: 14 },
  { name: 'Taurus', rashi: 'Vrishabha', hindi: 'वृषभ', lord: 'Shukra (Venus)', tattva: 'Prithvi (Earth)', startMonth: 5, startDay: 15, endMonth: 6, endDay: 14 },
  { name: 'Gemini', rashi: 'Mithuna', hindi: 'मिथुन', lord: 'Budh (Mercury)', tattva: 'Vayu (Air)', startMonth: 6, startDay: 15, endMonth: 7, endDay: 15 },
  { name: 'Cancer', rashi: 'Karka', hindi: 'कर्क', lord: 'Chandra (Moon)', tattva: 'Jala (Water)', startMonth: 7, startDay: 16, endMonth: 8, endDay: 16 },
  { name: 'Leo', rashi: 'Simha', hindi: 'सिंह', lord: 'Surya (Sun)', tattva: 'Agni (Fire)', startMonth: 8, startDay: 17, endMonth: 9, endDay: 16 },
  { name: 'Virgo', rashi: 'Kanya', hindi: 'कन्या', lord: 'Budh (Mercury)', tattva: 'Prithvi (Earth)', startMonth: 9, startDay: 17, endMonth: 10, endDay: 16 },
  { name: 'Libra', rashi: 'Tula', hindi: 'तुला', lord: 'Shukra (Venus)', tattva: 'Vayu (Air)', startMonth: 10, startDay: 17, endMonth: 11, endDay: 15 },
  { name: 'Scorpio', rashi: 'Vrishchika', hindi: 'वृश्चिक', lord: 'Mangal (Mars)', tattva: 'Jala (Water)', startMonth: 11, startDay: 16, endMonth: 12, endDay: 15 },
  { name: 'Sagittarius', rashi: 'Dhanu', hindi: 'धनु', lord: 'Guru (Jupiter)', tattva: 'Agni (Fire)', startMonth: 12, startDay: 16, endMonth: 1, endDay: 14 },
  { name: 'Capricorn', rashi: 'Makara', hindi: 'मकर', lord: 'Shani (Saturn)', tattva: 'Prithvi (Earth)', startMonth: 1, startDay: 15, endMonth: 2, endDay: 12 },
  { name: 'Aquarius', rashi: 'Kumbha', hindi: 'कुंभ', lord: 'Shani (Saturn)', tattva: 'Vayu (Air)', startMonth: 2, startDay: 13, endMonth: 3, endDay: 14 },
  { name: 'Pisces', rashi: 'Meena', hindi: 'मीन', lord: 'Guru (Jupiter)', tattva: 'Jala (Water)', startMonth: 3, startDay: 15, endMonth: 4, endDay: 13 }
];

const ELEMENTS = {
  Aries: 'Fire', Leo: 'Fire', Sagittarius: 'Fire',
  Taurus: 'Earth', Virgo: 'Earth', Capricorn: 'Earth',
  Gemini: 'Air', Libra: 'Air', Aquarius: 'Air',
  Cancer: 'Water', Scorpio: 'Water', Pisces: 'Water'
};

/**
 * Calculates Vedic Sidereal Zodiac Sign (Surya Rashi) from Date of Birth
 */
function getZodiacSign(dateString) {
  if (!dateString) return 'Pisces';
  const date = new Date(dateString);
  if (isNaN(date.getTime())) return 'Pisces';

  const m = date.getUTCMonth() + 1;
  const d = date.getUTCDate();

  for (const sign of VEDIC_ZODIAC_SIGNS) {
    if (sign.startMonth === m && d >= sign.startDay) {
      return sign.name;
    }
    if (sign.endMonth === m && d <= sign.endDay) {
      return sign.name;
    }
  }

  if (m === 12 && d >= 16) return 'Sagittarius';
  if (m === 1 && d <= 14) return 'Sagittarius';

  return 'Pisces';
}

function getVedicSignDetails(signName) {
  if (!signName) return VEDIC_ZODIAC_SIGNS.find(s => s.name === 'Pisces');
  const found = VEDIC_ZODIAC_SIGNS.find(
    s => s.name.toLowerCase() === signName.toLowerCase() || s.rashi.toLowerCase() === signName.toLowerCase()
  );
  return found || VEDIC_ZODIAC_SIGNS.find(s => s.name === 'Pisces');
}

function getZodiacCompatibility(sign1, sign2) {
  if (!sign1 || !sign2) return 70;
  if (sign1 === sign2) return 92;

  const e1 = ELEMENTS[sign1] || 'Water';
  const e2 = ELEMENTS[sign2] || 'Water';

  if (e1 === e2) return 95;
  if (
    (e1 === 'Fire' && e2 === 'Air') || (e1 === 'Air' && e2 === 'Fire') ||
    (e1 === 'Earth' && e2 === 'Water') || (e1 === 'Water' && e2 === 'Earth')
  ) {
    return 88;
  }
  return 68;
}

module.exports = {
  getZodiacSign,
  getVedicSignDetails,
  getZodiacCompatibility,
  VEDIC_ZODIAC_SIGNS,
  ELEMENTS
};
