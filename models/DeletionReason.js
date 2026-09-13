const mongoose = require('mongoose');

const deletionReasonSchema = new mongoose.Schema({
  userId: {
    type: String,
    required: true,
    index: true,
  },
  userName: {
    type: String,
    default: '',
  },
  userEmail: {
    type: String,
    default: '',
  },
  userPhone: {
    type: String,
    default: '',
  },
  userTier: {
    type: String,
    default: 'free',
  },
  reason: {
    type: String,
    required: true,
  },
  feedback: {
    type: String,
    default: '',
  },
  createdAt: {
    type: Date,
    default: Date.now,
  },
});

deletionReasonSchema.index({ createdAt: -1 });
deletionReasonSchema.index({ reason: 1 });

module.exports = mongoose.model('DeletionReason', deletionReasonSchema);
