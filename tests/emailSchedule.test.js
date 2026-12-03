const assert = require('assert');
const { parseIstDateTime } = require('../utils/istTime');
const { resolveEmailWebhookUrl } = require('../utils/emailWebhook');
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

assert.strictEqual(
  resolveEmailWebhookUrl('https://script.google.com/macros/s/test-deployment/exec'),
  'https://script.google.com/macros/s/test-deployment/exec'
);
assert.throws(
  () => resolveEmailWebhookUrl('https://example.com/webhook'),
  /Google Apps Script/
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

const testWebhookPayload = new URLSearchParams(buildWebhookBody({
  isTest: true,
  senderEmail: 'team@auradating.co.in',
  testEmail: 'preview@example.com',
  subject: 'Test',
  headline: 'Preview',
  bodyText: 'Test message',
}));
assert.strictEqual(testWebhookPayload.get('isTest'), 'true');
assert.strictEqual(testWebhookPayload.get('testEmail'), 'preview@example.com');
assert.strictEqual(testWebhookPayload.get('filterCity'), null);

console.log('Email scheduling tests passed.');
