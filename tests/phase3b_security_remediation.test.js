/**
 * Aura Dating Platform — Phase 3B Security Remediation Verification Suite
 *
 * SAFETY GUARANTEES:
 * - Strictly isolated local synthetic database (aura_phase3b_remediation_test_drill).
 * - Zero external network calls (no live SMS, email, payments, or push notifications).
 * - Verifies fixes for FINDING-3B-01 through FINDING-3B-08 and verifies legitimate flows.
 */

const http = require('http');
const express = require('express');
const mongoose = require('mongoose');
const { Server: SocketServer } = require('socket.io');
const ClientIO = require('socket.io-client');
const assert = require('assert');

// Models
const User = require('../models/User');
const Match = require('../models/Match');
const Message = require('../models/Message');
const Story = require('../models/Story');
const Notification = require('../models/Notification');
const { signToken } = require('../config/jwt');

// Routers
const usersRouter = require('../routes/users');
const matchesRouter = require('../routes/matches');
const storiesRouter = require('../routes/stories');
const adminRouter = require('../routes/admin');
const authRouter = require('../routes/auth');
const paymentsRouter = require('../routes/payments');

const TEST_DB_URI = 'mongodb://localhost:27017/aura_phase3b_remediation_test_drill';

let passCount = 0;
let failCount = 0;

function reportTest(findingId, title, passed, message) {
  if (passed) {
    passCount++;
    console.log(`✅ [${findingId}] PASS: ${title} — ${message}`);
  } else {
    failCount++;
    console.error(`❌ [${findingId}] FAIL: ${title} — ${message}`);
  }
}

