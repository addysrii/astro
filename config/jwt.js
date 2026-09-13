const jwt = require('jsonwebtoken');

if (process.env.NODE_ENV === 'production' && (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32)) {
  console.error('[CRITICAL SECURITY WARNING] JWT_SECRET is not configured or is under 32 characters in production!');
}

const JWT_SECRET = process.env.JWT_SECRET || 'aura_production_secure_jwt_token_secret_salt_2026_xyz';

const signToken = (payload, options = {}) => {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: '30d', ...options });
};

const verifyToken = (token) => {
  return jwt.verify(token, JWT_SECRET);
};

module.exports = {
  JWT_SECRET,
  signToken,
  verifyToken
};
