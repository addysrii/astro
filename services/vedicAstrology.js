// Real Deterministic Vedic Astrology & Sidereal Astronomical Calculation Service
const Astronomy = require('astronomy-engine');
const { resolveLocation } = require('./locationService');

const RASHIS = [
  { name: 'Mesha', english: 'Aries', swami: 'Mangal (Mars)', tattva: 'Agni (Fire)', symbol: '♈︎' },
  { name: 'Vrishabha', english: 'Taurus', swami: 'Shukra (Venus)', tattva: 'Prithvi (Earth)', symbol: '♉︎' },
  { name: 'Mithuna', english: 'Gemini', swami: 'Budh (Mercury)', tattva: 'Vayu (Air)', symbol: '♊︎' },
  { name: 'Karka', english: 'Cancer', swami: 'Chandra (Moon)', tattva: 'Jala (Water)', symbol: '♋︎' },
  { name: 'Simha', english: 'Leo', swami: 'Surya (Sun)', tattva: 'Agni (Fire)', symbol: '♌︎' },
  { name: 'Kanya', english: 'Virgo', swami: 'Budh (Mercury)', tattva: 'Prithvi (Earth)', symbol: '♍︎' },
  { name: 'Tula', english: 'Libra', swami: 'Shukra (Venus)', tattva: 'Vayu (Air)', symbol: '♎︎' },
  { name: 'Vrishchika', english: 'Scorpio', swami: 'Mangal (Mars)', tattva: 'Jala (Water)', symbol: '♏︎' },
  { name: 'Dhanu', english: 'Sagittarius', swami: 'Guru (Jupiter)', tattva: 'Agni (Fire)', symbol: '♐︎' },
  { name: 'Makara', english: 'Capricorn', swami: 'Shani (Saturn)', tattva: 'Prithvi (Earth)', symbol: '♑︎' },
  { name: 'Kumbha', english: 'Aquarius', swami: 'Shani (Saturn)', tattva: 'Vayu (Air)', symbol: '♒︎' },
  { name: 'Meena', english: 'Pisces', swami: 'Guru (Jupiter)', tattva: 'Jala (Water)', symbol: '♓︎' }
];

const NAKSHATRAS = [
  'Ashwini', 'Bharani', 'Krittika', 'Rohini', 'Mrigashira', 'Ardra',
  'Punarvasu', 'Pushya', 'Ashlesha', 'Magha', 'Purva Phalguni', 'Uttara Phalguni',
  'Hasta', 'Chitra', 'Swati', 'Vishakha', 'Anuradha', 'Jyeshtha',
  'Mula', 'Purva Ashadha', 'Uttara Ashadha', 'Shravana', 'Dhanishta', 'Shatabhisha',
  'Purva Bhadrapada', 'Uttara Bhadrapada', 'Revati'
];

/**
 * Parses DOB and 12-hour / 24-hour birth time string accurately into Local components
 */
function parseDateTime(dobInput, birthTimeInput) {
  if (!dobInput) {
    throw new Error('Date of Birth is required.');
  }

  let year, month, day;
  if (typeof dobInput === 'string') {
    const cleanDob = dobInput.substring(0, 10); // Extract YYYY-MM-DD
    const parts = cleanDob.split('-');
    if (parts.length === 3) {
      year = parseInt(parts[0], 10);
      month = parseInt(parts[1], 10);
      day = parseInt(parts[2], 10);
    }
  } else if (dobInput instanceof Date && !isNaN(dobInput.getTime())) {
    year = dobInput.getUTCFullYear();
    month = dobInput.getUTCMonth() + 1;
    day = dobInput.getUTCDate();
  }

  if (!year || !month || !day) {
    throw new Error('Invalid Date of Birth format.');
  }

  let hour = 12;
  let minute = 0;

  if (birthTimeInput && typeof birthTimeInput === 'string') {
    const cleanTime = birthTimeInput.trim().toUpperCase();
    const isPM = cleanTime.includes('PM');
    const isAM = cleanTime.includes('AM');
    const timeDigits = cleanTime.replace(/[^0-9:]/g, '');
    const parts = timeDigits.split(':');

    if (parts.length >= 1) {
      let h = parseInt(parts[0], 10) || 0;
      let m = parseInt(parts[1], 10) || 0;

      if (isPM && h < 12) h += 12;
      if (isAM && h === 12) h = 0;

      hour = Math.min(23, Math.max(0, h));
      minute = Math.min(59, Math.max(0, m));
    }
  }

  return { year, month, day, hour, minute };
}

/**
 * Converts local date, time, and timezone offset to UTC Date object
 */
function createUtcDate(parsed, tzOffsetMinutes) {
  // Local time minus timezone offset gives UTC time
  const localMs = Date.UTC(parsed.year, parsed.month - 1, parsed.day, parsed.hour, parsed.minute, 0);
  const utcMs = localMs - (tzOffsetMinutes * 60 * 1000);
  return new Date(utcMs);
}

/**
 * Calculates Lahiri Ayanamsha in degrees for a given Astronomy.AstroTime object
 */
function calculateLahiriAyanamsa(astronomyTime) {
  // Astronomy.AstroTime.ut is days relative to J2000.0 (2000-01-01 12:00 UTC)
  const T = astronomyTime.ut / 36525.0;
  return 23.85305556 + (1.3969713 * T) + (0.0003086 * T * T);
}

/**
 * Performs astronomical Sidereal Lahiri Vedic Birth Chart calculation
 */
