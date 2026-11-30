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
    type: [{
      id: { type: String, required: true },
      active: { type: Boolean, default: true },
      title: { type: String, required: true },
      subtitle: { type: String, default: '' },
      badgeText: { type: String, default: 'EXCLUSIVE OFFER' },
      actionType: { type: String, default: 'PAYWALL' }, // 'PAYWALL', 'PROFILE_EDIT', 'EXPLORE', 'URL'
      actionPayload: { type: String, default: '' },
      buttonText: { type: String, default: 'Claim Offer' },
      icon: { type: String, default: 'sparkles' }, // 'sparkles', 'star', 'fire', 'heart', 'gem'
      accentColor: { type: String, default: '#C9A96E' },
      targetTier: { type: String, default: 'all' }, // 'all', 'free', 'premium'
      targetScreen: { type: String, default: 'all' }, // 'all', 'matches', 'likes', 'profile'
      priority: { type: Number, default: 0 },
      expiresAt: { type: Date },
    }],
    default: [
      {
        id: 'banner-launch-special',
        active: true,
        title: 'Aura Launch Celebration',
        subtitle: 'Unlock unlimited swipes & 36 Guna Kundali with 40% off Premium',
        badgeText: 'EXCLUSIVE OFFER',
        actionType: 'PAYWALL',
        buttonText: 'Unlock Now',
        icon: 'sparkles',
        accentColor: '#C9A96E',
        targetTier: 'free',
        targetScreen: 'all',
        priority: 10,
      },
      {
        id: 'banner-cosmic-transit',
        active: true,
        title: 'Venus in Alignment',
        subtitle: 'Synastry scores are heightened this week. Discover nearby souls!',
        badgeText: 'COSMIC TRANSIT',
        actionType: 'EXPLORE',
        buttonText: 'Explore Map',
        icon: 'star',
        accentColor: '#B39DDB',
        targetTier: 'all',
        targetScreen: 'all',
        priority: 5,
      },
      {
        id: 'banner-profile-boost',
        active: true,
        title: 'Supercharge Your Aura',
        subtitle: 'Members with birth time & verified photos get 4x more connections',
        badgeText: 'AURA TIP',
        actionType: 'PROFILE_EDIT',
        buttonText: 'Edit Profile',
        icon: 'fire',
        accentColor: '#E6A756',
        targetTier: 'all',
        targetScreen: 'profile',
        priority: 1,
      }
    ],
  },
  launchPromoModal: {
    active: { type: Boolean, default: true },
    title: { type: String, default: 'Aura Launch Special' },
    subtitle: { type: String, default: 'Unlock celestial compatibility with 40% off Aura Premium.' },
    badgeText: { type: String, default: 'LIMITED TIME LAUNCH OFFER' },
    discountBadge: { type: String, default: 'SAVE 40%' },
    originalPrice: { type: String, default: '₹699' },
    promoPrice: { type: String, default: '₹399' },
    highlights: {
      type: [String],
      default: [
        'Unlimited Right Swipes & Daily Rewinds',
        'Full 36 Guna Ashtakoota Synastry Reports',
        'Instant Admirers Reveal (See Who Liked You)',
        'Unlimited Miss Hearts AI Astrological Wingman'
      ],
    },
    ctaText: { type: String, default: 'Claim Launch Offer' },
    actionType: { type: String, default: 'PAYWALL' },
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
