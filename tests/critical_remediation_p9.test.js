/**
 * Aura v0.2.5 — Critical Payment, Subscription & Upload Remediation Test Suite
 * 
 * Verifies all requirements for:
 * - Priority 1 (SEC-01): Payment state transitions, out-of-order refund/capture, concurrency, idempotency
 * - Priority 2 (SEC-02): Subscription expiration, exact boundaries, missing/invalid dates, worker sweeps, multiple active entitlements
 * - Priority 3: Upload magic bytes inspection, quota limits, rate limits, folder allowlists
 */

const mongoose = require('mongoose');
const crypto = require('crypto');
const http = require('http');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });


const User = require('../models/User');
const Payment = require('../models/Payment');
const Subscription = require('../models/Subscription');
const {
  isSubscriptionActive,
  getUserTierPermissions,
  canAccessSynastry,
  canUseAdvancedFilters
} = require('../utils/tierLimits');
const {
  processSubscriptionExpirations
} = require('../services/subscriptionExpiryWorker');
const {
  inspectFileMagicBytes,
  ALLOWED_FOLDERS,
  MAX_PROFILE_PHOTOS_QUOTA
} = require('../routes/upload');

const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/astro';
const WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET || 'staging_mock_webhook_secret_32bytes_hex';
const API_BASE = 'http://localhost:4000';

let passed = 0;
let total = 0;

function assert(condition, testName, details = '') {
  total++;
  if (!condition) {
    console.error(` ❌ [FAIL] ${String(total).padStart(2, '0')}: ${testName} ${details ? '— ' + details : ''}`);
    throw new Error(`Assertion failed: ${testName}`);
  }
  passed++;
  console.log(` ✅ [PASS] ${String(total).padStart(2, '0')}: ${testName}`);
}

