// Location Service: Resolves birthplace string into latitude, longitude, and IANA timezone name.

const LOCATION_DATABASE = {
  'new delhi': { name: 'New Delhi, India', lat: 28.6139, lon: 77.2090, timezone: 'Asia/Kolkata', tzOffsetMinutes: 330 },
  'delhi': { name: 'Delhi, India', lat: 28.7041, lon: 77.1025, timezone: 'Asia/Kolkata', tzOffsetMinutes: 330 },
  'mumbai': { name: 'Mumbai, India', lat: 19.0760, lon: 72.8777, timezone: 'Asia/Kolkata', tzOffsetMinutes: 330 },
  'pune': { name: 'Pune, India', lat: 18.5204, lon: 73.8567, timezone: 'Asia/Kolkata', tzOffsetMinutes: 330 },
  'bengaluru': { name: 'Bengaluru, India', lat: 12.9716, lon: 77.5946, timezone: 'Asia/Kolkata', tzOffsetMinutes: 330 },
  'bangalore': { name: 'Bangalore, India', lat: 12.9716, lon: 77.5946, timezone: 'Asia/Kolkata', tzOffsetMinutes: 330 },
  'kolkata': { name: 'Kolkata, India', lat: 22.5726, lon: 88.3639, timezone: 'Asia/Kolkata', tzOffsetMinutes: 330 },
  'chennai': { name: 'Chennai, India', lat: 13.0827, lon: 80.2707, timezone: 'Asia/Kolkata', tzOffsetMinutes: 330 },
  'hyderabad': { name: 'Hyderabad, India', lat: 17.3850, lon: 78.4867, timezone: 'Asia/Kolkata', tzOffsetMinutes: 330 },
  'ahmedabad': { name: 'Ahmedabad, India', lat: 23.0225, lon: 72.5714, timezone: 'Asia/Kolkata', tzOffsetMinutes: 330 },
  'jaipur': { name: 'Jaipur, India', lat: 26.9124, lon: 75.7873, timezone: 'Asia/Kolkata', tzOffsetMinutes: 330 },
  'lucknow': { name: 'Lucknow, India', lat: 26.8467, lon: 80.9462, timezone: 'Asia/Kolkata', tzOffsetMinutes: 330 },
  'chandigarh': { name: 'Chandigarh, India', lat: 30.7333, lon: 76.7794, timezone: 'Asia/Kolkata', tzOffsetMinutes: 330 },
  'london': { name: 'London, UK', lat: 51.5074, lon: -0.1278, timezone: 'Europe/London', tzOffsetMinutes: 0 },
  'new york': { name: 'New York, USA', lat: 40.7128, lon: -74.0060, timezone: 'America/New_York', tzOffsetMinutes: -300 },
  'san francisco': { name: 'San Francisco, USA', lat: 37.7749, lon: -122.4194, timezone: 'America/Los_Angeles', tzOffsetMinutes: -480 },
  'dubai': { name: 'Dubai, UAE', lat: 25.2048, lon: 55.2708, timezone: 'Asia/Dubai', tzOffsetMinutes: 240 },
  'singapore': { name: 'Singapore', lat: 1.3521, lon: 103.8198, timezone: 'Asia/Singapore', tzOffsetMinutes: 480 }
};

const dynamicCache = new Map();

/**
 * Normalizes birthplace text into latitude, longitude, timezone, and UTC offset minutes
 */
async function resolveLocation(cityInput) {
  if (!cityInput || typeof cityInput !== 'string' || !cityInput.trim()) {
    throw new Error('Birth city/location is required for Vedic calculations.');
  }

  const clean = cityInput.trim().toLowerCase();
  
  // 1. Direct offline lookup match
  for (const [key, loc] of Object.entries(LOCATION_DATABASE)) {
    if (clean.includes(key)) {
      return loc;
    }
  }

  // 2. Dynamic cache lookup
  if (dynamicCache.has(clean)) {
    return dynamicCache.get(clean);
  }

  // 3. Online Geocoding fallback via OpenStreetMap Nominatim
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(cityInput)}&limit=1`;
    const res = await fetch(url, { headers: { 'User-Agent': 'AstroDatingApp/1.0' } });
    if (res.ok) {
      const data = await res.json();
      if (data && data.length > 0) {
        const item = data[0];
        const lat = parseFloat(item.lat);
        const lon = parseFloat(item.lon);
        // Default to Asia/Kolkata (IST +5:30) for India or calculate approximate timezone
        const isIndia = item.display_name?.toLowerCase().includes('india') || (lat > 6 && lat < 36 && lon > 68 && lon < 97);
        const resolved = {
          name: item.display_name,
          lat,
          lon,
          timezone: isIndia ? 'Asia/Kolkata' : 'UTC',
          tzOffsetMinutes: isIndia ? 330 : 0
        };
        dynamicCache.set(clean, resolved);
        return resolved;
      }
    }
  } catch (err) {
    console.warn('[LocationService] Geocoding lookup error:', err.message);
  }

  // Default fallback if unresolvable
  return {
    name: cityInput,
    lat: 28.6139,
    lon: 77.2090,
    timezone: 'Asia/Kolkata',
    tzOffsetMinutes: 330
  };
}

module.exports = {
  resolveLocation,
  LOCATION_DATABASE
};
