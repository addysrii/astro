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
