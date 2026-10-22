const mongoose = require('mongoose');

const giftItemSchema = new mongoose.Schema({
  title: {
    type: String,
    required: true,
    trim: true
  },
  subtitle: {
    type: String,
    trim: true
  },
  category: {
    type: String,
    enum: ['VIRTUAL', 'BRAND_PARTNER'],
    required: true,
    index: true
  },
  priceInInr: {
    type: Number,
    required: true,
    min: 0
  },
  solarRadianceBonus: {
    type: Number,
    default: 30
  },
  boostDurationHours: {
    type: Number,
    default: 24
  },
  iconUrl: {
    type: String,
    required: true
  },
  animationKey: {
    type: String,
    default: 'rose' // 'rose', 'love_card', 'ring', 'constellation', 'hamper', 'bouquet'
  },
  brandPartnerName: {
    type: String,
    default: null
  },
  brandPartnerLogo: {
    type: String,
    default: null
  },
  description: {
    type: String,
    default: ''
  },
  isAvailable: {
    type: Boolean,
    default: true,
    index: true
  },
  sortOrder: {
    type: Number,
    default: 0
  }
}, {
  timestamps: true
});

const DEFAULT_GIFTS = [
  {
    title: 'Cosmic Rose',
    subtitle: 'Symbol of eternal affection & starlight',
    category: 'VIRTUAL',
    priceInInr: 149,
    solarRadianceBonus: 30,
    boostDurationHours: 12,
    iconUrl: 'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=500&auto=format&fit=crop&q=80',
    animationKey: 'rose',
    description: 'A luminous golden rose rendered with starlight particle animations delivered directly into chat.',
    sortOrder: 1
  },
  {
    title: 'Aura Love Card',
    subtitle: 'Customized astrological love parchment',
    category: 'VIRTUAL',
    priceInInr: 249,
    solarRadianceBonus: 60,
    boostDurationHours: 24,
    iconUrl: 'https://images.unsplash.com/photo-1516589178581-6cd7833ae3b2?w=500&auto=format&fit=crop&q=80',
    animationKey: 'love_card',
    description: 'An elegant holographic love letter sealed with golden celestial wax and a personalized note.',
    sortOrder: 2
  },
  {
    title: 'Starlight Constellation',
    subtitle: 'Written in the celestial heavens',
    category: 'VIRTUAL',
    priceInInr: 299,
    solarRadianceBonus: 80,
    boostDurationHours: 24,
    iconUrl: 'https://images.unsplash.com/photo-1506703719100-a0f3a48c0f86?w=500&auto=format&fit=crop&q=80',
    animationKey: 'constellation',
    description: 'Links your two zodiac constellations in a dazzling animated astral projection.',
    sortOrder: 3
  },
  {
    title: 'Solar Eclipse Ring',
    subtitle: 'Ultimate romantic celestial gesture',
    category: 'VIRTUAL',
    priceInInr: 499,
    solarRadianceBonus: 150,
    boostDurationHours: 48,
    iconUrl: 'https://images.unsplash.com/photo-1605100804763-247f67b3557e?w=500&auto=format&fit=crop&q=80',
    animationKey: 'ring',
    description: 'A glowing cosmic ring that crowns the recipient’s chat profile with a permanent golden glow badge.',
    sortOrder: 4
  },
  {
    title: 'Artisan Chocolates & Macarons',
    subtitle: 'Handcrafted luxury confectionery box',
    category: 'BRAND_PARTNER',
    priceInInr: 899,
    solarRadianceBonus: 250,
    boostDurationHours: 72,
    iconUrl: 'https://images.unsplash.com/photo-1549007994-cb92caebd54b?w=500&auto=format&fit=crop&q=80',
    animationKey: 'hamper',
    brandPartnerName: 'Le15 Patisserie',
    brandPartnerLogo: 'https://cdn-icons-png.flaticon.com/512/3081/3081986.png',
    description: 'Box of 12 exquisite Belgian truffles and French macarons dispatched discreetly to their doorstep.',
    sortOrder: 5
  },
  {
    title: 'Midnight Velvet Rose Bouquet',
    subtitle: 'Fresh premium stem roses in luxury wrapping',
    category: 'BRAND_PARTNER',
    priceInInr: 799,
    solarRadianceBonus: 220,
    boostDurationHours: 72,
    iconUrl: 'https://images.unsplash.com/photo-1561181286-d3fee7d55364?w=500&auto=format&fit=crop&q=80',
    animationKey: 'bouquet',
    brandPartnerName: 'Ferns N Petals Luxury',
    brandPartnerLogo: 'https://cdn-icons-png.flaticon.com/512/869/869869.png',
    description: 'A stunning arrangement of 15 premium Dutch red roses delivered with handwritten card.',
    sortOrder: 6
  },
  {
    title: 'Celestial Perfume & Candle Set',
    subtitle: 'Artisanal soy wax candle & eau de parfum',
    category: 'BRAND_PARTNER',
    priceInInr: 1499,
    solarRadianceBonus: 450,
    boostDurationHours: 168,
    iconUrl: 'https://images.unsplash.com/photo-1616949755610-8c9bbc08f138?w=500&auto=format&fit=crop&q=80',
    animationKey: 'hamper',
    brandPartnerName: 'Aura Privé Luxury',
    brandPartnerLogo: 'https://cdn-icons-png.flaticon.com/512/3135/3135715.png',
    description: 'Luxury curated hamper with botanical fragrance notes and custom zodiac brass emblem.',
    sortOrder: 7
  }
];

giftItemSchema.statics.seedDefaultsIfEmpty = async function() {
  const count = await this.countDocuments();
  if (count === 0) {
    await this.insertMany(DEFAULT_GIFTS);
    console.log('[GiftItem] Seeded default virtual and brand partner gifts into database.');
  }
};

module.exports = mongoose.model('GiftItem', giftItemSchema);
