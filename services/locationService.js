// Location Service: Resolves birthplace string into latitude, longitude, and IANA timezone name.

/**
 * Computes exact historical timezone offset in minutes for any IANA timezone identifier and date.
 * (e.g. Asia/Kolkata -> +330, America/Los_Angeles in PDT -> -420, PST -> -480)
 */
function getHistoricalTimezoneOffsetMinutes(ianaTimezone, date) {
  try {
    const targetDate = date instanceof Date && !isNaN(date.getTime()) ? date : new Date(date || Date.now());
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: ianaTimezone || 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    });
    const parts = formatter.formatToParts(targetDate);
    const p = {};
    for (const part of parts) {
      p[part.type] = part.value;
    }
    const asInTz = new Date(Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour === 24 ? 0 : +p.hour, +p.minute, +p.second));
    return Math.round((asInTz.getTime() - targetDate.getTime()) / 60000);
  } catch (err) {
    return 330; // fallback to Indian Standard Time (IST)
  }
}

const LOCATION_DATABASE = {
  // Major Indian Metros & Cities
  'new delhi': { name: 'New Delhi, India', lat: 28.6139, lon: 77.2090, timezone: 'Asia/Kolkata' },
  'delhi': { name: 'Delhi, India', lat: 28.7041, lon: 77.1025, timezone: 'Asia/Kolkata' },
  'noida': { name: 'Noida, India', lat: 28.5355, lon: 77.3910, timezone: 'Asia/Kolkata' },
  'gurgaon': { name: 'Gurgaon, India', lat: 28.4595, lon: 77.0266, timezone: 'Asia/Kolkata' },
  'gurugram': { name: 'Gurugram, India', lat: 28.4595, lon: 77.0266, timezone: 'Asia/Kolkata' },
  'mumbai': { name: 'Mumbai, India', lat: 19.0760, lon: 72.8777, timezone: 'Asia/Kolkata' },
  'navi mumbai': { name: 'Navi Mumbai, India', lat: 19.0330, lon: 73.0297, timezone: 'Asia/Kolkata' },
  'thane': { name: 'Thane, India', lat: 19.2183, lon: 72.9781, timezone: 'Asia/Kolkata' },
  'pune': { name: 'Pune, India', lat: 18.5204, lon: 73.8567, timezone: 'Asia/Kolkata' },
  'bengaluru': { name: 'Bengaluru, India', lat: 12.9716, lon: 77.5946, timezone: 'Asia/Kolkata' },
  'bangalore': { name: 'Bangalore, India', lat: 12.9716, lon: 77.5946, timezone: 'Asia/Kolkata' },
  'kolkata': { name: 'Kolkata, India', lat: 22.5726, lon: 88.3639, timezone: 'Asia/Kolkata' },
  'chennai': { name: 'Chennai, India', lat: 13.0827, lon: 80.2707, timezone: 'Asia/Kolkata' },
  'hyderabad': { name: 'Hyderabad, India', lat: 17.3850, lon: 78.4867, timezone: 'Asia/Kolkata' },
  'ahmedabad': { name: 'Ahmedabad, India', lat: 23.0225, lon: 72.5714, timezone: 'Asia/Kolkata' },
  'surat': { name: 'Surat, India', lat: 21.1702, lon: 72.8311, timezone: 'Asia/Kolkata' },
  'vadodara': { name: 'Vadodara, India', lat: 22.3072, lon: 73.1812, timezone: 'Asia/Kolkata' },
  'jaipur': { name: 'Jaipur, India', lat: 26.9124, lon: 75.7873, timezone: 'Asia/Kolkata' },
  'jodhpur': { name: 'Jodhpur, India', lat: 26.2389, lon: 73.0243, timezone: 'Asia/Kolkata' },
  'udaipur': { name: 'Udaipur, India', lat: 24.5854, lon: 73.7125, timezone: 'Asia/Kolkata' },
  'lucknow': { name: 'Lucknow, India', lat: 26.8467, lon: 80.9462, timezone: 'Asia/Kolkata' },
  'kanpur': { name: 'Kanpur, India', lat: 26.4499, lon: 80.3319, timezone: 'Asia/Kolkata' },
  'varanasi': { name: 'Varanasi, India', lat: 25.3176, lon: 82.9739, timezone: 'Asia/Kolkata' },
  'banaras': { name: 'Varanasi, India', lat: 25.3176, lon: 82.9739, timezone: 'Asia/Kolkata' },
  'kashi': { name: 'Varanasi, India', lat: 25.3176, lon: 82.9739, timezone: 'Asia/Kolkata' },
  'prayagraj': { name: 'Prayagraj, India', lat: 25.4358, lon: 81.8463, timezone: 'Asia/Kolkata' },
  'allahabad': { name: 'Prayagraj, India', lat: 25.4358, lon: 81.8463, timezone: 'Asia/Kolkata' },
  'agra': { name: 'Agra, India', lat: 27.1767, lon: 78.0081, timezone: 'Asia/Kolkata' },
  'chandigarh': { name: 'Chandigarh, India', lat: 30.7333, lon: 76.7794, timezone: 'Asia/Kolkata' },
  'ludhiana': { name: 'Ludhiana, India', lat: 30.9010, lon: 75.8573, timezone: 'Asia/Kolkata' },
  'amritsar': { name: 'Amritsar, India', lat: 31.6340, lon: 74.8723, timezone: 'Asia/Kolkata' },
  'indore': { name: 'Indore, India', lat: 22.7196, lon: 75.8577, timezone: 'Asia/Kolkata' },
  'bhopal': { name: 'Bhopal, India', lat: 23.2599, lon: 77.4126, timezone: 'Asia/Kolkata' },
  'gwalior': { name: 'Gwalior, India', lat: 26.2183, lon: 78.1828, timezone: 'Asia/Kolkata' },
  'patna': { name: 'Patna, India', lat: 25.5941, lon: 85.1376, timezone: 'Asia/Kolkata' },
  'ranchi': { name: 'Ranchi, India', lat: 23.3441, lon: 85.3096, timezone: 'Asia/Kolkata' },
  'bhubaneswar': { name: 'Bhubaneswar, India', lat: 20.2961, lon: 85.8245, timezone: 'Asia/Kolkata' },
  'cuttack': { name: 'Cuttack, India', lat: 20.4625, lon: 85.8830, timezone: 'Asia/Kolkata' },
  'nagpur': { name: 'Nagpur, India', lat: 21.1458, lon: 79.0882, timezone: 'Asia/Kolkata' },
  'nashik': { name: 'Nashik, India', lat: 19.9975, lon: 73.7898, timezone: 'Asia/Kolkata' },
  'guwahati': { name: 'Guwahati, India', lat: 26.1445, lon: 91.7362, timezone: 'Asia/Kolkata' },
  'dehradun': { name: 'Dehradun, India', lat: 30.3165, lon: 78.0322, timezone: 'Asia/Kolkata' },
  'haridwar': { name: 'Haridwar, India', lat: 29.9457, lon: 78.1642, timezone: 'Asia/Kolkata' },
  'rishikesh': { name: 'Rishikesh, India', lat: 30.0869, lon: 78.2676, timezone: 'Asia/Kolkata' },
  'shimla': { name: 'Shimla, India', lat: 31.1048, lon: 77.1734, timezone: 'Asia/Kolkata' },
  'jammu': { name: 'Jammu, India', lat: 32.7266, lon: 74.8570, timezone: 'Asia/Kolkata' },
  'srinagar': { name: 'Srinagar, India', lat: 34.0837, lon: 74.7973, timezone: 'Asia/Kolkata' },
  'kochi': { name: 'Kochi, India', lat: 9.9312, lon: 76.2673, timezone: 'Asia/Kolkata' },
  'thiruvananthapuram': { name: 'Thiruvananthapuram, India', lat: 8.5241, lon: 76.9366, timezone: 'Asia/Kolkata' },
  'trivandrum': { name: 'Thiruvananthapuram, India', lat: 8.5241, lon: 76.9366, timezone: 'Asia/Kolkata' },
  'coimbatore': { name: 'Coimbatore, India', lat: 11.0168, lon: 76.9558, timezone: 'Asia/Kolkata' },
  'madurai': { name: 'Madurai, India', lat: 9.9252, lon: 78.1198, timezone: 'Asia/Kolkata' },
  'visakhapatnam': { name: 'Visakhapatnam, India', lat: 17.6868, lon: 83.2185, timezone: 'Asia/Kolkata' },
  'vizag': { name: 'Visakhapatnam, India', lat: 17.6868, lon: 83.2185, timezone: 'Asia/Kolkata' },
  'vijayawada': { name: 'Vijayawada, India', lat: 16.5062, lon: 80.6480, timezone: 'Asia/Kolkata' },
  'raipur': { name: 'Raipur, India', lat: 21.2514, lon: 81.6296, timezone: 'Asia/Kolkata' },
  'goa': { name: 'Goa, India', lat: 15.2993, lon: 74.1240, timezone: 'Asia/Kolkata' },
  'panaji': { name: 'Panaji, Goa, India', lat: 15.4909, lon: 73.8278, timezone: 'Asia/Kolkata' },

  // Global Hubs with dynamic IANA timezones
  'london': { name: 'London, UK', lat: 51.5074, lon: -0.1278, timezone: 'Europe/London' },
  'new york': { name: 'New York, USA', lat: 40.7128, lon: -74.0060, timezone: 'America/New_York' },
  'san francisco': { name: 'San Francisco, USA', lat: 37.7749, lon: -122.4194, timezone: 'America/Los_Angeles' },
  'los angeles': { name: 'Los Angeles, USA', lat: 34.0522, lon: -118.2437, timezone: 'America/Los_Angeles' },
  'chicago': { name: 'Chicago, USA', lat: 41.8781, lon: -87.6298, timezone: 'America/Chicago' },
  'houston': { name: 'Houston, USA', lat: 29.7604, lon: -95.3698, timezone: 'America/Chicago' },
  'seattle': { name: 'Seattle, USA', lat: 47.6062, lon: -122.3321, timezone: 'America/Los_Angeles' },
  'boston': { name: 'Boston, USA', lat: 42.3601, lon: -71.0589, timezone: 'America/New_York' },
  'toronto': { name: 'Toronto, Canada', lat: 43.6532, lon: -79.3832, timezone: 'America/Toronto' },
  'vancouver': { name: 'Vancouver, Canada', lat: 49.2827, lon: -123.1207, timezone: 'America/Vancouver' },
  'dubai': { name: 'Dubai, UAE', lat: 25.2048, lon: 55.2708, timezone: 'Asia/Dubai' },
  'abu dhabi': { name: 'Abu Dhabi, UAE', lat: 24.4539, lon: 54.3773, timezone: 'Asia/Dubai' },
  'singapore': { name: 'Singapore', lat: 1.3521, lon: 103.8198, timezone: 'Asia/Singapore' },
  'sydney': { name: 'Sydney, Australia', lat: -33.8688, lon: 151.2093, timezone: 'Australia/Sydney' },
  'melbourne': { name: 'Melbourne, Australia', lat: -37.8136, lon: 144.9631, timezone: 'Australia/Melbourne' },
  'paris': { name: 'Paris, France', lat: 48.8566, lon: 2.3522, timezone: 'Europe/Paris' },
  'berlin': { name: 'Berlin, Germany', lat: 52.5200, lon: 13.4050, timezone: 'Europe/Berlin' },
  'tokyo': { name: 'Tokyo, Japan', lat: 35.6762, lon: 139.6503, timezone: 'Asia/Tokyo' }
};

