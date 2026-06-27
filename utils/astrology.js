const ZODIAC_SIGNS = [
  { name: 'Capricorn', startMonth: 12, startDay: 22, endMonth: 1, endDay: 19 },
  { name: 'Aquarius', startMonth: 1, startDay: 20, endMonth: 2, endDay: 18 },
  { name: 'Pisces', startMonth: 2, startDay: 19, endMonth: 3, endDay: 20 },
  { name: 'Aries', startMonth: 3, startDay: 21, endMonth: 4, endDay: 19 },
  { name: 'Taurus', startMonth: 4, startDay: 20, endMonth: 5, endDay: 20 },
  { name: 'Gemini', startMonth: 5, startDay: 21, endMonth: 6, endDay: 20 },
  { name: 'Cancer', startMonth: 6, startDay: 21, endMonth: 7, endDay: 22 },
  { name: 'Leo', startMonth: 7, startDay: 23, endMonth: 8, endDay: 22 },
  { name: 'Virgo', startMonth: 8, startDay: 23, endMonth: 9, endDay: 22 },
  { name: 'Libra', startMonth: 9, startDay: 23, endMonth: 10, endDay: 22 },
  { name: 'Scorpio', startMonth: 10, startDay: 23, endMonth: 11, endDay: 21 },
  { name: 'Sagittarius', startMonth: 11, startDay: 22, endMonth: 12, endDay: 21 }
];

const ELEMENTS = {
  Aries: 'Fire', Leo: 'Fire', Sagittarius: 'Fire',
  Taurus: 'Earth', Virgo: 'Earth', Capricorn: 'Earth',
  Gemini: 'Air', Libra: 'Air', Aquarius: 'Air',
  Cancer: 'Water', Scorpio: 'Water', Pisces: 'Water'
};

function getZodiacSign(dateString) {
  if (!dateString) return 'Aries';
  const date = new Date(dateString);
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();

  for (const sign of ZODIAC_SIGNS) {
    if (sign.startMonth === month && day >= sign.startDay) {
      return sign.name;
    }
    if (sign.endMonth === month && day <= sign.endDay) {
      return sign.name;
    }
  }
  
  if (month === 12 && day >= 22) return 'Capricorn';
  if (month === 1 && day <= 19) return 'Capricorn';

  return 'Aries';
}

function getZodiacCompatibility(sign1, sign2) {
  if (!sign1 || !sign2) return 70;
  
  if (sign1 === sign2) return 90;

  const element1 = ELEMENTS[sign1];
  const element2 = ELEMENTS[sign2];

  if (!element1 || !element2) return 70;

  if (element1 === element2) return 95;

  if (
    (element1 === 'Fire' && element2 === 'Air') ||
    (element1 === 'Air' && element2 === 'Fire') ||
    (element1 === 'Earth' && element2 === 'Water') ||
    (element1 === 'Water' && element2 === 'Earth')
  ) {
    return 85;
  }

  const opposites = {
    Aries: 'Libra', Libra: 'Aries',
    Taurus: 'Scorpio', Scorpio: 'Taurus',
    Gemini: 'Sagittarius', Sagittarius: 'Gemini',
    Cancer: 'Capricorn', Capricorn: 'Cancer',
    Leo: 'Aquarius', Aquarius: 'Leo',
    Virgo: 'Pisces', Pisces: 'Virgo'
  };

  if (opposites[sign1] === sign2) {
    return 75;
  }

  const squares = {
    Aries: ['Cancer', 'Capricorn'],
    Taurus: ['Leo', 'Aquarius'],
    Gemini: ['Virgo', 'Pisces'],
    Cancer: ['Aries', 'Libra'],
    Leo: ['Taurus', 'Scorpio'],
    Virgo: ['Gemini', 'Sagittarius'],
    Libra: ['Cancer', 'Capricorn'],
    Scorpio: ['Leo', 'Aquarius'],
    Sagittarius: ['Virgo', 'Pisces'],
    Capricorn: ['Aries', 'Libra'],
    Aquarius: ['Taurus', 'Scorpio'],
    Pisces: ['Gemini', 'Sagittarius']
  };

  if (squares[sign1]?.includes(sign2)) {
    return 50;
  }

  return 65;
}

module.exports = {
  getZodiacSign,
  getZodiacCompatibility,
  ELEMENTS
};
