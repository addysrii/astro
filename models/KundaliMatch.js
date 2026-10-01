const mongoose = require('mongoose');

const kundaliMatchSchema = new mongoose.Schema({
  pairKey: { type: String, required: true, index: true },
  birthHash: { type: String, required: true, index: true },
  user1: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  user2: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  score: { type: Number, required: true },
  gunasMatched: { type: Number, required: true },
  maxGunas: { type: Number, default: 36 },
  recommendation: { type: String },
  breakdown: {
    varna: { type: Number, default: 0 },
    vashya: { type: Number, default: 0 },
    tara: { type: Number, default: 0 },
    yoni: { type: Number, default: 0 },
    maitri: { type: Number, default: 0 },
    gana: { type: Number, default: 0 },
    bhakoot: { type: Number, default: 0 },
    nadi: { type: Number, default: 0 }
  },
  astroNote: { type: String },
  badges: [{ type: String }],
  whyText: { type: String },
  doshaInfo: { type: Object },
  astronomicalDetails: { type: Object },
  calculatedBy: { type: String, default: 'GPT' },
  updatedAt: { type: Date, default: Date.now }
});

kundaliMatchSchema.index({ pairKey: 1, birthHash: 1 });

module.exports = mongoose.model('KundaliMatch', kundaliMatchSchema);
