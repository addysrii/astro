const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
  name: { type: String },
  email: { type: String, unique: true, sparse: true },
  password: { type: String },
  phone: { type: String, unique: true, sparse: true },
  otp: { type: String },
  otpExpires: { type: Date },
  dob: { type: Date },
  gender: { type: String },
  interestedIn: { type: String },
  location: { type: String },
  bio: { type: String },
  photos: [{ type: String }],
  relationshipIntent: { type: String },
  communicationStyle: { type: String },
  interests: [{ type: String }],
  prompts: [{
    question: { type: String },
    answer: { type: String }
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
  createdAt: { type: Date, default: Date.now }
});

module.exports = mongoose.model('User', userSchema);
