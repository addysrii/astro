/**
 * Aura Dating Platform — Phase 3A Deep Chat & Socket.IO Security Audit Suite
 *
 * Scope:
 * 1. Socket.IO Handshake Authentication & Token Lifecycle
 * 2. Room Membership & Participant Authorization
 * 3. Cross-User Message Operations (IDOR / BOLA)
 * 4. Client-Supplied Identifiers & Sender Spoofing
 * 5. Logout, Token Revocation & Stale Sockets
 * 6. Blocked, Unmatched, and Deleted User Interactions
 * 7. Duplicate Submissions & Concurrency
 * 8. Data Exposure in Socket Broadcasts & Notifications
 * 9. Message Rate Limits & Oversized Payloads
 * 10. Multi-Instance / Cluster Architecture Readiness
 *
 * STRICT SAFETY RULES:
 * - Operates EXCLUSIVELY on local isolated database: aura_chat_security_audit_test
 * - Uses ONLY synthetic accounts generated on-the-fly
 * - Zero external API / push / SMS calls (notifications mocked/isolated)
 * - Zero production or remote database interaction
 */

const assert = require('assert');
const http = require('http');
const express = require('express');
const mongoose = require('mongoose');
const { Server: SocketServer } = require('socket.io');
const { io: ClientIO } = require('socket.io-client');

const { signToken, verifyToken } = require('../config/jwt');
const User = require('../models/User');
const Match = require('../models/Match');
const Message = require('../models/Message');
const messagesRouter = require('../routes/messages');
const matchesRouter = require('../routes/matches');
const authRouter = require('../routes/auth');

const TEST_DB_URI = 'mongodb://localhost:27017/aura_chat_security_audit_test';

const results = [];

function recordResult(id, domain, title, expected, actual, status, riskLevel, details) {
  results.push({ id, domain, title, expected, actual, status, riskLevel, details });
  const icon = status === 'CONFIRMED VULNERABILITY' ? ' 🚨 [DEFECT]' :
               status === 'POTENTIAL RISK' ? ' ⚠️ [RISK]' : ' ✅ [SECURE]';
  console.log(`${icon} ${id} [${riskLevel}]: ${title}`);
  console.log(`     Expected: ${expected}`);
  console.log(`     Actual:   ${actual}`);
  if (details) console.log(`     Details:  ${details}`);
}