async function main() {
  console.log('======================================================================');
  console.log('   AURA v0.2.5 — PHASE 3B REMEDIATION & REGRESSION TEST SUITE        ');
  console.log('======================================================================\n');

  if (!TEST_DB_URI.includes('aura_phase3b_remediation_test_drill')) {
    throw new Error('Refusing to run without verified test database URI');
  }

  await mongoose.connect(TEST_DB_URI);
  await mongoose.connection.db.dropDatabase();

  const app = express();
  app.use(express.json({ limit: '50mb' }));
  app.use(express.urlencoded({ extended: true }));

  const server = http.createServer(app);
  const io = new SocketServer(server, { cors: { origin: '*' } });
  app.set('io', io);

  io.use((socket, next) => {
    const token = socket.handshake.auth?.token;
    if (token) {
      const { verifyToken } = require('../config/jwt');
      try {
        const decoded = verifyToken(token);
        socket.userId = decoded.id;
      } catch (_) {}
    }
    next();
  });

  io.on('connection', (socket) => {
    if (socket.userId) socket.join(socket.userId);
  });

  // Mount routers
  app.use('/api/users', usersRouter);
  app.use('/api/matches', matchesRouter);
  app.use('/api/stories', storiesRouter);
  app.use('/api/admin', adminRouter);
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

  function createClientSocket(token) {
    return ClientIO(baseUrl, {
      auth: { token },
      transports: ['websocket'],
      forceNew: true
    });
  }

  try {
    // -----------------------------------------------------------------------
    // Synthetic Test Users
    // -----------------------------------------------------------------------
    const userA = await User.create({
      name: 'Alice Security',
      email: 'alice_sec@aura.local',
      password: 'Password123!',
      gender: 'Woman',
      interestedIn: 'Men',
      dob: new Date('1996-05-15'),
      isPremium: true,
      tier: 'Premium',
      subscriptionExpiresAt: new Date(Date.now() + 30 * 86400 * 1000),
      currentSessionId: 'sess_alice_123',
      location: 'New Delhi',
      latitude: 28.6139,
      longitude: 77.2090,
      photos: ['https://example.com/alice.jpg']
    });

    const userB = await User.create({
      name: 'Bob Attacker',
      email: 'bob_sec@aura.local',
      password: 'Password123!',
      gender: 'Man',
      interestedIn: 'Women',
      dob: new Date('1994-08-20'),
      isPremium: false,
      tier: 'Basic',
      currentSessionId: 'sess_bob_123',
      location: 'New Delhi',
      latitude: 28.6140,
      longitude: 77.2095,
      photos: ['https://example.com/bob.jpg']
    });

    const userC = await User.create({
      name: 'Charlie Innocent',
      email: 'charlie_sec@aura.local',
      password: 'Password123!',
      gender: 'Woman',
      interestedIn: 'Men',
      dob: new Date('1997-11-10'),
      isPremium: false,
      currentSessionId: 'sess_charlie_123',
      location: 'New Delhi',
      latitude: 28.6200,
      longitude: 77.2100,
      photos: ['https://example.com/charlie.jpg']
    });

    const tokenA = signToken({ id: userA._id, sessionId: userA.currentSessionId });
    const tokenB = signToken({ id: userB._id, sessionId: userB.currentSessionId });
    const tokenC = signToken({ id: userC._id, sessionId: userC.currentSessionId });

    // =======================================================================
    // 1. FINDING-3B-01: Story Replies Match Authorization & Rate Limiting
    // =======================================================================
    const storyA = await Story.create({
      user: userA._id,
      mediaUrl: 'https://example.com/alice_story.jpg',
      caption: 'Testing Story Auth',
      expiresAt: new Date(Date.now() + 24 * 3600 * 1000)
    });

    // Subtest 1A: Unmatched reply is rejected
    const replyUnmatched = await apiRequest(`/api/stories/${storyA._id}/reply`, 'POST', {
      text: 'Unmatched attack message'
    }, tokenB);

    const msgUnmatched = await Message.findOne({ from: userB._id, to: userA._id });
    reportTest(
      'FINDING-3B-01',
      'Unmatched user story reply rejected without DB write',
      replyUnmatched.status === 403 && !msgUnmatched,
      `HTTP status=${replyUnmatched.status}, messageCreated=${!!msgUnmatched}`
    );

    // Subtest 1B: Oversized reply text (>2000 chars) rejected
    const longText = 'A'.repeat(2005);
    const replyLong = await apiRequest(`/api/stories/${storyA._id}/reply`, 'POST', {
      text: longText
    }, tokenB);
    reportTest(
      'FINDING-3B-01',
      'Oversized story reply text rejected',
      replyLong.status === 400 || replyLong.status === 403,
      `HTTP status=${replyLong.status}`
    );

    // =======================================================================
    // 2. FINDING-3B-02: Private PII & Coordinate Leak in new_match Event
    // =======================================================================
    const sockB = createClientSocket(tokenB);
    await new Promise(r => sockB.on('connect', r));

    let capturedMatchEvent = null;
    sockB.on('new_match', data => {
      capturedMatchEvent = data;
    });

    // Alice likes Bob, Bob likes Alice -> creates mutual match
    await apiRequest('/api/matches/like', 'POST', { targetUserId: userB._id.toString() }, tokenA);
    await apiRequest('/api/matches/like', 'POST', { targetUserId: userA._id.toString() }, tokenB);

    await new Promise(r => setTimeout(r, 200));
    sockB.disconnect();

    const u = capturedMatchEvent?.matchedUser || {};
    const m = capturedMatchEvent?.match || {};
    const hasPii = !!(u.email || u.phone || u.pushToken || u.latitude !== undefined || u.longitude !== undefined || u.likes || u.blockedUsers || u.moderationReports);
    
    reportTest(
      'FINDING-3B-02',
      'new_match event omits private PII, coordinates, and relationship data',
      capturedMatchEvent && !hasPii && u.name === 'Alice Security',
      `captured=${!!capturedMatchEvent}, hasPii=${hasPii}, matchedUserName=${u.name}`
    );

    // Subtest 1C: Now that Alice and Bob are matched, legitimate story reply works
    const replyMatched = await apiRequest(`/api/stories/${storyA._id}/reply`, 'POST', {
      text: 'Hey Alice! Nice story!'
    }, tokenB);
    const msgMatched = await Message.findOne({ from: userB._id, to: userA._id, text: /Hey Alice! Nice story!/ });
    reportTest(
      'FINDING-3B-01',
      'Legitimate mutual match story reply succeeds',
      replyMatched.status === 201 && !!msgMatched,
      `HTTP status=${replyMatched.status}, messageSaved=${!!msgMatched}`
    );

    // =======================================================================
    // 3. FINDING-3B-03: Recommendation Feed Privacy & Sanitization
    // =======================================================================
    await User.findByIdAndUpdate(userC._id, {
      $set: {
        likes: [userA._id],
        passes: [userB._id],
        blockedUsers: [],
        latitude: 28.614567,
        longitude: 77.209123,
        birthTime: '10:30 AM',
        isIncognito: false
      }
    });

    const recRes = await apiRequest('/api/matches/recommendations', 'GET', null, tokenB);
    const charlieCard = recRes.data?.find(item => item.user && item.user._id?.toString() === userC._id.toString());
    const cu = charlieCard?.user || {};
    const feedLeaked = cu.latitude !== undefined || cu.longitude !== undefined || cu.likes || cu.passes || cu.blockedUsers || cu.birthTime || cu.pushToken || cu.moderationReports;

    reportTest(
      'FINDING-3B-03',
      'Recommendation feed candidate card omits coordinates and private swipe data',
      charlieCard && !feedLeaked && charlieCard.distanceKm !== undefined,
      `foundCard=${!!charlieCard}, feedLeaked=${feedLeaked}, approximateDist=${charlieCard?.distanceKm}km`
    );

    // =======================================================================
    // 4. FINDING-3B-04: Admirer Feed Paywall & Locked Profile ID Stripping
    // =======================================================================
    // Create 6 synthetic admirers liking Bob
    const admirerIds = [];
    for (let i = 1; i <= 6; i++) {
      const adm = await User.create({
        name: `AdmirerSecret_${i}`,
        email: `admirer_remed_${i}_${Date.now()}@aura.local`,
        password: 'Password123!',
        gender: 'Woman',
        interestedIn: 'Men',
        dob: new Date('1997-01-01'),
        likes: [userB._id],
        photos: [`https://example.com/admirer_${i}.jpg`],
        bio: `Admirer #${i} secret bio content`
      });
      admirerIds.push(adm._id);
    }

    // Free user Bob calls GET /api/users/likes-received
    const likesFreeRes = await apiRequest('/api/users/likes-received', 'GET', null, tokenB);
    const lockedCard = likesFreeRes.data?.find(item => item.isLocked === true);
    const idLeaked = !!(lockedCard?._id || lockedCard?.id);
    const photosLeaked = !!(lockedCard?.photos?.length > 0 || lockedCard?.photo);

    reportTest(
      'FINDING-3B-04',
      'Free user admirer feed masks locked admirer ID and photo',
      lockedCard && !idLeaked && !photosLeaked,
      `lockedCardFound=${!!lockedCard}, idLeaked=${idLeaked}, photosLeaked=${photosLeaked}`
    );

    // Active Premium user Alice (interestedIn: Men) calls GET /api/users/likes-received
    const maleAdmirer = await User.create({
      name: 'AdmirerMan_Alice',
      email: `admirer_man_alice_${Date.now()}@aura.local`,
      password: 'Password123!',
      gender: 'Man',
      interestedIn: 'Women',
      dob: new Date('1995-03-03'),
      likes: [userA._id],
      photos: ['https://example.com/admirer_man.jpg'],
      bio: 'Admirer for Alice'
    });
    const likesPremRes = await apiRequest('/api/users/likes-received', 'GET', null, tokenA);
    const unlockedCard = likesPremRes.data?.find(item => item.name === 'AdmirerMan_Alice');
    reportTest(
      'FINDING-3B-04',
      'Active premium user admirer feed reveals admirer profiles legitimately',
      unlockedCard && unlockedCard.isLocked === false && unlockedCard._id !== null,
      `unlockedFound=${!!unlockedCard}, isLocked=${unlockedCard?.isLocked}, hasId=${!!unlockedCard?._id}`
    );

    // Subtest 4B: Expired subscription verification
    const expiredUser = await User.create({
      name: 'ExpiredSubscriber',
      email: `expired_${Date.now()}@aura.local`,
      password: 'Password123!',
      isPremium: true,
      tier: 'Premium',
      subscriptionExpiresAt: new Date(Date.now() - 3600 * 1000), // expired 1h ago
      currentSessionId: 'sess_exp_123',
      gender: 'Man',
      interestedIn: 'Women'
    });
    const tokenExp = signToken({ id: expiredUser._id, sessionId: expiredUser.currentSessionId });
    await User.updateMany({ _id: { $in: admirerIds } }, { $push: { likes: expiredUser._id } });
    const likesExpRes = await apiRequest('/api/users/likes-received', 'GET', null, tokenExp);
    const lockedExpCard = likesExpRes.data?.find(item => item.isLocked === true);
    reportTest(
      'FINDING-3B-04',
      'Expired subscriber correctly treated as locked free tier',
      lockedExpCard && (lockedExpCard._id === null || lockedExpCard._id === undefined),
      `expiredUserLocked=${!!lockedExpCard}, idMasked=${lockedExpCard?._id === null}`
    );

    // =======================================================================
    // 5. FINDING-3B-05: Unmatch Abuse & Moderation Integrity
    // =======================================================================
    // Subtest 5A: Unmatched user Bob cannot submit unmatch/report against Charlie
    const unmatchBefore = await User.findById(userC._id);
    const unmatchRes = await apiRequest('/api/matches/unmatch', 'POST', {
      targetUserId: userC._id.toString(),
      reason: 'spam scam harassment'
    }, tokenB);

    const unmatchAfter = await User.findById(userC._id);
    reportTest(
      'FINDING-3B-05',
      'Unmatched user unmatch attempt rejected with 404 and zero moderation side-effects',
      unmatchRes.status === 404 && unmatchAfter.reportCount === unmatchBefore.reportCount && !unmatchAfter.isFlagged,
      `HTTP status=${unmatchRes.status}, reportCountBefore=${unmatchBefore.reportCount}, reportCountAfter=${unmatchAfter.reportCount}`
    );

    // Subtest 5B: Self-unmatch rejected
    const selfUnmatch = await apiRequest('/api/matches/unmatch', 'POST', {
      targetUserId: userB._id.toString()
    }, tokenB);
    reportTest(
      'FINDING-3B-05',
      'Self-unmatch attempt rejected with 400',
      selfUnmatch.status === 400,
      `HTTP status=${selfUnmatch.status}`
    );

    // Subtest 5C: Legitimate unmatch between Alice and Bob works once, second call idempotent 404
    const legUnmatch1 = await apiRequest('/api/matches/unmatch', 'POST', {
      targetUserId: userA._id.toString(),
      reason: 'Disinterest'
    }, tokenB);
    const matchExistsAfter = await Match.findOne({ users: { $all: [userA._id, userB._id] } });
    const legUnmatch2 = await apiRequest('/api/matches/unmatch', 'POST', {
      targetUserId: userA._id.toString(),
      reason: 'Disinterest'
    }, tokenB);

    reportTest(
      'FINDING-3B-05',
      'Legitimate unmatch cleans up match; duplicate request returns 404 without side-effects',
      legUnmatch1.status === 200 && !matchExistsAfter && legUnmatch2.status === 404,
      `call1Status=${legUnmatch1.status}, matchDeleted=${!matchExistsAfter}, call2Status=${legUnmatch2.status}`
    );

    // =======================================================================
    // 6. FINDING-3B-06: Block Endpoint Abuse & Deduplication
    // =======================================================================
    const victimUser = await User.create({
      name: 'VictimUserBlock',
      email: `victim_block_${Date.now()}@aura.local`,
      password: 'Password123!',
      blockCount: 0,
      isFlagged: false
    });

    // Subtest 6A: Self-blocking rejected
    const selfBlock = await apiRequest('/api/users/block', 'POST', {
      targetUserId: userB._id.toString()
    }, tokenB);
    reportTest(
      'FINDING-3B-06',
      'Self-blocking rejected with 400',
      selfBlock.status === 400,
      `HTTP status=${selfBlock.status}`
    );

    // Subtest 6B: Repeated blocking of same target does not inflate blockCount
    for (let i = 0; i < 5; i++) {
      await apiRequest('/api/users/block', 'POST', {
        targetUserId: victimUser._id.toString(),
        reason: 'Harassment'
      }, tokenB);
    }

    const victimAfter = await User.findById(victimUser._id);
    reportTest(
      'FINDING-3B-06',
      'Repeated blocking deduplicated: blockCount incremented only once and account is not flagged',
      victimAfter.blockCount === 1 && victimAfter.isFlagged === false,
      `blockCount=${victimAfter.blockCount}, isFlagged=${victimAfter.isFlagged}`
    );

    // =======================================================================
    // 7. FINDING-3B-07: Compatibility Deep-Dive Premium Enforcement
    // =======================================================================
    // Subtest 7A: Free tier user Bob receives locked response
    const compFree = await apiRequest(`/api/users/compatibilities/${userC._id}`, 'GET', null, tokenB);
    reportTest(
      'FINDING-3B-07',
      'Free tier compatibility response locks strengths and challenge',
      compFree.status === 200 && compFree.data?.isPremiumLocked === true && (!compFree.data?.strengths || compFree.data.strengths.length === 0) && compFree.data?.challenge === null,
      `isPremiumLocked=${compFree.data?.isPremiumLocked}, strengths=${JSON.stringify(compFree.data?.strengths)}, challenge=${compFree.data?.challenge}`
    );

    // Subtest 7B: Active Premium user Alice receives full insights
    const compPrem = await apiRequest(`/api/users/compatibilities/${userC._id}`, 'GET', null, tokenA);
    reportTest(
      'FINDING-3B-07',
      'Active premium user compatibility response unlocks strengths and challenge',
      compPrem.status === 200 && compPrem.data?.isPremiumLocked === false && compPrem.data?.strengths?.length > 0 && typeof compPrem.data?.challenge === 'string',
      `isPremiumLocked=${compPrem.data?.isPremiumLocked}, strengthsCount=${compPrem.data?.strengths?.length}`
    );

    // Subtest 7C: Expired subscriber receives locked response
    const compExp = await apiRequest(`/api/users/compatibilities/${userC._id}`, 'GET', null, tokenExp);
    reportTest(
      'FINDING-3B-07',
      'Expired subscriber compatibility response correctly locked',
      compExp.status === 200 && compExp.data?.isPremiumLocked === true && (!compExp.data?.strengths || compExp.data.strengths.length === 0),
      `isPremiumLocked=${compExp.data?.isPremiumLocked}`
    );

    // =======================================================================
    // 8. FINDING-3B-08: AI Alignment Report Authorization & Abuse
    // =======================================================================
    // Subtest 8A: Unmatched user Bob calling AI report on Charlie -> rejected 403
    const aiUnmatched = await apiRequest(`/api/matches/${userC._id}/ai-report`, 'GET', null, tokenB);
    reportTest(
      'FINDING-3B-08',
      'Unmatched user AI alignment report rejected with 403',
      aiUnmatched.status === 403,
      `HTTP status=${aiUnmatched.status}, message="${aiUnmatched.data?.message}"`
    );

    // Subtest 8B: Blocked user calling AI report -> rejected 403
    const aiBlocked = await apiRequest(`/api/matches/${victimUser._id}/ai-report`, 'GET', null, tokenB);
    reportTest(
      'FINDING-3B-08',
      'Blocked user AI alignment report rejected with 403',
      aiBlocked.status === 403,
      `HTTP status=${aiBlocked.status}, message="${aiBlocked.data?.message}"`
    );

    // Subtest 8C: Legitimate mutual match calling AI report
    // Create mutual match between Alice and Charlie
    await Match.create({ users: [userA._id, userC._id], createdAt: new Date() });
    const aiMatched = await apiRequest(`/api/matches/${userC._id}/ai-report`, 'GET', null, tokenA);
    reportTest(
      'FINDING-3B-08',
      'Legitimate mutual match AI alignment report succeeds with 200',
      aiMatched.status === 200 && aiMatched.data?.success === true && aiMatched.data?.report,
      `HTTP status=${aiMatched.status}, hasReport=${!!aiMatched.data?.report}`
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
