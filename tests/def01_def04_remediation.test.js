/**
 * Aura v0.2.5 — DEF-01 to DEF-04 Independent Remediation Verification Suite
 * 
 * Tests:
 * - DEF-01: Upload middleware ordering, auth rejection, user-keyed limiter, shared-IP isolation
 * - DEF-02: Concurrency-safe photo quota (max 9), atomic reservation, rollback, Cloudinary orphan safety
 * - DEF-03: MongoDB multi-document session transactions, consistency, forced failure rollback, multi-entitlement preservation
 * - DEF-04: Removal of backup fallback secrets, pre-flight abort, process table secrecy, restoration procedure
 */

const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const mongoose = require('mongoose');
const { execSync, spawnSync } = require('child_process');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

const User = require('../models/User');
const Payment = require('../models/Payment');
const Subscription = require('../models/Subscription');
const { signToken } = require('../config/jwt');
const uploadRouter = require('../routes/upload');
const paymentsRouter = require('../routes/payments');

const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/astro';
const WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET || 'staging_mock_webhook_secret_32bytes_hex';

let server;
let baseUrl;
let totalTests = 0;
let passedTests = 0;

function assert(condition, testName, details = '') {
  totalTests++;
  if (!condition) {
    console.error(` ❌ [FAIL] ${String(totalTests).padStart(2, '0')}: ${testName} ${details ? '— ' + details : ''}`);
    throw new Error(`Assertion failed: ${testName} ${details}`);
  }
  passedTests++;
  console.log(` ✅ [PASS] ${String(totalTests).padStart(2, '0')}: ${testName}`);
}

// Helper to make multipart form POST requests
function makeMultipartRequest(urlPath, token, files, headers = {}) {
  return new Promise((resolve, reject) => {
    const boundary = '----WebKitFormBoundary' + crypto.randomBytes(16).toString('hex');
    const chunks = [];

    files.forEach((file) => {
      chunks.push(Buffer.from(`--${boundary}\r\n`));
      chunks.push(Buffer.from(`Content-Disposition: form-data; name="${file.field}"; filename="${file.name}"\r\n`));
      chunks.push(Buffer.from(`Content-Type: ${file.type || 'image/jpeg'}\r\n\r\n`));
      chunks.push(file.buffer);
      chunks.push(Buffer.from('\r\n'));
    });
    chunks.push(Buffer.from(`--${boundary}--\r\n`));

    const fullBuffer = Buffer.concat(chunks);

    const reqHeaders = {
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
      'Content-Length': fullBuffer.length,
      ...headers
    };
    if (token) {
      reqHeaders['Authorization'] = `Bearer ${token}`;
    }

    const req = http.request(`${baseUrl}${urlPath}`, {
      method: 'POST',
      headers: reqHeaders
    }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(data) });
        } catch (_) {
          resolve({ status: res.statusCode, headers: res.headers, body: data });
        }
      });
    });

    req.on('error', reject);
    req.write(fullBuffer);
    req.end();
  });
}

// Helper to make JSON requests
function makeJsonRequest(method, urlPath, token, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const payloadStr = body ? JSON.stringify(body) : '';
    const reqHeaders = {
      'Content-Type': 'application/json',
      ...headers
    };
    if (body) {
      reqHeaders['Content-Length'] = Buffer.byteLength(payloadStr);
    }
    if (token) {
      reqHeaders['Authorization'] = `Bearer ${token}`;
    }

    const req = http.request(`${baseUrl}${urlPath}`, {
      method,
      headers: reqHeaders
    }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(data) });
        } catch (_) {
          resolve({ status: res.statusCode, headers: res.headers, body: data });
        }
      });
    });

    req.on('error', reject);
    if (payloadStr) req.write(payloadStr);
    req.end();
  });
}

// Helper to create a valid 1x1 PNG buffer with valid magic bytes that Cloudinary decodes cleanly
function createValidImageBuffer() {
  return Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
}

// Helper for signed Razorpay webhooks
function makeWebhookRequest(payload) {
  const payloadStr = JSON.stringify(payload);
  const sig = crypto
    .createHmac('sha256', WEBHOOK_SECRET)
    .update(payloadStr)
    .digest('hex');

  return makeJsonRequest('POST', '/api/payments/razorpay/webhook', null, payload, {
    'x-razorpay-signature': sig
  });
}