async function calculateVedicBirthChart(userData) {
  const { dob, birthTime, birthCity } = userData || {};
  
  if (!dob) throw new Error('Date of Birth (dob) is required.');
  if (!birthCity || !birthCity.trim()) throw new Error('Birth city (birthCity) is required for Vedic calculation.');

  const hasExactBirthTime = Boolean(birthTime && birthTime.trim());
  const effectiveBirthTime = hasExactBirthTime ? birthTime : '12:00 PM';

  // 1. Resolve birthplace coordinates and timezone
  const location = await resolveLocation(birthCity);

  // 2. Parse Local DateTime
  const parsed = parseDateTime(dob, effectiveBirthTime);

  // 3. Convert to exact UTC instant
  const utcDate = createUtcDate(parsed, location.tzOffsetMinutes);

  // 4. Astronomy Engine Time Object
  const astronomyTime = Astronomy.MakeTime(utcDate);

  // 5. Calculate Lahiri Ayanamsha
  const ayanamsa = calculateLahiriAyanamsa(astronomyTime);

  // 6. Calculate Tropical & Sidereal Sun Longitude
  const sunGeo = Astronomy.GeoVector(Astronomy.Body.Sun, astronomyTime, false);
  const sunTropical = Astronomy.Ecliptic(sunGeo).elon;
  const sunSidereal = (sunTropical - ayanamsa + 360) % 360;

  // 7. Calculate Tropical & Sidereal Moon Longitude
  const moonGeo = Astronomy.GeoVector(Astronomy.Body.Moon, astronomyTime, false);
  const moonTropical = Astronomy.Ecliptic(moonGeo).elon;
  const moonSidereal = (moonTropical - ayanamsa + 360) % 360;

  // 8. Calculate Lagna (Ascendant) Sidereal Longitude ONLY if birthTime is provided
  let lagnaSiderealNorm = null;
  let lagnaStr = null;
  let lagnaDegree = null;

  if (hasExactBirthTime) {
    const gast = Astronomy.SiderealTime(astronomyTime) * 15.0; // degrees
    const ramc = (gast + location.lon + 360) % 360;
    const T = astronomyTime.ut / 36525.0;
    const eps = 23.439291 - 0.0130042 * T; // Obliquity of ecliptic

    const radRamc = (ramc * Math.PI) / 180;
    const radEps = (eps * Math.PI) / 180;
    const radLat = (location.lat * Math.PI) / 180;

    // Spherical trigonometry for Eastern Horizon (Ascendant)
    const y = Math.cos(radRamc);
    const x = -Math.sin(radRamc) * Math.cos(radEps) - Math.tan(radLat) * Math.sin(radEps);
    const tropicalAsc = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
    const lagnaSidereal = (tropicalAsc - ayanamsa + 360) % 360;
    lagnaSiderealNorm = ((lagnaSidereal % 360) + 360) % 360;

    const lagnaIndex = Math.floor(lagnaSiderealNorm / 30);
    lagnaDegree = Math.round((lagnaSiderealNorm % 30) * 100) / 100;
    const lagnaMeta = RASHIS[lagnaIndex] || RASHIS[0];
    lagnaStr = `${lagnaMeta.name} (${lagnaMeta.english})`;
  }

  // 9. Derive Rashis
  const suryaIndex = Math.floor(sunSidereal / 30);
  const chandraIndex = Math.floor(moonSidereal / 30);

  const suryaMeta = RASHIS[suryaIndex] || RASHIS[0];
  const chandraMeta = RASHIS[chandraIndex] || RASHIS[0];

  // 10. Derive Nakshatra & Pada
  const nakshatraSpan = 360 / 27; // 13.333333 degrees
  const padaSpan = nakshatraSpan / 4; // 3.333333 degrees

  const nakshatraIndex = Math.floor(moonSidereal / nakshatraSpan) % 27;
  const nakshatraName = NAKSHATRAS[nakshatraIndex];
  const nakshatraRem = moonSidereal % nakshatraSpan;
  const nakshatraPada = Math.floor(nakshatraRem / padaSpan) + 1;

  // Bilingual Rashi Formats
  const suryaRashiStr = `${suryaMeta.name} (${suryaMeta.english})`;
  const chandraRashiStr = `${chandraMeta.name} (${chandraMeta.english})`;

  return {
    suryaRashi: suryaRashiStr,
    chandraRashi: chandraRashiStr,
    moonLongitude: Math.round(moonSidereal * 1000) / 1000,
    sunLongitude: Math.round(sunSidereal * 1000) / 1000,
    nakshatra: nakshatraName,
    nakshatraIndex,
    nakshatraPada,
    lagna: lagnaStr,
    lagnaDegree,
    rashiSwami: chandraMeta.swami,
    tattva: chandraMeta.tattva,
    symbol: chandraMeta.symbol,
    primaryZodiacSign: chandraMeta.english, // Preferred Janma Rashi for Indian Astrology
    // Debug & Calculation Metadata
    calculationMeta: {
      location,
      parsedLocal: parsed,
      utcIso: utcDate.toISOString(),
      julianDate: 2451545.0 + astronomyTime.ut,
      lahiriAyanamsa: Math.round(ayanamsa * 10000) / 10000
    }
  };
}

module.exports = {
  calculateVedicBirthChart,
  parseDateTime,
  createUtcDate,
  calculateLahiriAyanamsa,
  RASHIS,
  NAKSHATRAS
};
