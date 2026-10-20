const jwt = require('jsonwebtoken');

const KNOWN_INSECURE_JWT_SECRETS = new Set([
  'aditya',
  'secret',
  'jwt_secret',
  'aura_production_secure_jwt_token_secret_salt_2026_xyz'
]);

if (process.env.NODE_ENV === 'production') {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32 || KNOWN_INSECURE_JWT_SECRETS.has(secret)) {
    throw new Error('[CRITICAL SECURITY HALT] Production startup aborted: JWT_SECRET must be configured with a high-entropy secret of at least 32 characters.');
  }
}

const JWT_SECRET = process.env.JWT_SECRET || (process.env.NODE_ENV !== 'production' ? 'aura_dev_fallback_secret_only_for_local_mock_tests' : null);


const signToken = (payload, options = {}) => {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: '30d', ...options });
};

const verifyToken = (token) => {
  try {
    return jwt.verify(token, JWT_SECRET);
  } catch (err) {
    if (process.env.NODE_ENV !== 'production') {
      const devFallback = 'aura_production_secure_jwt_token_secret_salt_2026_xyz';
      if (JWT_SECRET !== devFallback) {
        try {
          return jwt.verify(token, devFallback);
        } catch (_) {}
      }
    }
    throw err;
  }
};

module.exports = {
  JWT_SECRET,
  signToken,
  verifyToken
};
