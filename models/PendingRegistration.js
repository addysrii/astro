const mongoose = require('mongoose');

/**
 * PendingRegistration Schema
 * Ephemeral staging document for unverified signups.
 * Strictly prevents unverified/dummy users from entering the primary User collection.
 * Documents automatically self-delete via MongoDB TTL after 30 minutes.
 */
const pendingRegistrationSchema = new mongoose.Schema({
  email: {
    type: String,
    required: true,
    lowercase: true,
    trim: true,
    index: true,
  },
  hashedPassword: {
    type: String,
    required: true,
  },
  name: {
    type: String,
    trim: true,
    default: '',
  },
  emailOtp: {
    type: String,
  },
  emailOtpExpires: {
    type: Date,
  },
  emailOtpFailedAttempts: {
    type: Number,
    default: 0,
  },
  emailVerified: {
    type: Boolean,
    default: false,
    index: true,
  },
  phone: {
    type: String,
    trim: true,
    index: true,
  },
  phoneOtp: {
    type: String,
  },
  phoneOtpExpires: {
    type: Date,
  },
  phoneOtpFailedAttempts: {
    type: Number,
    default: 0,
  },
  phoneVerified: {
    type: Boolean,
    default: false,
  },
  registrationToken: {
    type: String,
    index: true,
  },
  referralCode: {
    type: String,
    uppercase: true,
    trim: true,
  },
  createdAt: {
    type: Date,
    default: Date.now,
    expires: 1800, // 30 minutes TTL index (automatic cleanup)
  },
});

module.exports = mongoose.model('PendingRegistration', pendingRegistrationSchema);
