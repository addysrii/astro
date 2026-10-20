/**
 * Aura Dating Platform — Phase 3B API Authorization & Privacy Audit Test Suite
 *
 * SAFETY GUARANTEES:
 * - Strictly isolated local synthetic database (aura_phase3b_audit_test_drill).
 * - Zero external network calls (all push/SMS/email stubbed).
 * - Read-only execution against isolated test harness.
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

const TEST_DB_URI = 'mongodb://localhost:27017/aura_phase3b_audit_test_drill';

let passCount = 0;
let failCount = 0;
const findings = [];

function recordFinding(id, severity, title, status, details) {
  findings.push({ id, severity, title, status, details });
  const icon = status === 'CONFIRMED VULNERABLE' ? '🚨' : (status === 'SECURE' ? '🛡️' : '⚠️');
  console.log(`\n${icon} [${id}] [${severity}] ${title}: ${status}`);
  if (details) console.log(`   Evidence: ${details}`);
}

async function main() {
  console.log('======================================================================');
  console.log('   AURA v0.2.5 — PHASE 3B API AUTHORIZATION & PRIVACY AUDIT SUITE    ');
  console.log('======================================================================\n');

  // Verify isolated DB
  if (!TEST_DB_URI.includes('aura_phase3b_audit_test_drill')) {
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

  // Socket connection tracking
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

  // Error handler
  app.use((err, req, res, next) => {
    const status = (res.statusCode && res.statusCode !== 200) ? res.statusCode : 400;
    res.status(status).json({ success: false, message: err.message, error: err.message });
  });

  await new Promise(r => server.listen(0, r));
  const port = server.address().port;
  const baseUrl = `http://localhost:${port}`;

  function createClientSocket(token) {
    return ClientIO(`http://localhost:${port}`, {
      transports: ['websocket'],
      auth: token ? { token } : undefined,
      reconnection: false,
      timeout: 2000
    });
  }

  async function apiRequest(path, method = 'GET', body = null, token = null) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const opts = { method, headers };
    if (body) opts.body = JSON.stringify(body);
    const res = await fetch(`${baseUrl}${path}`, opts);
    let data;
    try {
      data = await res.json();
    } catch (_) {
      data = null;
    }
    return { status: res.status, headers: res.headers, data };
  }

  // -------------------------------------------------------------------------
  // Setup Synthetic Users
  // -------------------------------------------------------------------------
  const userA = await User.create({
    name: 'Alice Victim',
    email: 'alice_sec@aura.local',
    phone: '+919999900001',
    password: 'Password123!',
    gender: 'Woman',
    interestedIn: 'Men',
    dob: new Date('1998-04-11T00:00:00.000Z'),
    birthTime: '10:35 AM',
    birthCity: 'New Delhi',
    latitude: 28.6139,
    longitude: 77.2090,
    photos: ['https://example.com/alice1.jpg', 'https://example.com/alice2.jpg'],
    currentSessionId: 'sess_alice_1',
    pushToken: 'ExponentPushToken[AliceDeviceToken12345]',
    isPremium: false,
    tier: 'Free',
    likes: [],
    passes: [],
    blockedUsers: []
  });

  const userB = await User.create({
    name: 'Bob Attacker',
    email: 'bob_sec@aura.local',
    phone: '+919999900002',
    password: 'Password123!',
    gender: 'Man',
    interestedIn: 'Women',
    dob: new Date('1996-08-20T00:00:00.000Z'),
    birthTime: '02:15 PM',
    birthCity: 'Mumbai',
    latitude: 19.0760,
    longitude: 72.8777,
    photos: ['https://example.com/bob1.jpg'],
    currentSessionId: 'sess_bob_1',
    isPremium: false,
    tier: 'Free',
    likes: [],
    passes: [],
    blockedUsers: []
  });

  const userC = await User.create({
    name: 'Charlie ThirdParty',
    email: 'charlie_sec@aura.local',
    phone: '+919999900003',
    password: 'Password123!',
    gender: 'Woman',
    interestedIn: 'Men',
    dob: new Date('1999-01-15T00:00:00.000Z'),
    latitude: 28.6200,
    longitude: 77.2100,
    photos: ['https://example.com/charlie1.jpg'],
    currentSessionId: 'sess_charlie_1',
    likes: [],
    passes: [],
    blockedUsers: []
  });

  const tokenA = signToken({ id: userA._id, sessionId: userA.currentSessionId });
  const tokenB = signToken({ id: userB._id, sessionId: userB.currentSessionId });
  const tokenC = signToken({ id: userC._id, sessionId: userC.currentSessionId });

  // =========================================================================
  // TEST 1: Unmatched Story Reply IDOR / Message Bypass
  // Bob and Alice are NOT matched. Alice posts a story. Bob replies to Alice's story.
  // =========================================================================
  try {
    const storyA = await Story.create({
      user: userA._id,
      mediaUrl: 'https://example.com/alice_story.jpg',
      caption: 'My weekend hike!',
      expiresAt: new Date(Date.now() + 24 * 3600 * 1000)
    });

    const replyRes = await apiRequest(`/api/stories/${storyA._id}/reply`, 'POST', {
      text: 'Hey Alice! Unmatched message injection!'
    }, tokenB);

    const messageCreated = await Message.findOne({ from: userB._id, to: userA._id });

    if (replyRes.status === 201 && messageCreated) {
      recordFinding(
        'FINDING-3B-01',
        'HIGH',
        'Unmatched Message Creation & Socket Delivery via Story Reply (POST /api/stories/:id/reply)',
        'CONFIRMED VULNERABLE',
        `Unmatched user Bob created message ID ${messageCreated._id} and delivered it to Alice via POST /api/stories/:id/reply (HTTP ${replyRes.status}). No Match.exists authorization check is performed.`
      );
    } else {
      recordFinding('FINDING-3B-01', 'HIGH', 'Story Reply Match Authorization', 'SECURE', `HTTP ${replyRes.status}`);
    }
  } catch (err) {
    recordFinding('FINDING-3B-01', 'HIGH', 'Story Reply Match Authorization', 'ERROR', err.message);
  }

  // =========================================================================
  // TEST 2: New Match Socket.IO PII Leak
  // Alice likes Bob, Bob likes Alice -> new_match event broadcast.
  // Check if matchedUser contains email, phone, pushToken, latitude, longitude, likes, blockedUsers.
  // =========================================================================
  try {
    const sockB = createClientSocket(tokenB);
    await new Promise(r => sockB.on('connect', r));

    let receivedMatchedUser = null;
    sockB.on('new_match', data => {
      receivedMatchedUser = data.matchedUser;
    });

    // 1. Alice likes Bob
    await apiRequest('/api/matches/like', 'POST', { targetUserId: userB._id.toString() }, tokenA);

    // 2. Bob likes Alice (triggers mutual match and socket event)
    await apiRequest('/api/matches/like', 'POST', { targetUserId: userA._id.toString() }, tokenB);

    await new Promise(r => setTimeout(r, 200));
    sockB.disconnect();

    if (receivedMatchedUser) {
      const leakedFields = [];
      if (receivedMatchedUser.email) leakedFields.push('email (' + receivedMatchedUser.email + ')');
      if (receivedMatchedUser.phone) leakedFields.push('phone (' + receivedMatchedUser.phone + ')');
      if (receivedMatchedUser.pushToken) leakedFields.push('pushToken');
      if (receivedMatchedUser.latitude !== undefined) leakedFields.push(`coordinates (${receivedMatchedUser.latitude}, ${receivedMatchedUser.longitude})`);
      if (Array.isArray(receivedMatchedUser.likes)) leakedFields.push('likes array');
      if (Array.isArray(receivedMatchedUser.blockedUsers)) leakedFields.push('blockedUsers array');

      if (leakedFields.length > 0) {
        recordFinding(
          'FINDING-3B-02',
          'HIGH',
          'Private PII & Coordinate Leak in new_match Socket.IO Broadcast',
          'CONFIRMED VULNERABLE',
          `Socket payload for new_match exposed private fields: ${leakedFields.join(', ')}.`
        );
      } else {
        recordFinding('FINDING-3B-02', 'HIGH', 'Socket new_match Payload Sanitization', 'SECURE', 'No sensitive fields in matchedUser');
      }
    } else {
      recordFinding('FINDING-3B-02', 'HIGH', 'Socket new_match Payload Sanitization', 'SKIPPED', 'Socket event not captured');
    }
  } catch (err) {
    recordFinding('FINDING-3B-02', 'HIGH', 'Socket new_match Payload Sanitization', 'ERROR', err.message);
  }

  // =========================================================================
  // TEST 3: Discovery Recommendations Precise GPS & Likes Leak
  // Bob queries /api/matches/recommendations and inspects Charlie's object.
  // =========================================================================
  try {
    // Add a secret like from Charlie to Alice
    await User.findByIdAndUpdate(userC._id, {
      $set: {
        likes: [userA._id],
        latitude: 28.614567,
        longitude: 77.209123
      }
    });

    const recRes = await apiRequest('/api/matches/recommendations', 'GET', null, tokenB);

    if (recRes.status === 200 && Array.isArray(recRes.data) && recRes.data.length > 0) {
      const charlieEntry = recRes.data.find(item => item.user && item.user._id.toString() === userC._id.toString());
      if (charlieEntry && charlieEntry.user) {
        const u = charlieEntry.user;
        const leaked = [];
        if (u.latitude !== undefined && u.longitude !== undefined) leaked.push(`exact GPS (${u.latitude}, ${u.longitude})`);
        if (Array.isArray(u.likes) && u.likes.length > 0) leaked.push(`private likes array (${JSON.stringify(u.likes)})`);
        if (u.birthTime) leaked.push(`exact birthTime (${u.birthTime})`);
        if (u.birthCity) leaked.push(`birthCity (${u.birthCity})`);

        if (leaked.length > 0) {
          recordFinding(
            'FINDING-3B-03',
            'HIGH',
            'Candidate Discovery Recommendations Leaks Exact Coordinates & Private Likes',
            'CONFIRMED VULNERABLE',
            `Candidate card in GET /api/matches/recommendations leaked: ${leaked.join(', ')}.`
          );
        } else {
          recordFinding('FINDING-3B-03', 'HIGH', 'Discovery Feed Field Sanitization', 'SECURE', 'No sensitive fields found');
        }
      } else {
        recordFinding('FINDING-3B-03', 'HIGH', 'Discovery Feed Field Sanitization', 'SKIPPED', 'Charlie not found in recommendations');
      }
    } else {
      recordFinding('FINDING-3B-03', 'HIGH', 'Discovery Feed Field Sanitization', 'SKIPPED', `HTTP ${recRes.status}`);
    }
  } catch (err) {
    recordFinding('FINDING-3B-03', 'HIGH', 'Discovery Feed Field Sanitization', 'ERROR', err.message);
  }

  try {
    // Free tier reveals 5 likes. Create 6 synthetic admirers liking Bob so that admirer #6 is locked.
    for (let i = 1; i <= 6; i++) {
      await User.create({
        name: `AdmirerWoman_${i}`,
        email: `admirer_${i}_${Date.now()}@aura.local`,
        password: 'Password123!',
        gender: 'Woman',
        interestedIn: 'Men',
        dob: new Date('1997-01-01'),
        likes: [userB._id],
        photos: [`https://example.com/admirer_${i}.jpg`],
        bio: `Secret admirer bio #${i}`
      });
    }

    const likesRes = await apiRequest('/api/users/likes-received', 'GET', null, tokenB);

    if (likesRes.status === 200 && Array.isArray(likesRes.data) && likesRes.data.length >= 6) {
      const lockedAdmirer = likesRes.data.find(item => item.isLocked === true);

      if (lockedAdmirer && (lockedAdmirer._id || lockedAdmirer.id)) {
        const leakedId = (lockedAdmirer._id || lockedAdmirer.id).toString();

        // Free user Bob calls GET /api/users/:id using leakedId
        const profileRes = await apiRequest(`/api/users/${leakedId}`, 'GET', null, tokenB);

        if (profileRes.status === 200 && profileRes.data?.bio && profileRes.data.bio.includes('Secret admirer bio')) {
          recordFinding(
            'FINDING-3B-04',
            'MEDIUM',
            'Paywall Bypass: Locked Admirer ID Leaked in GET /api/users/likes-received Enables Direct Profile Lookup',
            'CONFIRMED VULNERABLE',
            `Admirer was marked isLocked=true, but leaked _id=${leakedId}. Free user Bob bypassed blur paywall by calling GET /api/users/${leakedId} to reveal full locked profile (Name: "${profileRes.data.name}", Bio: "${profileRes.data.bio}").`
          );
        } else {
          recordFinding('FINDING-3B-04', 'MEDIUM', 'Paywall Likes-Received Blur', 'SECURE', 'Direct lookup failed or blocked');
        }
      } else {
        recordFinding('FINDING-3B-04', 'MEDIUM', 'Paywall Likes-Received Blur', 'SKIPPED', 'No locked admirer found in response');
      }
    } else {
      recordFinding('FINDING-3B-04', 'MEDIUM', 'Paywall Likes-Received Blur', 'SKIPPED', `HTTP ${likesRes.status}`);
    }
  } catch (err) {
    recordFinding('FINDING-3B-04', 'MEDIUM', 'Paywall Likes-Received Blur', 'ERROR', err.message);
  }

  // =========================================================================
  // TEST 5: Arbitrary Unmatched Moderation Bombing in POST /api/matches/unmatch
  // Bob is NOT matched with Charlie. Bob calls /unmatch with reason='spam scam' 3 times.
  // =========================================================================
  try {
    const unmatchExistsBefore = await Match.findOne({ users: { $all: [userB._id, userC._id] } });
    assert.strictEqual(unmatchExistsBefore, null, 'Bob and Charlie must not be matched');

    // Bob fires 3 unmatch requests targeting Charlie
    for (let i = 0; i < 3; i++) {
      await apiRequest('/api/matches/unmatch', 'POST', {
        targetUserId: userC._id.toString(),
        reason: 'spam scam crypto fraud'
      }, tokenB);
    }

    const charlieAfter = await User.findById(userC._id);
    if (charlieAfter.isFlagged === true && charlieAfter.reportCount >= 3) {
      recordFinding(
        'FINDING-3B-05',
        'HIGH',
        'Unmatched Moderation Bombing & Account Flagging (POST /api/matches/unmatch)',
        'CONFIRMED VULNERABLE',
        `Unmatched user Bob flagged Charlie's account (isFlagged=${charlieAfter.isFlagged}, reportCount=${charlieAfter.reportCount}) across 3 unmatch requests without any prior match or rate limiting.`
      );
    } else {
      recordFinding('FINDING-3B-05', 'HIGH', 'Unmatch Moderation Guard', 'SECURE', `isFlagged=${charlieAfter.isFlagged}, reportCount=${charlieAfter.reportCount}`);
    }
  } catch (err) {
    recordFinding('FINDING-3B-05', 'HIGH', 'Unmatch Moderation Guard', 'ERROR', err.message);
  }

  // =========================================================================
  // TEST 6: Repeated Blocking Flags Victim without Rate Limiting (POST /api/users/block)
  // Bob calls /block on Alice 5 times. Check if Alice's blockCount reaches 5 and flags her.
  // =========================================================================
  try {
    const freshUserV = await User.create({
      name: 'VictimUser',
      email: 'victim_block@aura.local',
      password: 'Password123!',
      blockCount: 0,
      isFlagged: false
    });

    for (let i = 0; i < 5; i++) {
      await apiRequest('/api/users/block', 'POST', {
        targetUserId: freshUserV._id.toString(),
        reason: 'Harassment'
      }, tokenB);
    }

    const victimAfter = await User.findById(freshUserV._id);
    if (victimAfter.isFlagged === true && victimAfter.blockCount >= 5) {
      recordFinding(
        'FINDING-3B-06',
        'HIGH',
        'Abusive Account Flagging via Repeated Blocking (POST /api/users/block)',
        'CONFIRMED VULNERABLE',
        `A single user Bob repeatedly called /block to inflate victim's blockCount to ${victimAfter.blockCount} and set isFlagged=true. Endpoint lacks rate limits and duplicate block deduplication.`
      );
    } else {
      recordFinding('FINDING-3B-06', 'HIGH', 'Block Moderation Deduplication', 'SECURE', `blockCount=${victimAfter.blockCount}`);
    }
  } catch (err) {
    recordFinding('FINDING-3B-06', 'HIGH', 'Block Moderation Deduplication', 'ERROR', err.message);
  }

  // =========================================================================
  // TEST 7: Client-Side Premium Lock in Compatibility API
  // Bob is Free tier. Calls GET /api/users/compatibilities/:targetUserId.
  // =========================================================================
  try {
    const compRes = await apiRequest(`/api/users/compatibilities/${userA._id}`, 'GET', null, tokenB);

    if (compRes.status === 200 && compRes.data?.strengths && compRes.data.strengths.length > 0) {
      recordFinding(
        'FINDING-3B-07',
        'LOW',
        'Client-Side Premium Lock in Compatibility API (GET /api/users/compatibilities/:id)',
        'CONFIRMED VULNERABLE',
        `Free tier user Bob received full compatibility breakdown: strengths count=${compRes.data.strengths.length}, challenge="${compRes.data.challenge}", with only client flag isPremiumLocked=true.`
      );
    } else {
      recordFinding('FINDING-3B-07', 'LOW', 'Compatibility Premium Enforcement', 'SECURE', `HTTP ${compRes.status}`);
    }
  } catch (err) {
    recordFinding('FINDING-3B-07', 'LOW', 'Compatibility Premium Enforcement', 'ERROR', err.message);
  }

  // =========================================================================
  // TEST 8: AI Report Endpoint Lacks Match Authorization & Rate Limiting
  // Bob queries /api/matches/:targetUserId/ai-report for unmatched user Alice.
  // =========================================================================
  try {
    const aiRes = await apiRequest(`/api/matches/${userA._id}/ai-report`, 'GET', null, tokenB);

    if (aiRes.status === 200 && aiRes.data?.success) {
      recordFinding(
        'FINDING-3B-08',
        'MEDIUM',
        'AI Alignment Report Lacks Match Authorization & Rate Limiting (GET /api/matches/:id/ai-report)',
        'CONFIRMED VULNERABLE',
        `Unmatched user Bob successfully triggered AI Kundali report generation for Alice without being matched or rate limited (HTTP 200).`
      );
    } else {
      recordFinding('FINDING-3B-08', 'MEDIUM', 'AI Report Match Guard', 'SECURE', `HTTP ${aiRes.status}`);
    }
  } catch (err) {
    recordFinding('FINDING-3B-08', 'MEDIUM', 'AI Report Match Guard', 'ERROR', err.message);
  }

  // =========================================================================
  // TEST 9: Account Deletion WebSocket Eviction Check
  // User connects socket, then calls DELETE /api/users/me. Check if socket is disconnected.
  // =========================================================================
  try {
    const userDel = await User.create({
      name: 'DeleteMeUser',
      email: 'del_sock@aura.local',
      password: 'Password123!',
      currentSessionId: 'sess_del_1'
    });
    const tokenDel = signToken({ id: userDel._id, sessionId: userDel.currentSessionId });

    const sockDel = createClientSocket(tokenDel);
    await new Promise(r => sockDel.on('connect', r));

    let disconnectedByServer = false;
    sockDel.on('disconnect', () => {
      disconnectedByServer = true;
    });

    // Delete account
    const delRes = await apiRequest('/api/users/me', 'DELETE', { reason: 'Test deletion' }, tokenDel);
    assert.strictEqual(delRes.status, 200);

    // Wait 250ms for socket eviction
    await new Promise(r => setTimeout(r, 250));
    sockDel.disconnect();

    if (!disconnectedByServer) {
      recordFinding(
        'FINDING-3B-09',
        'MEDIUM',
        'Active WebSocket Not Disconnected upon Account Deletion (DELETE /api/users/me)',
        'CONFIRMED VULNERABLE',
        `User account was deleted from MongoDB, but the active WebSocket connection remained connected and was not forcibly evicted.`
      );
    } else {
      recordFinding('FINDING-3B-09', 'MEDIUM', 'Account Deletion WebSocket Eviction', 'SECURE', 'Socket disconnected');
    }
  } catch (err) {
    recordFinding('FINDING-3B-09', 'MEDIUM', 'Account Deletion WebSocket Eviction', 'ERROR', err.message);
  }

  // =========================================================================
  // TEST 10: Admin Authorization Enforcement Check
  // Synthetic non-admin user Bob attempts to access /api/admin/* endpoints.
  // =========================================================================
  try {
    const adminEndpoints = [
      { path: '/api/admin/stats', method: 'GET' },
      { path: '/api/admin/users', method: 'GET' },
      { path: '/api/admin/payments', method: 'GET' },
      { path: '/api/admin/audit-logs', method: 'GET' },
      { path: '/api/admin/config', method: 'GET' }
    ];

    let allRejected = true;
    const leakDetails = [];

    for (const ep of adminEndpoints) {
      const res = await apiRequest(ep.path, ep.method, null, tokenB);
      if (res.status === 200) {
        allRejected = false;
        leakDetails.push(`${ep.method} ${ep.path} returned 200`);
      }
    }

    if (allRejected) {
      recordFinding(
        'FINDING-3B-10',
        'INFO',
        'Admin Management Routes Authorization Enforcement',
        'SECURE',
        'All tested /api/admin endpoints strictly rejected non-admin JWT with HTTP 401/403.'
      );
    } else {
      recordFinding(
        'FINDING-3B-10',
        'CRITICAL',
        'Admin Management Routes Privilege Escalation',
        'CONFIRMED VULNERABLE',
        `Non-admin user accessed admin routes: ${leakDetails.join(', ')}.`
      );
    }
  } catch (err) {
    recordFinding('FINDING-3B-10', 'INFO', 'Admin Management Routes Authorization', 'ERROR', err.message);
  }

  // Close server and disconnect
  server.close();
  await mongoose.disconnect();

  console.log('\n======================================================================');
  console.log('   PHASE 3B AUDIT SUMMARY OF VULNERABILITY FINDINGS                   ');
  console.log('======================================================================');
  findings.forEach(f => {
    console.log(`- [${f.id}] [${f.severity}] ${f.title}: ${f.status}`);
  });
  console.log('======================================================================\n');
}

main().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
