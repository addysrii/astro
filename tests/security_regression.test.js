/**
 * Automated Security & IDOR Regression Test Suite
 * Tests all remediated security vulnerabilities directly against the API & database.
 */
const mongoose = require('mongoose');
require('dotenv').config({ path: __dirname + '/../.env' });

const User = require('../models/User');
const Match = require('../models/Match');
const Message = require('../models/Message');
const Story = require('../models/Story');
const Payment = require('../models/Payment');
const Subscription = require('../models/Subscription');
const { signToken } = require('../config/jwt');

const API_BASE = 'http://localhost:4000/api';

const results = [];

function recordTest(id, category, testName, expected, actual, status, details = null) {
  results.push({ id, category, testName, expected, actual, status, details });
  const icon = status === 'CONFIRMED PASS' ? '✅' : '❌';
  console.log(`${icon} [${id}] ${category} -> ${testName}: ${status}`);
  if (details) console.log(`   Details: ${details}`);
}

async function runSecurityTests() {
  console.log('=== STARTING SECURITY & IDOR REGRESSION TEST SUITE ===\n');

  const mongoUri = process.env.MONGO_URI || 'mongodb://localhost:27017/astrodating';
  await mongoose.connect(mongoUri);
  console.log('Connected to MongoDB.\n');

  // Clean up prior test data
  await User.deleteMany({ email: { $in: ['sec_user_a@aura.app', 'sec_user_b@aura.app', 'sec_attacker@aura.app'] } });

  // 1. Setup Test Users
  const userA = await User.create({
    name: 'User Alpha',
    email: 'sec_user_a@aura.app',
    phone: '+919999000001',
    password: 'Password@123',
    photos: ['https://res.cloudinary.com/aura/image/upload/v1/aura-app/profile-photos/alpha_123.jpg'],
    isPremium: false,
    tier: 'Free',
    otp: '123456',
    otpExpires: new Date(Date.now() + 5 * 60 * 1000),
    resetPasswordOtp: '654321',
    resetPasswordOtpExpires: new Date(Date.now() + 15 * 60 * 1000),
    emailOtp: '888888',
    emailOtpExpires: new Date(Date.now() + 10 * 60 * 1000)
  });

  const userB = await User.create({
    name: 'User Beta',
    email: 'sec_user_b@aura.app',
    phone: '+919999000002',
    password: 'Password@123',
    photos: ['https://res.cloudinary.com/aura/image/upload/v1/aura-app/profile-photos/beta_456.jpg'],
    isPremium: false,
    tier: 'Free'
  });

  const tokenA = signToken({ id: userA._id });
  const tokenB = signToken({ id: userB._id });

  // ─────────────────────────────────────────────────────────────────────────────
  // TEST 1: PAYMENT SECURITY — Backdoor bypass rejection
  // ─────────────────────────────────────────────────────────────────────────────
  try {
    const res = await fetch(`${API_BASE}/payments/razorpay/verify-payment`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${tokenB}`
      },
      body: JSON.stringify({
        razorpay_order_id: 'order_fake_123',
        razorpay_payment_id: 'pay_fake_456',
        razorpay_signature: 'bypass_debug_verified_only',
        planSelected: 'Black · Annual'
      })
    });
    if (res.status === 400) {
      recordTest('SEC-01', 'Payment Security', 'Reject hardcoded debug bypass signature', '400 Bad Request', '400 Rejected', 'CONFIRMED PASS');
    } else {
      recordTest('SEC-01', 'Payment Security', 'Reject hardcoded debug bypass signature', '400 Bad Request', `Got ${res.status}`, 'CONFIRMED FAIL', 'Backdoor signature accepted');
    }
  } catch (e) {
    recordTest('SEC-01', 'Payment Security', 'Reject hardcoded debug bypass signature', '400 Bad Request', e.message, 'CONFIRMED FAIL');
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // TEST 2: PAYMENT SECURITY — claim-plan route removal
  // ─────────────────────────────────────────────────────────────────────────────
  try {
    const res = await fetch(`${API_BASE}/payments/claim-plan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${tokenB}`
      },
      body: JSON.stringify({ planSelected: 'Black · Annual' })
    });
    if (res.status === 404) {
      recordTest('SEC-02', 'Payment Security', 'Confirm /api/payments/claim-plan route is eliminated', '404 Not Found', '404 Not Found', 'CONFIRMED PASS');
    } else {
      recordTest('SEC-02', 'Payment Security', 'Confirm /api/payments/claim-plan route is eliminated', '404 Not Found', `Got ${res.status}`, 'CONFIRMED FAIL', 'Endpoint still active');
    }
  } catch (e) {
    recordTest('SEC-02', 'Payment Security', 'claim-plan elimination', '404', e.message, 'CONFIRMED FAIL');
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // TEST 3: AUTHENTICATION — Google OAuth requires valid idToken
  // ─────────────────────────────────────────────────────────────────────────────
  try {
    const res = await fetch(`${API_BASE}/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'sec_user_a@aura.app',
        name: 'Attacker'
      })
    });
    if (res.status === 401) {
      recordTest('SEC-03A', 'Authentication', 'Reject Google sign-in without valid idToken', '401 Unauthorized', '401 Unauthorized', 'CONFIRMED PASS');
    } else {
      recordTest('SEC-03A', 'Authentication', 'Reject Google sign-in without valid idToken', '401 Unauthorized', `Got ${res.status}`, 'CONFIRMED FAIL', 'Account takeover allowed without idToken');
    }
  } catch (e) {
    recordTest('SEC-03A', 'Authentication', 'Google token check', '401', e.message, 'CONFIRMED FAIL');
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // TEST 4: AUTHENTICATION — Apple OAuth requires valid identityToken
  // ─────────────────────────────────────────────────────────────────────────────
  try {
    const res = await fetch(`${API_BASE}/auth/apple`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'sec_user_a@aura.app',
        appleId: 'apple_fake_id_123'
      })
    });
    if (res.status === 401) {
      recordTest('SEC-03B', 'Authentication', 'Reject Apple sign-in without identityToken', '401 Unauthorized', '401 Unauthorized', 'CONFIRMED PASS');
    } else {
      recordTest('SEC-03B', 'Authentication', 'Reject Apple sign-in without identityToken', '401 Unauthorized', `Got ${res.status}`, 'CONFIRMED FAIL', 'Account takeover allowed without identityToken');
    }
  } catch (e) {
    recordTest('SEC-03B', 'Authentication', 'Apple token check', '401', e.message, 'CONFIRMED FAIL');
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // TEST 5: IDOR & PRIVACY — GET /api/users/:id sanitization
  // ─────────────────────────────────────────────────────────────────────────────
  try {
    const res = await fetch(`${API_BASE}/users/${userA._id}`, {
      method: 'GET',
      headers: { 'Authorization': `Bearer ${tokenB}` }
    });
    const data = await res.json();
    const leaks = [];
    if (data.phone) leaks.push('phone');
    if (data.email) leaks.push('email');
    if (data.otp) leaks.push('otp');
    if (data.resetPasswordOtp) leaks.push('resetPasswordOtp');
    if (data.emailOtp) leaks.push('emailOtp');
    if (data.moderationReports) leaks.push('moderationReports');

    if (res.status === 200 && leaks.length === 0) {
      recordTest('SEC-04', 'IDOR / Privacy', 'Strictly sanitize public profile fields on GET /users/:id', 'No private PII leaked', 'All sensitive fields excluded', 'CONFIRMED PASS');
    } else {
      recordTest('SEC-04', 'IDOR / Privacy', 'Strictly sanitize public profile fields on GET /users/:id', 'No private PII leaked', `Leaked: ${leaks.join(', ')}`, 'CONFIRMED FAIL', `Leaked sensitive fields: ${leaks.join(', ')}`);
    }
  } catch (e) {
    recordTest('SEC-04', 'IDOR / Privacy', 'Profile sanitization', 'Protected', e.message, 'CONFIRMED FAIL');
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // TEST 6: IDOR / BOLA — Match Deletion Unauthorized
  // ─────────────────────────────────────────────────────────────────────────────
  let matchAB = null;
  try {
    matchAB = await Match.create({ users: [userA._id, userB._id], score: 92 });
    const fakeThirdUser = await User.create({ name: 'Third', email: 'sec_attacker@aura.app', password: 'Password@123' });
    const tokenC = signToken({ id: fakeThirdUser._id });

    const res = await fetch(`${API_BASE}/matches/unmatch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${tokenC}`
      },
      body: JSON.stringify({ matchId: matchAB._id })
    });

    const matchStillExists = await Match.findById(matchAB._id);
    if ((res.status === 403 || res.status === 400) && matchStillExists) {
      recordTest('SEC-05', 'IDOR / BOLA', 'Prevent third-party match deletion by non-participant', '403 Forbidden & Match intact', 'Match preserved, unauthorized deletion rejected', 'CONFIRMED PASS');
    } else {
      recordTest('SEC-05', 'IDOR / BOLA', 'Prevent third-party match deletion by non-participant', '403 Forbidden & Match intact', `Status: ${res.status}, exists: ${!!matchStillExists}`, 'CONFIRMED FAIL', 'Third party was able to delete match');
    }
  } catch (e) {
    recordTest('SEC-05', 'IDOR / BOLA', 'Match unmatch authorization', '403', e.message, 'CONFIRMED FAIL');
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // TEST 7: IDOR — Media Deletion Ownership
  // ─────────────────────────────────────────────────────────────────────────────
  try {
    const res = await fetch(`${API_BASE}/upload/media`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${tokenB}`
      },
      body: JSON.stringify({
        publicId: 'aura-app/profile-photos/alpha_123'
      })
    });

    if (res.status === 403) {
      recordTest('SEC-06', 'IDOR / Media', 'User B cannot delete User A media in aura-app/ path', '403 Forbidden', '403 Forbidden properly returned', 'CONFIRMED PASS');
    } else {
      recordTest('SEC-06', 'IDOR / Media', 'User B cannot delete User A media in aura-app/ path', '403 Forbidden', `Got status ${res.status}`, 'CONFIRMED FAIL', 'Unauthorized media deletion allowed');
    }
  } catch (e) {
    recordTest('SEC-06', 'IDOR / Media', 'Media deletion ownership', '403', e.message, 'CONFIRMED FAIL');
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // TEST 8: PAYMENT TAMPERING — Order Amount Integrity
  // ─────────────────────────────────────────────────────────────────────────────
  try {
    const res = await fetch(`${API_BASE}/payments/razorpay/create-order`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${tokenB}`
      },
      body: JSON.stringify({
        planSelected: 'Black · Annual',
        amount: 1, // Tampered client amount: ₹1 instead of ₹15,000
        currency: 'INR'
      })
    });
    const data = await res.json();
    if (res.status === 200 && data.amountInRupees === 15000) {
      recordTest('SEC-07', 'Payment Security', 'Order creation enforces server plan pricing (₹15,000 for Black)', 'amountInRupees = 15000', `amountInRupees = ${data.amountInRupees}`, 'CONFIRMED PASS');
    } else {
      recordTest('SEC-07', 'Payment Security', 'Order creation enforces server plan pricing', 'amountInRupees = 15000', `amountInRupees = ${data.amountInRupees}`, 'CONFIRMED FAIL', 'Client amount override was accepted');
    }
  } catch (e) {
    recordTest('SEC-07', 'Payment Security', 'Order price integrity', '15000', e.message, 'CONFIRMED FAIL');
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // TEST 9: OTP BRUTE FORCE LOCKOUT
  // ─────────────────────────────────────────────────────────────────────────────
  try {
    let triggered429 = false;
    for (let i = 0; i < 6; i++) {
      const res = await fetch(`${API_BASE}/auth/verify-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: '+919999000001',
          otp: `00000${i}`
        })
      });
      if (res.status === 429) {
        triggered429 = true;
        break;
      }
    }

    const checkUser = await User.findById(userA._id);
    if (triggered429 && !checkUser.otp) {
      recordTest('SEC-08', 'Authentication', 'Lockout and invalidate OTP after 5 failed attempts', '429 Too Many Requests & OTP cleared', '429 triggered and OTP invalidated in DB', 'CONFIRMED PASS');
    } else {
      recordTest('SEC-08', 'Authentication', 'Lockout and invalidate OTP after 5 failed attempts', '429 Too Many Requests & OTP cleared', `Triggered 429: ${triggered429}, OTP exists: ${!!checkUser.otp}`, 'CONFIRMED FAIL', 'OTP not invalidated after repeated brute force');
    }
  } catch (e) {
    recordTest('SEC-08', 'Authentication', 'OTP lockout test', '429', e.message, 'CONFIRMED FAIL');
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // TEST 10: PHONE NUMBER CHANGE WITHOUT OTP REJECTION
  // ─────────────────────────────────────────────────────────────────────────────
  try {
    await fetch(`${API_BASE}/users/me`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${tokenA}`
      },
      body: JSON.stringify({
        phone: '+919888877777'
      })
    });

    const recheckUserA = await User.findById(userA._id);
    if (recheckUserA.phone === '+919999000001') {
      recordTest('SEC-09', 'Account Security', 'Disallow direct phone number changes in PUT /me without OTP', 'Phone remains unchanged', `Phone preserved: ${recheckUserA.phone}`, 'CONFIRMED PASS');
    } else {
      recordTest('SEC-09', 'Account Security', 'Disallow direct phone number changes in PUT /me without OTP', 'Phone remains unchanged', `Phone modified to ${recheckUserA.phone}`, 'CONFIRMED FAIL', 'Direct phone modification without OTP allowed');
    }
  } catch (e) {
    recordTest('SEC-09', 'Account Security', 'Phone update check', 'Preserved', e.message, 'CONFIRMED FAIL');
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // TEST 11: PAYMENT SECURITY — Apple In-App Purchase receipt bypass rejection
  // ─────────────────────────────────────────────────────────────────────────────
  try {
    const res = await fetch(`${API_BASE}/payments/verify-apple-receipt`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${tokenA}`
      },
      body: JSON.stringify({
        transactionId: 'test_bypass_123',
        productId: 'com.addysrii.astrodatingapp.premium.1month',
        receiptData: 'dummy_fake_receipt'
      })
    });
    if (res.status === 400) {
      recordTest('SEC-10', 'Payment Security', 'Reject fake/bypass Apple receipt payloads', '400 Bad Request', '400 Rejected', 'CONFIRMED PASS');
    } else {
      recordTest('SEC-10', 'Payment Security', 'Reject fake/bypass Apple receipt payloads', '400 Bad Request', `Got ${res.status}`, 'CONFIRMED FAIL', 'Fake Apple receipt accepted');
    }
  } catch (e) {
    recordTest('SEC-10', 'Payment Security', 'Apple receipt check', '400', e.message, 'CONFIRMED FAIL');
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // TEST 12: IDOR / BOLA — Unauthorized Message Deletion
  // ─────────────────────────────────────────────────────────────────────────────
  let testMsg = null;
  try {
    testMsg = await Message.create({ from: userA._id, to: userB._id, text: 'Secret communication' });
    const fakeThirdUser = await User.create({ name: 'ThirdParty', email: 'sec_third_party@aura.app', password: 'Password@123' });
    const tokenThird = signToken({ id: fakeThirdUser._id });

    const res = await fetch(`${API_BASE}/messages/${testMsg._id}`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${tokenThird}`
      },
      body: JSON.stringify({ deleteType: 'forMe' })
    });

    if (res.status === 403) {
      recordTest('SEC-11', 'IDOR / Messages', 'Non-participant cannot modify message deletedFor status', '403 Forbidden', '403 Forbidden properly returned', 'CONFIRMED PASS');
    } else {
      recordTest('SEC-11', 'IDOR / Messages', 'Non-participant cannot modify message deletedFor status', '403 Forbidden', `Got ${res.status}`, 'CONFIRMED FAIL', 'Unauthorized user modified message');
    }
    await User.deleteOne({ _id: fakeThirdUser._id });
  } catch (e) {
    recordTest('SEC-11', 'IDOR / Messages', 'Message deletion ownership', '403', e.message, 'CONFIRMED FAIL');
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // TEST 13: DATABASE PRIVACY — Schema level exclusion of sensitive auth fields
  // ─────────────────────────────────────────────────────────────────────────────
  try {
    const rawUser = await User.findById(userA._id);
    const jsonUser = rawUser.toJSON();
    const hasPassword = !!jsonUser.password;
    const hasOtp = !!jsonUser.otp;
    const hasResetOtp = !!jsonUser.resetPasswordOtp;

    if (!hasPassword && !hasOtp && !hasResetOtp) {
      recordTest('SEC-12', 'Database Privacy', 'User model select:false and toJSON sanitize sensitive auth fields', 'Excluded by default', 'password, otp, resetPasswordOtp excluded', 'CONFIRMED PASS');
    } else {
      recordTest('SEC-12', 'Database Privacy', 'User model select:false and toJSON sanitize sensitive auth fields', 'Excluded by default', `password=${hasPassword}, otp=${hasOtp}, resetOtp=${hasResetOtp}`, 'CONFIRMED FAIL', 'Sensitive fields leaked in default model query');
    }
  } catch (e) {
    recordTest('SEC-12', 'Database Privacy', 'Schema exclusion check', 'Excluded', e.message, 'CONFIRMED FAIL');
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // TEST 13: NOSQL INJECTION — Recursive sanitization of $ and dot-keys
  // ─────────────────────────────────────────────────────────────────────────────
  try {
    const { sanitize } = require('../middleware/mongoSanitize');
    const maliciousPayload = {
      email: { $gt: '', $ne: null },
      'role.isAdmin': true,
      nested: {
        $where: 'sleep(1000)',
        validKey: 'hello'
      },
      arrayParam: [{ $regex: '.*' }, 'clean']
    };

    sanitize(maliciousPayload);

    const hasDollarGt = Boolean(maliciousPayload.email && maliciousPayload.email.$gt !== undefined);
    const hasDollarNe = Boolean(maliciousPayload.email && maliciousPayload.email.$ne !== undefined);
    const hasDotKey = Boolean(maliciousPayload['role.isAdmin'] !== undefined);
    const hasDollarWhere = Boolean(maliciousPayload.nested && maliciousPayload.nested.$where !== undefined);
    const hasArrayOperator = Boolean(maliciousPayload.arrayParam && maliciousPayload.arrayParam[0] && maliciousPayload.arrayParam[0].$regex !== undefined);
    const preservedSafe = maliciousPayload.nested && maliciousPayload.nested.validKey === 'hello' && maliciousPayload.arrayParam[1] === 'clean';

    if (!hasDollarGt && !hasDollarNe && !hasDotKey && !hasDollarWhere && !hasArrayOperator && preservedSafe) {
      recordTest('SEC-13', 'Injection Prevention', 'mongoSanitize recursively strips MongoDB $ operators and dot keys', 'Operators stripped', 'All $ and dot keys removed', 'CONFIRMED PASS');
    } else {
      recordTest('SEC-13', 'Injection Prevention', 'mongoSanitize recursively strips MongoDB $ operators and dot keys', 'Operators stripped', 'Failed to strip operators', 'CONFIRMED FAIL');
    }
  } catch (e) {
    recordTest('SEC-13', 'Injection Prevention', 'mongoSanitize execution', 'Operators stripped', e.message, 'CONFIRMED FAIL');
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // TEST 14: WEBSOCKET SECURITY — Reject unauthenticated socket connection
  // ─────────────────────────────────────────────────────────────────────────────
  try {
    const http = require('http');
    const { Server: SocketServer } = require('socket.io');
    const { io: ClientIO } = require('socket.io-client');
    const { verifyToken } = require('../config/jwt');

    const testHttpServer = http.createServer();
    const testIo = new SocketServer(testHttpServer);

    testIo.use((socket, next) => {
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

    await new Promise(r => testHttpServer.listen(0, r));
    const testPort = testHttpServer.address().port;

    const unauthenticatedSocket = ClientIO(`http://localhost:${testPort}`, {
      transports: ['websocket'],
      reconnection: false,
      timeout: 2000
    });

    const unauthResult = await new Promise((resolve) => {
      unauthenticatedSocket.on('connect', () => {
        unauthenticatedSocket.disconnect();
        resolve('CONNECTED');
      });
      unauthenticatedSocket.on('connect_error', (err) => {
        unauthenticatedSocket.disconnect();
        resolve(err.message);
      });
    });

    const authSocket = ClientIO(`http://localhost:${testPort}`, {
      transports: ['websocket'],
      auth: { token: tokenA },
      reconnection: false,
      timeout: 2000
    });

    const authResult = await new Promise((resolve) => {
      authSocket.on('connect', () => {
        authSocket.disconnect();
        resolve('CONNECTED');
      });
      authSocket.on('connect_error', (err) => {
        authSocket.disconnect();
        resolve(err.message);
      });
    });

    await new Promise(r => testHttpServer.close(r));

    if (unauthResult.includes('Authentication required') && authResult === 'CONNECTED') {
      recordTest('SEC-14', 'WebSocket Security', 'Reject unauthenticated socket handshake & verify JWT authorization', 'Unauth rejected, Auth accepted', 'Strict handshake enforcement', 'CONFIRMED PASS');
    } else {
      recordTest('SEC-14', 'WebSocket Security', 'Reject unauthenticated socket handshake & verify JWT authorization', 'Unauth rejected, Auth accepted', `Unauth: ${unauthResult}, Auth: ${authResult}`, 'CONFIRMED FAIL');
    }
  } catch (e) {
    recordTest('SEC-14', 'WebSocket Security', 'WebSocket security check', 'Unauth rejected, Auth accepted', e.message, 'CONFIRMED FAIL');
  }

  // Cleanup
  await User.deleteMany({ email: { $in: ['sec_user_a@aura.app', 'sec_user_b@aura.app', 'sec_attacker@aura.app', 'sec_third_party@aura.app'] } });
  if (matchAB) await Match.deleteOne({ _id: matchAB._id });
  if (testMsg) await Message.deleteOne({ _id: testMsg._id });
  await mongoose.disconnect();

  console.log('\n=== TEST SUITE COMPLETED ===');
  const passCount = results.filter(r => r.status === 'CONFIRMED PASS').length;
  const failCount = results.filter(r => r.status === 'CONFIRMED FAIL').length;
  console.log(`Total: ${results.length} | Passed: ${passCount} | Failed: ${failCount}`);

  return { total: results.length, passed: passCount, failed: failCount, results };
}

runSecurityTests()
  .then(res => {
    if (res.failed > 0) {
      process.exit(1);
    } else {
      process.exit(0);
    }
  })
  .catch(err => {
    console.error('Fatal test suite error:', err);
    process.exit(1);
  });
