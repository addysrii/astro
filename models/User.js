const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
  name: { type: String },
  email: { type: String, unique: true, sparse: true },
  phone: { type: String, unique: true, sparse: true },
  googleId: { type: String, unique: true, sparse: true },
  appleId: { type: String, unique: true, sparse: true },
  password: { type: String, select: false },
  otp: { type: String, select: false },
  otpExpires: { type: Date, select: false },
  otpFailedAttempts: { type: Number, default: 0, select: false },
  emailOtp: { type: String, select: false },
  emailOtpExpires: { type: Date, select: false },
  emailOtpFailedAttempts: { type: Number, default: 0, select: false },
  resetPasswordOtp: { type: String, select: false },
  resetPasswordOtpExpires: { type: Date, select: false },
  resetPasswordOtpFailedAttempts: { type: Number, default: 0, select: false },
  emailVerified: { type: Boolean, default: false },
  phoneVerified: { type: Boolean, default: false },
  isPhoneVerified: { type: Boolean, default: false },
  dob: { type: Date },
  gender: { type: String },
  interestedIn: { type: String },
  location: { type: String },
  bio: { type: String },
  photos: [{ type: String }],
  pendingPhotoUploads: { type: Number, default: 0, min: 0 },
  lastPhotoReservationAt: { type: Date },
  relationshipIntent: { type: String },
  relationshipGoals: { type: String },
  communicationStyle: { type: String },
  interests: [{ type: String }],
  prompts: [{
    question: { type: String },
    answer: { type: String },
    q: { type: String },
    a: { type: String }
  }],
  zodiacSign: { type: String },
  moonSign: { type: String },
  education: { type: String },
  profession: { type: String },
  religion: { type: String },
  smoke: { type: String },
  drink: { type: String },
  birthTime: { type: String },
  birthCity: { type: String },
  showGenderOnProfile: { type: Boolean, default: true },
  sexualOrientation: [{ type: String }],
  showOrientationOnProfile: { type: Boolean, default: false },
  height: { type: String },
  languages: [{ type: String }],
  workout: { type: String },
  maritalStatus: { type: String, default: '' },
  showMaritalStatusOnProfile: { type: Boolean, default: true },
  kids: { type: String },
  onboardingCompleted: { type: Boolean, default: false },
  astro: { type: Boolean },
  pers: { type: mongoose.Schema.Types.Mixed, default: {} },
  mulank: { type: Number },
  bhagyank: { type: Number },
  latitude: { type: Number },
  longitude: { type: Number },
  likes: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  passes: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  blockedUsers: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  pushToken: { type: String },
  isPremium: { type: Boolean, default: false },
  tier: { type: String, default: 'Free' }, // Free, Premium, Elite, Platinum, Black, Infinite, Forever, Business, Travel
  planSelected: { type: String, default: '' },
  planActivatedAt: { type: Date },
  autoRenew: { type: Boolean, default: true },
  subscriptionExpiresAt: { type: Date },
  nextBillingDate: { type: Date },
  subscription: { type: mongoose.Schema.Types.ObjectId, ref: 'Subscription' },
  // À la carte micro-purchases & marketing campaign claims
  unlockedSynastryUserIds: [{ type: String }],
  claimedCampaignIds: [{ type: String }],
  filterPassExpiresAt: { type: Date, default: null },
  dailyLikesCount: { type: Number, default: 0 },
  lastLikeResetDate: { type: Date, default: Date.now },
  weeklySuperLikesCount: { type: Number, default: 0 },
  lastSuperLikeResetDate: { type: Date, default: Date.now },
  dailyRewindsCount: { type: Number, default: 0 },
  lastRewindResetDate: { type: Date, default: Date.now },
  missHeartsQuestionsCount: { type: Number, default: 0 },
  notifMatches: { type: Boolean, default: true },
  notifMessages: { type: Boolean, default: true },
  notifNudges: { type: Boolean, default: true },
  notifMarketing: { type: Boolean, default: false },
  readReceiptsEnabled: { type: Boolean, default: true },
  astroFactor: { type: Boolean, default: true },
  vedicChart: { type: mongoose.Schema.Types.Mixed },
  isPaused: { type: Boolean, default: false },
  pausedAt: { type: Date, default: null },
  isIncognito: { type: Boolean, default: false },
  boostUntil: { type: Date, default: null },
  solarRadiance: {
    points: { type: Number, default: 0, index: true },
    level: { type: String, enum: ['STARDUST', 'SOLAR_FLARE', 'SUPERNOVA'], default: 'STARDUST' },
    boostExpiresAt: { type: Date, default: null, index: true },
    totalGiftsReceived: { type: Number, default: 0 },
    totalGiftsSent: { type: Number, default: 0 }
  },
  isVerified: { type: Boolean, default: false },
  isBanned: { type: Boolean, default: false },
  currentSessionId: { type: String, default: null },
  lastLoginAt: { type: Date, default: null },
  verificationStatus: { type: String, enum: ['VERIFIED', 'FAILED', 'UNVERIFIED'], default: 'UNVERIFIED' },
  verificationMethod: { type: String, default: null },
  matchScore: { type: Number, default: null },
  verifiedAt: { type: Date, default: null },
  verificationScore: { type: Number, default: null },
  verificationSessionId: { type: String, default: null },
  verificationVersion: { type: String, default: null },
  ageVerified: { type: Boolean, default: false },
  referralCode: { type: String, unique: true, sparse: true, uppercase: true, trim: true },
  referredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  referralsCount: { type: Number, default: 0 },
  bonusSuperLikes: { type: Number, default: 0 },
  bonusLikes: { type: Number, default: 0 },
  videoIntro: { type: String },
  voiceIntro: { type: String },
  personalityQuiz: {
    loveLanguage: { type: String },
    attachmentStyle: { type: String },
    communicationStyle: { type: String },
    introvertExtrovert: { type: String },
    interests: [{ type: String }],
    hobbies: [{ type: String }],
    weekendPreferences: { type: String },
    futureGoals: { type: String },
    dealBreakers: [{ type: String }]
  },
  astrologyDetails: {
    risingSign: { type: String },
    birthChartData: { type: mongoose.Schema.Types.Mixed }
  },
  safetyVerification: {
    govtIdVerified: { type: Boolean, default: false },
    selfieVerified: { type: Boolean, default: false },
    isFakeProfile: { type: Boolean, default: false },
    backgroundBadge: { type: Boolean, default: false },
    screenshotAlerts: { type: Boolean, default: false }
  },
  profileFeatures: {
    voicePrompt: { type: String },
    icebreakers: [{ type: String }],
    spotifyMusic: { type: String },
    instagram: { type: String },
    travelMap: [{ type: String }],
    favoriteMovies: [{ type: String }],
    books: [{ type: String }],
    bucketList: [{ type: String }],
    mbti: { type: String }
  },
  gamification: {
    dailyStreak: { type: Number, default: 0 },
    lastActiveDate: { type: Date },
    personalityBadges: [{ type: String }],
    completionRewardClaimed: { type: Boolean, default: false }
  },
  moderationTags: [{ type: String }],
  moderationReports: [{
    reporter: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    actionType: { type: String, enum: ['REPORT', 'BLOCK', 'UNMATCH'] },
    reason: { type: String },
    tag: { type: String },
    comments: { type: String },
    createdAt: { type: Date, default: Date.now }
  }],
  reportCount: { type: Number, default: 0 },
  blockCount: { type: Number, default: 0 },
  unmatchCount: { type: Number, default: 0 },
  isFlagged: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now }
});

userSchema.index({ gender: 1, isVerified: 1 });
userSchema.index({ likes: 1 });
userSchema.index({ passes: 1 });
userSchema.index({ blockedUsers: 1 });

userSchema.pre('save', async function (next) {
  if (!this.referralCode) {
    const { generateUniqueReferralCode } = require('../utils/referral');
    this.referralCode = await generateUniqueReferralCode(this.name);
  }
  next();
});

const sanitizeUserObject = (doc, ret) => {
  delete ret.password;
  delete ret.otp;
  delete ret.otpExpires;
  delete ret.otpFailedAttempts;
  delete ret.emailOtp;
  delete ret.emailOtpExpires;
  delete ret.emailOtpFailedAttempts;
  delete ret.resetPasswordOtp;
  delete ret.resetPasswordOtpExpires;
  delete ret.resetPasswordOtpFailedAttempts;
  delete ret.currentSessionId;
  return ret;
};

userSchema.set('toJSON', { transform: sanitizeUserObject });
userSchema.set('toObject', { transform: sanitizeUserObject });

module.exports = mongoose.model('User', userSchema);
