const crypto = require('crypto');
const jwt = require('jsonwebtoken');

let cachedKeys = null;
let lastFetchTime = 0;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

async function getApplePublicKeys() {
  const now = Date.now();
  if (cachedKeys && now - lastFetchTime < CACHE_TTL_MS) {
    return cachedKeys;
  }

  try {
    const res = await fetch('https://appleid.apple.com/auth/keys');
    if (!res.ok) {
      throw new Error(`Failed to fetch Apple public keys: HTTP ${res.status}`);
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
  throw new Error('Apple public keys not available');
}

/**
 * Authoritatively verifies an Apple Sign In identityToken.
 * Validates cryptographic signature, expiry, issuer, and audience.
 */
async function verifyAppleToken(identityToken) {
  if (!identityToken || typeof identityToken !== 'string') {
    throw new Error('Identity token is required');
  }

  const parts = identityToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed Apple identity token JWT');
  }

  let header;
  try {
    header = JSON.parse(Buffer.from(parts[0], 'base64').toString('utf8'));
  } catch (_) {
    throw new Error('Invalid Apple token header');
  }

  if (!header.kid) {
    throw new Error('Apple token header missing kid');
  }

  const keys = await getApplePublicKeys();
  const matchingKey = keys.find(k => k.kid === header.kid);
  if (!matchingKey) {
    throw new Error(`No matching Apple public key found for kid: ${header.kid}`);
  }

  const publicKey = crypto.createPublicKey({ key: matchingKey, format: 'jwk' });

  const validAudiences = [
    'com.addysrii.astrodatingapp',
    'com.addysrii.astrodatingapp.signin',
    process.env.APPLE_CLIENT_ID,
    process.env.EXPO_PUBLIC_APPLE_CLIENT_ID
  ].filter(Boolean);

  const payload = jwt.verify(identityToken, publicKey, {
    algorithms: ['RS256'],
    issuer: 'https://appleid.apple.com',
  });

  if (validAudiences.length > 0 && !validAudiences.includes(payload.aud)) {
    throw new Error(`Apple token audience mismatch: ${payload.aud}`);
  }

  return payload;
}

module.exports = {
  verifyAppleToken
};
