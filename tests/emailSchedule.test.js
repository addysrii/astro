const assert = require('assert');
const { parseIstDateTime } = require('../utils/istTime');
const { buildWebhookBody } = require('../services/emailScheduleWorker');

assert.strictEqual(
  parseIstDateTime('2026-12-03T10:00').toISOString(),
  '2026-12-03T04:30:00.000Z'
);

assert.throws(
  () => parseIstDateTime('2026-02-30T10:00'),
  /valid calendar date/
);
assert.throws(
  () => parseIstDateTime('2026-12-03 10:00'),
  /YYYY-MM-DDTHH:mm/
);

const webhookPayload = new URLSearchParams(buildWebhookBody({
  senderEmail: 'team@auradating.co.in',
  filterCity: 'Pune',
  filterInterest: 'everyone',
  subject: 'A note for {{firstName}}',
  headline: 'Welcome',
  bodyText: 'Hello {{firstName}}',
  ctaText: 'Visit Aura',
  ctaUrl: 'https://auradating.co.in',
  logoUrl: 'https://auradating.co.in/logo.png',
}));

assert.strictEqual(webhookPayload.get('action'), 'broadcastEmail');
assert.strictEqual(webhookPayload.get('isTest'), 'false');
assert.strictEqual(webhookPayload.get('filterCity'), 'Pune');
assert.strictEqual(webhookPayload.get('subject'), 'A note for {{firstName}}');
assert.strictEqual(webhookPayload.get('logoUrl'), 'https://auradating.co.in/logo.png');

console.log('Email scheduling tests passed.');
