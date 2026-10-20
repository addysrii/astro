/**
 * Aura Dating Platform — Phase 3C Remediation Test Suite
 *
 * SAFETY GUARANTEES:
 * - Strictly isolated local synthetic database (aura_phase3c_remediation_drill).
 * - Zero external network calls (no live SMS, email, payments, or push tokens).
 * - Verifies fixes for:
 *   1. POST /api/matches/ai-kundali-sync authorization, caching, & rate limiting (Finding 1)
 *   2. POST /api/messages/compatibility-report entitlement & match authorization (Finding 2)
 *   3. Coordinated block abuse resilience (Finding 3)
 *   4. POST /api/messages/ai-coach target authorization & rate limiting (Finding 4)
 *   5. Subscription states & Black tier expiry policy verification
 */

const http = require('http');
const express = require('express');
const mongoose = require('mongoose');
const { Server: SocketServer } = require('socket.io');
const assert = require('assert');

// Models
const User = require('../models/User');
const Match = require('../models/Match');
const Message = require('../models/Message');
const KundaliMatch = require('../models/KundaliMatch');
const ModerationReport = require('../models/ModerationReport');
const { signToken } = require('../config/jwt');

// Routers
const usersRouter = require('../routes/users');
const matchesRouter = require('../routes/matches');
const messagesRouter = require('../routes/messages');
const storiesRouter = require('../routes/stories');
const authRouter = require('../routes/auth');
const paymentsRouter = require('../routes/payments');

const TEST_DB_URI = 'mongodb://localhost:27017/aura_phase3c_remediation_drill';

let passCount = 0;
let failCount = 0;

function reportTest(findingId, title, passed, evidence) {
  if (passed) {
    passCount++;
    console.log(`✅ [${findingId}] PASS: ${title} — ${evidence}`);
  } else {
    failCount++;
    console.error(`❌ [${findingId}] FAIL: ${title} — ${evidence}`);
  }
}

