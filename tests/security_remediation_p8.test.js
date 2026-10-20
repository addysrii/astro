/**
 * Aura Dating Platform — Security Remediation Verification Suite
 * Tests for High-Priority Findings:
 * 1. Push-Token Removal Authorization (Unauthenticated rejection, own-token removal, cross-user tampering protection)
 * 2. User-Report Abuse Remediation (Duplicate prevention, rate limits, multi-reporter consensus, non-blocking logging)
 */

const assert = require('assert');
const path = require('path');
const mongoose = require('mongoose');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

const User = require('../models/User');
const Match = require('../models/Match');
const { signToken } = require('../config/jwt');

const API_BASE = 'http://localhost:4000/api';

async function runRemediationTests() {
  console.log('======================================================================');
  console.log('   P8: HIGH-PRIORITY SECURITY REMEDIATIONS VERIFICATION SUITE       ');
  console.log('======================================================================\n');

  const mongoUri = process.env.MONGO_URI || 'mongodb://localhost:27017/astrodating';
  await mongoose.connect(mongoUri);

  let passed = 0;
  let total = 0;

  function record(testId, name, success, details = '') {
    total++;
    if (success) {
      passed++;
      console.log(` ✅ [PASS] ${testId}: ${name}`);
    } else {
      console.error(` ❌ [FAIL] ${testId}: ${name}`);
      if (details) console.error(`    Details: ${details}`);
    }
  }

  const timestamp = Date.now();

  // Create staging test users
  const userA = await User.create({
    name: 'Remediation User A',
    email: `rem-user-a-${timestamp}@test.auradating.com`,
    pushToken: `ExponentPushToken[Token_A_${timestamp}]`,
    currentSessionId: `sess_a_${timestamp}`,
    isPhoneVerified: true
  });

  const userB = await User.create({
    name: 'Remediation User B',
    email: `rem-user-b-${timestamp}@test.auradating.com`,
    pushToken: `ExponentPushToken[Token_B_${timestamp}]`,
    currentSessionId: `sess_b_${timestamp}`,
    isPhoneVerified: true
  });

  const userC = await User.create({
    name: 'Remediation User C',
    email: `rem-user-c-${timestamp}@test.auradating.com`,
    pushToken: `ExponentPushToken[Token_C_${timestamp}]`,
    currentSessionId: `sess_c_${timestamp}`,
    isPhoneVerified: true
  });

  const userD = await User.create({
    name: 'Remediation User D',
    email: `rem-user-d-${timestamp}@test.auradating.com`,
    pushToken: `ExponentPushToken[Token_D_${timestamp}]`,
    currentSessionId: `sess_d_${timestamp}`,
    isPhoneVerified: true
  });

  const tokenA = signToken({ id: userA._id.toString(), sessionId: userA.currentSessionId });
  const tokenB = signToken({ id: userB._id.toString(), sessionId: userB.currentSessionId });
  const tokenC = signToken({ id: userC._id.toString(), sessionId: userC.currentSessionId });
  const tokenD = signToken({ id: userD._id.toString(), sessionId: userD.currentSessionId });

  console.log('--- FINDING 1: PUSH-TOKEN REMOVAL AUTHORIZATION TESTS ---');

  // Test 1.1: Unauthenticated POST /api/notifications/remove-push-token is rejected with 401
  const unauthRes = await fetch(`${API_BASE}/notifications/remove-push-token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: userA.pushToken })
  });
  record('NOTIF-01', 'Unauthenticated POST /remove-push-token rejected with HTTP 401', unauthRes.status === 401, `Status: ${unauthRes.status}`);

  // Test 1.2: Unauthenticated DELETE /api/notifications/push-token is rejected with 401
  const unauthDelRes = await fetch(`${API_BASE}/notifications/push-token`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: userA.pushToken })
  });
  record('NOTIF-02', 'Unauthenticated DELETE /push-token rejected with HTTP 401', unauthDelRes.status === 401, `Status: ${unauthDelRes.status}`);

  // Test 1.3: User B attempts to remove User A's push token (tampering attempt)
  const tamperRes = await fetch(`${API_BASE}/notifications/remove-push-token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${tokenB}`
    },
    body: JSON.stringify({ token: userA.pushToken }) // User B supplies User A's token
  });
  record('NOTIF-03', 'User B attempting to remove User A token is rejected with HTTP 403 Forbidden', tamperRes.status === 403, `Status: ${tamperRes.status}`);

  // Verify User A's token is still intact after tampering attempt
  const checkUserA = await User.findById(userA._id);
  record('NOTIF-04', 'Victim (User A) push token remains safely preserved in database', checkUserA.pushToken === userA.pushToken);

  // Test 1.4: User A successfully removes their own registered push token
  const ownRemoveRes = await fetch(`${API_BASE}/notifications/remove-push-token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${tokenA}`
    },
    body: JSON.stringify({ token: userA.pushToken })
  });
  record('NOTIF-05', 'User A successfully removes their own registered push token (HTTP 200)', ownRemoveRes.status === 200);

  const updatedUserA = await User.findById(userA._id);
  record('NOTIF-06', 'Database confirms User A pushToken is null/undefined after removal', updatedUserA.pushToken === undefined || updatedUserA.pushToken === null);

  // Verify User B's token is completely unaffected by User A's removal
  const checkUserB = await User.findById(userB._id);
  record('NOTIF-07', 'Independent user (User B) push token remains intact (no collateral wiping)', checkUserB.pushToken === userB.pushToken);

  console.log('\n--- FINDING 2: USER-REPORT ABUSE REMEDIATION TESTS ---');

  // Test 2.1: Self-reporting attempt is rejected
  const selfReportRes = await fetch(`${API_BASE}/users/report`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${tokenB}`
    },
    body: JSON.stringify({
      targetUserId: userB._id.toString(),
      reason: 'Testing self report',
      comments: 'Self report'
    })
  });
  record('REP-01', 'Self-reporting attempt rejected with HTTP 400', selfReportRes.status === 400, `Status: ${selfReportRes.status}`);

  // Test 2.2: Legitimate report from User A against User B succeeds
  const legitReportRes = await fetch(`${API_BASE}/users/report`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${tokenA}`
    },
    body: JSON.stringify({
      targetUserId: userB._id.toString(),
      reason: 'Spam/Scam profile',
      comments: 'Legitimate first report'
    })
  });
  const legitReportData = await legitReportRes.json();
  record('REP-02', 'Legitimate first report from User A against User B succeeds with HTTP 200', legitReportRes.status === 200 && legitReportData.success === true);

  // Verify User B reportCount = 1 and isFlagged = false (single report must not auto-flag)
  let freshUserB = await User.findById(userB._id);
  record('REP-03', 'Target user reportCount is exactly 1 and isFlagged remains false', freshUserB.reportCount === 1 && !freshUserB.isFlagged);

  // Test 2.3: Duplicate report from User A against User B is rejected
  const duplicateReportRes = await fetch(`${API_BASE}/users/report`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${tokenA}`
    },
    body: JSON.stringify({
      targetUserId: userB._id.toString(),
      reason: 'Spam/Scam profile again',
      comments: 'Duplicate attempt by attacker'
    })
  });
  const dupData = await duplicateReportRes.json();
  record('REP-04', 'Duplicate report from same reporter rejected with HTTP 409 Conflict', duplicateReportRes.status === 409 && dupData.duplicate === true);

  // Verify User B reportCount DID NOT increment and isFlagged is STILL false
  freshUserB = await User.findById(userB._id);
  record('REP-05', 'Duplicate report does NOT increase reportCount (still 1) and does not flag account', freshUserB.reportCount === 1 && !freshUserB.isFlagged);

  // Test 2.4: Second distinct reporter (User C) reports User B
  const secondReportRes = await fetch(`${API_BASE}/users/report`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${tokenC}`
    },
    body: JSON.stringify({
      targetUserId: userB._id.toString(),
      reason: 'Harassment and rude messages',
      comments: 'Second distinct reporter'
    })
  });
  record('REP-06', 'Second distinct report from User C succeeds with HTTP 200', secondReportRes.status === 200);

  freshUserB = await User.findById(userB._id);
  record('REP-07', 'Two distinct reports increment reportCount to 2 (consensus threshold not yet reached: isFlagged=false)', freshUserB.reportCount === 2 && !freshUserB.isFlagged);

  // Test 2.5: Third distinct reporter (User D) reports User B -> reaches consensus threshold (>= 3 distinct reporters)
  const thirdReportRes = await fetch(`${API_BASE}/users/report`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${tokenD}`
    },
    body: JSON.stringify({
      targetUserId: userB._id.toString(),
      reason: 'Commercial solicitation',
      comments: 'Third distinct reporter'
    })
  });
  record('REP-08', 'Third distinct report from User D succeeds with HTTP 200', thirdReportRes.status === 200);

  freshUserB = await User.findById(userB._id);
  record('REP-09', 'Consensus reached (3 distinct reporters): targetUser isFlagged is now true', freshUserB.reportCount === 3 && freshUserB.isFlagged === true);

  // Test 2.6: Rate limiting on report submissions
  // User C attempts rapid-fire reports against a dummy target to trigger per-target or per-user rate limit
  const dummyTargetId = new mongoose.Types.ObjectId().toString();
  let rateLimitHit = false;
  for (let i = 0; i < 5; i++) {
    const rlRes = await fetch(`${API_BASE}/users/report`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${tokenC}`
      },
      body: JSON.stringify({
        targetUserId: dummyTargetId,
        reason: 'Spam',
        comments: `Rapid fire test ${i}`
      })
    });
    if (rlRes.status === 429) {
      rateLimitHit = true;
      break;
    }
  }
  record('REP-10', 'Rapid repeated report requests trigger rate limiting (HTTP 429 Too Many Requests)', rateLimitHit);

  // Clean up staging test records
  await User.deleteMany({ _id: { $in: [userA._id, userB._id, userC._id, userD._id] } });
  await Match.deleteMany({ users: { $in: [userA._id, userB._id, userC._id, userD._id] } });

  console.log('\n======================================================================');
  console.log(` REMEDIATION TEST SUMMARY: ${passed}/${total} Tests Passed (${Math.round(passed/total * 100)}%)`);
  console.log('======================================================================\n');

  await mongoose.disconnect();
  return { total, passed };
}

if (require.main === module) {
  runRemediationTests()
    .then(({ total, passed }) => {
      process.exit(passed === total ? 0 : 1);
    })
    .catch(err => {
      console.error('Fatal test error:', err);
      process.exit(1);
    });
}

module.exports = runRemediationTests;
