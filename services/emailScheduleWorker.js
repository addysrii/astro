const ScheduledCampaign = require('../models/ScheduledCampaign');
const mongoose = require('mongoose');
const { resolveEmailWebhookUrl } = require('../utils/emailWebhook');

const POLL_INTERVAL_MS = 5000;
const REQUEST_TIMEOUT_MS = 60000;
const LOCK_DURATION_MS = 3 * 60 * 1000;
const MAX_ATTEMPTS = 3;
let timer = null;
let isProcessing = false;

const buildWebhookBody = (campaign) => new URLSearchParams({
  action: 'broadcastEmail',
  isTest: campaign.isTest ? 'true' : 'false',
  senderEmail: campaign.senderEmail || '',
  logoUrl: campaign.logoUrl || '',
  ...(campaign.isTest
    ? { testEmail: campaign.testEmail || '' }
    : {
      filterCity: campaign.filterCity || 'all',
      filterInterest: campaign.filterInterest || 'all',
    }),
  subject: campaign.subject,
  headline: campaign.headline,
  bodyText: campaign.bodyText,
  ctaText: campaign.ctaText || '',
  ctaUrl: campaign.ctaUrl || '',
}).toString();

const postToWebhook = async (webhookUrl, body) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(resolveEmailWebhookUrl(webhookUrl), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: controller.signal,
      redirect: 'follow',
    });

    const responseText = await response.text();
    if (!response.ok) {
      throw new Error(`Email webhook returned HTTP ${response.status}: ${responseText.slice(0, 500)}`);
    }

    if (responseText) {
      if (/^\s*error\b/i.test(responseText)) {
        throw new Error(responseText.slice(0, 500));
      }
      try {
        const result = JSON.parse(responseText);
        if (result && result.success === false) {
          throw new Error(result.message || 'Email webhook rejected the campaign.');
        }
      } catch (error) {
        if (error instanceof SyntaxError) {
          return responseText.slice(0, 500);
        }
        throw error;
      }
    }
    return responseText.slice(0, 500);
  } finally {
    clearTimeout(timeout);
  }
};

const dispatchCampaign = async (campaign) => postToWebhook(
  campaign.webhookUrl,
  buildWebhookBody(campaign)
);

const processNextCampaign = async () => {
  if (isProcessing) return;
  if (mongoose.connection.readyState !== 1) return;
  isProcessing = true;

  try {
    const now = new Date();
    await ScheduledCampaign.updateMany(
      { status: 'sending', lockedUntil: { $lte: now }, attempts: { $gte: MAX_ATTEMPTS } },
      {
        $set: {
          status: 'failed',
          lockedUntil: null,
          lastError: 'Delivery status was not confirmed after the final attempt; check the email provider before retrying.',
        },
      }
    );

    const campaign = await ScheduledCampaign.findOneAndUpdate(
      {
        attempts: { $lt: MAX_ATTEMPTS },
        $or: [
          { status: 'scheduled', nextAttemptAt: { $lte: now } },
          { status: 'sending', lockedUntil: { $lte: now } },
        ],
      },
      {
        $set: { status: 'sending', lockedUntil: new Date(now.getTime() + LOCK_DURATION_MS) },
        $inc: { attempts: 1 },
      },
      { sort: { nextAttemptAt: 1, scheduledAt: 1 }, new: true }
    );

    if (!campaign) return;

    try {
      await dispatchCampaign(campaign);
      campaign.status = 'sent';
      campaign.sentAt = new Date();
      campaign.lockedUntil = null;
      campaign.lastError = '';
      await campaign.save();
      console.log(`[Email Schedule] Campaign ${campaign._id} dispatched successfully.`);
    } catch (error) {
      campaign.lockedUntil = null;
      campaign.lastError = String(error.message || error).slice(0, 2000);

      if (campaign.attempts >= MAX_ATTEMPTS) {
        campaign.status = 'failed';
      } else {
        campaign.status = 'scheduled';
        campaign.nextAttemptAt = new Date(Date.now() + campaign.attempts * 60 * 1000);
      }

      await campaign.save();
      console.error(`[Email Schedule] Campaign ${campaign._id} dispatch failed:`, campaign.lastError);
    }
  } catch (error) {
    console.error('[Email Schedule] Worker iteration failed:', error.message);
  } finally {
    isProcessing = false;
  }
};

const startEmailScheduleWorker = () => {
  if (timer) return;
  timer = setInterval(processNextCampaign, POLL_INTERVAL_MS);
  if (timer.unref) timer.unref();
  processNextCampaign();
  console.log('[Email Schedule] Persistent campaign worker started.');
};

const stopEmailScheduleWorker = () => {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
};

module.exports = {
  startEmailScheduleWorker,
  stopEmailScheduleWorker,
  processNextCampaign,
  buildWebhookBody,
};