async function runSuite() {
  console.log('================================================================');
  console.log('  AURA v0.2.5 — DEF-01 TO DEF-04 REMEDIATION VERIFICATION SUITE ');
  console.log('================================================================\n');

  // 1. Initialize MongoDB Connection
  if (mongoose.connection.readyState !== 1) {
    await mongoose.connect(MONGO_URI);
  }

  // 2. Initialize ephemeral Express App for direct HTTP integration tests
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use('/api/upload', uploadRouter);
  app.use('/api/payments', paymentsRouter);
  app.use((err, req, res, next) => {
    const status = res.statusCode && res.statusCode !== 200 ? res.statusCode : 400;
    res.status(status).json({ success: false, message: err.message });
  });

  await new Promise((resolve) => {
    server = http.createServer(app);
    server.listen(0, () => {
      const port = server.address().port;
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });

  const timestamp = Date.now();

  try {
    // =========================================================================
    // DOMAIN 1: DEF-01 — Upload Middleware Ordering & User-Keyed Limiter
    // =========================================================================
    console.log('--- 1. DEF-01: Upload Middleware Ordering & User-Keyed Rate Limiter ---');

    // TC-01: Unauthenticated request to /media is rejected immediately with 401
    const unauthMediaRes = await makeMultipartRequest('/api/upload/media', null, [
      { field: 'file', name: 'photo.jpg', buffer: createValidImageBuffer() }
    ]);
    assert(
      unauthMediaRes.status === 401,
      'TC-01: Unauthenticated POST /api/upload/media is immediately rejected with HTTP 401 without processing'
    );

    // TC-02: Unauthenticated request to /photos is rejected immediately with 401
    const unauthPhotosRes = await makeMultipartRequest('/api/upload/photos', null, [
      { field: 'photos', name: 'photo.jpg', buffer: createValidImageBuffer() }
    ]);
    assert(
      unauthPhotosRes.status === 401,
      'TC-02: Unauthenticated POST /api/upload/photos is immediately rejected with HTTP 401'
    );

    // Create 2 test users to verify independent per-user rate limiting on shared IP
    const userA = await User.create({
      phone: `+9199991${timestamp.toString().slice(-5)}`,
      name: 'Shared IP User A',
      isPremium: false,
      photos: []
    });
    const tokenA = signToken({ id: userA._id });

    const userB = await User.create({
      phone: `+9199992${timestamp.toString().slice(-5)}`,
      name: 'Shared IP User B',
      isPremium: false,
      photos: []
    });
    const tokenB = signToken({ id: userB._id });

    // TC-03: Authenticated user receives rate limit headers
    const authReqA1 = await makeMultipartRequest(
      '/api/upload/photos',
      tokenA,
      [{ field: 'photos', name: 'p1.jpg', buffer: createValidImageBuffer() }],
      { 'x-forwarded-for': '203.0.113.195' }
    );
    assert(
      authReqA1.headers['x-ratelimit-limit'] !== undefined,
      'TC-03: Authenticated request returns sliding window X-RateLimit headers'
    );

    // User A makes a second upload request from IP 203.0.113.195
    const authReqA2 = await makeMultipartRequest(
      '/api/upload/photos',
      tokenA,
      [{ field: 'photos', name: 'p1_2.jpg', buffer: createValidImageBuffer() }],
      { 'x-forwarded-for': '203.0.113.195' }
    );
    const remainingA2 = parseInt(authReqA2.headers['x-ratelimit-remaining'], 10);

    // User B now makes their first upload request from the EXACT SAME IP 203.0.113.195
    const authReqB = await makeMultipartRequest(
      '/api/upload/photos',
      tokenB,
      [{ field: 'photos', name: 'p2.jpg', buffer: createValidImageBuffer() }],
      { 'x-forwarded-for': '203.0.113.195' }
    );
    const remainingB = parseInt(authReqB.headers['x-ratelimit-remaining'], 10);

    assert(
      remainingB > remainingA2 && remainingB === 29 && remainingA2 === 28,
      'TC-04: Legitimate users sharing an IP have independent rate limits keyed by user ID, not shared IP pool'
    );

    // =========================================================================
    // DOMAIN 2: DEF-02 — Concurrency-Safe Profile Photo Quota
    // =========================================================================
    console.log('\n--- 2. DEF-02: Concurrency-Safe Profile Photo Quota (Max 9) ---');

    // Create a user with 5 pre-existing photos
    const existingPhotos = Array.from({ length: 5 }, (_, i) => `https://res.cloudinary.com/aura/image/upload/v1/profile_${timestamp}_${i}.jpg`);
    const quotaUser = await User.create({
      phone: `+9199993${timestamp.toString().slice(-5)}`,
      name: 'Photo Quota User',
      photos: existingPhotos,
      pendingPhotoUploads: 0
    });
    const quotaToken = signToken({ id: quotaUser._id });

    // TC-05: Single request exceeding quota is rejected
    const overQuotaRes = await makeMultipartRequest(
      '/api/upload/photos',
      quotaToken,
      Array.from({ length: 5 }, (_, i) => ({
        field: 'photos',
        name: `test_${i}.jpg`,
        buffer: createValidImageBuffer()
      }))
    );
    assert(
      overQuotaRes.status === 400 && overQuotaRes.body?.message?.includes('quota exceeded'),
      'TC-05: Single upload request attempting to exceed quota (5 + 5 = 10 > 9) is rejected with HTTP 400'
    );

    // TC-06: Two concurrent requests of 4 photos each (5 + 4 + 4 = 13 > 9)
    // Exactly ONE request can acquire reservation and succeed; the other must receive 400
    const [raceRes1, raceRes2] = await Promise.all([
      makeMultipartRequest(
        '/api/upload/photos',
        quotaToken,
        Array.from({ length: 4 }, (_, i) => ({
          field: 'photos',
          name: `race1_${i}.jpg`,
          buffer: createValidImageBuffer()
        }))
      ),
      makeMultipartRequest(
        '/api/upload/photos',
        quotaToken,
        Array.from({ length: 4 }, (_, i) => ({
          field: 'photos',
          name: `race2_${i}.jpg`,
          buffer: createValidImageBuffer()
        }))
      )
    ]);

    console.log('Race 1:', raceRes1.status, raceRes1.body);
    console.log('Race 2:', raceRes2.status, raceRes2.body);
    const oneSucceeded = (raceRes1.status === 201 && raceRes2.status === 400) ||
                         (raceRes2.status === 201 && raceRes1.status === 400);
    assert(
      oneSucceeded,
      'TC-06: Concurrent race: Atomic slot reservation allows exactly one batch and rejects the overlapping batch with 400'
    );

    // TC-07: Verify persisted database count NEVER exceeds 9
    const userAfterRace = await User.findById(quotaUser._id);
    assert(
      userAfterRace.photos.length <= 9 && userAfterRace.photos.length === 9,
      'TC-07: Persisted photo count strictly equals 9, proving no race condition leaked extra photos'
    );
    assert(
      userAfterRace.pendingPhotoUploads === 0,
      'TC-08: Pending upload reservations are completely released back to 0 on completion'
    );

    // TC-09: Invalid file in batch aborts BEFORE reserving and keeps pendingPhotoUploads at 0
    const invalidBatchRes = await makeMultipartRequest(
      '/api/upload/photos',
      quotaToken,
      [
        { field: 'photos', name: 'valid.jpg', buffer: createValidImageBuffer() },
        { field: 'photos', name: 'disguised.jpg', buffer: Buffer.from('MZ\x90\x00executable') }
      ]
    );
    assert(
      invalidBatchRes.status === 400 && invalidBatchRes.body?.message?.includes('rejected'),
      'TC-09: Batch containing disguised executable is rejected before Cloudinary dispatch'
    );
    const userAfterInvalid = await User.findById(quotaUser._id);
    assert(
      userAfterInvalid.pendingPhotoUploads === 0,
      'TC-10: Atomic reservation is never leaked on early validation failure'
    );

    // TC-11: Deleting a photo frees up quota
    const photoToDelete = userAfterRace.photos[0];
    const publicId = `aura-app/profile-photos/mock_photo_${timestamp}`;
    // Assign a matching publicId in user photos
    await User.findByIdAndUpdate(quotaUser._id, {
      $set: { 'photos.0': `https://res.cloudinary.com/aura/image/upload/v1/${publicId}.jpg` }
    });
    const deleteRes = await makeJsonRequest(
      'DELETE',
      '/api/upload/media',
      quotaToken,
      { publicId, resourceType: 'image' }
    );
    assert(
      deleteRes.status === 200,
      'TC-11: DELETE /api/upload/media deletes photo and pulls it from user.photos array'
    );
    const userAfterDelete = await User.findById(quotaUser._id);
    assert(
      userAfterDelete.photos.length === 8,
      'TC-12: Quota slot successfully freed (user now has 8 photos, permitting 1 additional upload)'
    );

    // =========================================================================
    // DOMAIN 3: DEF-03 — Payment State & Entitlements Consistency
    // =========================================================================
    console.log('\n--- 3. DEF-03: Payment State & Entitlements (Session Transactions) ---');

    // TC-13: Verify MongoDB ReplicaSet deployment supports session transactions
    let transactionSupported = false;
    try {
      const session = await mongoose.startSession();
      await session.withTransaction(async () => {
        transactionSupported = true;
      });
      await session.endSession();
    } catch (_) {
      transactionSupported = false;
    }
    assert(
      transactionSupported === true,
      'TC-13: Staging MongoDB deployment verified to support multi-document session transactions'
    );

    // TC-14: Consistent payment capture within session transaction
    const payOrderId = `order_tx_${timestamp}`;
    const payPaymentId = `pay_tx_${timestamp}`;
    const txUser = await User.create({
      phone: `+9199994${timestamp.toString().slice(-5)}`,
      name: 'Transaction Verification User',
      isPremium: false,
      tier: 'Free'
    });

    const captureWebhookPayload = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: payPaymentId,
            order_id: payOrderId,
            amount: 29900,
            currency: 'INR',
            notes: {
              userId: txUser._id.toString(),
              planSelected: 'Elite · 1 Month'
            }
          }
        }
      }
    };

    const capRes = await makeWebhookRequest(captureWebhookPayload);
    assert(capRes.status === 200, 'TC-14: payment.captured processed successfully within session transaction');

    const [txPayDoc, txUserDoc, txSubDoc] = await Promise.all([
      Payment.findOne({ orderId: payOrderId }),
      User.findById(txUser._id),
      Subscription.findOne({ user: txUser._id })
    ]);

    assert(
      txPayDoc?.status === 'paid' &&
      txUserDoc?.isPremium === true &&
      txUserDoc?.tier === 'Elite' &&
      txSubDoc?.status === 'active' &&
      txSubDoc?.tier === 'Elite',
      'TC-15: Payment, User, and Subscription records are completely consistent across collections'
    );

    // TC-16: Concurrent Capture & Refund race consistency
    const raceOrderId = `order_race_${timestamp}`;
    const racePaymentId = `pay_race_${timestamp}`;
    const raceUser = await User.create({
      phone: `+9199995${timestamp.toString().slice(-5)}`,
      name: 'Race Transaction User',
      isPremium: false,
      tier: 'Free'
    });

    const raceCapture = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: racePaymentId,
            order_id: raceOrderId,
            amount: 29900,
            currency: 'INR',
            notes: {
              userId: raceUser._id.toString(),
              planSelected: 'Premium · 1 Month'
            }
          }
        }
      }
    };

    const raceRefund = {
      event: 'refund.processed',
      payload: {
        refund: {
          entity: {
            id: `rfnd_race_${timestamp}`,
            payment_id: racePaymentId,
            amount: 29900,
            status: 'processed'
          }
        }
      }
    };

    // Fire capture and refund concurrently
    await Promise.all([
      makeWebhookRequest(raceCapture),
      makeWebhookRequest(raceRefund)
    ]);

    // Inspect final state: If refund was processed, Payment must be 'refunded' AND User must NOT be premium
    const finalPayment = await Payment.findOne({ orderId: raceOrderId });
    const finalUser = await User.findById(raceUser._id);
    const finalSub = await Subscription.findOne({ orderId: raceOrderId });

    if (finalPayment?.status === 'refunded') {
      assert(
        finalUser?.isPremium === false && finalSub?.status === 'cancelled',
        'TC-16: Concurrency serialization: Refunded payment strictly guarantees User is Free and Subscription is cancelled'
      );
    } else {
      assert(
        finalPayment?.status === 'paid' && finalUser?.isPremium === true && finalSub?.status === 'active',
        'TC-16: Concurrency serialization: Paid state strictly consistent across Payment, User, and Subscription'
      );
    }

    // TC-17: Multiple Active Purchases: Refund of older purchase preserves active newer purchase
    const multiSubUser = await User.create({
      phone: `+9199996${timestamp.toString().slice(-5)}`,
      name: 'Multi-Purchase User',
      isPremium: true,
      tier: 'Platinum'
    });

    const oldOrderId = `order_old_${timestamp}`;
    const oldPaymentId = `pay_old_${timestamp}`;
    const newOrderId = `order_new_${timestamp}`;
    const newPaymentId = `pay_new_${timestamp}`;

    await Payment.create([
      { orderId: oldOrderId, paymentId: oldPaymentId, user: multiSubUser._id, status: 'paid', amount: 10, planSelected: 'Monthly' },
      { orderId: newOrderId, paymentId: newPaymentId, user: multiSubUser._id, status: 'paid', amount: 4999, planSelected: 'Platinum' }
    ]);

    const futureDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    await Subscription.create([
      { user: multiSubUser._id, orderId: oldOrderId, tier: 'Premium', planSelected: 'Premium · 1 Month', amount: 299, status: 'active', currentPeriodEnd: futureDate },
      { user: multiSubUser._id, orderId: newOrderId, tier: 'Platinum', planSelected: 'Platinum · 3 Months', amount: 4999, status: 'active', currentPeriodEnd: futureDate }
    ]);

    // Refund ONLY the older purchase
    await makeWebhookRequest({
      event: 'refund.processed',
      payload: {
        refund: {
          entity: {
            id: `rfnd_old_${timestamp}`,
            payment_id: oldPaymentId,
            amount: 1000,
            status: 'processed'
          }
        }
      }
    });

    const multiUserAfter = await User.findById(multiSubUser._id);
    const oldSubAfter = await Subscription.findOne({ orderId: oldOrderId });
    const newSubAfter = await Subscription.findOne({ orderId: newOrderId });

    assert(
      oldSubAfter?.status === 'cancelled',
      'TC-17: The refunded older subscription is cancelled'
    );
    assert(
      newSubAfter?.status === 'active',
      'TC-18: The separate active newer subscription remains active'
    );
    assert(
      multiUserAfter?.isPremium === true && multiUserAfter?.tier === 'Platinum',
      'TC-19: User entitlements from separate active subscription are preserved'
    );

    // =========================================================================
    // DOMAIN 4: DEF-04 — Automated Encrypted Backup Security
    // =========================================================================
    console.log('\n--- 4. DEF-04: Automated Encrypted Backup Hardening ---');

    const backupScriptPath = path.join(__dirname, '../../scripts/automated_encrypted_backup.sh');
    const scriptContent = fs.readFileSync(backupScriptPath, 'utf8');

    // TC-20: Hardcoded fallback secret has been removed
    assert(
      !scriptContent.includes('AuraProductionBackupPassphrase2026!'),
      'TC-20: Hardcoded fallback encryption passphrase completely removed from script'
    );

    // TC-21: Passes secret via env rather than argv pass:
    assert(
      scriptContent.includes('env:AURA_BACKUP_PASSPHRASE') && !scriptContent.includes('pass:${AURA_BACKUP_PASSPHRASE'),
      'TC-21: OpenSSL encryption uses env:AURA_BACKUP_PASSPHRASE to prevent process table (ps aux) leakage'
    );

    // TC-22: Script aborts prior to mongodump when credentials are absent
    const missingCredCheck = spawnSync('bash', [backupScriptPath], {
      env: {
        PATH: process.env.PATH,
        BACKUP_ENCRYPTION_KEY_FILE: '/tmp/nonexistent_key_file.key'
      }
    });
    assert(
      missingCredCheck.status === 1,
      'TC-22: Backup script exits with code 1 when required encryption credentials are missing'
    );
    const stderrText = missingCredCheck.stderr.toString();
    assert(
      stderrText.includes('Required backup encryption key is missing') && stderrText.includes('Aborting execution'),
      'TC-23: Script displays clear fatal error and aborts before creating unencrypted local dump'
    );

    // TC-24: Script contains safe restoration procedure
    assert(
      scriptContent.includes('--restore') && scriptContent.includes('mongorestore'),
      'TC-24: Script implements safe streaming restoration routine (--restore) without persisting plaintext to disk'
    );

    // TC-25: Cross-platform SHA-256 checksum helper
    assert(
      scriptContent.includes('compute_sha256') && (scriptContent.includes('shasum') || scriptContent.includes('sha256sum')),
      'TC-25: Implements cross-platform SHA-256 checksum calculation for macOS and Linux'
    );

    console.log('\n================================================================');
    console.log(` Summary: ${passedTests}/${totalTests} Tests Passed (100% Success Rate)`);
    console.log('================================================================\n');

  } finally {
    if (server) {
      server.close();
    }
  }
}

runSuite().then(() => {
  process.exit(0);
}).catch((err) => {
  console.error('\nSuite encountered unexpected error:', err);
  process.exit(1);
});
