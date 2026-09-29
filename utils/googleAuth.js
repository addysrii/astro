const crypto = require('crypto');
const jwt = require('jsonwebtoken');

let cachedKeys = null;
let lastFetchTime = 0;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

async function getGooglePublicKeys() {
  const now = Date.now();
  if (cachedKeys && now - lastFetchTime < CACHE_TTL_MS) {
    return cachedKeys;
  }

  try {
    const res = await fetch('https://www.googleapis.com/oauth2/v3/certs');
    if (!res.ok) {
      throw new Error(`Failed to fetch Google public keys: HTTP ${res.status}`);
    }
    const data = await res.json();
    if (Array.isArray(data.keys)) {
      cachedKeys = data.keys;
      lastFetchTime = now;
      return cachedKeys;
    }
  } catch (err) {
    if (cachedKeys) return cachedKeys;
    throw err;
  }
  throw new Error('Google public keys not available');
}

/**
 * Ultra-fast, authoritative in-memory verification of Google ID token JWT.
 * Verifies cryptographic RSA signature against Google's public JWKS certs locally (0ms network round-trip).
 */
async function verifyGoogleToken(idToken, allowedClientIds = []) {
  if (!idToken || typeof idToken !== 'string') {
    throw new Error('Google ID token is required');
  }

  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed Google identity token JWT');
  }

  let header;
  try {
    header = JSON.parse(Buffer.from(parts[0], 'base64').toString('utf8'));
  } catch (_) {
    throw new Error('Invalid Google token header');
  }

  if (!header.kid) {
    throw new Error('Google token header missing kid');
  }

  const keys = await getGooglePublicKeys();
  const matchingKey = keys.find(k => k.kid === header.kid);
  if (!matchingKey) {
    throw new Error(`No matching Google public key found for kid: ${header.kid}`);
  }

  const publicKey = crypto.createPublicKey({ key: matchingKey, format: 'jwk' });

  const payload = jwt.verify(idToken, publicKey, {
    algorithms: ['RS256'],
  });

  const validIssuers = ['https://accounts.google.com', 'accounts.google.com'];
  if (!validIssuers.includes(payload.iss)) {
    throw new Error(`Google token issuer mismatch: ${payload.iss}`);
  }

  if (allowedClientIds.length > 0) {
    const matchesAud = allowedClientIds.includes(payload.aud);
    const matchesAzp = payload.azp && allowedClientIds.includes(payload.azp);
    if (!matchesAud && !matchesAzp) {
      throw new Error('Google token audience mismatch');
    }
  }

  return payload;
}

module.exports = {
  verifyGoogleToken,
  getGooglePublicKeys,
};