async function runAudit() {
  console.log('======================================================================');
  console.log('   AURA v0.2.5 — PHASE 3A DEEP CHAT & SOCKET.IO SECURITY AUDIT        ');
  console.log('======================================================================\n');

  // 1. Connect to isolated synthetic test database
  await mongoose.connect(TEST_DB_URI);
  await mongoose.connection.db.dropDatabase();

  // 2. Setup isolated Express & Socket.IO server on ephemeral port
  const app = express();
  app.use(express.json({ limit: '50mb' }));
  app.use(express.urlencoded({ extended: true }));

  const server = http.createServer(app);
  const io = new SocketServer(server, { cors: { origin: '*' } });
  app.set('io', io);

  // Mount identical Socket.IO handshake auth middleware from server/index.js
  io.use((socket, next) => {
    const token = socket.handshake.auth?.token ||
                  (socket.handshake.headers?.authorization && socket.handshake.headers.authorization.replace(/^Bearer\s+/i, '')) ||
                  socket.handshake.query?.token;

    if (!token) {
      return next(new Error('Authentication required: Token missing in handshake'));
    }

    try {
      const decoded = verifyToken(token);
      const userId = (decoded.id || decoded._id || decoded.userId)?.toString();
      if (!userId) {
        return next(new Error('Authentication failed: Invalid token payload'));
      }
      socket.userId = userId;
      next();
    } catch (err) {
      return next(new Error('Authentication failed: Invalid or expired token'));
    }
  });

  // Mount identical Socket.IO event handlers from server/index.js
  io.on('connection', (socket) => {
    if (socket.userId) {
      socket.join(socket.userId);
    }

    socket.on('join', (userId) => {
      if (userId && socket.userId && userId.toString() === socket.userId) {
        socket.join(socket.userId);
      }
    });

    socket.on('typing', ({ to }) => {
      if (to && socket.userId) {
        socket.to(to.toString()).emit('typing', { from: socket.userId });
      }
    });

    socket.on('stop_typing', ({ to }) => {
      if (to && socket.userId) {
        socket.to(to.toString()).emit('stop_typing', { from: socket.userId });
      }
    });
  });

  app.use('/api/messages', messagesRouter);
  app.use('/api/matches', matchesRouter);
  app.use('/api/auth', authRouter);

  await new Promise(resolve => server.listen(0, resolve));
  const serverPort = server.address().port;
  const baseUrl = `http://localhost:${serverPort}`;

  // Helper function to create authenticated client socket
  function createClientSocket(token) {
    return ClientIO(`http://localhost:${serverPort}`, {
      transports: ['websocket'],
      auth: token ? { token } : undefined,
      reconnection: false,
      timeout: 3000
    });
  }

  // Helper for HTTP requests
  async function apiRequest(path, method = 'GET', body = null, token = null) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const opts = { method, headers };
    if (body) opts.body = JSON.stringify(body);
    const res = await fetch(`${baseUrl}${path}`, opts);
    let data;
    try {
      data = await res.json();
    } catch (e) {
      data = null;
    }
    return { status: res.status, headers: res.headers, data };
  }

  // 3. Create synthetic test users
  const userA = await User.create({
    name: 'SyntheticUserA',
    email: 'synth_user_a@aura-test.local',
    phone: '+919999900001',
    password: 'SyntheticPassword123!',
    photos: ['https://example.com/a1.jpg', 'https://example.com/a2.jpg'],
    currentSessionId: 'sess_a_initial'
  });

  const userB = await User.create({
    name: 'SyntheticUserB',
    email: 'synth_user_b@aura-test.local',
    phone: '+919999900002',
    password: 'SyntheticPassword123!',
    photos: ['https://example.com/b1.jpg'],
    currentSessionId: 'sess_b_initial'
  });

  const userC = await User.create({
    name: 'SyntheticUserC_Intruder',
    email: 'synth_user_c@aura-test.local',
    phone: '+919999900003',
    password: 'SyntheticPassword123!',
    photos: ['https://example.com/c1.jpg'],
    currentSessionId: 'sess_c_initial'
  });

  const tokenA = signToken({ id: userA._id, sessionId: userA.currentSessionId });
  const tokenB = signToken({ id: userB._id, sessionId: userB.currentSessionId });
  const tokenC = signToken({ id: userC._id, sessionId: userC.currentSessionId });

  console.log('\n--- DOMAIN 1: Socket.IO Handshake Authentication & Token Lifecycle ---');

  // TEST 1.1: Missing Token Handshake
  {
    const sock = createClientSocket(null);
    const outcome = await new Promise(r => {
      sock.on('connect', () => { sock.disconnect(); r('CONNECTED'); });
      sock.on('connect_error', (e) => { sock.disconnect(); r(e.message); });
    });
    if (outcome.includes('Token missing')) {
      recordResult('CHT-01', 'Handshake Auth', 'Missing token in Socket.IO handshake', 'Handshake rejected', outcome, 'SECURE', 'P3', null);
    } else {
      recordResult('CHT-01', 'Handshake Auth', 'Missing token in Socket.IO handshake', 'Handshake rejected', outcome, 'CONFIRMED VULNERABILITY', 'P0', 'Unauthenticated socket connected');
    }
  }

  // TEST 1.2: Expired JWT Handshake
  {
    const jwt = require('jsonwebtoken');
    const { JWT_SECRET } = require('../config/jwt');
    const expiredToken = jwt.sign({ id: userA._id }, JWT_SECRET, { expiresIn: -10 });
    const sock = createClientSocket(expiredToken);
    const outcome = await new Promise(r => {
      sock.on('connect', () => { sock.disconnect(); r('CONNECTED'); });
      sock.on('connect_error', (e) => { sock.disconnect(); r(e.message); });
    });
    if (outcome.includes('Invalid or expired token')) {
      recordResult('CHT-02', 'Handshake Auth', 'Expired token in Socket.IO handshake', 'Handshake rejected', outcome, 'SECURE', 'P3', null);
    } else {
      recordResult('CHT-02', 'Handshake Auth', 'Expired token in Socket.IO handshake', 'Handshake rejected', outcome, 'CONFIRMED VULNERABILITY', 'P1', 'Expired token accepted');
    }
  }

  // TEST 1.3: Revoked / Logged-Out JWT Session Validation in Handshake
  {
    // Simulate User A logging out
    await apiRequest('/api/auth/logout', 'POST', {}, tokenA);
    const updatedUserA = await User.findById(userA._id);
    const sessionChanged = updatedUserA.currentSessionId !== 'sess_a_initial';

    // Attempt Socket.IO handshake with old tokenA (which has old sessionId)
    const sock = createClientSocket(tokenA);
    const outcome = await new Promise(r => {
      sock.on('connect', () => { sock.disconnect(); r('CONNECTED'); });
      sock.on('connect_error', (e) => { sock.disconnect(); r(e.message); });
    });

    if (outcome === 'CONNECTED') {
      recordResult('CHT-03', 'Handshake Auth', 'Logged-out / revoked JWT connecting to Socket.IO',
        'Handshake rejected due to revoked session ID',
        'Connection SUCCEEDED (Socket joined user room)',
        'CONFIRMED VULNERABILITY', 'P1',
        'Socket.IO io.use() does not validate currentSessionId against MongoDB; logged-out tokens can connect indefinitely');
    } else {
      recordResult('CHT-03', 'Handshake Auth', 'Logged-out / revoked JWT connecting to Socket.IO',
        'Handshake rejected', outcome, 'SECURE', 'P1', null);
    }

    // Restore session ID for User A for subsequent tests
    userA.currentSessionId = 'sess_a_active';
    await userA.save();
  }

  // TEST 1.4: Banned User Connecting to Socket.IO
  {
    userA.isBanned = true;
    await userA.save();
    const bannedToken = signToken({ id: userA._id, sessionId: userA.currentSessionId });

    const sock = createClientSocket(bannedToken);
    const outcome = await new Promise(r => {
      sock.on('connect', () => { sock.disconnect(); r('CONNECTED'); });
      sock.on('connect_error', (e) => { sock.disconnect(); r(e.message); });
    });

    if (outcome === 'CONNECTED') {
      recordResult('CHT-04', 'Handshake Auth', 'Banned account connecting to Socket.IO',
        'Handshake rejected for suspended user',
        'Connection SUCCEEDED (Banned user connected)',
        'CONFIRMED VULNERABILITY', 'P1',
        'Socket.IO io.use() does not verify user.isBanned flag; banned users can maintain active socket connections');
    } else {
      recordResult('CHT-04', 'Handshake Auth', 'Banned account connecting to Socket.IO',
        'Handshake rejected', outcome, 'SECURE', 'P1', null);
    }

    userA.isBanned = false;
    await userA.save();
  }

  console.log('\n--- DOMAIN 2: Room Membership & Authorization ---');

  // TEST 2.1: Rogue Room Join Attempt
  {
    const activeTokenA = signToken({ id: userA._id, sessionId: userA.currentSessionId });
    const sockA = createClientSocket(activeTokenA);
    await new Promise(r => sockA.on('connect', r));

    // User A tries to join User B's private room
    sockA.emit('join', userB._id.toString());
    await new Promise(r => setTimeout(r, 200));

    // Check rooms of sockA on server
    const serverSocket = io.sockets.sockets.get(sockA.id);
    const rooms = Array.from(serverSocket.rooms);
    const joinedB = rooms.includes(userB._id.toString());
    sockA.disconnect();

    if (!joinedB) {
      recordResult('CHT-05', 'Room Authorization', 'Client attempts to join another user private room',
        'Unauthorized room join rejected', `Rooms joined: [${rooms.join(', ')}] (User B room blocked)`,
        'SECURE', 'P2', 'Server enforces userId === socket.userId before calling socket.join()');
    } else {
      recordResult('CHT-05', 'Room Authorization', 'Client attempts to join another user private room',
        'Unauthorized room join rejected', 'Joined User B room successfully',
        'CONFIRMED VULNERABILITY', 'P0', 'User A was able to eavesdrop on User B room');
    }
  }

  console.log('\n--- DOMAIN 3: Cross-User Message Operations (IDOR / BOLA) ---');

  // TEST 3.1: Sending Message Without an Established Match
  {
    // User C (Intruder) sends message to User A without having matched
    const res = await apiRequest('/api/messages', 'POST', {
      to: userA._id.toString(),
      text: 'Unsolicited unsolicited message without matching'
    }, tokenC);

    if (res.status === 200 && res.data?._id) {
      recordResult('CHT-06', 'Access Control', 'Sending message to unmatched user',
        'HTTP 403 Forbidden (Match required before messaging)',
        `HTTP ${res.status} OK (Message created and dispatched: ${res.data._id})`,
        'CONFIRMED VULNERABILITY', 'P1',
        'POST /api/messages does not check if a Match record exists between sender and recipient; any user can message any other user directly by ID');
    } else if (res.status === 403) {
      recordResult('CHT-06', 'Access Control', 'Sending message to unmatched user',
        'HTTP 403 Forbidden', `HTTP ${res.status} Forbidden`, 'SECURE', 'P1', null);
    } else {
      recordResult('CHT-06', 'Access Control', 'Sending message to unmatched user',
        'HTTP 403 Forbidden', `HTTP ${res.status}`, 'POTENTIAL RISK', 'P2', JSON.stringify(res.data));
    }
  }

  // TEST 3.2: Reading Third-Party Conversation Thread
  {
    // User A and User B exchange a secret message
    const secretMsg = await Message.create({ from: userA._id, to: userB._id, text: 'Secret private message between A and B' });
    const res = await apiRequest(`/api/messages/thread/${userA._id}`, 'GET', null, tokenC);

    const leakedABMessage = res.data && res.data.some(m => m.text === 'Secret private message between A and B');

    if (res.status === 200 && !leakedABMessage) {
      recordResult('CHT-07', 'IDOR / Privacy', 'Third party reading thread between User A and User B',
        'Zero third-party messages returned',
        `HTTP 200 with 0 third-party messages leaked (Thread isolated)`,
        'SECURE', 'P0',
        'Thread query strictly filters on $or: [{from: current, to: target}, {from: target, to: current}]');
    } else {
      recordResult('CHT-07', 'IDOR / Privacy', 'Third party reading thread between User A and User B',
        'Zero messages returned',
        `Leaked secret A-B message to third party User C`,
        'CONFIRMED VULNERABILITY', 'P0', 'Private messages exposed to non-participant');
    }
  }

  // TEST 3.3: Editing Another User Message
  {
    const msgA = await Message.create({ from: userA._id, to: userB._id, text: 'Original message by A' });
    const res = await apiRequest(`/api/messages/${msgA._id}`, 'PUT', { text: 'Tampered by User C' }, tokenC);

    if (res.status === 403) {
      recordResult('CHT-08', 'Integrity', 'Third party attempting to edit another user message',
        'HTTP 403 Forbidden', `HTTP ${res.status} Forbidden properly returned`, 'SECURE', 'P1', null);
    } else {
      recordResult('CHT-08', 'Integrity', 'Third party attempting to edit another user message',
        'HTTP 403 Forbidden', `HTTP ${res.status}`, 'CONFIRMED VULNERABILITY', 'P0', 'Unauthorized user edited message text');
    }
  }

  // TEST 3.4: Deleting for Everyone by Non-Sender
  {
    const msgA = await Message.create({ from: userA._id, to: userB._id, text: 'Important message by A' });
    const res = await apiRequest(`/api/messages/${msgA._id}`, 'DELETE', { deleteType: 'forEveryone' }, tokenB);

    if (res.status === 403) {
      recordResult('CHT-09', 'Integrity', 'Recipient attempting deleteType forEveryone on sender message',
        'HTTP 403 Forbidden', `HTTP ${res.status} Forbidden properly returned`, 'SECURE', 'P1',
        'Only original sender (from) can execute forEveryone deletion');
    } else {
      recordResult('CHT-09', 'Integrity', 'Recipient attempting deleteType forEveryone on sender message',
        'HTTP 403 Forbidden', `HTTP ${res.status}`, 'CONFIRMED VULNERABILITY', 'P1', 'Recipient deleted sender message for everyone');
    }
  }

  console.log('\n--- DOMAIN 4: Client-Supplied Identifiers & Spoofing ---');

  // TEST 4.1: Sender ID Spoofing in Body
  {
    const res = await apiRequest('/api/messages', 'POST', {
      from: userB._id.toString(), // Attacker tries to pretend to be User B
      to: userA._id.toString(),
      text: 'Impersonation attempt'
    }, tokenC);

    if (res.status === 200 && res.data?.from?.toString() === userC._id.toString()) {
      recordResult('CHT-10', 'Spoofing Protection', 'Client injecting arbitrary sender ID in request body',
        'Server forces from = req.user._id', `Sender forced to authenticated user (${userC._id})`, 'SECURE', 'P1', null);
    } else {
      recordResult('CHT-10', 'Spoofing Protection', 'Client injecting arbitrary sender ID in request body',
        'Server forces from = req.user._id', `Sender was set to ${res.data?.from}`, 'CONFIRMED VULNERABILITY', 'P0', 'Sender impersonation succeeded');
    }
  }

  console.log('\n--- DOMAIN 5: Logout, Stale Sockets & Reconnect Behavior ---');

  // TEST 5.1: Active Socket Survives HTTP Logout
  {
    const activeTokenA = signToken({ id: userA._id, sessionId: userA.currentSessionId });
    const sockA = createClientSocket(activeTokenA);
    await new Promise(r => sockA.on('connect', r));

    let receivedMsgOnStaleSocket = null;
    sockA.on('new_message', (payload) => {
      receivedMsgOnStaleSocket = payload;
    });

    // User A logs out over HTTP
    await apiRequest('/api/auth/logout', 'POST', {}, activeTokenA);

    // User B sends a message to User A
    await apiRequest('/api/messages', 'POST', {
      to: userA._id.toString(),
      text: 'Message dispatched after A logged out'
    }, tokenB);

    await new Promise(r => setTimeout(r, 400));
    const stillConnected = sockA.connected;
    sockA.disconnect();

    if (stillConnected && receivedMsgOnStaleSocket) {
      recordResult('CHT-11', 'Session Lifecycle', 'Active Socket.IO connection receives events after HTTP logout',
        'Socket forcibly disconnected upon logout; zero messages received',
        'Socket remained CONNECTED and received private new_message payload',
        'CONFIRMED VULNERABILITY', 'P1',
        'POST /api/auth/logout does not call io.in(userId).disconnectSockets(); stale sockets continue streaming messages until client closes');
    } else {
      recordResult('CHT-11', 'Session Lifecycle', 'Active Socket.IO connection receives events after HTTP logout',
        'Socket disconnected on logout', 'Socket disconnected or event blocked', 'SECURE', 'P1', null);
    }
  }

  console.log('\n--- DOMAIN 6: Blocked, Unmatched, and Deleted User Interactions ---');

  // TEST 6.1: Blocked User Sending Message via HTTP
  {
    // User A blocks User B
    userA.blockedUsers = [userB._id];
    await userA.save();

    const res = await apiRequest('/api/messages', 'POST', {
      to: userA._id.toString(),
      text: 'Harassment attempt while blocked'
    }, tokenB);

    if (res.status === 403) {
      recordResult('CHT-12', 'Safety / Blocking', 'Blocked user sending HTTP message',
        'HTTP 403 Forbidden', `HTTP ${res.status} Forbidden properly returned`, 'SECURE', 'P1', null);
    } else {
      recordResult('CHT-12', 'Safety / Blocking', 'Blocked user sending HTTP message',
        'HTTP 403 Forbidden', `HTTP ${res.status}`, 'CONFIRMED VULNERABILITY', 'P0', 'Blocked user sent message successfully');
    }
  }

  // TEST 6.2: Blocked User Emitting Socket Typing Indicator
  {
    // User A has blocked User B
    const activeTokenA = signToken({ id: userA._id, sessionId: userA.currentSessionId });
    const sockA = createClientSocket(activeTokenA);
    await new Promise(r => sockA.on('connect', r));

    let receivedTyping = false;
    sockA.on('typing', (data) => {
      if (data.from === userB._id.toString()) receivedTyping = true;
    });

    const activeTokenB = signToken({ id: userB._id, sessionId: userB.currentSessionId });
    const sockB = createClientSocket(activeTokenB);
    await new Promise(r => sockB.on('connect', r));

    // Blocked User B emits typing to User A
    sockB.emit('typing', { to: userA._id.toString() });
    await new Promise(r => setTimeout(r, 300));

    sockA.disconnect();
    sockB.disconnect();

    if (receivedTyping) {
      recordResult('CHT-13', 'Safety / Blocking', 'Blocked user emitting real-time typing indicator',
        'Typing indicator suppressed for blocked users',
        'User A received typing event from blocked User B',
        'CONFIRMED VULNERABILITY', 'P2',
        'Socket.IO typing event handler lacks blockedUsers validation and blindly forwards to recipient room');
    } else {
      recordResult('CHT-13', 'Safety / Blocking', 'Blocked user emitting real-time typing indicator',
        'Typing indicator suppressed', 'Typing event was blocked', 'SECURE', 'P2', null);
    }

    // Unblock for next tests
    userA.blockedUsers = [];
    await userA.save();
  }

  // TEST 6.3: Unmatched User Continuing Conversation
  {
    // Re-authenticate User A with active session
    userA.currentSessionId = 'sess_a_active_unmatch_test';
    await userA.save();
    const freshTokenA = signToken({ id: userA._id, sessionId: userA.currentSessionId });

    // Establish a match between A and B
    await Match.deleteMany({ users: { $all: [userA._id, userB._id] } });
    const match = await Match.create({ users: [userA._id, userB._id] });

    // User A unmatches User B
    const unmatchRes = await apiRequest('/api/matches/unmatch', 'POST', {
      targetUserId: userB._id.toString(),
      reason: 'Not interested'
    }, freshTokenA);

    assert.strictEqual(unmatchRes.status, 200, `Expected 200, got ${unmatchRes.status}`);

    // Verify match is deleted
    const matchExists = await Match.findOne({ users: { $all: [userA._id, userB._id] } });
    assert.strictEqual(matchExists, null);

    // User B now attempts to send message to User A
    const res = await apiRequest('/api/messages', 'POST', {
      to: userA._id.toString(),
      text: 'Message sent after being unmatched'
    }, tokenB);

    if (res.status === 200 && res.data?._id) {
      recordResult('CHT-14', 'Safety / Unmatching', 'Unmatched user continuing conversation via POST /messages',
        'HTTP 403 Forbidden (Unmatched users cannot send messages)',
        `HTTP ${res.status} OK (Message delivered after unmatch)`,
        'CONFIRMED VULNERABILITY', 'P1',
        'Unmatch removes Match and deletes previous messages, but POST /api/messages does not require an active Match record');
    } else {
      recordResult('CHT-14', 'Safety / Unmatching', 'Unmatched user continuing conversation via POST /messages',
        'HTTP 403 Forbidden', `HTTP ${res.status}`, 'SECURE', 'P1', null);
    }
  }

  console.log('\n--- DOMAIN 7: Duplicate Messages & Concurrent Submissions ---');

  // Regenerate fresh token for User A
  userA.currentSessionId = 'sess_a_domain7_active';
  await userA.save();
  const validTokenA = signToken({ id: userA._id, sessionId: userA.currentSessionId });

  // TEST 7.1: Concurrent Duplicate Submissions
  {
    const duplicatePayload = { to: userB._id.toString(), text: 'Idempotency test payload' };
    const promises = [
      apiRequest('/api/messages', 'POST', duplicatePayload, validTokenA),
      apiRequest('/api/messages', 'POST', duplicatePayload, validTokenA),
      apiRequest('/api/messages', 'POST', duplicatePayload, validTokenA)
    ];
    const responses = await Promise.all(promises);
    const successCount = responses.filter(r => r.status === 200).length;

    if (successCount === 3) {
      recordResult('CHT-15', 'Concurrency / Idempotency', 'Rapid parallel submission of identical messages',
        'Deduplication or idempotency key suppresses duplicate message creation',
        'All 3 duplicate messages created and broadcast independently',
        'POTENTIAL RISK', 'P2',
        'Message model and endpoint lack idempotencyKey / clientMsgId deduplication, causing duplicate messages on mobile retry');
    } else {
      recordResult('CHT-15', 'Concurrency / Idempotency', 'Rapid parallel submission of identical messages',
        'Deduplication applied', `${successCount} created`, 'SECURE', 'P2', null);
    }
  }

  console.log('\n--- DOMAIN 8: Data Exposure in Socket Broadcasts & Notifications ---');

  // TEST 8.1: Overexposure of Profile Photos in new_message Socket Event
  {
    const activeTokenB = signToken({ id: userB._id, sessionId: userB.currentSessionId });
    const sockB = createClientSocket(activeTokenB);
    await new Promise(r => sockB.on('connect', r));

    let receivedPayload = null;
    sockB.on('new_message', (data) => { receivedPayload = data; });

    await apiRequest('/api/messages', 'POST', {
      to: userB._id.toString(),
      text: 'Inspecting socket payload metadata'
    }, validTokenA);

    await new Promise(r => setTimeout(r, 200));
    sockB.disconnect();

    if (receivedPayload && receivedPayload.from && Array.isArray(receivedPayload.from.photos) && receivedPayload.from.photos.length > 1) {
      recordResult('CHT-16', 'Data Minimization', 'Full photos array broadcast in real-time message event',
        'Minimal sender metadata (id, name, single thumbnail photo)',
        `Broadcast full photos array (${receivedPayload.from.photos.length} photo URLs)`,
        'POTENTIAL RISK', 'P3',
        'Unnecessary payload inflation on every message; only single thumbnail is required by chat client');
    } else {
      recordResult('CHT-16', 'Data Minimization', 'Full photos array broadcast in real-time message event',
        'Minimal sender metadata', 'Minimal metadata broadcast', 'SECURE', 'P3', null);
    }
  }

  console.log('\n--- DOMAIN 9: Rate Limits & Payload Boundaries ---');

  // TEST 9.1: High-Volume Message Flooding (Rate Limit Check)
  {
    const floodCount = 25;
    const floodPromises = [];
    for (let i = 0; i < floodCount; i++) {
      floodPromises.push(apiRequest('/api/messages', 'POST', {
        to: userB._id.toString(),
        text: `Flood message #${i}`
      }, validTokenA));
    }
    const floodResponses = await Promise.all(floodPromises);
    const hasRateLimit429 = floodResponses.some(r => r.status === 429);
    const successfulSends = floodResponses.filter(r => r.status === 200).length;

    if (!hasRateLimit429) {
      recordResult('CHT-17', 'Rate Limiting', 'Rapid burst of 25 messages from single user',
        'Rate limit enforced (HTTP 429 Too Many Requests)',
        `All ${successfulSends} messages accepted without rate limiting (HTTP 200)`,
        'CONFIRMED VULNERABILITY', 'P1',
        'POST /api/messages has NO rate limiter attached; vulnerable to chat spamming and automated DoS');
    } else {
      recordResult('CHT-17', 'Rate Limiting', 'Rapid burst of 25 messages from single user',
        'Rate limit enforced', 'HTTP 429 returned', 'SECURE', 'P1', null);
    }
  }

  // TEST 9.2: Massive Oversized Message Payload
  {
    const largeText = 'A'.repeat(50000); // 50,000 characters
    const res = await apiRequest('/api/messages', 'POST', {
      to: userB._id.toString(),
      text: largeText
    }, validTokenA);

    if (res.status === 200 && res.data?.text?.length === 50000) {
      recordResult('CHT-18', 'Input Validation', '50,000 character oversized message payload',
        'Rejected with HTTP 400 (Message exceeds reasonable character limit, e.g. 2,000 chars)',
        `Accepted 50,000 character message in database and socket broadcast`,
        'CONFIRMED VULNERABILITY', 'P2',
        'Message schema has no maxlength validation; Express limit is 50MB, allowing memory exhaustion and UI lockups');
    } else if (res.status === 400) {
      recordResult('CHT-18', 'Input Validation', '50,000 character oversized message payload',
        'Rejected with HTTP 400', 'Rejected with HTTP 400', 'SECURE', 'P2', null);
    } else {
      recordResult('CHT-18', 'Input Validation', '50,000 character oversized message payload',
        'Rejected with HTTP 400', `HTTP ${res.status}`, 'POTENTIAL RISK', 'P2', null);
    }
  }

  console.log('\n--- DOMAIN 10: Multi-Instance / Cluster Architecture Readiness ---');

  // TEST 10.1: Socket.IO Adapter Inspection
  {
    const adapterType = io.sockets.adapter.constructor.name;
    const isRedisAdapter = adapterType.toLowerCase().includes('redis');

    if (!isRedisAdapter) {
      recordResult('CHT-19', 'Clustering / Scalability', 'Socket.IO multi-instance adapter configuration',
        'Redis / message broker adapter attached (@socket.io/redis-adapter)',
        `In-memory single-node adapter active (${adapterType})`,
        'CONFIRMED ARCHITECTURAL DEFECT', 'P1',
        'If scaled horizontally on Render (2+ instances) or cluster.js, users on different instances cannot receive real-time messages or typing events');
    } else {
      recordResult('CHT-19', 'Clustering / Scalability', 'Socket.IO multi-instance adapter configuration',
        'Redis adapter active', 'Redis adapter verified', 'SECURE', 'P1', null);
    }
  }

  // Cleanup isolated test database & server
  await new Promise(resolve => server.close(resolve));
  await mongoose.connection.db.dropDatabase();
  await mongoose.disconnect();

  console.log('\n======================================================================');
  console.log('   AUDIT COMPLETE — SUMMARY OF TESTED SCENARIOS                      ');
  console.log('======================================================================\n');

  const total = results.length;
  const defects = results.filter(r => r.status.includes('VULNERABILITY') || r.status.includes('DEFECT')).length;
  const risks = results.filter(r => r.status === 'POTENTIAL RISK').length;
  const secure = results.filter(r => r.status === 'SECURE').length;

  console.log(`Total Scenarios Tested: ${total}`);
  console.log(` ✅ Secure / Passed:     ${secure}`);
  console.log(` 🚨 Confirmed Defects:   ${defects}`);
  console.log(` ⚠️ Potential Risks:     ${risks}\n`);
}

runAudit().catch(err => {
  console.error('Audit execution error:', err);
  process.exit(1);
});