const dynamicCache = new Map();

/**
 * Normalizes birthplace text into latitude, longitude, timezone, and precise historical UTC offset minutes
 */
async function resolveLocation(cityInput, birthDate = null) {
  const fallback = LOCATION_DATABASE['new delhi'];
  if (!cityInput || typeof cityInput !== 'string' || !cityInput.trim()) {
    return {
      ...fallback,
      tzOffsetMinutes: getHistoricalTimezoneOffsetMinutes(fallback.timezone, birthDate)
    };
  }

  const clean = cityInput.trim().toLowerCase();
  
  // 1. Direct offline lookup match
  for (const [key, loc] of Object.entries(LOCATION_DATABASE)) {
    if (clean.includes(key)) {
      return {
        ...loc,
        tzOffsetMinutes: getHistoricalTimezoneOffsetMinutes(loc.timezone, birthDate)
      };
    }
  }

  // 2. Dynamic cache lookup
  if (dynamicCache.has(clean)) {
    const cached = dynamicCache.get(clean);
    return {
      ...cached,
      tzOffsetMinutes: getHistoricalTimezoneOffsetMinutes(cached.timezone, birthDate)
    };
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
        const isIndia = item.display_name?.toLowerCase().includes('india') || (lat > 6 && lat < 36 && lon > 68 && lon < 97);
        const timezone = isIndia ? 'Asia/Kolkata' : 'UTC';
        const resolved = {
          name: item.display_name,
          lat,
          lon,
          timezone
        };
        dynamicCache.set(clean, resolved);
        return {
          ...resolved,
          tzOffsetMinutes: getHistoricalTimezoneOffsetMinutes(timezone, birthDate)
        };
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
    tzOffsetMinutes: getHistoricalTimezoneOffsetMinutes('Asia/Kolkata', birthDate)
  };
}

