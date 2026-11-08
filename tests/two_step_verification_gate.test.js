/**
 * Two-Step Verification Gate & Fake Profile Prevention Test Suite
 *
 * Verifies:
 * 1. Direct unverified account registration (/api/auth/register) is blocked (HTTP 403).
 * 2. Standalone phone OTP requests without prior email verification are blocked (HTTP 400).
 * 3. User documents are NEVER created in MongoDB on send-email-otp or send-otp.
 * 4. Staging registration data lives ephemerally in PendingRegistration collection.
 * 5. Full sequential flow:
 *      Step 1: send-email-otp -> staged in PendingRegistration (0 users in User collection)
 *      Step 2: verify-email-otp -> emailVerified marked in PendingRegistration, staging token issued (0 users in User collection)
 *      Step 3: send-otp -> phone OTP staged in PendingRegistration (0 users in User collection)
 *      Step 4: verify-otp -> ONLY NOW is the single User record created in MongoDB with emailVerified=true and phoneVerified=true!
 * 6. Duplicate phone detection prevents re-registration or placeholder conflicts.
 */

const assert = require('assert');
const path = require('path');
const http = require('http');
const express = require('express');
const mongoose = require('mongoose');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

const authRouter = require('../routes/auth');
const User = require('../models/User');
const PendingRegistration = require('../models/PendingRegistration');

async function startTestServer() {
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  app.use((err, req, res, next) => {
    console.error('[Test Server Error]:', err.message, err.stack);
    const status = res.statusCode && res.statusCode !== 200 ? res.statusCode : 500;
    res.status(status).json({ success: false, error: err.message });
  });

  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({
        baseUrl: `http://127.0.0.1:${port}/api/auth`,
        close: () => new Promise(cb => server.close(cb))
      });
    });
  });
}