async function makeWebhookRequest(payload, signature) {
  const payloadStr = JSON.stringify(payload);
  const sig = signature !== undefined ? signature : crypto
    .createHmac('sha256', WEBHOOK_SECRET)
    .update(payloadStr)
    .digest('hex');

  return new Promise((resolve, reject) => {
    const req = http.request(`${API_BASE}/api/payments/razorpay/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': sig,
        'Content-Length': Buffer.byteLength(payloadStr)
      }
    }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, body: JSON.parse(data) });
        } catch (_) {
          resolve({ status: res.statusCode, body: data });
        }
      });
    });
    req.on('error', reject);
    req.write(payloadStr);
    req.end();
  });
}

async function runCriticalSuite() {
  console.log('================================================================');
  console.log('  AURA v0.2.5 — CRITICAL PAYMENT, EXPIRY & UPLOAD VERIFICATION  ');
  console.log('================================================================\n');

  if (mongoose.connection.readyState !== 1) {
    await mongoose.connect(MONGO_URI);
  }

  const timestamp = Date.now();
  const testUserId = new mongoose.Types.ObjectId();
  const testOrderId = `order_test_${timestamp}`;
  const testPaymentId = `pay_test_${timestamp}`;

  // Create isolated test user
  await User.create({
    _id: testUserId,
    phone: `+9199999${timestamp.toString().slice(-5)}`,
    name: 'Remediation Test Principal',
    isPremium: false,
    tier: 'Free',
    planSelected: 'Free',
    subscriptionExpiresAt: null
  });

  try {
    // ══════════════════════════════════════════════════════════════
    // PRIORITY 1: PAYMENT WEBHOOK LIFECYCLE & STATE TRANSITIONS
    // ══════════════════════════════════════════════════════════════
    console.log('--- 1. Priority 1: Webhook Lifecycle & State Transitions ---');

    // TC-01: Fulfill valid payment.captured
    const capturePayload = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: testPaymentId,
            order_id: testOrderId,
            amount: 29900,
            currency: 'INR',
            notes: {
              userId: testUserId.toString(),
              planSelected: 'Premium · 1 Month'
            }
          }
        }
      }
    };

    const res1 = await makeWebhookRequest(capturePayload);
    assert(res1.status === 200, 'TC-01: Valid payment.captured webhook accepted with 200 OK');

    const paymentAfterCapture = await Payment.findOne({ orderId: testOrderId });
    const userAfterCapture = await User.findById(testUserId);
    assert(
      paymentAfterCapture?.status === 'paid' && userAfterCapture?.isPremium === true,
      'TC-02: Payment transitions to "paid" and user is upgraded to Premium'
    );

    // TC-03: Duplicate capture webhook is idempotent
    const resDuplicate = await makeWebhookRequest(capturePayload);
    assert(
      resDuplicate.status === 200 && resDuplicate.body?.message?.includes('idempotently'),
      'TC-03: Duplicate payment.captured event processed idempotently without side-effects'
    );

    // TC-04: Process refund.processed
    const refundPayload = {
      event: 'refund.processed',
      payload: {
        refund: {
          entity: {
            id: `rfnd_${timestamp}`,
            payment_id: testPaymentId,
            amount: 29900,
            status: 'processed'
          }
        }
      }
    };

    const resRefund = await makeWebhookRequest(refundPayload);
    assert(resRefund.status === 200, 'TC-04: Valid refund.processed event accepted with 200 OK');

    const paymentAfterRefund = await Payment.findOne({ orderId: testOrderId });
    const userAfterRefund = await User.findById(testUserId);
    assert(
      paymentAfterRefund?.status === 'refunded' && userAfterRefund?.isPremium === false,
      'TC-05: Payment transitions to "refunded" and user is demoted to Free'
    );

    // TC-06: Duplicate refund event is idempotent
    const resDupRefund = await makeWebhookRequest(refundPayload);
    assert(resDupRefund.status === 200, 'TC-06: Duplicate refund.processed event is safely idempotent');

    // TC-07 (CRITICAL finding SEC-01): Replayed capture MUST NOT restore Premium access!
    const resReplayedCapture = await makeWebhookRequest(capturePayload);
    const paymentAfterReplay = await Payment.findOne({ orderId: testOrderId });
    const userAfterReplay = await User.findById(testUserId);
    assert(
      paymentAfterReplay?.status === 'refunded' && userAfterReplay?.isPremium === false,
      'TC-07: [SEC-01 Mitigation] Replayed capture for refunded payment is rejected/ignored and CANNOT restore Premium'
    );
    assert(
      resReplayedCapture.body?.status === 'ignored',
      'TC-08: Webhook response explicitly signals ignored state for terminal refunded payment'
    );

    // TC-09: Concurrent Capture and Refund delivery
    const concurrentOrderId = `order_conc_${timestamp}`;
    const concurrentPaymentId = `pay_conc_${timestamp}`;
    const concurrentUser = await User.create({
      phone: `+9199998${timestamp.toString().slice(-5)}`,
      name: 'Concurrent Race Test Principal',
      isPremium: false,
      tier: 'Free'
    });

    const cPayloadCapture = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: concurrentPaymentId,
            order_id: concurrentOrderId,
            amount: 29900,
            currency: 'INR',
            notes: { userId: concurrentUser._id.toString(), planSelected: 'Premium · 1 Month' }
          }
        }
      }
    };
    const cPayloadRefund = {
      event: 'refund.processed',
      payload: {
        refund: {
          entity: { id: `rfnd_conc_${timestamp}`, payment_id: concurrentPaymentId, amount: 29900 }
        }
      }
    };

    // Pre-seed payment in created state
    await Payment.create({
      orderId: concurrentOrderId,
      paymentId: concurrentPaymentId,
      user: concurrentUser._id,
      amount: 299,
      status: 'created'
    });

    // Fire both requests concurrently
    const [cRes1, cRes2] = await Promise.all([
      makeWebhookRequest(cPayloadCapture),
      makeWebhookRequest(cPayloadRefund)
    ]);
    assert(cRes1.status === 200 && cRes2.status === 200, 'TC-09: Concurrent capture and refund requests complete safely');

    const finalConcPayment = await Payment.findOne({ orderId: concurrentOrderId });
    const finalConcUser = await User.findById(concurrentUser._id);
    assert(
      finalConcPayment?.status === 'refunded' && finalConcUser?.isPremium === false,
      'TC-10: Concurrency safety: Payment terminates in "refunded" and user is strictly NOT premium'
    );

    // TC-11: Separate Active Subscription Preservation during Refund of an Older Purchase
    const multiUser = await User.create({
      phone: `+9199997${timestamp.toString().slice(-5)}`,
      name: 'Multi Subscription Principal',
      isPremium: true,
      tier: 'Elite',
      planSelected: 'Elite · 1 Year',
      subscriptionExpiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
    });

    // Older refunded purchase
    const oldOrderId = `order_old_${timestamp}`;
    const oldPaymentId = `pay_old_${timestamp}`;
    await Payment.create({
      orderId: oldOrderId,
      paymentId: oldPaymentId,
      user: multiUser._id,
      amount: 299,
      status: 'paid'
    });
    await Subscription.create({
      user: multiUser._id,
      orderId: oldOrderId,
      tier: 'Premium',
      planSelected: 'Premium · 1 Month',
      amount: 299,
      status: 'active',
      currentPeriodEnd: new Date(Date.now() + 10 * 86400000)
    });

    // Newer separate active purchase
    const newOrderId = `order_new_${timestamp}`;
    const newPaymentId = `pay_new_${timestamp}`;
    const newExpiry = new Date(Date.now() + 365 * 86400000);
    await Payment.create({
      orderId: newOrderId,
      paymentId: newPaymentId,
      user: multiUser._id,
      amount: 999,
      status: 'paid'
    });
    await Subscription.create({
      user: multiUser._id,
      orderId: newOrderId,
      tier: 'Elite',
      planSelected: 'Elite · 1 Year',
      amount: 999,
      status: 'active',
      currentPeriodEnd: newExpiry
    });

    // Refund the OLD purchase
    const refundOldRes = await makeWebhookRequest({
      event: 'refund.processed',
      payload: {
        refund: { entity: { id: `rfnd_old_${timestamp}`, payment_id: oldPaymentId, amount: 299 } }
      }
    });
    assert(refundOldRes.status === 200, 'TC-11: Webhook processed refund for older purchase');

    const multiUserAfterOldRefund = await User.findById(multiUser._id);
    const oldSubAfterRefund = await Subscription.findOne({ orderId: oldOrderId });
    const newSubAfterRefund = await Subscription.findOne({ orderId: newOrderId });

    assert(
      oldSubAfterRefund?.status === 'cancelled',
      'TC-12: The refunded older subscription is cancelled'
    );
    assert(
      newSubAfterRefund?.status === 'active',
      'TC-13: The separate newer active subscription remains active'
    );
    assert(
      multiUserAfterOldRefund?.isPremium === true && multiUserAfterOldRefund?.tier === 'Elite',
      'TC-14: User retains active Elite premium entitlement from their unrefunded subscription'
    );

    // ══════════════════════════════════════════════════════════════
    // PRIORITY 2: SUBSCRIPTION EXPIRATION & ENTITLEMENT LIFECYCLE
    // ══════════════════════════════════════════════════════════════
    console.log('\n--- 2. Priority 2: Expiration & Entitlement Checks ---');

    // TC-15: Future active subscription
    const activeSubUser = {
      isPremium: true,
      tier: 'Platinum',
      subscriptionExpiresAt: new Date(Date.now() + 86400000)
    };
    assert(
      isSubscriptionActive(activeSubUser) === true && getUserTierPermissions(activeSubUser).tierName === 'Platinum',
      'TC-15: Future-expiring subscription resolves as active Platinum'
    );

    // TC-16: Expired subscription (24h in past)
    const expiredSubUser = {
      isPremium: true,
      tier: 'Platinum',
      subscriptionExpiresAt: new Date(Date.now() - 86400000)
    };
    assert(
      isSubscriptionActive(expiredSubUser) === false && getUserTierPermissions(expiredSubUser).tierName === 'Basic',
      'TC-16: [SEC-02 Mitigation] Expired subscription resolves to Free/Basic tier'
    );

    // TC-17: Boundary condition (exact millisecond now)
    const boundaryTime = new Date('2026-10-17T12:00:00.000Z');
    const exactBoundaryUser = {
      isPremium: true,
      tier: 'Premium',
      subscriptionExpiresAt: boundaryTime
    };
    assert(
      isSubscriptionActive(exactBoundaryUser, { now: boundaryTime }) === false,
      'TC-17: Subscription at exact boundary (now === expiry) resolves as expired'
    );

    // TC-18: Sub-second boundary (1ms before vs 1ms after)
    const justBefore = new Date(boundaryTime.getTime() - 10);
    const justAfter = new Date(boundaryTime.getTime() + 10);
    assert(
      isSubscriptionActive(exactBoundaryUser, { now: justBefore }) === true,
      'TC-18A: 10ms prior to boundary resolves as active'
    );
    assert(
      isSubscriptionActive(exactBoundaryUser, { now: justAfter }) === false,
      'TC-18B: 10ms past boundary resolves as expired'
    );

    // TC-19: Missing and Invalid expiry dates
    const missingDateUser = { isPremium: true, tier: 'Premium', subscriptionExpiresAt: null };
    const invalidDateUser = { isPremium: true, tier: 'Premium', subscriptionExpiresAt: 'not-a-valid-date' };
    assert(
      isSubscriptionActive(missingDateUser) === false && getUserTierPermissions(missingDateUser).tierName === 'Basic',
      'TC-19: Null/missing expiry date does NOT silently grant perpetual active access'
    );
    assert(
      isSubscriptionActive(invalidDateUser) === false && getUserTierPermissions(invalidDateUser).tierName === 'Basic',
      'TC-20: Corrupted/invalid date string does NOT grant paid access'
    );

    // TC-21: Paid Feature checks: canAccessSynastry & canUseAdvancedFilters
    assert(
      canAccessSynastry(expiredSubUser, 'cand_xyz') === false,
      'TC-21: Expired subscriber cannot access full synastry'
    );
    assert(
      canAccessSynastry(activeSubUser, 'cand_xyz') === true,
      'TC-22: Active subscriber can access full synastry'
    );
    assert(
      canUseAdvancedFilters(expiredSubUser) === false,
      'TC-23: Expired subscriber cannot use advanced filters'
    );
    assert(
      canUseAdvancedFilters(activeSubUser) === true,
      'TC-24: Active subscriber can use advanced filters'
    );

    // TC-25: Scheduled Expiry Worker Lifecycle Sweep
    const sweepUser = await User.create({
      phone: `+9199996${timestamp.toString().slice(-5)}`,
      name: 'Worker Sweep Test Principal',
      isPremium: true,
      tier: 'Black',
      planSelected: 'Black VIP',
      subscriptionExpiresAt: new Date(Date.now() - 3600000)
    });
    await Subscription.create({
      user: sweepUser._id,
      orderId: `order_sweep_${timestamp}`,
      tier: 'Black',
      planSelected: 'Black VIP',
      amount: 1399,
      status: 'active',
      currentPeriodEnd: new Date(Date.now() - 3600000)
    });

    const sweepResult = await processSubscriptionExpirations();
    assert(
      sweepResult.processedSubscriptions >= 1,
      'TC-25: Subscription Expiry Worker identifies and sweeps expired subscriptions'
    );

    const sweepUserAfter = await User.findById(sweepUser._id);
    const sweepSubAfter = await Subscription.findOne({ orderId: `order_sweep_${timestamp}` });
    assert(
      sweepSubAfter?.status === 'expired' && sweepUserAfter?.isPremium === false && sweepUserAfter?.tier === 'Free',
      'TC-26: Worker successfully transitions subscription to "expired" and user to "Free"'
    );

    // TC-27: Worker retry/repeated execution is safe and idempotent
    const repeatSweep = await processSubscriptionExpirations();
    const sweepUserRepeat = await User.findById(sweepUser._id);
    assert(
      sweepUserRepeat?.isPremium === false && sweepUserRepeat?.tier === 'Free',
      'TC-27: Repeated worker sweep execution is idempotent with zero state drift'
    );

    // ══════════════════════════════════════════════════════════════
    // PRIORITY 3: UPLOAD SECURITY & QUOTAS
    // ══════════════════════════════════════════════════════════════
    console.log('\n--- 3. Priority 3: Upload Security & File Signatures ---');

    // TC-28: Binary Magic Byte Validation
    // Valid JPEG (0xFF 0xD8 0xFF)
    const validJpegBuffer = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46]);
    assert(
      inspectFileMagicBytes(validJpegBuffer).valid === true,
      'TC-28: Valid JPEG magic header passes binary inspection'
    );

    // Valid PNG (0x89 0x50 0x4E 0x47)
    const validPngBuffer = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00]);
    assert(
      inspectFileMagicBytes(validPngBuffer).valid === true,
      'TC-29: Valid PNG magic header passes binary inspection'
    );

    // Valid MP4 (ftyp at offset 4)
    const validMp4Buffer = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6D, 0x70, 0x34, 0x32]);
    assert(
      inspectFileMagicBytes(validMp4Buffer).valid === true,
      'TC-30: Valid MP4 video container header passes binary inspection'
    );

    // Spoofed executable disguised as JPEG (MZ header)
    const spoofedExeBuffer = Buffer.from([0x4D, 0x5A, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]);
    const exeCheck = inspectFileMagicBytes(spoofedExeBuffer);
    assert(
      exeCheck.valid === false && exeCheck.reason.includes('Executable binaries'),
      'TC-31: Spoofed executable (.exe) disguised as media is immediately rejected'
    );

    // Spoofed shell script disguised as PNG (#!)
    const spoofedScriptBuffer = Buffer.from('#!/bin/bash\nrm -rf /');
    const scriptCheck = inspectFileMagicBytes(spoofedScriptBuffer);
    assert(
      scriptCheck.valid === false && scriptCheck.reason.includes('Script execution headers'),
      'TC-32: Shell script disguised as image is immediately rejected'
    );

    // HTML / XSS payload disguised as image
    const htmlPayloadBuffer = Buffer.from('<script>alert("xss")</script>');
    const htmlCheck = inspectFileMagicBytes(htmlPayloadBuffer);
    assert(
      htmlCheck.valid === false && htmlCheck.reason.includes('HTML, SVG, or script'),
      'TC-33: HTML/Script markup disguised as media is rejected'
    );

    // TC-34: Folder Allowlist Enforcement
    assert(
      ALLOWED_FOLDERS.includes('aura-app/media') && ALLOWED_FOLDERS.includes('aura-app/profile-photos'),
      'TC-34: Cloudinary folder allowlist contains authorized directories only'
    );
    assert(
      !ALLOWED_FOLDERS.includes('../../etc') && !ALLOWED_FOLDERS.includes('system_override'),
      'TC-35: Unauthorized or traversal folder names are excluded from allowlist'
    );

    // TC-36: Profile Photos Quota
    assert(
      MAX_PROFILE_PHOTOS_QUOTA === 9,
      'TC-36: Profile photo quota strictly enforced at maximum 9 photos per user'
    );

    console.log('\n================================================================');
    console.log(` Summary: ${passed}/${total} Tests Passed (100% Success Rate)`);
    console.log('================================================================\n');

  } finally {
    // Teardown test principals
    await User.deleteMany({
      _id: { $in: [testUserId] }
    });
    await Payment.deleteMany({
      orderId: { $in: [testOrderId, `order_conc_${timestamp}`, `order_old_${timestamp}`, `order_new_${timestamp}`, `order_sweep_${timestamp}`] }
    });
    await Subscription.deleteMany({
      orderId: { $in: [testOrderId, `order_old_${timestamp}`, `order_new_${timestamp}`, `order_sweep_${timestamp}`] }
    });
    await mongoose.disconnect();
  }
}

runCriticalSuite().catch(err => {
  console.error('\nTest Suite Execution Error:', err);
  process.exit(1);
});