/**
 * Synchronously resolves a user's coordinates from GPS (latitude/longitude)
 * or falls back to the built-in LOCATION_DATABASE city lookup.
 * Returns { lat, lon, source: 'gps' | 'city' } or null if unresolvable.
 */
function resolveUserCoordsSync(user) {
  if (!user) return null;
  if (
    typeof user.latitude === 'number' &&
    typeof user.longitude === 'number' &&
    Number.isFinite(user.latitude) &&
    Number.isFinite(user.longitude) &&
    !(user.latitude === 0 && user.longitude === 0)
  ) {
    return { lat: user.latitude, lon: user.longitude, source: 'gps' };
  }

  const locRaw = String(user.location || user.birthCity || '').toLowerCase().trim();
  if (!locRaw) return null;

  if (LOCATION_DATABASE[locRaw]) {
    return { lat: LOCATION_DATABASE[locRaw].lat, lon: LOCATION_DATABASE[locRaw].lon, source: 'city' };
  }

  const primaryCity = locRaw.split(',')[0].trim();
  if (primaryCity && LOCATION_DATABASE[primaryCity]) {
    return { lat: LOCATION_DATABASE[primaryCity].lat, lon: LOCATION_DATABASE[primaryCity].lon, source: 'city' };
  }

  if (primaryCity.length >= 3) {
    for (const [key, val] of Object.entries(LOCATION_DATABASE)) {
      if (primaryCity.includes(key) || key.includes(primaryCity)) {
        return { lat: val.lat, lon: val.lon, source: 'city' };
      }
    }
  }

  return null;
}