async function runGateTestSuite() {
  const mongoUri = process.env.MONGO_URI || 'mongodb://localhost:27017/astrodating';
  if (mongoose.connection.readyState === 0) {
    await mongoose.connect(mongoUri);
  }

  console.log('======================================================================');
  console.log('   TWO-STEP VERIFICATION GATE & FAKE PROFILE PREVENTION TEST SUITE    ');
  console.log('======================================================================\n');

  let passed = 0;
  const srv = await startTestServer();

  try {
    // -------------------------------------------------------------------------
    // TEST 1: Direct unverified /api/auth/register must be blocked with HTTP 403
    // -------------------------------------------------------------------------
    console.log('Test 1: Direct unverified /api/auth/register');
    const directResp = await fetch(`${srv.baseUrl}/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Fake Account', email: 'fake_profile@test.com', password: 'Password123' })
    });
    assert.strictEqual(directResp.status, 403, `Direct register must return 403, got ${directResp.status}`);
    const fakeInDb = await User.findOne({ email: 'fake_profile@test.com' });
    assert.strictEqual(fakeInDb, null, 'No user should be created in User collection');
    console.log('  ✓ PASS: Direct unverified registration blocked (HTTP 403)\n');
    passed++;

    // -------------------------------------------------------------------------
    // TEST 2: Standalone phone OTP without prior email verification is blocked
    // -------------------------------------------------------------------------
    console.log('Test 2: Standalone phone OTP without email verification');
    const randomSuffix = Math.floor(10000000 + Math.random() * 90000000);
    const unverifiedPhone = `+9188${randomSuffix}`;
    const unauthPhoneResp = await fetch(`${srv.baseUrl}/send-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: unverifiedPhone })
    });
    assert.strictEqual(unauthPhoneResp.status, 400, `Expected 400, got ${unauthPhoneResp.status}`);
    const dummyPhoneUser = await User.findOne({ phone: unverifiedPhone });
    assert.strictEqual(dummyPhoneUser, null, 'No dummy User_XXXX should be created on send-otp');
    console.log('  ✓ PASS: Standalone phone OTP blocked (HTTP 400, no dummy user created)\n');
    passed++;

    // -------------------------------------------------------------------------
    // TEST 3: Step 1 — send-email-otp stages in PendingRegistration (0 in User)
    // -------------------------------------------------------------------------
    console.log('Test 3: Step 1 (send-email-otp) stages in PendingRegistration');
    const signupEmail = `test_gate_${Date.now()}@aura.app`; // using dev test domain
    const signupPhone = `+9199${randomSuffix}`;

    const sendEmailResp = await fetch(`${srv.baseUrl}/send-email-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: signupEmail, password: 'SecurePassword@2026', isSignUp: true })
    });
    assert.strictEqual(sendEmailResp.status, 200, `Expected 200, got ${sendEmailResp.status}`);
    
    // Crucial check: User collection must NOT have this user
    const userInDbAfterEmailSend = await User.findOne({ email: signupEmail });
    assert.strictEqual(userInDbAfterEmailSend, null, 'User must NOT exist in User collection yet!');

    // Check PendingRegistration
    const pendingInDb = await PendingRegistration.findOne({ email: signupEmail });
    assert(pendingInDb, 'PendingRegistration record must exist');
    assert.strictEqual(pendingInDb.emailVerified, false);
    console.log('  ✓ PASS: Email OTP staged in PendingRegistration, 0 users in User collection\n');
    passed++;

    // -------------------------------------------------------------------------
    // TEST 4: Step 2 — verify-email-otp marks verified in staging (0 in User)
    // -------------------------------------------------------------------------
    console.log('Test 4: Step 2 (verify-email-otp) marks email verified');
    const verifyEmailResp = await fetch(`${srv.baseUrl}/verify-email-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: signupEmail, otp: pendingInDb.emailOtp })
    });
    assert.strictEqual(verifyEmailResp.status, 200, `Expected 200, got ${verifyEmailResp.status}`);
    const verifyEmailData = await verifyEmailResp.json();
    assert(verifyEmailData.token, 'Staging registration token must be returned');
    assert.strictEqual(verifyEmailData.user.emailVerified, true);
    assert.strictEqual(verifyEmailData.user.isPending, true);

    // Crucial check: User collection STILL must NOT have this user!
    const userInDbAfterEmailVerify = await User.findOne({ email: signupEmail });
    assert.strictEqual(userInDbAfterEmailVerify, null, 'User must STILL NOT exist in User collection until phone verified!');
    console.log('  ✓ PASS: Email verified in staging, staging token issued, 0 users in User collection\n');
    passed++;

    // -------------------------------------------------------------------------
    // TEST 5: Step 3 — send-otp with staging Bearer token
    // -------------------------------------------------------------------------
    console.log('Test 5: Step 3 (send-otp) with staging token');
    const sendPhoneResp = await fetch(`${srv.baseUrl}/send-otp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${verifyEmailData.token}`
      },
      body: JSON.stringify({ phone: signupPhone, email: signupEmail })
    });
    assert.strictEqual(sendPhoneResp.status, 200, `Expected 200, got ${sendPhoneResp.status}`);

    // Verify phone OTP saved on PendingRegistration
    const pendingWithPhone = await PendingRegistration.findOne({ email: signupEmail });
    assert(pendingWithPhone.phoneOtp, 'Phone OTP must be set on PendingRegistration');
    assert.strictEqual(pendingWithPhone.phone, signupPhone);

    // Crucial check: Still 0 in User collection
    const userInDbAfterPhoneSend = await User.findOne({ email: signupEmail });
    assert.strictEqual(userInDbAfterPhoneSend, null, 'User must STILL NOT exist in User collection!');
    console.log('  ✓ PASS: Phone OTP staged on PendingRegistration, 0 users in User collection\n');
    passed++;

    // -------------------------------------------------------------------------
    // TEST 6: Step 4 — verify-otp: ONLY NOW User is created in MongoDB!
    // -------------------------------------------------------------------------
    console.log('Test 6: Step 4 (verify-otp) completes registration and creates User');
    const verifyPhoneResp = await fetch(`${srv.baseUrl}/verify-otp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${verifyEmailData.token}`
      },
      body: JSON.stringify({ phone: signupPhone, otp: pendingWithPhone.phoneOtp, email: signupEmail })
    });
    assert.strictEqual(verifyPhoneResp.status, 200, `Expected 200, got ${verifyPhoneResp.status}`);
    const verifyPhoneData = await verifyPhoneResp.json();
    assert(verifyPhoneData.token, 'Session token must be issued');
    assert(verifyPhoneData.user.id, 'User ID must be present');

    // Verification in database:
    // 1. PendingRegistration must be deleted
    const pendingAfterComplete = await PendingRegistration.findOne({ email: signupEmail });
    assert.strictEqual(pendingAfterComplete, null, 'PendingRegistration must be deleted after account creation');

    // 2. Exactly 1 User must now exist in MongoDB with verified flags
    const newlyCreatedUser = await User.findOne({ email: signupEmail });
    assert(newlyCreatedUser, 'User document must now exist in User collection!');
    assert.strictEqual(newlyCreatedUser.email, signupEmail);
    assert.strictEqual(newlyCreatedUser.phone, signupPhone);
    assert.strictEqual(newlyCreatedUser.emailVerified, true);
    assert.strictEqual(newlyCreatedUser.phoneVerified, true);
    console.log('  ✓ PASS: User created ONLY after both email and phone are verified!\n');
    passed++;

    // -------------------------------------------------------------------------
    // TEST 7: Duplicate phone registration is strictly prevented
    // -------------------------------------------------------------------------
    console.log('Test 7: Duplicate phone registration is blocked');
    const dupResp = await fetch(`${srv.baseUrl}/send-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: signupPhone })
    });
    // Since phone already belongs to newlyCreatedUser, attempting to use it for an unauthenticated new user returns 400
    assert.strictEqual(dupResp.status, 400, 'Duplicate phone number must be rejected with HTTP 400');

    // But if another pending registration tries to use that phone:
    const otherPending = await PendingRegistration.create({
      email: `other_${Date.now()}@aura.app`,
      hashedPassword: 'hash',
      name: 'Other',
      emailOtp: '123456',
      emailOtpExpires: new Date(Date.now() + 600000),
      emailVerified: true
    });
    const dupPendingPhoneResp = await fetch(`${srv.baseUrl}/send-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: signupPhone, email: otherPending.email })
    });
    assert.strictEqual(dupPendingPhoneResp.status, 400, 'Duplicate phone for another signup must return HTTP 400');
    console.log('  ✓ PASS: Duplicate phone conflict strictly blocked (HTTP 400)\n');
    passed++;

    // Clean up created user & otherPending
    await User.deleteOne({ _id: newlyCreatedUser._id });
    await PendingRegistration.deleteOne({ _id: otherPending._id });

    console.log('======================================================================');
    console.log(` ALL ${passed}/${passed} VERIFICATION GATE TESTS PASSED (100% SUCCESS)`);
    console.log('======================================================================');

  } finally {
    await srv.close();
    await mongoose.connection.close();
  }
}

runGateTestSuite().catch(err => {
  console.error('Test suite failed:', err);
  process.exit(1);
});
