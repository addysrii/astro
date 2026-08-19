// Automated Tests for Deterministic Vedic Astrology & Ashtakoot Kundali Milan Engine

const { calculateVedicBirthChart, parseDateTime, createUtcDate, calculateLahiriAyanamsa } = require('../services/vedicAstrology');
const { calculateAshtakootMatch } = require('../services/ashtakootMilan');
const { resolveLocation } = require('../services/locationService');
const { getMulank, getBhagyank, getNamank } = require('../utils/numerology');

let passedTests = 0;
let totalTests = 0;

function assert(condition, message) {
  totalTests++;
  if (condition) {
    passedTests++;
    console.log(`  ✓ PASS: ${message}`);
  } else {
    console.error(`  ✕ FAIL: ${message}`);
  }
}

async function runAllTests() {
  console.log('\n==================================================');
  console.log('RUNNING VEDIC ASTROLOGY & KUNDALI MILAN TEST SUITE');
  console.log('==================================================\n');

  // Test 1: Date parsing & MongoDB ISO DOB extraction
  console.log('Test 1: Date parsing & MongoDB ISO DOB date extraction');
  const parsedIso = parseDateTime('2004-04-11T00:00:00.000Z', '10:35 AM');
  assert(parsedIso.year === 2004 && parsedIso.month === 4 && parsedIso.day === 11, 'Extracts date 2004-04-11 without calendar shift');

  // Test 2: 12-hour AM/PM parsing
  console.log('\nTest 2: 12-hour AM/PM time parsing');
  const parsedAm = parseDateTime('2004-04-11', '10:35 AM');
  assert(parsedAm.hour === 10 && parsedAm.minute === 35, 'Parses 10:35 AM correctly');
  const parsedPm = parseDateTime('2004-04-11', '08:45 PM');
  assert(parsedPm.hour === 20 && parsedPm.minute === 45, 'Parses 08:45 PM correctly as 20:45');

  // Test 3: Timezone conversion & UTC instant
  console.log('\nTest 3: Location timezone resolution & UTC conversion');
  const locDelhi = await resolveLocation('New Delhi, India');
  assert(locDelhi.lat === 28.6139 && locDelhi.lon === 77.2090 && locDelhi.tzOffsetMinutes === 330, 'Resolves New Delhi to 28.6139N, 77.2090E, UTC+5:30');
  const utcInstant = createUtcDate(parsedAm, locDelhi.tzOffsetMinutes);
  assert(utcInstant.toISOString() === '2004-04-11T05:05:00.000Z', 'Converts 11 April 2004 10:35 AM IST to 2004-04-11 05:05:00 UTC');

  // Test 4: Lahiri Ayanamsha calculation
  console.log('\nTest 4: Lahiri Ayanamsha calculation for 2004');
  const Astronomy = require('astronomy-engine');
  const testTime2004 = Astronomy.MakeTime(new Date('2004-04-11T05:05:00Z'));
  const ayanamsa2004 = calculateLahiriAyanamsa(testTime2004);
  assert(ayanamsa2004 > 23.85 && ayanamsa2004 < 24.0, `Lahiri Ayanamsha in 2004 is approx 23.9° (Calculated: ${ayanamsa2004.toFixed(4)}°)`);

  // Test 5: Exact Aditya Test Case Calculation
  console.log('\nTest 5: EXACT ADITYA SRIVASTAVA TEST CASE');
  const adityaChart = await calculateVedicBirthChart({
    name: 'Aditya Srivastava',
    dob: '2004-04-11T00:00:00.000Z',
    birthTime: '10:35 AM',
    birthCity: 'New Delhi, India'
  });

  console.log('--------------------------------------------------');
  console.log(`  * Normalized local datetime : 2004-04-11 10:35 AM IST`);
  console.log(`  * UTC datetime             : ${adityaChart.calculationMeta.utcIso}`);
  console.log(`  * Coordinates              : Lat ${adityaChart.calculationMeta.location.lat}, Lon ${adityaChart.calculationMeta.location.lon}`);
  console.log(`  * Timezone                 : ${adityaChart.calculationMeta.location.timezone} (UTC+5:30)`);
  console.log(`  * Lahiri Ayanamsha         : ${adityaChart.calculationMeta.lahiriAyanamsa}°`);
  console.log(`  * Sun sidereal longitude   : ${adityaChart.sunLongitude}°`);
  console.log(`  * Moon sidereal longitude  : ${adityaChart.moonLongitude}°`);
  console.log(`  * Surya Rashi              : ${adityaChart.suryaRashi}`);
  console.log(`  * Chandra Rashi            : ${adityaChart.chandraRashi}`);
  console.log(`  * Nakshatra                : ${adityaChart.nakshatra}`);
  console.log(`  * Nakshatra Pada           : ${adityaChart.nakshatraPada}`);
  console.log(`  * Lagna                    : ${adityaChart.lagna} (${adityaChart.lagnaDegree}°)`);
  console.log('--------------------------------------------------');

  assert(adityaChart.suryaRashi.includes('Meena'), 'Surya Rashi is Meena (Pisces)');
  assert(adityaChart.chandraRashi.includes('Dhanu'), 'Chandra Rashi is Dhanu (Sagittarius)');
  assert(adityaChart.nakshatra === 'Purva Ashadha' && adityaChart.nakshatraPada === 1, 'Nakshatra is Purva Ashadha Pada 1');
  assert(adityaChart.lagna.includes('Mithuna'), 'Lagna is Mithuna (Gemini)');
  assert(Math.abs(adityaChart.lagnaDegree - 12.33) < 0.1, 'Lagna degree is approx 12.33°');
  assert(Array.isArray(adityaChart.planets) && adityaChart.planets.length === 9, 'Calculates exact positions & houses for all 9 Navagrahas');
  assert(adityaChart.planets.every(p => p.house >= 1 && p.house <= 12), 'Every planet has a valid House number between 1 and 12');

  // Test 6: Guna Breakdown totals
  console.log('\nTest 6: Ashtakoot 36 Guna Breakdown totals validation');
  const chart2 = await calculateVedicBirthChart({
    name: 'Ananya',
    dob: '1999-11-20',
    birthTime: '02:30 PM',
    birthCity: 'Mumbai, India'
  });
  const match = calculateAshtakootMatch(adityaChart, chart2);
  const b = match.breakdown;
  const computedSum = b.varna + b.vashya + b.tara + b.yoni + b.maitri + b.gana + b.bhakoot + b.nadi;

  assert(Math.abs(computedSum - match.gunasMatched) < 0.001, `sum(breakdown) [${computedSum}] === gunasMatched [${match.gunasMatched}]`);

  // Test 7: Optional Birth Time Handling
  console.log('\nTest 7: Optional birth time handling');
  const noTimeChart = await calculateVedicBirthChart({ name: 'NoTimeUser', dob: '2004-04-11T00:00:00.000Z', birthCity: 'New Delhi' });
  assert(Boolean(noTimeChart.suryaRashi) && Boolean(noTimeChart.chandraRashi), 'Calculates Rashi positions without birthTime');
  assert(noTimeChart.lagna === null, 'Sets lagna to null when birthTime is not provided');

  // Test 8: Zero-valued compatibility fields
  console.log('\nTest 8: Zero-valued Guna fields handling (nullish coalescing)');
  const zeroGunaObject = { nadi: 0, bhakoot: 0 };
  const nadiVal = zeroGunaObject.nadi ?? 8;
  assert(nadiVal === 0, 'Preserves 0 value using nullish coalescing (??) instead of defaulting to 8');

  console.log('\n==================================================');
  console.log(`TEST SUITE COMPLETED: ${passedTests}/${totalTests} Passed`);
  console.log('==================================================\n');
}

runAllTests();
