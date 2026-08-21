const mongoose = require('mongoose');

const storySchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true
  },
  mediaUrl: {
    type: String,
    required: true
  },
  mediaType: {
    type: String,
    enum: ['image', 'video'],
    default: 'image'
  },
  caption: {
    type: String,
    default: ''
  },
  textStyle: {
    color: { type: String, default: '#FFFFFF' },
    backgroundColor: { type: String, default: 'rgba(0,0,0,0.4)' }
  },
  viewers: [
    {
      user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      viewedAt: { type: Date, default: Date.now }
    }
  ],
  createdAt: {
    type: Date,
    default: Date.now,
    index: true
  },
  expiresAt: {
    type: Date,
    default: () => new Date(Date.now() + 24 * 60 * 60 * 1000),
    index: { expires: 0 } // MongoDB TTL index to automatically purge expired stories
  }
});

storySchema.index({ user: 1, expiresAt: 1 });

module.exports = mongoose.model('Story', storySchema);
