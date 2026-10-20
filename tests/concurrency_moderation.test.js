/**
 * Aura Dating Platform — Concurrency & Atomic Moderation Regression Test Suite
 *
 * Real regression verification against the active Express server and MongoDB:
 * 1. Multiple concurrent reports from the same reporter (Duplicate race prevention)
 * 2. Concurrent reports from several distinct reporters (Lost update prevention)
 * 3. Duplicate requests arriving nearly simultaneously (E11000 unique index handling)
 * 4. Strict consistency between persisted reports and reportCount
 * 5. Multi-reporter consensus auto-flagging thresholds (>= 3 distinct reporters)
 * 6. Underage-report urgent safety escalation (>= 2 distinct reporters)
 * 7. Database unique constraint enforcement and duplicate-key handling
 * 8. Authentication and rate-limit boundary protections
 */

const assert = require('assert');
const path = require('path');
const mongoose = require('mongoose');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

const User = require('../models/User');
const ModerationReport = require('../models/ModerationReport');
const Match = require('../models/Match');
const { signToken } = require('../config/jwt');

const API_BASE = 'http://localhost:4000/api';

async function runConcurrencyTests() {
  console.log('======================================================================');
  console.log('   AURA v0.2.5 — CONCURRENCY & ATOMIC MODERATION REGRESSION SUITE     ');
  console.log('======================================================================\n');

  const mongoUri = process.env.MONGO_URI || 'mongodb://localhost:27017/astrodating';
  await mongoose.connect(mongoUri);

  // Ensure unique compound indexes are built
  await ModerationReport.init();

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
  const createdUserIds = [];

  async function createTestUser(role, index = 0) {
    const user = await User.create({
      name: `Conc ${role} ${index}_${timestamp}`,
      email: `conc_${role.toLowerCase()}_${index}_${timestamp}@test.auradating.com`,
      currentSessionId: `sess_${role.toLowerCase()}_${index}_${timestamp}`,
      isPhoneVerified: true
    });
    createdUserIds.push(user._id);
    const token = signToken({ id: user._id.toString(), sessionId: user.currentSessionId });
    return { user, token };
  }

  try {
    // -------------------------------------------------------------------------
    // TEST 1: Multiple Concurrent Reports from the Same Reporter (Deduplication Race)
    // -------------------------------------------------------------------------
    console.log('--- TEST 1: MULTIPLE CONCURRENT REPORTS FROM SAME REPORTER ---');
    const target1 = (await createTestUser('Target', 1)).user;
    const reporter1 = await createTestUser('Reporter', 1);

    // Fire 3 concurrent requests at the exact same moment from Reporter 1 targeting Target 1 (within max 3 target rate limit)
    const p1Promises = Array.from({ length: 3 }, (_, i) =>
      fetch(`${API_BASE}/users/report`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${reporter1.token}`
        },
        body: JSON.stringify({
          targetUserId: target1._id.toString(),
          reason: 'Spam/Scam profile',
          comments: `Concurrent spam attempt ${i}`
        })
      })
    );

    const p1Responses = await Promise.all(p1Promises);
    const p1Statuses = p1Responses.map(r => r.status);
    const p1SuccessCount = p1Statuses.filter(s => s === 200).length;
    const p1ConflictCount = p1Statuses.filter(s => s === 409).length;

    record(
      'CONC-01',
      'Exactly 1 request succeeds (HTTP 200) and all concurrent duplicates receive HTTP 409 Conflict',
      p1SuccessCount === 1 && p1ConflictCount === 2,
      `Statuses received: ${JSON.stringify(p1Statuses)}`
    );

    const persistedReports1 = await ModerationReport.countDocuments({
      targetUser: target1._id,
      actionType: 'REPORT'
    });
    record(
      'CONC-02',
      'ModerationReport collection persists exactly 1 document (no duplicate records stored)',
      persistedReports1 === 1,
      `Found: ${persistedReports1} reports`
    );

    const updatedTarget1 = await User.findById(target1._id);
    record(
      'CONC-03',
      'Target user reportCount is exactly 1 and isFlagged remains false',
      updatedTarget1.reportCount === 1 && updatedTarget1.isFlagged === false,
      `reportCount: ${updatedTarget1.reportCount}, isFlagged: ${updatedTarget1.isFlagged}`
    );

    // -------------------------------------------------------------------------
    // TEST 2: Concurrent Reports from Several Distinct Reporters (Lost-Update Prevention)
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 2: CONCURRENT REPORTS FROM MULTIPLE DISTINCT REPORTERS ---');
    const target2 = (await createTestUser('Target', 2)).user;
    const distinctReporters = await Promise.all([
      createTestUser('ReporterA', 2),
      createTestUser('ReporterB', 2),
      createTestUser('ReporterC', 2),
      createTestUser('ReporterD', 2)
    ]);

    // All 4 distinct reporters submit reports against Target 2 concurrently
    const p2Promises = distinctReporters.map((rep, idx) =>
      fetch(`${API_BASE}/users/report`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${rep.token}`
        },
        body: JSON.stringify({
          targetUserId: target2._id.toString(),
          reason: `Distinct violation ${idx}`,
          comments: `Concurrent submission from reporter ${idx}`
        })
      })
    );

    const p2Responses = await Promise.all(p2Promises);
    const p2Statuses = p2Responses.map(r => r.status);
    record(
      'CONC-04',
      'All 4 concurrent reports from distinct users succeed with HTTP 200 (Zero drops)',
      p2Statuses.every(s => s === 200),
      `Statuses: ${JSON.stringify(p2Statuses)}`
    );

    const persistedReports2 = await ModerationReport.countDocuments({
      targetUser: target2._id,
      actionType: 'REPORT'
    });
    record(
      'CONC-05',
      'ModerationReport contains exactly 4 distinct reports (No lost updates)',
      persistedReports2 === 4,
      `Persisted count: ${persistedReports2}`
    );

    const updatedTarget2 = await User.findById(target2._id);
    record(
      'CONC-06',
      'Target user reportCount is exactly 4 and consensus auto-flagging is triggered (isFlagged = true)',
      updatedTarget2.reportCount === 4 && updatedTarget2.isFlagged === true,
      `reportCount: ${updatedTarget2.reportCount}, isFlagged: ${updatedTarget2.isFlagged}`
    );

    record(
      'CONC-07',
      'Embedded moderationReports array on User document contains all 4 reports',
      (updatedTarget2.moderationReports || []).length === 4,
      `Embedded length: ${(updatedTarget2.moderationReports || []).length}`
    );

    // -------------------------------------------------------------------------
    // TEST 3: Staggered Microsecond Duplicate Requests
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 3: STAGGERED DUPLICATE REQUESTS ---');
    const target3 = (await createTestUser('Target', 3)).user;
    const reporter3 = await createTestUser('Reporter', 3);

    const res3First = await fetch(`${API_BASE}/users/report`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${reporter3.token}`
      },
      body: JSON.stringify({
        targetUserId: target3._id.toString(),
        reason: 'Harassment',
        comments: 'Initial report'
      })
    });
    record('CONC-08', 'First submission succeeds with HTTP 200', res3First.status === 200);

    const res3Second = await fetch(`${API_BASE}/users/report`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${reporter3.token}`
      },
      body: JSON.stringify({
        targetUserId: target3._id.toString(),
        reason: 'Harassment',
        comments: 'Staggered duplicate attempt'
      })
    });
    const res3SecondJson = await res3Second.json();
    record(
      'CONC-09',
      'Subsequent duplicate rejected with HTTP 409 and duplicate: true payload',
      res3Second.status === 409 && res3SecondJson.duplicate === true,
      `Status: ${res3Second.status}, Body: ${JSON.stringify(res3SecondJson)}`
    );

    const checkTarget3 = await User.findById(target3._id);
    record(
      'CONC-10',
      'Duplicate request did not increase reportCount (remains exactly 1)',
      checkTarget3.reportCount === 1 && !checkTarget3.isFlagged
    );

    // -------------------------------------------------------------------------
    // TEST 4: Report-to-Counter Consistency Invariant
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 4: REPORT-TO-COUNTER CONSISTENCY INVARIANT ---');
    const dbDistinctCount = await ModerationReport.countDocuments({
      targetUser: target2._id,
      actionType: 'REPORT'
    });
    record(
      'CONC-11',
      'targetUser.reportCount strictly equals ModerationReport.countDocuments',
      updatedTarget2.reportCount === dbDistinctCount,
      `User.reportCount: ${updatedTarget2.reportCount}, DB distinct count: ${dbDistinctCount}`
    );

    // -------------------------------------------------------------------------
    // TEST 5: Automatic Flagging Thresholds (Gradual Verification)
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 5: GRADUAL AUTO-FLAGGING THRESHOLD VERIFICATION ---');
    const target5 = (await createTestUser('Target', 5)).user;
    const rep5A = await createTestUser('Rep5A', 5);
    const rep5B = await createTestUser('Rep5B', 5);
    const rep5C = await createTestUser('Rep5C', 5);

    // Step 1: 1 report
    await fetch(`${API_BASE}/users/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${rep5A.token}` },
      body: JSON.stringify({ targetUserId: target5._id.toString(), reason: 'Spam' })
    });
    let t5State = await User.findById(target5._id);
    record('CONC-12', 'Threshold Check: 1 report -> reportCount = 1, isFlagged = false', t5State.reportCount === 1 && !t5State.isFlagged);

    // Step 2: 2 reports
    await fetch(`${API_BASE}/users/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${rep5B.token}` },
      body: JSON.stringify({ targetUserId: target5._id.toString(), reason: 'Spam' })
    });
    t5State = await User.findById(target5._id);
    record('CONC-13', 'Threshold Check: 2 reports -> reportCount = 2, isFlagged = false', t5State.reportCount === 2 && !t5State.isFlagged);

    // Step 3: 3 reports (Consensus reached)
    await fetch(`${API_BASE}/users/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${rep5C.token}` },
      body: JSON.stringify({ targetUserId: target5._id.toString(), reason: 'Spam' })
    });
    t5State = await User.findById(target5._id);
    record('CONC-14', 'Threshold Check: 3 reports -> reportCount = 3, isFlagged = true (Consensus triggered)', t5State.reportCount === 3 && t5State.isFlagged === true);

    // -------------------------------------------------------------------------
    // TEST 6: Underage-Report Escalation Rules
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 6: UNDERAGE-REPORT ESCALATION RULES ---');
    const target6 = (await createTestUser('Target', 6)).user;
    const rep6A = await createTestUser('Rep6A', 6);
    const rep6B = await createTestUser('Rep6B', 6);

    // 1st Underage report
    await fetch(`${API_BASE}/users/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${rep6A.token}` },
      body: JSON.stringify({ targetUserId: target6._id.toString(), reason: 'Underage account (under 18)' })
    });
    let t6State = await User.findById(target6._id);
    record('CONC-15', '1 Underage report: reportCount = 1, isFlagged remains false (No single-reporter DoS)', t6State.reportCount === 1 && !t6State.isFlagged);

    // 2nd Distinct Underage report -> High-severity escalation triggers
    await fetch(`${API_BASE}/users/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${rep6B.token}` },
      body: JSON.stringify({ targetUserId: target6._id.toString(), reason: 'Underage account (under 18)' })
    });
    t6State = await User.findById(target6._id);
    record('CONC-16', '2 Distinct Underage reports: urgent escalation auto-flags account (isFlagged = true)', t6State.reportCount === 2 && t6State.isFlagged === true);

    // -------------------------------------------------------------------------
    // TEST 7: Database Unique Constraint & E11000 Error Handling
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 7: DATABASE UNIQUE CONSTRAINT & ERROR HANDLING ---');
    let e11000Caught = false;
    try {
      // Direct database insertion attempting duplicate (targetUser, reporter, actionType)
      await ModerationReport.create({
        targetUser: target6._id,
        reporter: rep6A.user._id,
        actionType: 'REPORT',
        reason: 'Duplicate insert test',
        tag: 'UNDERAGE_FLAG'
      });
    } catch (dbErr) {
      if (dbErr.code === 11000 || dbErr.message?.includes('E11000')) {
        e11000Caught = true;
      }
    }
    record('CONC-17', 'MongoDB native unique compound index strictly blocks direct duplicate insertion (E11000)', e11000Caught);

    // -------------------------------------------------------------------------
    // TEST 8: Authentication, Self-Report & Rate-Limit Safeguards
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 8: AUTHENTICATION, SELF-REPORT & RATE-LIMIT SAFEGUARDS ---');
    const unauthRes = await fetch(`${API_BASE}/users/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetUserId: target6._id.toString(), reason: 'Spam' })
    });
    record('CONC-18', 'Unauthenticated report rejected with HTTP 401 Unauthorized', unauthRes.status === 401);

    const selfRes = await fetch(`${API_BASE}/users/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${rep6A.token}` },
      body: JSON.stringify({ targetUserId: rep6A.user._id.toString(), reason: 'Self' })
    });
    record('CONC-19', 'Self-reporting attempt rejected with HTTP 400 Bad Request', selfRes.status === 400);

    // Rapid submissions to trigger per-target rate limit (max 3 per 15 min)
    const dummyTargetId = new mongoose.Types.ObjectId().toString();
    let rlTriggered = false;
    for (let i = 0; i < 5; i++) {
      const rlRes = await fetch(`${API_BASE}/users/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${rep6B.token}` },
        body: JSON.stringify({ targetUserId: dummyTargetId, reason: 'Spam', comments: `Burst ${i}` })
      });
      if (rlRes.status === 429) {
        rlTriggered = true;
        break;
      }
    }
    record('CONC-20', 'Per-target burst reporting triggers HTTP 429 Too Many Requests rate limiting', rlTriggered);

  } finally {
    // Clean up created staging test records
    if (createdUserIds.length > 0) {
      await ModerationReport.deleteMany({
        $or: [
          { targetUser: { $in: createdUserIds } },
          { reporter: { $in: createdUserIds } }
        ]
      });
      await User.deleteMany({ _id: { $in: createdUserIds } });
      await Match.deleteMany({ users: { $in: createdUserIds } });
    }
    await mongoose.disconnect();
  }

  console.log('\n======================================================================');
  console.log(` CONCURRENCY TEST SUMMARY: ${passed}/${total} Tests Passed (${Math.round(passed / total * 100)}%)`);
  console.log('======================================================================\n');

  return { total, passed };
}

if (require.main === module) {
  runConcurrencyTests()
    .then(({ total, passed }) => {
      process.exit(passed === total ? 0 : 1);
    })
    .catch(err => {
      console.error('Fatal concurrency test error:', err);
      process.exit(1);
    });
}

module.exports = runConcurrencyTests;