/**
 * Haversine distance in kilometers between two lat/lon pairs.
 */
function haversineDistanceKm(lat1, lon1, lat2, lon2) {
  if (
    lat1 === undefined || lon1 === undefined || lat2 === undefined || lon2 === undefined ||
    lat1 === null || lon1 === null || lat2 === null || lon2 === null
  ) {
    return null;
  }
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

/**
 * Computes accurate distance in km between currentUser and candidate.
 * - Uses real GPS Haversine distance when available.
 * - Falls back to known city coordinates when GPS is missing.
 * - Never overwrites real distances > 200 km with fake nearby values.
 * - Returns null when neither GPS nor known city coordinates can determine distance
 *   (unless both users share the exact same city name, in which case returns a small local estimate).
 */
function computeUserDistanceKm(currentUser, candidate) {
  const coordsA = resolveUserCoordsSync(currentUser);
  const coordsB = resolveUserCoordsSync(candidate);

  if (coordsA && coordsB) {
    const realDist = haversineDistanceKm(coordsA.lat, coordsA.lon, coordsB.lat, coordsB.lon);
    if (realDist !== null) {
      if (realDist === 0) {
        // Same city center fallback or exact same spot -> return >= 1 km (or small intra-city estimate if city-level)
        if (coordsA.source === 'city' || coordsB.source === 'city') {
          const seed = parseInt(String(candidate?._id || '123456789012345678901234').substring(18, 24), 16) || 42;
          return (seed % 6) + 2;
        }
        return 1;
      }
      return realDist;
    }
  }

  // Fallback when coordinates are unresolvable: check exact same city name
  const myLoc = String(currentUser?.location || currentUser?.birthCity || '').toLowerCase().trim();
  const candLoc = String(candidate?.location || candidate?.birthCity || '').toLowerCase().trim();
  const myCity = myLoc.split(',')[0].trim();
  const candCity = candLoc.split(',')[0].trim();

  if (myCity && candCity && myCity.length >= 3 && candCity.length >= 3 && (myCity.includes(candCity) || candCity.includes(myCity))) {
    const seed = parseInt(String(candidate?._id || '123456789012345678901234').substring(18, 24), 16) || 42;
    return (seed % 6) + 2;
  }

  return null;
}

module.exports = {
  resolveLocation,
  resolveUserCoordsSync,
  haversineDistanceKm,
  computeUserDistanceKm,
  getHistoricalTimezoneOffsetMinutes,
  LOCATION_DATABASE
};
