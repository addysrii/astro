const mongoose = require('mongoose');

const appConfigSchema = new mongoose.Schema({
  key: {
    type: String,
    default: 'global_config',
    unique: true,
  },
  minIosVersion: {
    type: String,
    default: '0.2.4',
  },
  minAndroidVersion: {
    type: String,
    default: '0.2.4',
  },
  forceUpdate: {
    type: Boolean,
    default: false,
  },
  updateMessage: {
    type: String,
    default: 'A new celestial update is available with new features and enhancements. Please update to continue.',
  },
  storeUrlIos: {
    type: String,
    default: 'https://apps.apple.com/app/id6808185112',
  },
  storeUrlAndroid: {
    type: String,
    default: 'https://play.google.com/store/apps/details?id=com.addysrii.astrodatingapp',
  },
  maintenanceMode: {
    type: Boolean,
    default: false,
  },
  maintenanceMessage: {
    type: String,
    default: 'Aura is undergoing scheduled celestial maintenance. We will be back shortly!',
  },
  freeDailySwipes: {
    type: Number,
    default: 10,
  },
  freeSuperLikesWeekly: {
    type: Number,
    default: 1,
  },
  freeMissHeartsDaily: {
    type: Number,
    default: 5,
  },
  announcementBanner: {
    active: { type: Boolean, default: false },
    text: { type: String, default: '✨ Welcome to Aura Dating! Find your cosmic match today.' },
    badgeText: { type: String, default: 'ANNOUNCEMENT' },
    linkUrl: { type: String, default: '' },
  },
  marketingBanners: {
    type: [mongoose.Schema.Types.Mixed],
    default: [],
  },
  launchPromoModal: {
    campaignId: { type: String, default: 'launch_poster_default' },
    active: { type: Boolean, default: false },
    imageUrl: { type: String, default: '' },
    badgeText: { type: String, default: 'LIMITED LAUNCH OFFER' },
    title: { type: String, default: 'Unlock Your Full Cosmic Potential' },
    subtitle: { type: String, default: 'Unlimited likes, full 36 Guna Kundali synastry & see everyone who likes you.' },
    ctaText: { type: String, default: 'Claim Offer' },
    discountLabel: { type: String, default: 'UP TO 40% OFF' },
    offerType: { type: String, enum: ['discount', 'reward', 'none'], default: 'discount' },
    discountPercent: { type: Number, default: 40 },
    rewardType: { type: String, default: '' }, // 'free_super_likes' | 'free_swipes' | 'free_miss_hearts' | 'free_filter_pass_24h' | 'free_boost_24h' | 'free_premium_days'
    rewardAmount: { type: Number, default: 0 },
    startDate: { type: String, default: '' },
    endDate: { type: String, default: '' },
    offerText: { type: String, default: '' },
  },
  updatedBy: {
    type: String,
    default: 'admin',
  },
  updatedAt: {
    type: Date,
    default: Date.now,
  },
});

module.exports = mongoose.model('AppConfig', appConfigSchema);
