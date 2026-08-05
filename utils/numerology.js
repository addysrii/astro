// Deterministic Vedic Numerology Module (Mulank, Bhagyank, Namank)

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

/**
 * Extracts YYYY, MM, DD safely from MongoDB ISO DOB string without calendar date shift
 */
function parseDobParts(dobString) {
  if (!dobString) return null;
  let str = '';
  if (typeof dobString === 'string') {
    str = dobString.substring(0, 10);
  } else if (dobString instanceof Date && !isNaN(dobString.getTime())) {
    str = dobString.toISOString().substring(0, 10);
  }
  const parts = str.split('-');
  if (parts.length === 3) {
    const year = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10);
    const day = parseInt(parts[2], 10);
    if (year && month && day) {
      return { year, month, day };
    }
  }
  return null;
}

function getMulank(dobString) {
  const p = parseDobParts(dobString);
  if (!p) return 1;
  let sum = p.day;
  while (sum > 9) {
    sum = sum.toString().split('').reduce((acc, d) => acc + parseInt(d, 10), 0);
  }
  return sum;
}

function getBhagyank(dobString) {
  const p = parseDobParts(dobString);
  if (!p) return 1;
  const fullStr = `${p.day}${p.month}${p.year}`;
  let sum = fullStr.split('').reduce((acc, char) => {
    const digit = parseInt(char, 10);
    return isNaN(digit) ? acc : acc + digit;
  }, 0);
  
  while (sum > 9) {
    sum = sum.toString().split('').reduce((acc, d) => acc + parseInt(d, 10), 0);
  }
  return sum;
}

function getNamank(name) {
  if (!name || typeof name !== 'string') return 5;
  const map = { a:1, j:1, s:1, b:2, k:2, t:2, c:3, l:3, u:3, d:4, m:4, v:4, e:5, n:5, w:5, f:6, o:6, x:6, g:7, p:7, y:7, h:8, q:8, z:8, i:9, r:9 };
  const str = name.toLowerCase().replace(/[^a-z]/g, '');
  let sum = 0;
  for (let i = 0; i < str.length; i++) {
    sum += map[str[i]] || 1;
  }
  while (sum > 9) {
    sum = sum.toString().split('').reduce((acc, d) => acc + parseInt(d, 10), 0);
  }
  return sum || 5;
}

function calculateNumerologyMatch(dob1, dob2, name1, name2) {
  const mulank1 = getMulank(dob1);
  const mulank2 = getMulank(dob2);
  const bhagyank1 = getBhagyank(dob1);
  const bhagyank2 = getBhagyank(dob2);
  const namank1 = getNamank(name1);
  const namank2 = getNamank(name2);

  const friendlyNumbers = {
    1: [1, 2, 3, 5, 7, 9],
    2: [1, 2, 3, 4, 7],
    3: [1, 2, 3, 5, 6, 9],
    4: [2, 4, 5, 6, 8],
    5: [1, 3, 4, 5, 6, 8],
    6: [3, 4, 5, 6, 7, 9],
    7: [1, 2, 6, 7, 8],
    8: [4, 5, 7, 8],
    9: [1, 3, 6, 9]
  };

  let mulankScore = friendlyNumbers[mulank1]?.includes(mulank2) ? 92 : 65;
  if (mulank1 === mulank2) mulankScore = 95;

  let bhagyankScore = friendlyNumbers[bhagyank1]?.includes(bhagyank2) ? 90 : 60;
  if (bhagyank1 === bhagyank2) bhagyankScore = 96;

  let namankScore = friendlyNumbers[namank1]?.includes(namank2) ? 88 : 65;

  const totalScore = Math.round((mulankScore * 0.4) + (bhagyankScore * 0.4) + (namankScore * 0.2));

  return {
    score: totalScore,
    mulank1,
    mulank2,
    bhagyank1,
    bhagyank2,
    namank1,
    namank2,
    mulankDetails1: NUMEROLOGY_MAP[mulank1],
    mulankDetails2: NUMEROLOGY_MAP[mulank2],
    summary: `Mulank ${mulank1} & ${mulank2} with Life Path ${bhagyank1} & ${bhagyank2}`
  };
}

module.exports = {
  getMulank,
  getBhagyank,
  getNamank,
  calculateNumerologyMatch,
  NUMEROLOGY_MAP
};
