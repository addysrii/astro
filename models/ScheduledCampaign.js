const mongoose = require('mongoose');
const { DEFAULT_EMAIL_WEBHOOK_URL } = require('../utils/emailWebhook');

const scheduledCampaignSchema = new mongoose.Schema({
  subject: { type: String, required: true, trim: true, maxlength: 200 },
  headline: { type: String, required: true, trim: true, maxlength: 200 },
  bodyText: { type: String, required: true, maxlength: 20000 },
  ctaText: { type: String, default: '', trim: true, maxlength: 100 },
  ctaUrl: { type: String, default: '', trim: true, maxlength: 2048 },
  senderEmail: { type: String, default: '', trim: true, maxlength: 254 },
  logoUrl: { type: String, default: '', trim: true, maxlength: 2048 },
  webhookUrl: { type: String, required: true, default: DEFAULT_EMAIL_WEBHOOK_URL, maxlength: 2048 },
  filterCity: { type: String, default: 'all', trim: true, maxlength: 100 },
  filterInterest: { type: String, default: 'all', trim: true, maxlength: 50 },
  isTest: { type: Boolean, default: false },
  testEmail: { type: String, default: '', trim: true, maxlength: 254 },
  timezone: { type: String, default: 'Asia/Kolkata', enum: ['Asia/Kolkata'] },
  scheduledAt: { type: Date, required: true },
  nextAttemptAt: { type: Date, required: true },
  status: {
    type: String,
    enum: ['scheduled', 'sending', 'sent', 'failed', 'canceled'],
    default: 'scheduled',
    index: true,
  },
  attempts: { type: Number, default: 0 },
  lockedUntil: { type: Date, default: null },
  lastError: { type: String, default: '', maxlength: 2000 },
  createdBy: { type: String, default: 'admin', maxlength: 100 },
  sentAt: { type: Date, default: null },
}, { timestamps: true });

scheduledCampaignSchema.index({ status: 1, nextAttemptAt: 1 });
scheduledCampaignSchema.index({ status: 1, lockedUntil: 1 });

module.exports = mongoose.model('ScheduledCampaign', scheduledCampaignSchema);
