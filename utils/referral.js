const crypto = require('crypto');
const User = require('../models/User');

/**
 * Generates a memorable, unique uppercase alphanumeric referral code for a user.
 * Example outputs: AURA4X9K, ADIT7M2P, PRIY8W3L
 */
async function generateUniqueReferralCode(userName = '') {
  const cleanName = (userName || 'AURA')
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .slice(0, 4) || 'AURA';

  const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // exclude ambiguous 0/O, 1/I

  for (let attempt = 0; attempt < 15; attempt++) {
    let suffix = '';
    const bytes = crypto.randomBytes(4);
    for (let i = 0; i < 4; i++) {
      suffix += chars[bytes[i] % chars.length];
    }
    const candidate = `${cleanName}${suffix}`;
    const exists = await User.exists({ referralCode: candidate });
    if (!exists) {
      return candidate;
    }
  }

  // Fallback high-entropy timestamp code
  return `AURA${Date.now().toString(36).slice(-5).toUpperCase()}`;
}

module.exports = {
  generateUniqueReferralCode,
};
