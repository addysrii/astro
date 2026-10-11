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
  let year = 1998, month = 6, day = 15;

  if (typeof dobInput === 'string') {
    const cleanDob = dobInput.substring(0, 10); // Extract YYYY-MM-DD
    const parts = cleanDob.split('-');
    if (parts.length === 3) {
      year = parseInt(parts[0], 10) || 1998;
      month = parseInt(parts[1], 10) || 6;
      day = parseInt(parts[2], 10) || 15;
    }
  } else if (dobInput instanceof Date && !isNaN(dobInput.getTime())) {
    year = dobInput.getUTCFullYear();
    month = dobInput.getUTCMonth() + 1;
    day = dobInput.getUTCDate();
  }

  let hour = 12;
  let minute = 0;

  if (birthTimeInput && typeof birthTimeInput === 'string') {
    const cleanTime = birthTimeInput.trim().toUpperCase();
    const isUnknown = cleanTime.includes("DON'T KNOW") || cleanTime.includes('UNKNOWN') || cleanTime.includes('NOT SURE');

    if (!isUnknown) {
      const isPM = cleanTime.includes('PM');
      const isAM = cleanTime.includes('AM');
      const timeDigits = cleanTime.replace(/[^0-9:]/g, '');
      const parts = timeDigits.split(':');

      if (parts.length >= 1 && parts[0] !== '') {
        let h = parseInt(parts[0], 10) || 0;
        let m = parseInt(parts[1], 10) || 0;

        if (isPM && h < 12) h += 12;
        if (isAM && h === 12) h = 0;

        hour = Math.min(23, Math.max(0, h));
        minute = Math.min(59, Math.max(0, m));
      }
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
  // Official Chitra Paksha Lahiri Ayanamsha (23° 51' 25.5" at epoch J2000.0)
  const T = astronomyTime.ut / 36525.0;
  return 23.8570917 + (1.3969713 * T) + (0.0003086 * T * T);
}

/**
 * Performs astronomical Sidereal Lahiri Vedic Birth Chart calculation
 */
async function calculateVedicBirthChart(userData) {
  const { dob, birthTime, birthCity } = userData || {};
  
  if (!dob) throw new Error('Date of Birth (dob) is required.');
  if (!birthCity || !birthCity.trim()) throw new Error('Birth city (birthCity) is required for Vedic calculation.');

  const hasExactBirthTime = Boolean(
    birthTime &&
    birthTime.trim() &&
    !birthTime.toLowerCase().includes("don't know") &&
    !birthTime.toLowerCase().includes('unknown')
  );
  const effectiveBirthTime = hasExactBirthTime ? birthTime : '12:00 PM';

  // 1. Parse Local DateTime
  const parsed = parseDateTime(dob, effectiveBirthTime);
  const approxBirthDate = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day, parsed.hour, parsed.minute, 0));

  // 2. Resolve birthplace coordinates and exact historical timezone offset for that date
  const location = await resolveLocation(birthCity, approxBirthDate);

  // 3. Convert to exact UTC instant
  const utcDate = createUtcDate(parsed, location.tzOffsetMinutes);

  // 4. Astronomy Engine Time Object
  const astronomyTime = Astronomy.MakeTime(utcDate);

  // 5. Calculate Lahiri Ayanamsha
  const ayanamsa = calculateLahiriAyanamsa(astronomyTime);

  // 6. Calculate Tropical & Sidereal Sun Longitude (with aberration correction)
  const sunGeo = Astronomy.GeoVector(Astronomy.Body.Sun, astronomyTime, true);
  const sunTropical = Astronomy.Ecliptic(sunGeo).elon;
  const sunSidereal = (sunTropical - ayanamsa + 360) % 360;

  // 7. Calculate Tropical & Sidereal Moon Longitude (with aberration correction)
  const moonGeo = Astronomy.GeoVector(Astronomy.Body.Moon, astronomyTime, true);
  const moonTropical = Astronomy.Ecliptic(moonGeo).elon;
  const moonSidereal = (moonTropical - ayanamsa + 360) % 360;

  // 8. Calculate Lagna (Ascendant) Sidereal Longitude ONLY if birthTime is provided
  let lagnaSiderealNorm = null;
  let lagnaStr = null;
  let lagnaDegree = null;
  let lagnaDegreeFormatted = null;
  let lagnaIndex = null;
  let lagnaNakshatra = null;
  let lagnaNakshatraPada = null;
  let lagnaLord = null;
  let lagnaMeta = null;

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

    lagnaIndex = Math.floor(lagnaSiderealNorm / 30);
    const degWithinSign = lagnaSiderealNorm % 30;
    lagnaDegree = Math.round(degWithinSign * 100) / 100;
    const lagnaDegInt = Math.floor(degWithinSign);
    const lagnaMinInt = Math.floor((degWithinSign % 1) * 60);
    lagnaDegreeFormatted = `${lagnaDegInt}° ${lagnaMinInt < 10 ? '0' : ''}${lagnaMinInt}'`;

    const lagnaNakIdx = Math.floor(lagnaSiderealNorm / (360 / 27)) % 27;
    const lagnaNakRem = lagnaSiderealNorm % (360 / 27);
    lagnaNakshatra = NAKSHATRAS[lagnaNakIdx];
    lagnaNakshatraPada = Math.floor(lagnaNakRem / ((360 / 27) / 4)) + 1;

    lagnaMeta = RASHIS[lagnaIndex] || RASHIS[0];
    lagnaLord = lagnaMeta.swami;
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

  // 11. Calculate Sidereal Longitudes & House Placements for all 9 Navagrahas
  const baseHouseIndex = lagnaIndex !== null ? lagnaIndex : suryaIndex;
  const astronomyTimeNext = Astronomy.MakeTime(new Date(utcDate.getTime() + 3600000));

  const planetaryBodies = [
    { key: 'Sun', name: 'Surya', code: 'Su', body: Astronomy.Body.Sun, longitude: sunSidereal, rIndex: suryaIndex },
    { key: 'Moon', name: 'Chandra', code: 'Mo', body: Astronomy.Body.Moon, longitude: moonSidereal, rIndex: chandraIndex },
    { key: 'Mars', name: 'Mangal', code: 'Ma', body: Astronomy.Body.Mars },
    { key: 'Mercury', name: 'Budh', code: 'Me', body: Astronomy.Body.Mercury },
    { key: 'Jupiter', name: 'Guru', code: 'Ju', body: Astronomy.Body.Jupiter },
    { key: 'Venus', name: 'Shukra', code: 'Ve', body: Astronomy.Body.Venus },
    { key: 'Saturn', name: 'Shani', code: 'Sa', body: Astronomy.Body.Saturn },
    { key: 'Uranus', name: 'Prajapati', code: 'Ur', body: Astronomy.Body.Uranus },
    { key: 'Neptune', name: 'Varuna', code: 'Ne', body: Astronomy.Body.Neptune },
    { key: 'Pluto', name: 'Yama', code: 'Pl', body: Astronomy.Body.Pluto },
  ];

  const planets = planetaryBodies.map(p => {
    let sidereal = p.longitude;
    let rIndex = p.rIndex;
    let isRetrograde = false;

    if (sidereal === undefined) {
      const geo1 = Astronomy.GeoVector(p.body, astronomyTime, true);
      const tropical1 = Astronomy.Ecliptic(geo1).elon;
      sidereal = (tropical1 - ayanamsa + 360) % 360;
      rIndex = Math.floor(sidereal / 30);

      const geo2 = Astronomy.GeoVector(p.body, astronomyTimeNext, true);
      const tropical2 = Astronomy.Ecliptic(geo2).elon;
      const diff = (tropical2 - tropical1 + 360) % 360;
      isRetrograde = diff > 180;
    } else {
      const geo1 = Astronomy.GeoVector(p.body, astronomyTime, true);
      const geo2 = Astronomy.GeoVector(p.body, astronomyTimeNext, true);
      const diff = (Astronomy.Ecliptic(geo2).elon - Astronomy.Ecliptic(geo1).elon + 360) % 360;
      isRetrograde = diff > 180;
    }

    const houseNum = ((rIndex - baseHouseIndex + 12) % 12) + 1;
    const degWithinSign = sidereal % 30;
    const degInt = Math.floor(degWithinSign);
    const minInt = Math.floor((degWithinSign % 1) * 60);
    const degreeFormatted = `${degInt}° ${minInt < 10 ? '0' : ''}${minInt}'`;

    const nakIdx = Math.floor(sidereal / nakshatraSpan) % 27;
    const nakRem = sidereal % nakshatraSpan;
    const nakPada = Math.floor(nakRem / padaSpan) + 1;

    const formattedCode = isRetrograde ? `${p.code}(R)` : p.code;

    return {
      name: p.key,
      nameHindi: p.name,
      code: p.code,
      formattedCode,
      isRetrograde,
      longitude: Math.round(sidereal * 1000) / 1000,
      rashiDegree: Math.round(degWithinSign * 100) / 100,
      degreeFormatted,
      rashiIndex: rIndex,
      rashiName: RASHIS[rIndex].english,
      rashiSanskrit: RASHIS[rIndex].name,
      nakshatra: NAKSHATRAS[nakIdx],
      nakshatraPada: nakPada,
      house: houseNum
    };
  });

  // Rahu & Ketu (Moon's Nodes) - Always Retrograde (R) in Vedic Astrology
  const T = astronomyTime.ut / 36525.0;
  const meanNodeTropical = (125.044522 - 1934.136261 * T + 0.0020708 * T * T + (T * T * T) / 450000.0) % 360;
  const rahuTropical = (meanNodeTropical + 360) % 360;
  const rahuSidereal = (rahuTropical - ayanamsa + 360) % 360;
  const rahuRIndex = Math.floor(rahuSidereal / 30);
  const rahuHouse = ((rahuRIndex - baseHouseIndex + 12) % 12) + 1;
  const rahuDeg = rahuSidereal % 30;
  const rahuNakIdx = Math.floor(rahuSidereal / nakshatraSpan) % 27;
  const rahuNakRem = rahuSidereal % nakshatraSpan;
  const rahuNakPada = Math.floor(rahuNakRem / padaSpan) + 1;

  planets.push({
    name: 'Rahu',
    nameHindi: 'Rahu',
    code: 'Ra',
    formattedCode: 'Ra(R)',
    isRetrograde: true,
    longitude: Math.round(rahuSidereal * 1000) / 1000,
    rashiDegree: Math.round(rahuDeg * 100) / 100,
    degreeFormatted: `${Math.floor(rahuDeg)}° ${Math.floor((rahuDeg % 1) * 60)}'`,
    rashiIndex: rahuRIndex,
    rashiName: RASHIS[rahuRIndex].english,
    rashiSanskrit: RASHIS[rahuRIndex].name,
    nakshatra: NAKSHATRAS[rahuNakIdx],
    nakshatraPada: rahuNakPada,
    house: rahuHouse
  });

  const ketuSidereal = (rahuSidereal + 180) % 360;
  const ketuRIndex = Math.floor(ketuSidereal / 30);
  const ketuHouse = ((ketuRIndex - baseHouseIndex + 12) % 12) + 1;
  const ketuDeg = ketuSidereal % 30;
  const ketuNakIdx = Math.floor(ketuSidereal / nakshatraSpan) % 27;
  const ketuNakRem = ketuSidereal % nakshatraSpan;
  const ketuNakPada = Math.floor(ketuNakRem / padaSpan) + 1;

  planets.push({
    name: 'Ketu',
    nameHindi: 'Ketu',
    code: 'Ke',
    formattedCode: 'Ke(R)',
    isRetrograde: true,
    longitude: Math.round(ketuSidereal * 1000) / 1000,
    rashiDegree: Math.round(ketuDeg * 100) / 100,
    degreeFormatted: `${Math.floor(ketuDeg)}° ${Math.floor((ketuDeg % 1) * 60)}'`,
    rashiIndex: ketuRIndex,
    rashiName: RASHIS[ketuRIndex].english,
    rashiSanskrit: RASHIS[ketuRIndex].name,
    nakshatra: NAKSHATRAS[ketuNakIdx],
    nakshatraPada: ketuNakPada,
    house: ketuHouse
  });

  // 12. Mangal Dosha (Kuja Dosha) Analysis
  const marsPlanet = planets.find(p => p.name === 'Mars');
  const marsHouse = marsPlanet ? marsPlanet.house : 1;
  const isManglikHouse = [1, 4, 7, 8, 12].includes(marsHouse);
  const mangalDosha = {
    hasDosha: isManglikHouse,
    house: marsHouse,
    status: isManglikHouse ? 'Manglik (Kuja Dosha)' : 'Non-Manglik',
    description: isManglikHouse
      ? `Mars in the ${marsHouse}th house indicates high drive and passion requiring mindful communication in partnerships.`
      : `Mars is placed peacefully in House ${marsHouse}, indicating complete absence of Kuja (Mangal) Dosha.`
  };

  // 13. Vimshottari Mahadasha Calculation
  const DASHA_LORDS = [
    { lord: 'Ketu', years: 7 },
    { lord: 'Venus', years: 20 },
    { lord: 'Sun', years: 6 },
    { lord: 'Moon', years: 10 },
    { lord: 'Mars', years: 7 },
    { lord: 'Rahu', years: 18 },
    { lord: 'Jupiter', years: 16 },
    { lord: 'Saturn', years: 19 },
    { lord: 'Mercury', years: 17 }
  ];
  const birthDashaIndex = nakshatraIndex % 9;
  const birthLord = DASHA_LORDS[birthDashaIndex];
  const fractionElapsed = nakshatraRem / nakshatraSpan;
  const remainingYears = birthLord.years * (1 - fractionElapsed);

  const birthMs = utcDate.getTime();
  const nowMs = Date.now();
  const ageYears = Math.max(0, (nowMs - birthMs) / (1000 * 60 * 60 * 24 * 365.25));

  let currentLord = birthLord.lord;
  if (ageYears <= remainingYears) {
    currentLord = birthLord.lord;
  } else {
    let runningYearsPassed = remainingYears;
    let currIdx = (birthDashaIndex + 1) % 9;
    for (let i = 0; i < 20; i++) {
      const nextLord = DASHA_LORDS[currIdx];
      if (runningYearsPassed + nextLord.years >= ageYears) {
        currentLord = nextLord.lord;
        break;
      }
      runningYearsPassed += nextLord.years;
      currIdx = (currIdx + 1) % 9;
    }
  }

  const dashaInfo = {
    birthDasha: birthLord.lord,
    birthBalanceYears: Math.round(remainingYears * 10) / 10,
    currentMahadasha: currentLord
  };

  // 14. Elemental Balance (Tattva)
  const elementBalance = { Fire: 0, Earth: 0, Air: 0, Water: 0 };
  planets.forEach(p => {
    const el = RASHIS[p.rashiIndex].tattva.toLowerCase();
    if (el.includes('fire') || el.includes('agni')) elementBalance.Fire++;
    else if (el.includes('earth') || el.includes('prithvi')) elementBalance.Earth++;
    else if (el.includes('air') || el.includes('vayu')) elementBalance.Air++;
    else if (el.includes('water') || el.includes('jala')) elementBalance.Water++;
  });

  return {
    suryaRashi: suryaRashiStr,
    chandraRashi: chandraRashiStr,
    suryaIndex,
    chandraIndex,
    moonLongitude: Math.round(moonSidereal * 1000) / 1000,
    sunLongitude: Math.round(sunSidereal * 1000) / 1000,
    nakshatra: nakshatraName,
    nakshatraIndex,
    nakshatraPada,
    hasExactBirthTime,
    chartType: hasExactBirthTime ? 'LAGNA_D1' : 'SURYA_CHART',
    lagna: lagnaStr,
    lagnaIndex,
    lagnaDegree,
    lagnaDegreeFormatted,
    lagnaNakshatra,
    lagnaNakshatraPada,
    suryaSymbol: suryaMeta.symbol,
    suryaTattva: suryaMeta.tattva,
    suryaLord: suryaMeta.swami,
    chandraSymbol: chandraMeta.symbol,
    chandraTattva: chandraMeta.tattva,
    chandraLord: chandraMeta.swami,
    lagnaSymbol: (hasExactBirthTime && lagnaMeta) ? lagnaMeta.symbol : 'ASC',
    lagnaTattva: (hasExactBirthTime && lagnaMeta) ? lagnaMeta.tattva : 'Agni (Fire)',
    westernSunSign: RASHIS[Math.floor(sunTropical / 30) % 12]?.english || 'Aquarius',
    westernSunSymbol: RASHIS[Math.floor(sunTropical / 30) % 12]?.symbol || '♒︎',
    westernSunData: {
      name: RASHIS[Math.floor(sunTropical / 30) % 12]?.english || 'Aquarius',
      symbol: RASHIS[Math.floor(sunTropical / 30) % 12]?.symbol || '♒︎',
      tattva: RASHIS[Math.floor(sunTropical / 30) % 12]?.tattva || 'Vayu (Air)',
      longitude: Math.round(sunTropical * 1000) / 1000,
    },
    rashiSwami: chandraMeta.swami,
    tattva: chandraMeta.tattva,
    symbol: chandraMeta.symbol,
    primaryZodiacSign: chandraMeta.english, // Preferred Janma Rashi for Indian Astrology
    planets,
    mangalDosha,
    dashaInfo,
    elementBalance,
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
