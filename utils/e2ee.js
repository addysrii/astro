const CryptoJS = require('crypto-js');

const E2EE_SALT = 'aura_e2ee_pairwise_secret_v1_2026';

// Safe random word array for Node environment
if (CryptoJS && CryptoJS.lib && CryptoJS.lib.WordArray) {
  CryptoJS.lib.WordArray.random = function(nBytes) {
    const words = [];
    try {
      const crypto = require('crypto');
      const buf = crypto.randomBytes(nBytes);
      for (let i = 0; i < nBytes; i += 4) {
        const word =
          ((buf[i] || 0) << 24) |
          ((buf[i + 1] || 0) << 16) |
          ((buf[i + 2] || 0) << 8) |
          (buf[i + 3] || 0);
        words.push(word >>> 0);
      }
      return new CryptoJS.lib.WordArray.init(words, nBytes);
    } catch (e) {
      for (let i = 0; i < nBytes; i += 4) {
        const r = (Math.random() * 0x100000000) >>> 0;
        words.push(r);
      }
      return new CryptoJS.lib.WordArray.init(words, nBytes);
    }
  };
}

function derivePairwiseKey(user1Id, user2Id) {
  if (!user1Id || !user2Id) return '';
  const [a, b] = [String(user1Id), String(user2Id)].sort();
  return CryptoJS.SHA256(`${a}:${b}:${E2EE_SALT}`).toString();
}

function encryptMessage(plainText, user1Id, user2Id) {
  if (!plainText || typeof plainText !== 'string') return plainText;
  if (plainText.startsWith('e2ee:v1:')) return plainText;
  if (!user1Id || !user2Id) return plainText;

  try {
    const key = derivePairwiseKey(user1Id, user2Id);
    if (!key) return plainText;
    const ciphertext = CryptoJS.AES.encrypt(plainText, key).toString();
    return `e2ee:v1:${ciphertext}`;
  } catch (err) {
    console.error('[E2EE Server] Encryption error:', err.message);
    return plainText;
  }
}

function decryptMessage(cipherText, user1Id, user2Id) {
  if (!cipherText || typeof cipherText !== 'string') return cipherText;
  if (!cipherText.startsWith('e2ee:v1:')) return cipherText;
  if (!user1Id || !user2Id) return '[Encrypted Message]';

  try {
    const rawCipher = cipherText.substring(8);
    const key = derivePairwiseKey(user1Id, user2Id);
    if (!key) return '[Encrypted Message]';

    const bytes = CryptoJS.AES.decrypt(rawCipher, key);
    const decrypted = bytes.toString(CryptoJS.enc.Utf8);
    return decrypted || '[Encrypted Message]';
  } catch (err) {
    return '[Encrypted Message]';
  }
}

function isE2EEMessage(text) {
  return typeof text === 'string' && text.startsWith('e2ee:v1:');
}

module.exports = {
  derivePairwiseKey,
  encryptMessage,
  decryptMessage,
  isE2EEMessage
};
