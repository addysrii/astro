const NUMEROLOGY_MAP = {
  1: { planet: 'Sun (Surya)', traits: 'Leadership, independence, ambition, pioneering spirit.' },
  2: { planet: 'Moon (Chandra)', traits: 'Intuition, diplomacy, sensitivity, cooperation and harmony.' },
  3: { planet: 'Jupiter (Guru)', traits: 'Creativity, self-expression, wisdom, optimism and joy.' },
  4: { planet: 'Rahu', traits: 'Innovation, rebellion, discipline, practicality and uniqueness.' },
  5: { planet: 'Mercury (Budha)', traits: 'Intelligence, adaptability, communication skill, versatility.' },
  6: { planet: 'Venus (Shukra)', traits: 'Love, beauty, harmony, artistic flair, magnetic attraction.' },
  7: { planet: 'Ketu', traits: 'Spirituality, analytical mind, mystery, deep introspection.' },
  8: { planet: 'Saturn (Shani)', traits: 'Authority, karma, material success, perseverance and patience.' },
  9: { planet: 'Mars (Mangal)', traits: 'Courage, vitality, compassion, passion and defensive strength.' }
};

function getMulank(dobString) {
  if (!dobString) return 1;
  const date = new Date(dobString);
  if (isNaN(date.getTime())) return 1;
  const day = date.getUTCDate();
  let sum = day;
  while (sum > 9) {
    sum = sum.toString().split('').reduce((acc, d) => acc + parseInt(d), 0);
  }
  return sum;
}

function getBhagyank(dobString) {
  if (!dobString) return 1;
  const date = new Date(dobString);
  if (isNaN(date.getTime())) return 1;
  const day = date.getUTCDate();
  const month = date.getUTCMonth() + 1;
  const year = date.getUTCFullYear();
  
  const fullStr = `${day}${month}${year}`;
  let sum = fullStr.split('').reduce((acc, char) => {
    const digit = parseInt(char);
    return isNaN(digit) ? acc : acc + digit;
  }, 0);
  
  while (sum > 9) {
    sum = sum.toString().split('').reduce((acc, d) => acc + parseInt(d), 0);
  }
  return sum;
}

function getNumerologyDetails(number) {
  return NUMEROLOGY_MAP[number] || { planet: 'Unknown', traits: 'Balanced and unique cosmic traits.' };
}

module.exports = {
  getMulank,
  getBhagyank,
  getNumerologyDetails
};