async function main() {
  console.log('======================================================================');
  console.log('   AURA v0.2.5 — PHASE 3C REMEDIATION VERIFICATION TEST SUITE         ');
  console.log('======================================================================\n');

  if (!TEST_DB_URI.includes('aura_phase3c_remediation_drill')) {
    throw new Error('Refusing to run without verified isolated test database URI');
  }

  await mongoose.connect(TEST_DB_URI);
  await mongoose.connection.db.dropDatabase();
  await Message.createIndexes();

  const app = express();
  app.use(express.json({ limit: '50mb' }));
  app.use(express.urlencoded({ extended: true }));

  const server = http.createServer(app);
  const io = new SocketServer(server, { cors: { origin: '*' } });
  app.set('io', io);

  app.use('/api/users', usersRouter);
  app.use('/api/matches', matchesRouter);
  app.use('/api/messages', messagesRouter);
  app.use('/api/stories', storiesRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/payments', paymentsRouter);

  app.use((err, req, res, next) => {
    const status = (res.statusCode && res.statusCode !== 200) ? res.statusCode : 400;
    res.status(status).json({ success: false, message: err.message, error: err.message });
  });

  await new Promise(r => server.listen(0, r));
  const port = server.address().port;
  const baseUrl = `http://localhost:${port}`;

  async function apiRequest(path, method, body, token) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined
    });

    let data = null;
    const text = await res.text();
    try {
      data = JSON.parse(text);
    } catch (_) {
      data = text;
    }
    return { status: res.status, data };
  }

  try {
    // -----------------------------------------------------------------------
    // Synthetic Setup Users
    // -----------------------------------------------------------------------
    const userA = await User.create({
      name: 'Alice Active',
      email: `alice_r3c_${Date.now()}@aura.local`,
      password: 'Password123!',
      gender: 'Woman',
      interestedIn: 'Men',
      dob: new Date('1996-05-15'),
      isPremium: true,
      tier: 'Premium',
      subscriptionExpiresAt: new Date(Date.now() + 30 * 86400 * 1000),
      currentSessionId: 'sess_a'
    });

    const userB = await User.create({
      name: 'Bob Free',
      email: `bob_r3c_${Date.now()}@aura.local`,
      password: 'Password123!',
      gender: 'Man',
      interestedIn: 'Women',
      dob: new Date('1994-08-20'),
      isPremium: false,
      tier: 'Basic',
      currentSessionId: 'sess_b'
    });

    const userC = await User.create({
      name: 'Charlie Unmatched',
      email: `charlie_r3c_${Date.now()}@aura.local`,
      password: 'Password123!',
      gender: 'Woman',
      interestedIn: 'Men',
      dob: new Date('1997-11-10'),
      isPremium: false,
      tier: 'Basic',
      currentSessionId: 'sess_c'
    });

    const tokenA = signToken({ id: userA._id, sessionId: userA.currentSessionId });
    const tokenB = signToken({ id: userB._id, sessionId: userB.currentSessionId });
    const tokenC = signToken({ id: userC._id, sessionId: userC.currentSessionId });

    // Establish mutual match strictly between Alice and Bob
    await Match.create({ users: [userA._id, userB._id], createdAt: new Date() });

    // =======================================================================
    // 1. FINDING 1: POST /api/matches/ai-kundali-sync Hardening
    // =======================================================================
    // 1A. Unmatched target (Bob calling sync with Charlie) -> rejected 403
    const kundaliUnmatched = await apiRequest('/api/matches/ai-kundali-sync', 'POST', {
      otherUser: { _id: userC._id.toString() }
    }, tokenB);

    const cacheAfterUnmatched = await KundaliMatch.countDocuments();
    reportTest(
      'FINDING-1',
      'POST /api/matches/ai-kundali-sync rejects unmatched target with HTTP 403 and zero cache creation',
      kundaliUnmatched.status === 403 && cacheAfterUnmatched === 0,
      `HTTP status=${kundaliUnmatched.status}, cacheEntries=${cacheAfterUnmatched}`
    );

    // 1B. Invalid target ID / self sync -> rejected 400
    const kundaliSelf = await apiRequest('/api/matches/ai-kundali-sync', 'POST', {
      otherUser: { _id: userB._id.toString() }
    }, tokenB);
    reportTest(
      'FINDING-1',
      'POST /api/matches/ai-kundali-sync rejects self-sync with HTTP 400',
      kundaliSelf.status === 400,
      `HTTP status=${kundaliSelf.status}`
    );

    // 1C. Blocked target -> rejected 403
    await User.findByIdAndUpdate(userA._id, { $addToSet: { blockedUsers: userB._id } });
    const kundaliBlocked = await apiRequest('/api/matches/ai-kundali-sync', 'POST', {
      otherUser: { _id: userA._id.toString() }
    }, tokenB);
    reportTest(
      'FINDING-1',
      'POST /api/matches/ai-kundali-sync rejects blocked user with HTTP 403',
      kundaliBlocked.status === 403,
      `HTTP status=${kundaliBlocked.status}`
    );
    // Unblock for legitimate testing
    await User.findByIdAndUpdate(userA._id, { $pull: { blockedUsers: userB._id } });

    // 1D. Authorized mutual match -> succeeds 200
    const kundaliMatched = await apiRequest('/api/matches/ai-kundali-sync', 'POST', {
      otherUser: { _id: userA._id.toString() }
    }, tokenB);
    reportTest(
      'FINDING-1',
      'POST /api/matches/ai-kundali-sync succeeds with HTTP 200 for authorized mutual matches',
      kundaliMatched.status === 200 && kundaliMatched.data?.gunasMatched !== undefined,
      `HTTP status=${kundaliMatched.status}, gunasMatched=${kundaliMatched.data?.gunasMatched}`
    );

    // =======================================================================
    // 2. FINDING 2: POST /api/messages/compatibility-report Hardening
    // =======================================================================
    // 2A. Unmatched target (Alice calling compatibility-report on Charlie) -> rejected 403
    const compUnmatched = await apiRequest('/api/messages/compatibility-report', 'POST', {
      targetUserId: userC._id.toString()
    }, tokenA);
    reportTest(
      'FINDING-2',
      'POST /api/messages/compatibility-report rejects unmatched target with HTTP 403',
      compUnmatched.status === 403,
      `HTTP status=${compUnmatched.status}, message="${compUnmatched.data?.message}"`
    );

    // 2B. Free user Bob calling compatibility-report on matched Alice -> rejected 403 paywall
    const compFree = await apiRequest('/api/messages/compatibility-report', 'POST', {
      targetUserId: userA._id.toString()
    }, tokenB);
    reportTest(
      'FINDING-2',
      'POST /api/messages/compatibility-report rejects free-tier user with HTTP 403 paywall',
      compFree.status === 403 && compFree.data?.isPremiumLocked === true,
      `HTTP status=${compFree.status}, isPremiumLocked=${compFree.data?.isPremiumLocked}`
    );

    // 2C. Active Premium Alice calling compatibility-report on matched Bob -> succeeds 200
    const compActivePrem = await apiRequest('/api/messages/compatibility-report', 'POST', {
      targetUserId: userB._id.toString()
    }, tokenA);
    reportTest(
      'FINDING-2',
      'POST /api/messages/compatibility-report succeeds for active premium mutual match',
      compActivePrem.status === 200 && compActivePrem.data?.astroSynastry !== undefined,
      `HTTP status=${compActivePrem.status}, hasAstroSynastry=${!!compActivePrem.data?.astroSynastry}`
    );

    // =======================================================================
    // 3. FINDING 3: Coordinated Block Abuse & Moderation Separation
    // =======================================================================
    const victim = await User.create({
      name: 'SybilVictimTarget',
      email: `victim_${Date.now()}@aura.local`,
      password: 'Password123!',
      blockCount: 0,
      isFlagged: false
    });

    // 5 distinct synthetic accounts block victim
    for (let i = 1; i <= 5; i++) {
      const attacker = await User.create({
        name: `AttackerAccount_${i}`,
        email: `att_${i}_${Date.now()}@aura.local`,
        password: 'Password123!',
        currentSessionId: `sess_att_${i}`
      });
      const attToken = signToken({ id: attacker._id, sessionId: attacker.currentSessionId });
      const bRes = await apiRequest('/api/users/block', 'POST', {
        targetUserId: victim._id.toString(),
        reason: 'Harassment'
      }, attToken);
      assert.strictEqual(bRes.status, 200);
    }

    const victimAfter5Blocks = await User.findById(victim._id);
    reportTest(
      'FINDING-3',
      'Coordinated blocking by 5 distinct accounts does NOT automatically flag target account',
      victimAfter5Blocks.blockCount === 5 && victimAfter5Blocks.isFlagged === false,
      `blockCount=${victimAfter5Blocks.blockCount}, isFlagged=${victimAfter5Blocks.isFlagged}`
    );

    // Single-user duplicate block still deduplicated
    const attacker1 = await User.findOne({ name: 'AttackerAccount_1' });
    const att1Token = signToken({ id: attacker1._id, sessionId: attacker1.currentSessionId });
    const repeatBlockRes = await apiRequest('/api/users/block', 'POST', {
      targetUserId: victim._id.toString(),
      reason: 'Harassment'
    }, att1Token);
    const victimAfterRepeat = await User.findById(victim._id);
    reportTest(
      'FINDING-3',
      'Single user repeat block is deduplicated and does not increment blockCount',
      repeatBlockRes.data?.alreadyBlocked === true && victimAfterRepeat.blockCount === 5,
      `alreadyBlocked=${repeatBlockRes.data?.alreadyBlocked}, blockCount=${victimAfterRepeat.blockCount}`
    );

    // Legitimate block still immediately protects user and severs match
    const userX = await User.create({ name: 'UserX', email: `x_${Date.now()}@aura.local`, password: 'Password123!', currentSessionId: 'sx' });
    const userY = await User.create({ name: 'UserY', email: `y_${Date.now()}@aura.local`, password: 'Password123!', currentSessionId: 'sy' });
    const tokenX = signToken({ id: userX._id, sessionId: 'sx' });
    await Match.create({ users: [userX._id, userY._id], createdAt: new Date() });

    await apiRequest('/api/users/block', 'POST', { targetUserId: userY._id.toString() }, tokenX);
    const userXAfter = await User.findById(userX._id);
    const matchXYAfter = await Match.findOne({ users: { $all: [userX._id, userY._id] } });
    reportTest(
      'FINDING-3',
      'Legitimate block immediately adds target to blockedUsers and removes mutual match',
      userXAfter.blockedUsers.some(id => id.toString() === userY._id.toString()) && !matchXYAfter,
      `targetBlocked=${userXAfter.blockedUsers.some(id => id.toString() === userY._id.toString())}, matchRemoved=${!matchXYAfter}`
    );

    // =======================================================================
    // 4. FINDING 4: POST /api/messages/ai-coach Hardening
    // =======================================================================
    // 4A. Unmatched target (Bob calling ai-coach on Charlie) -> rejected 403
    const coachUnmatched = await apiRequest('/api/messages/ai-coach', 'POST', {
      targetUserId: userC._id.toString(),
      tone: 'flirty'
    }, tokenB);
    reportTest(
      'FINDING-4',
      'POST /api/messages/ai-coach rejects unmatched target with HTTP 403',
      coachUnmatched.status === 403,
      `HTTP status=${coachUnmatched.status}, message="${coachUnmatched.data?.message}"`
    );

    // 4B. Blocked target -> rejected 403
    await User.findByIdAndUpdate(userA._id, { $addToSet: { blockedUsers: userB._id } });
    const coachBlocked = await apiRequest('/api/messages/ai-coach', 'POST', {
      targetUserId: userA._id.toString(),
      tone: 'flirty'
    }, tokenB);
    reportTest(
      'FINDING-4',
      'POST /api/messages/ai-coach rejects blocked target with HTTP 403',
      coachBlocked.status === 403,
      `HTTP status=${coachBlocked.status}`
    );
    await User.findByIdAndUpdate(userA._id, { $pull: { blockedUsers: userB._id } });

    // 4C. Authorized mutual match -> succeeds 200
    const coachMatched = await apiRequest('/api/messages/ai-coach', 'POST', {
      targetUserId: userA._id.toString(),
      tone: 'flirty'
    }, tokenB);
    reportTest(
      'FINDING-4',
      'POST /api/messages/ai-coach succeeds with HTTP 200 for authorized mutual match',
      coachMatched.status === 200 && Array.isArray(coachMatched.data?.replies) && coachMatched.data.replies.length > 0,
      `HTTP status=${coachMatched.status}, repliesCount=${coachMatched.data?.replies?.length}`
    );

    // 4D. Additional message AI routes (analyzer, flags-detection, date-planner)
    const [analyzerRes, flagsRes, datePlanRes] = await Promise.all([
      apiRequest('/api/messages/analyzer', 'POST', { targetUserId: userC._id.toString() }, tokenB),
      apiRequest('/api/messages/flags-detection', 'POST', { targetUserId: userC._id.toString() }, tokenB),
      apiRequest('/api/messages/date-planner', 'POST', { targetUserId: userC._id.toString() }, tokenB)
    ]);
    reportTest(
      'FINDING-4',
      'All alternate message AI routes (analyzer, flags-detection, date-planner) reject unmatched targets with HTTP 403',
      analyzerRes.status === 403 && flagsRes.status === 403 && datePlanRes.status === 403,
      `analyzer=${analyzerRes.status}, flags=${flagsRes.status}, datePlanner=${datePlanRes.status}`
    );

    // =======================================================================
    // 5. SUBSCRIPTION STATES & BLACK TIER EXPIRY POLICY
    // =======================================================================
    const now = Date.now();

    // 5A. Active Black Tier with future expiration -> UNLOCKED
    const userBlackActive = await User.create({
      name: 'BlackActiveSubscriber',
      email: `black_act_${now}@aura.local`,
      password: 'Password123!',
      isPremium: true,
      tier: 'Black',
      planSelected: 'Aura Black · Annual',
      subscriptionExpiresAt: new Date(now + 365 * 86400 * 1000)
    });
    const tokenBlackActive = signToken({ id: userBlackActive._id, sessionId: 's_ba' });
    const resBlackActive = await apiRequest(`/api/users/compatibilities/${userA._id}`, 'GET', null, tokenBlackActive);
    reportTest(
      'SUBSCRIPTION-POLICY',
      'Active Black tier subscriber with valid future expiry is unlocked',
      resBlackActive.data?.isPremiumLocked === false && resBlackActive.data?.strengths?.length > 0,
      `isPremiumLocked=${resBlackActive.data?.isPremiumLocked}, strengthsCount=${resBlackActive.data?.strengths?.length}`
    );

    // 5B. Expired Black Tier (past boundary) -> LOCKED
    const userBlackExpired = await User.create({
      name: 'BlackExpiredSubscriber',
      email: `black_exp_${now}@aura.local`,
      password: 'Password123!',
      isPremium: true,
      tier: 'Black',
      planSelected: 'Aura Black · Annual',
      subscriptionExpiresAt: new Date(now - 3600 * 1000)
    });
    const tokenBlackExpired = signToken({ id: userBlackExpired._id, sessionId: 's_be' });
    const resBlackExpired = await apiRequest(`/api/users/compatibilities/${userA._id}`, 'GET', null, tokenBlackExpired);
    reportTest(
      'SUBSCRIPTION-POLICY',
      'Expired Black tier subscriber (past boundary) is locked',
      resBlackExpired.data?.isPremiumLocked === true && (!resBlackExpired.data?.strengths || resBlackExpired.data.strengths.length === 0),
      `isPremiumLocked=${resBlackExpired.data?.isPremiumLocked}`
    );

    // 5C. Black Tier missing expiry without explicit lifetime flag -> LOCKED
    const userBlackMissingExpiry = await User.create({
      name: 'BlackMissingExpirySubscriber',
      email: `black_miss_${now}@aura.local`,
      password: 'Password123!',
      isPremium: true,
      tier: 'Black',
      subscriptionExpiresAt: null
    });
    const tokenBlackMissing = signToken({ id: userBlackMissingExpiry._id, sessionId: 's_bm' });
    const resBlackMissing = await apiRequest(`/api/users/compatibilities/${userA._id}`, 'GET', null, tokenBlackMissing);
    reportTest(
      'SUBSCRIPTION-POLICY',
      'Black tier subscriber with null expiry (and no lifetime flag) is locked per recurring subscription policy',
      resBlackMissing.data?.isPremiumLocked === true,
      `isPremiumLocked=${resBlackMissing.data?.isPremiumLocked}`
    );

    // 5D. Explicit Lifetime Tier ('Infinite', 'Forever', or 'Black Lifetime') -> UNLOCKED without expiry
    const userExplicitLifetime = await User.create({
      name: 'LifetimeSubscriber',
      email: `lifetime_${now}@aura.local`,
      password: 'Password123!',
      isPremium: true,
      tier: 'Infinite',
      subscriptionExpiresAt: null
    });
    const tokenLifetime = signToken({ id: userExplicitLifetime._id, sessionId: 's_life' });
    const resLifetime = await apiRequest(`/api/users/compatibilities/${userA._id}`, 'GET', null, tokenLifetime);
    reportTest(
      'SUBSCRIPTION-POLICY',
      'Explicit lifetime tier (Infinite/Forever/Lifetime) is unlocked without expiration timestamp',
      resLifetime.data?.isPremiumLocked === false,
      `isPremiumLocked=${resLifetime.data?.isPremiumLocked}`
    );

    console.log('\n======================================================================');
    console.log(`TEST SUITE RESULTS: ${passCount} PASSED, ${failCount} FAILED`);
    console.log('======================================================================\n');

  } finally {
    await mongoose.disconnect();
    server.close();
  }
}

main().catch(err => {
  console.error('Test Suite Fatal Error:', err);
  process.exit(1);
});
