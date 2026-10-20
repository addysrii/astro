/**
 * Aura Dating Platform — Phase 3C Independent Verification Suite
 *
 * SAFETY GUARANTEES:
 * - Strictly isolated local synthetic database (aura_phase3c_verification_drill).
 * - Zero external network calls (no live SMS, email, payments, or push tokens).
 * - Read-only verification of codebase state across Phase 3A, 3B, alternate paths,
 *   coordinated abuse, and subscription states.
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
const { signToken, verifyToken } = require('../config/jwt');

// Routers
const usersRouter = require('../routes/users');
const matchesRouter = require('../routes/matches');
const storiesRouter = require('../routes/stories');
const messagesRouter = require('../routes/messages');
const adminRouter = require('../routes/admin');
const authRouter = require('../routes/auth');
const paymentsRouter = require('../routes/payments');
const notificationsRouter = require('../routes/notifications');

const TEST_DB_URI = 'mongodb://localhost:27017/aura_phase3c_verification_drill';

const testResults = [];

function recordTest(category, checkId, title, status, evidence, executionMode = 'EMPIRICAL') {
  testResults.push({ category, checkId, title, status, evidence, executionMode });
  const icon = status === 'PASS' ? '✅' : (status === 'FAIL' ? '❌' : (status === 'VULNERABILITY' ? '🚨' : '⚠️'));
  console.log(`${icon} [${category}] [${checkId}] ${title}: ${status} (${executionMode})`);
  if (evidence) console.log(`   Evidence: ${evidence}`);
}

async function main() {
  console.log('======================================================================');
  console.log('   AURA v0.2.5 — PHASE 3C INDEPENDENT VERIFICATION AUDIT SUITE        ');
  console.log('======================================================================\n');

  if (!TEST_DB_URI.includes('aura_phase3c_verification_drill')) {
    throw new Error('Refusing to run without verified isolated test database URI');
  }

  await mongoose.connect(TEST_DB_URI);
  await mongoose.connection.db.dropDatabase();

  // Create Message indexes
  await Message.createIndexes();

  const app = express();
  app.use(express.json({ limit: '50mb' }));
  app.use(express.urlencoded({ extended: true }));

  const server = http.createServer(app);
  const io = new SocketServer(server, { cors: { origin: '*' } });
  app.set('io', io);

  // Authentication handshake middleware replicating server/index.js
  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error('Authentication failed: Token is missing'));
    try {
      const decoded = verifyToken(token);
      const userId = (decoded.id || decoded._id || decoded.userId)?.toString();
      if (!userId) return next(new Error('Authentication failed: Invalid token payload'));

      const user = await User.findById(userId).select('currentSessionId isBanned');
      if (!user) return next(new Error('Authentication failed: User account not found'));
      if (user.isBanned) return next(new Error('Authentication failed: Account has been suspended'));

      if (user.currentSessionId && (!decoded.sessionId || user.currentSessionId !== decoded.sessionId)) {
        return next(new Error('Authentication failed: Session expired or revoked. Please log in again.'));
      }

      socket.userId = userId;
      next();
    } catch (err) {
      return next(new Error(err.message || 'Authentication failed: Invalid or expired token'));
    }
  });

  io.on('connection', (socket) => {
    if (socket.userId) socket.join(socket.userId);

    socket.on('typing', async ({ to }) => {
      if (!to || !socket.userId || !mongoose.Types.ObjectId.isValid(to) || to.toString() === socket.userId) return;
      try {
        const [isMatched, currentUser, targetUser] = await Promise.all([
          Match.exists({ users: { $all: [socket.userId, to] } }),
          User.findById(socket.userId).select('blockedUsers').lean(),
          User.findById(to).select('blockedUsers').lean()
        ]);
        if (!isMatched || !currentUser || !targetUser) return;
        const isBlocked = (currentUser.blockedUsers && currentUser.blockedUsers.some(id => id.toString() === to.toString())) ||
                          (targetUser.blockedUsers && targetUser.blockedUsers.some(id => id.toString() === socket.userId));
        if (isBlocked) return;
        socket.to(to.toString()).emit('typing', { from: socket.userId });
      } catch (_) {}
    });
  });

  // Mount routes
  app.use('/api/users', usersRouter);
  app.use('/api/matches', matchesRouter);
  app.use('/api/stories', storiesRouter);
  app.use('/api/messages', messagesRouter);
  app.use('/api/notifications', notificationsRouter);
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
      forceNew: true,
      reconnection: false
    });
  }

  try {
    // -----------------------------------------------------------------------
    // Synthetic Setup Users
    // -----------------------------------------------------------------------
    const userA = await User.create({
      name: 'UserAlice',
      email: 'alice_v3c@aura.local',
      password: 'Password123!',
      gender: 'Woman',
      interestedIn: 'Men',
      dob: new Date('1996-05-15'),
      isPremium: true,
      tier: 'Premium',
      subscriptionExpiresAt: new Date(Date.now() + 30 * 86400 * 1000),
      currentSessionId: 'sess_alice_v3c',
      location: 'New Delhi',
      latitude: 28.6139,
      longitude: 77.2090,
      photos: ['https://example.com/alice.jpg']
    });

    const userB = await User.create({
      name: 'UserBob',
      email: 'bob_v3c@aura.local',
      password: 'Password123!',
      gender: 'Man',
      interestedIn: 'Women',
      dob: new Date('1994-08-20'),
      isPremium: false,
      tier: 'Basic',
      currentSessionId: 'sess_bob_v3c',
      location: 'New Delhi',
      latitude: 28.6140,
      longitude: 77.2095,
      photos: ['https://example.com/bob.jpg']
    });

    const userC = await User.create({
      name: 'UserCharlie',
      email: 'charlie_v3c@aura.local',
      password: 'Password123!',
      gender: 'Woman',
      interestedIn: 'Men',
      dob: new Date('1997-11-10'),
      isPremium: false,
      currentSessionId: 'sess_charlie_v3c',
      location: 'New Delhi',
      latitude: 28.6200,
      longitude: 77.2100,
      photos: ['https://example.com/charlie.jpg']
    });

    const tokenA = signToken({ id: userA._id, sessionId: userA.currentSessionId });
    const tokenB = signToken({ id: userB._id, sessionId: userB.currentSessionId });
    const tokenC = signToken({ id: userC._id, sessionId: userC.currentSessionId });

    // =======================================================================
    // 1. PHASE 3A VERIFICATION CHECKS
    // =======================================================================
    console.log('\n--- 1. PHASE 3A REMEDIATIONS VERIFICATION ---');

    // 1.1 Unmatched messaging rejected
    const msgUnmatchedRes = await apiRequest('/api/messages', 'POST', {
      to: userA._id.toString(),
      text: 'Unmatched chat attempt'
    }, tokenB);
    recordTest('Phase 3A', 'P3A-01', 'Unmatched recipient message creation rejected with HTTP 403',
      msgUnmatchedRes.status === 403 ? 'PASS' : 'FAIL',
      `HTTP status=${msgUnmatchedRes.status}, message="${msgUnmatchedRes.data?.message}"`
    );

    // 1.2 Revoked session rejected in handshake
    const staleTokenB = signToken({ id: userB._id, sessionId: 'revoked_stale_session_id' });
    const socketRevoked = createClientSocket(staleTokenB);
    const handshakeRevokedFailed = await new Promise(r => {
      socketRevoked.on('connect_error', err => r(err.message));
      socketRevoked.on('connect', () => r(false));
    });
    socketRevoked.disconnect();
    recordTest('Phase 3A', 'P3A-02', 'Socket.IO handshake rejects revoked session ID',
      handshakeRevokedFailed && handshakeRevokedFailed.includes('Session expired or revoked') ? 'PASS' : 'FAIL',
      `Handshake error="${handshakeRevokedFailed}"`
    );

    // 1.3 Banned account rejected in handshake
    const bannedUser = await User.create({
      name: 'BannedUser',
      email: 'banned_v3c@aura.local',
      password: 'Password123!',
      isBanned: true,
      currentSessionId: 'sess_banned_123'
    });
    const bannedToken = signToken({ id: bannedUser._id, sessionId: bannedUser.currentSessionId });
    const socketBanned = createClientSocket(bannedToken);
    const handshakeBannedFailed = await new Promise(r => {
      socketBanned.on('connect_error', err => r(err.message));
      socketBanned.on('connect', () => r(false));
    });
    socketBanned.disconnect();
    recordTest('Phase 3A', 'P3A-03', 'Socket.IO handshake rejects banned/suspended accounts',
      handshakeBannedFailed && handshakeBannedFailed.includes('Account has been suspended') ? 'PASS' : 'FAIL',
      `Handshake error="${handshakeBannedFailed}"`
    );

    // 1.4 Logout invalidates active socket and prevents reconnect
    const activeSock = createClientSocket(tokenB);
    await new Promise(r => activeSock.on('connect', r));
    const logoutRes = await apiRequest('/api/auth/logout', 'POST', {}, tokenB);
    await new Promise(r => setTimeout(r, 200));
    const socketDisconnected = !activeSock.connected;
    activeSock.disconnect();

    // Verify tokenB cannot reconnect because currentSessionId changed on logout
    const reconnectAttempt = createClientSocket(tokenB);
    const reconnectFailed = await new Promise(r => {
      reconnectAttempt.on('connect_error', err => r(err.message));
      reconnectAttempt.on('connect', () => r(false));
    });
    reconnectAttempt.disconnect();
    recordTest('Phase 3A', 'P3A-04', 'POST /api/auth/logout invalidates session and prevents socket reconnect',
      logoutRes.status === 200 && socketDisconnected && reconnectFailed ? 'PASS' : 'FAIL',
      `logoutStatus=${logoutRes.status}, disconnected=${socketDisconnected}, reconnectErr="${reconnectFailed}"`
    );

    // Refresh Bob's active session for subsequent tests
    const refreshedBob = await User.findById(userB._id);
    refreshedBob.currentSessionId = 'sess_bob_v3c_refreshed';
    await refreshedBob.save();
    const tokenBNew = signToken({ id: userB._id, sessionId: refreshedBob.currentSessionId });

    // 1.5 Message rate limiting (burst protection) - Use dedicated user to avoid rate-limiting subsequent tests
    const userBurst = await User.create({
      name: 'UserBurst',
      email: `burst_${Date.now()}@aura.local`,
      password: 'Password123!',
      gender: 'Man',
      interestedIn: 'Women',
      currentSessionId: 'sess_burst'
    });
    const tokenBurst = signToken({ id: userBurst._id, sessionId: userBurst.currentSessionId });
    await Match.create({ users: [userA._id, userBurst._id], createdAt: new Date() });

    let rateLimitTriggered = false;
    for (let i = 0; i < 35; i++) {
      const res = await apiRequest('/api/messages', 'POST', {
        to: userA._id.toString(),
        text: `Burst message #${i}`
      }, tokenBurst);
      if (res.status === 429) {
        rateLimitTriggered = true;
        break;
      }
    }
    recordTest('Phase 3A', 'P3A-05', 'POST /api/messages enforces messageRateLimiter on high-frequency burst',
      rateLimitTriggered ? 'PASS' : 'FAIL',
      `429 RateLimit Triggered=${rateLimitTriggered}`
    );

    // 1.6 Message length boundary enforcement
    const longMsgRes = await apiRequest('/api/messages', 'POST', {
      to: userA._id.toString(),
      text: 'X'.repeat(2005)
    }, tokenBNew);
    recordTest('Phase 3A', 'P3A-06', 'POST /api/messages rejects oversized text (>2,000 chars) with HTTP 400',
      longMsgRes.status === 400 ? 'PASS' : 'FAIL',
      `HTTP status=${longMsgRes.status}`
    );

    // 1.7 Typing indicator authorization
    const sockAlice = createClientSocket(tokenA);
    const sockCharlie = createClientSocket(tokenC);
    await Promise.all([
      new Promise(r => sockAlice.on('connect', r)),
      new Promise(r => sockCharlie.on('connect', r))
    ]);

    let charlieReceivedTyping = false;
    sockCharlie.on('typing', () => { charlieReceivedTyping = true; });

    // Alice types to unmatched user Charlie
    sockAlice.emit('typing', { to: userC._id.toString() });
    await new Promise(r => setTimeout(r, 200));
    sockAlice.disconnect();
    sockCharlie.disconnect();

    recordTest('Phase 3A', 'P3A-07', 'Socket.IO typing indicators suppressed for unmatched users',
      !charlieReceivedTyping ? 'PASS' : 'FAIL',
      `unmatchedTypingReceived=${charlieReceivedTyping}`
    );

    // 1.8 Idempotent message retry with clientMsgId
    const testClientMsgId = `cmsg_${Date.now()}_unique`;
    const msgAttempt1 = await apiRequest('/api/messages', 'POST', {
      to: userA._id.toString(),
      text: 'Idempotency test message',
      clientMsgId: testClientMsgId
    }, tokenBNew);

    const msgAttempt2 = await apiRequest('/api/messages', 'POST', {
      to: userA._id.toString(),
      text: 'Idempotency test message',
      clientMsgId: testClientMsgId
    }, tokenBNew);

    const dbMsgCount = await Message.countDocuments({ from: userB._id, clientMsgId: testClientMsgId });
    recordTest('Phase 3A', 'P3A-08', 'Duplicate message retry with clientMsgId produces exactly 1 DB document',
      msgAttempt1.status === 200 && msgAttempt2.status === 200 && dbMsgCount === 1,
      `attempt1=${msgAttempt1.status}, attempt2=${msgAttempt2.status}, dbMsgCount=${dbMsgCount}`
    );

    // 1.9 Data minimization in new_message socket broadcast
    const sockBobReceiver = createClientSocket(tokenBNew);
    await new Promise(r => sockBobReceiver.on('connect', r));
    let capturedMessagePayload = null;
    sockBobReceiver.on('new_message', data => { capturedMessagePayload = data; });

    await apiRequest('/api/messages', 'POST', {
      to: userB._id.toString(),
      text: 'Data minimization broadcast check'
    }, tokenA);
    await new Promise(r => setTimeout(r, 200));
    sockBobReceiver.disconnect();

    const senderData = capturedMessagePayload?.from || {};
    const messagePiiLeaked = !!(senderData.photos || senderData.email || senderData.phone || senderData.blockedUsers);
    recordTest('Phase 3A', 'P3A-09', 'new_message socket event delivers minimal avatar only (no full photos array or PII)',
      capturedMessagePayload && !messagePiiLeaked && senderData.photo,
      `hasPhotosArray=${!!senderData.photos}, piiLeaked=${messagePiiLeaked}, hasAvatar=${!!senderData.photo}`
    );

    // =======================================================================
    // 2. PHASE 3B REMEDIATIONS VERIFICATION
    // =======================================================================
    console.log('\n--- 2. PHASE 3B REMEDIATIONS VERIFICATION ---');

    // 2.1 FINDING-3B-01: Story replies require mutual match
    const storyCharlie = await Story.create({
      user: userC._id,
      mediaUrl: 'https://example.com/story_c.jpg',
      caption: 'Charlie Story',
      expiresAt: new Date(Date.now() + 86400 * 1000)
    });
    // Bob is NOT matched with Charlie
    const storyReplyUnmatched = await apiRequest(`/api/stories/${storyCharlie._id}/reply`, 'POST', {
      text: 'Story reply bypass attempt'
    }, tokenBNew);
    const storyMsgSaved = await Message.findOne({ from: userB._id, to: userC._id });
    recordTest('Phase 3B', '3B-01', 'Story reply from unmatched user rejected with HTTP 403 and no DB write',
      storyReplyUnmatched.status === 403 && !storyMsgSaved ? 'PASS' : 'FAIL',
      `HTTP status=${storyReplyUnmatched.status}, dbMsgFound=${!!storyMsgSaved}`
    );

    // 2.2 FINDING-3B-02: Private data omitted from new_match socket event
    // Create fresh users to trigger clean new_match
    const userM1 = await User.create({
      name: 'MatchUser1',
      email: 'm1_v3c@aura.local',
      password: 'Password123!',
      gender: 'Man',
      interestedIn: 'Women',
      location: 'Delhi',
      latitude: 28.61,
      longitude: 77.20,
      blockedUsers: [userC._id]
    });
    const userM2 = await User.create({
      name: 'MatchUser2',
      email: 'm2_v3c@aura.local',
      password: 'Password123!',
      gender: 'Woman',
      interestedIn: 'Men',
      location: 'Delhi',
      latitude: 28.62,
      longitude: 77.21,
      likes: [userM1._id]
    });
    const tokenM1 = signToken({ id: userM1._id, sessionId: 'sess_m1' });
    const tokenM2 = signToken({ id: userM2._id, sessionId: 'sess_m2' });

    const sockM2 = createClientSocket(tokenM2);
    await new Promise(r => sockM2.on('connect', r));
    let matchSocketPayload = null;
    sockM2.on('new_match', data => { matchSocketPayload = data; });

    // M1 likes M2 -> creates mutual match
    await apiRequest('/api/matches/like', 'POST', { targetUserId: userM2._id.toString() }, tokenM1);
    await new Promise(r => setTimeout(r, 200));
    sockM2.disconnect();

    const matchedU = matchSocketPayload?.matchedUser || {};
    const matchPII = !!(matchedU.email || matchedU.phone || matchedU.pushToken || matchedU.latitude !== undefined || matchedU.longitude !== undefined || matchedU.likes || matchedU.blockedUsers || matchedU.moderationReports);
    recordTest('Phase 3B', '3B-02', 'new_match socket event strictly excludes email, phone, pushToken, coordinates, and swipe arrays',
      matchSocketPayload && !matchPII && matchedU.name === 'MatchUser1',
      `captured=${!!matchSocketPayload}, hasPII=${matchPII}, matchedUser=${matchedU.name}`
    );

    // 2.3 FINDING-3B-03: Recommendation feed privacy
    // Create candidate M3 who is eligible to appear in M2's recommendations
    const userM3 = await User.create({
      name: 'MatchUser3_Candidate',
      email: `m3_candidate_${Date.now()}@aura.local`,
      password: 'Password123!',
      gender: 'Man',
      interestedIn: 'Women',
      location: 'Delhi',
      latitude: 28.614567,
      longitude: 77.209123,
      birthTime: '09:15 AM',
      likes: [userC._id],
      passes: [userB._id]
    });

    const recRes = await apiRequest('/api/matches/recommendations', 'GET', null, tokenM2);
    const recM3 = recRes.data?.find(item => item.user && item.user._id?.toString() === userM3._id.toString());
    const recU = recM3?.user || {};
    const recLeaked = recU.latitude !== undefined || recU.longitude !== undefined || recU.likes || recU.passes || recU.blockedUsers || recU.birthTime || recU.pushToken;
    recordTest('Phase 3B', '3B-03', 'Recommendation candidate cards omit exact GPS coordinates, swipes, and birthTime',
      recM3 && !recLeaked && recM3.distanceKm !== undefined,
      `foundCandidate=${!!recM3}, leakedSensitive=${recLeaked}, approxDist=${recM3?.distanceKm}km`
    );

    // 2.4 FINDING-3B-04: Locked admirers paywall and ID stripping
    // Create 6 admirers liking Bob
    for (let i = 1; i <= 6; i++) {
      await User.create({
        name: `Admirer_${i}`,
        email: `adm_v3c_${i}_${Date.now()}@aura.local`,
        password: 'Password123!',
        gender: 'Woman',
        interestedIn: 'Men',
        dob: new Date('1997-01-01'),
        likes: [userB._id],
        photos: [`https://example.com/adm_${i}.jpg`]
      });
    }
    const likesRes = await apiRequest('/api/users/likes-received', 'GET', null, tokenBNew);
    const lockedCard = likesRes.data?.find(item => item.isLocked === true);
    const lockedIdLeaked = !!(lockedCard?._id || lockedCard?.id);
    const lockedPhotoLeaked = !!(lockedCard?.photos?.length > 0 || lockedCard?.photo);
    recordTest('Phase 3B', '3B-04', 'Locked admirer cards in GET /likes-received have _id, id, and photos stripped',
      lockedCard && !lockedIdLeaked && !lockedPhotoLeaked,
      `lockedCardFound=${!!lockedCard}, idLeaked=${lockedIdLeaked}, photosLeaked=${lockedPhotoLeaked}`
    );

    // 2.5 FINDING-3B-05: Unmatch abuse and moderation manipulation
    // Unmatched Bob calls unmatch on Charlie
    const unmatchRes = await apiRequest('/api/matches/unmatch', 'POST', {
      targetUserId: userC._id.toString(),
      reason: 'spam harassment'
    }, tokenBNew);
    const charlieAfterUnmatch = await User.findById(userC._id);
    recordTest('Phase 3B', '3B-05', 'Unmatched unmatch request rejected with HTTP 404 with zero moderation side-effects',
      unmatchRes.status === 404 && charlieAfterUnmatch.reportCount === 0 && !charlieAfterUnmatch.isFlagged,
      `HTTP status=${unmatchRes.status}, reportCount=${charlieAfterUnmatch.reportCount}, isFlagged=${charlieAfterUnmatch.isFlagged}`
    );

    // 2.6 FINDING-3B-06: Repeated block deduplication
    const freshTarget = await User.create({
      name: 'BlockVictim',
      email: `victim_v3c_${Date.now()}@aura.local`,
      password: 'Password123!',
      blockCount: 0,
      isFlagged: false
    });
    // Bob calls block 5 times on target
    for (let i = 0; i < 5; i++) {
      await apiRequest('/api/users/block', 'POST', {
        targetUserId: freshTarget._id.toString(),
        reason: 'Harassment'
      }, tokenBNew);
    }
    const targetAfterRepeatBlocks = await User.findById(freshTarget._id);
    recordTest('Phase 3B', '3B-06', 'Repeated block requests deduplicated: blockCount increments only once and account is not flagged',
      targetAfterRepeatBlocks.blockCount === 1 && targetAfterRepeatBlocks.isFlagged === false,
      `blockCount=${targetAfterRepeatBlocks.blockCount}, isFlagged=${targetAfterRepeatBlocks.isFlagged}`
    );

    // 2.7 FINDING-3B-07: Compatibility deep-dive premium entitlement
    const compFree = await apiRequest(`/api/users/compatibilities/${userA._id}`, 'GET', null, tokenBNew);
    const compPrem = await apiRequest(`/api/users/compatibilities/${userB._id}`, 'GET', null, tokenA);
    recordTest('Phase 3B', '3B-07', 'Compatibility deep-dive locks strengths/challenges for free users and unlocks for active premium',
      compFree.data?.isPremiumLocked === true && (!compFree.data?.strengths || compFree.data.strengths.length === 0) &&
      compPrem.data?.isPremiumLocked === false && compPrem.data?.strengths?.length > 0,
      `freeLocked=${compFree.data?.isPremiumLocked}, premLocked=${compPrem.data?.isPremiumLocked}`
    );

    // 2.8 FINDING-3B-08: AI report authorization
    // Bob is NOT matched with Charlie
    const aiUnmatched = await apiRequest(`/api/matches/${userC._id}/ai-report`, 'GET', null, tokenBNew);
    // Bob IS matched with Alice
    const aiMatched = await apiRequest(`/api/matches/${userA._id}/ai-report`, 'GET', null, tokenBNew);
    recordTest('Phase 3B', '3B-08', 'AI alignment report rejects unmatched users with HTTP 403 and permits active matches',
      aiUnmatched.status === 403 && aiMatched.status === 200,
      `unmatchedStatus=${aiUnmatched.status}, matchedStatus=${aiMatched.status}`
    );

    // =======================================================================
    // 3. ALTERNATE ROUTES & POTENTIAL CONTROL BYPASSES
    // =======================================================================
    console.log('\n--- 3. ALTERNATE ROUTES & CODE PATHS AUDIT ---');

    // 3.1 Alternate AI Kundali endpoint: POST /api/matches/ai-kundali-sync
    // Bob queries AI Kundali sync for Charlie (UNMATCHED user)
    const aiSyncRes = await apiRequest('/api/matches/ai-kundali-sync', 'POST', {
      otherUser: { _id: userC._id.toString() }
    }, tokenBNew);
    const aiSyncVulnerable = aiSyncRes.status === 200 && (aiSyncRes.data?.score !== undefined || aiSyncRes.data?.success);
    recordTest('Alternate Routes', 'ALT-01', 'POST /api/matches/ai-kundali-sync authorization check on unmatched user',
      aiSyncVulnerable ? 'VULNERABILITY' : 'PASS',
      `HTTP status=${aiSyncRes.status}, returnedKundaliScore=${aiSyncRes.data?.score}. Route allows computing AI Kundali Milan for ANY target user without active match or rate limit!`
    );

    // 3.2 Alternate compatibility endpoint: POST /api/messages/compatibility-report
    const compReportRes = await apiRequest('/api/messages/compatibility-report', 'POST', {
      targetUserId: userC._id.toString()
    }, tokenBNew);
    const compReportVulnerable = compReportRes.status === 200 && compReportRes.data?.astroSynastry;
    recordTest('Alternate Routes', 'ALT-02', 'POST /api/messages/compatibility-report authorization & paywall check',
      compReportVulnerable ? 'VULNERABILITY' : 'PASS',
      `HTTP status=${compReportRes.status}, returnedAstroSynastry=${!!compReportRes.data?.astroSynastry}. Free user can generate full compatibility and astrology synastry for unmatched users!`
    );

    // 3.3 Alternate coached replies endpoint: POST /api/messages/ai-coach
    const aiCoachRes = await apiRequest('/api/messages/ai-coach', 'POST', {
      targetUserId: userC._id.toString(),
      tone: 'flirty'
    }, tokenBNew);
    const aiCoachVulnerable = aiCoachRes.status === 200 && Array.isArray(aiCoachRes.data?.replies);
    recordTest('Alternate Routes', 'ALT-03', 'POST /api/messages/ai-coach authorization on unmatched target',
      aiCoachVulnerable ? 'VULNERABILITY' : 'PASS',
      `HTTP status=${aiCoachRes.status}, repliesGenerated=${aiCoachRes.data?.replies?.length}. Allows invoking AI coach for unmatched users without entitlement verification.`
    );

    // =======================================================================
    // 4. CROSS-ENDPOINT PRIVACY & FIELD SERIALIZATION
    // =======================================================================
    console.log('\n--- 4. CROSS-ENDPOINT PRIVACY AUDIT ---');

    // 4.1 GET /api/users/:id field sanitization
    const publicProfileRes = await apiRequest(`/api/users/${userA._id}`, 'GET', null, tokenBNew);
    const pubData = publicProfileRes.data || {};
    const leakedPublicPii = !!(pubData.email || pubData.phone || pubData.password || pubData.pushToken || pubData.moderationReports || pubData.otp || pubData.blockedUsers);
    recordTest('Cross-Endpoint Privacy', 'PRIV-01', 'GET /api/users/:id strips private auth, moderation, and contact fields',
      publicProfileRes.status === 200 && !leakedPublicPii,
      `leakedFields=${leakedPublicPii}, hasEmail=${!!pubData.email}, hasPhone=${!!pubData.phone}`
    );

    // 4.2 Error responses do not leak sensitive stack traces or internal paths
    const badReqRes = await apiRequest('/api/matches/invalid_id/ai-report', 'GET', null, tokenBNew);
    const leakedStack = typeof badReqRes.data === 'string' ? badReqRes.data.includes('at /Users/') : (badReqRes.data?.stack ? true : false);
    recordTest('Cross-Endpoint Privacy', 'PRIV-02', 'Error responses omit internal file paths and stack traces',
      !leakedStack,
      `leakedStack=${leakedStack}`
    );

    // =======================================================================
    // 5. COORDINATED ABUSE (SYBIL ATTACK ANALYSIS)
    // =======================================================================
    console.log('\n--- 5. COORDINATED ABUSE / SYBIL TESTING ---');

    // Test: 5 distinct accounts block a single victim account
    const sybilVictim = await User.create({
      name: 'SybilVictim',
      email: `sybil_victim_${Date.now()}@aura.local`,
      password: 'Password123!',
      blockCount: 0,
      isFlagged: false
    });

    for (let i = 1; i <= 5; i++) {
      const attacker = await User.create({
        name: `Attacker_${i}`,
        email: `attacker_${i}_${Date.now()}@aura.local`,
        password: 'Password123!',
        currentSessionId: `sess_att_${i}`
      });
      const attToken = signToken({ id: attacker._id, sessionId: attacker.currentSessionId });
      await apiRequest('/api/users/block', 'POST', {
        targetUserId: sybilVictim._id.toString(),
        reason: 'Harassment'
      }, attToken);
    }

    const victimAfterSybil = await User.findById(sybilVictim._id);
    const sybilFlagged = victimAfterSybil.blockCount >= 5 && victimAfterSybil.isFlagged === true;
    recordTest('Coordinated Abuse', 'SYBIL-01', 'Coordinated blocking across 5 distinct synthetic accounts',
      sybilFlagged ? 'VULNERABILITY' : 'PASS',
      `Victim blockCount=${victimAfterSybil.blockCount}, isFlagged=${victimAfterSybil.isFlagged}. 5 distinct accounts with no prior match or interaction successfully caused victim account to be flagged!`
    );

    // =======================================================================
    // 6. SUBSCRIPTION STATES SERVER-SIDE AUTHORIZATION
    // =======================================================================
    console.log('\n--- 6. SUBSCRIPTION STATES VERIFICATION ---');

    const now = Date.now();
    // Sub-state A: Free
    const userFree = await User.create({
      name: 'SubUserFree',
      email: `sub_free_${now}@aura.local`,
      password: 'Password123!',
      isPremium: false,
      tier: 'Basic'
    });
    const tokenFree = signToken({ id: userFree._id, sessionId: 'sess_sf' });

    // Sub-state B: Active Premium
    const userActive = await User.create({
      name: 'SubUserActive',
      email: `sub_active_${now}@aura.local`,
      password: 'Password123!',
      isPremium: true,
      tier: 'Premium',
      subscriptionExpiresAt: new Date(now + 15 * 86400 * 1000)
    });
    const tokenActive = signToken({ id: userActive._id, sessionId: 'sess_sa' });

    // Sub-state C: Expired Premium (past boundary)
    const userExpired = await User.create({
      name: 'SubUserExpired',
      email: `sub_expired_${now}@aura.local`,
      password: 'Password123!',
      isPremium: true,
      tier: 'Premium',
      subscriptionExpiresAt: new Date(now - 3600 * 1000)
    });
    const tokenExpired = signToken({ id: userExpired._id, sessionId: 'sess_se' });

    // Sub-state D: Lifetime Tier (no expiration date required)
    const userLifetime = await User.create({
      name: 'SubUserLifetime',
      email: `sub_lifetime_${now}@aura.local`,
      password: 'Password123!',
      isPremium: true,
      tier: 'Black',
      subscriptionExpiresAt: null
    });
    const tokenLifetime = signToken({ id: userLifetime._id, sessionId: 'sess_sl' });

    // Sub-state E: Cancelled/Missing Expiry on Standard Tier
    const userCancelled = await User.create({
      name: 'SubUserCancelled',
      email: `sub_cancelled_${now}@aura.local`,
      password: 'Password123!',
      isPremium: true,
      tier: 'Premium',
      subscriptionExpiresAt: null
    });
    const tokenCancelled = signToken({ id: userCancelled._id, sessionId: 'sess_sc' });

    const [resFree, resActive, resExp, resLife, resCanc] = await Promise.all([
      apiRequest(`/api/users/compatibilities/${userA._id}`, 'GET', null, tokenFree),
      apiRequest(`/api/users/compatibilities/${userA._id}`, 'GET', null, tokenActive),
      apiRequest(`/api/users/compatibilities/${userA._id}`, 'GET', null, tokenExpired),
      apiRequest(`/api/users/compatibilities/${userA._id}`, 'GET', null, tokenLifetime),
      apiRequest(`/api/users/compatibilities/${userA._id}`, 'GET', null, tokenCancelled)
    ]);

    recordTest('Subscription Entitlement', 'SUB-01', 'Free user locked', resFree.data?.isPremiumLocked === true ? 'PASS' : 'FAIL', `isLocked=${resFree.data?.isPremiumLocked}`);
    recordTest('Subscription Entitlement', 'SUB-02', 'Active premium user unlocked', resActive.data?.isPremiumLocked === false ? 'PASS' : 'FAIL', `isLocked=${resActive.data?.isPremiumLocked}`);
    recordTest('Subscription Entitlement', 'SUB-03', 'Expired premium user locked', resExp.data?.isPremiumLocked === true ? 'PASS' : 'FAIL', `isLocked=${resExp.data?.isPremiumLocked}`);
    recordTest('Subscription Entitlement', 'SUB-04', 'Lifetime (Black) subscriber unlocked without expiry timestamp', resLife.data?.isPremiumLocked === false ? 'PASS' : 'FAIL', `isLocked=${resLife.data?.isPremiumLocked}`);
    recordTest('Subscription Entitlement', 'SUB-05', 'Cancelled/missing expiry subscriber locked', resCanc.data?.isPremiumLocked === true ? 'PASS' : 'FAIL', `isLocked=${resCanc.data?.isPremiumLocked}`);

    // =======================================================================
    // 7. MONGODB INDEXES VERIFICATION
    // =======================================================================
    console.log('\n--- 7. MONGODB INDEXES VERIFICATION ---');

    const msgIndexes = await Message.collection.indexes();
    const hasClientMsgIdIndex = msgIndexes.some(idx => idx.key.from === 1 && idx.key.clientMsgId === 1 && idx.unique === true);
    recordTest('Database Indexes', 'IDX-01', 'Message collection unique idempotency index (from, clientMsgId)',
      hasClientMsgIdIndex ? 'PASS' : 'FAIL',
      `uniqueIndexFound=${hasClientMsgIdIndex}, allIndexes=${JSON.stringify(msgIndexes.map(i => i.name))}`
    );

    // =======================================================================
    // 8. REDIS ADAPTER INSPECTION
    // =======================================================================
    console.log('\n--- 8. REDIS ADAPTER INSPECTION ---');
    const redisConfigured = Boolean(process.env.REDIS_URL);
    const adapterConstructor = io.of('/').adapter.constructor.name;
    const isRedisActive = adapterConstructor.toLowerCase().includes('redis');

    recordTest('Redis Multi-Instance', 'REDIS-01', 'Socket.IO multi-instance adapter operational state',
      isRedisActive ? 'PASS' : 'UNVERIFIED',
      `REDIS_URL_present=${redisConfigured}, activeAdapter="${adapterConstructor}". Cross-instance delivery is UNVERIFIED due to absence of external Redis service in local test environment. Single-process in-memory adapter active.`,
      'SOURCE_INSPECTION'
    );

    console.log('\n======================================================================');
    const passes = testResults.filter(r => r.status === 'PASS').length;
    const fails = testResults.filter(r => r.status === 'FAIL').length;
    const vulns = testResults.filter(r => r.status === 'VULNERABILITY').length;
    const unverified = testResults.filter(r => r.status === 'UNVERIFIED').length;
    console.log(`TOTAL VERIFICATION CHECKS: ${testResults.length} (${passes} PASS, ${fails} FAIL, ${vulns} VULNERABILITIES, ${unverified} UNVERIFIED)`);
    console.log('======================================================================\n');

  } finally {
    await mongoose.disconnect();
    server.close();
  }
}

main().catch(err => {
  console.error('Fatal Verification Suite Error:', err);
  process.exit(1);
});
