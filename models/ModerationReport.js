const mongoose = require('mongoose');

const moderationReportSchema = new mongoose.Schema({
  targetUser: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true
  },
  reporter: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true
  },
  actionType: {
    type: String,
    enum: ['REPORT', 'BLOCK', 'UNMATCH'],
    default: 'REPORT',
    required: true
  },
  reason: {
    type: String,
    required: true
  },
  tag: {
    type: String,
    required: true
  },
  comments: {
    type: String,
    default: ''
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

// Enforce strictly ONE moderation report per (targetUser, reporter, actionType) tuple
moderationReportSchema.index(
  { targetUser: 1, reporter: 1, actionType: 1 },
  { unique: true }
);

module.exports = mongoose.model('ModerationReport', moderationReportSchema);
