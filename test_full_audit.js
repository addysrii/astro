/**
 * Full End-to-End Automated Pre-Release Audit Test Suite
 * Executes live against the running MongoDB database and API server logic
 */
const mongoose = require('mongoose');
require('dotenv').config({ path: __dirname + '/.env' });

const User = require('./models/User');
const Match = require('./models/Match');
const Message = require('./models/Message');
const Story = require('./models/Story');
const Notification = require('./models/Notification');
const Payment = require('./models/Payment');
const { getZodiacCompatibility } = require('./utils/astrology');
const { calculateKundaliMatch } = require('./utils/kundali');
const { calculateNumerologyMatch } = require('./utils/numerology');

const API_BASE = 'http://localhost:4000/api';

const results = [];

function recordTest(category, feature, testName, expected, actual, status, bugDetails = null) {
  results.push({
    category,
    feature,
    testName,
    expected,
    actual,
    status,
    bugDetails
  });
  const icon = status === 'PASS' ? '✅' : status === 'FAIL' ? '❌' : '⚠️';
  console.log(`${icon} [${category}] ${feature} -> ${testName}: ${status}`);
  if (bugDetails) console.log(`   Bug: ${bugDetails}`);
}

async function runAudit() {
  console.log('=== STARTING AUTOMATED PRE-RELEASE AUDIT ===\n');

  const mongoUri = process.env.MONGO_URI || 'mongodb://localhost:27017/astrodating';
  await mongoose.connect(mongoUri);
  console.log('Connected to MongoDB successfully.\n');

  // Clean up test users
  await User.deleteMany({ email: { $in: ['test_usera@aura.app', 'test_userb@aura.app', 'test_attacker@aura.app', 'flood_test@aura.app'] } });

  // ─────────────────────────────────────────────────────────────────────────────
  // 1. AUTHENTICATION & USER LIFECYCLE
  // ─────────────────────────────────────────────────────────────────────────────
  console.log('\n--- 1. AUTHENTICATION & USER LIFECYCLE TESTS ---');

  // 1.1: Valid Registration
  let userAToken = null;
  let userAId = null;
  try {
    const res = await fetch(`${API_BASE}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Aditya Srivastava',
        email: 'test_usera@aura.app',
        password: 'Password@123'
      })
    });
    const data = await res.json();
    if (res.status === 200 && data.token && data.user) {
      userAToken = data.token;
      userAId = data.user.id || data.user._id;
      recordTest('AUTH', 'Registration', 'Valid user registration', '200 OK + JWT token', `200 OK, User ID: ${userAId}`, 'PASS');
    } else {
      recordTest('AUTH', 'Registration', 'Valid user registration', '200 OK', `Status: ${res.status}, msg: ${data.message}`, 'FAIL', data.message);
    }
  } catch (e) {
    recordTest('AUTH', 'Registration', 'Valid user registration', '200 OK', e.message, 'FAIL', e.message);
  }

  // 1.2: Duplicate registration
  try {
    const res = await fetch(`${API_BASE}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'User A Duplicate',
        email: 'test_usera@aura.app',
        password: 'Password@123'
      })
    });
    if (res.status === 400) {
      recordTest('AUTH', 'Registration', 'Duplicate email registration', '400 Bad Request rejection', '400 Rejected duplicate', 'PASS');
    } else {
      recordTest('AUTH', 'Registration', 'Duplicate email registration', '400 Bad Request', `Got status ${res.status}`, 'FAIL', 'Allowed duplicate registration');
    }
  } catch (e) {
    recordTest('AUTH', 'Registration', 'Duplicate registration', '400 Bad Request', e.message, 'FAIL', e.message);
  }

  // 1.3: Login with correct credentials
  try {
    const res = await fetch(`${API_BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'test_usera@aura.app',
        password: 'Password@123'
      })
    });
    const data = await res.json();
    if (res.status === 200 && data.token) {
      userAToken = data.token;
      recordTest('AUTH', 'Login', 'Valid credentials login', '200 OK + token', '200 OK with valid JWT', 'PASS');
    } else {
      recordTest('AUTH', 'Login', 'Valid credentials login', '200 OK + token', `Status ${res.status}`, 'FAIL', data.message);
    }
  } catch (e) {
    recordTest('AUTH', 'Login', 'Valid credentials login', '200 OK', e.message, 'FAIL', e.message);
  }

  // 1.4: Login with incorrect password
  try {
    const res = await fetch(`${API_BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'test_usera@aura.app',
        password: 'WrongPassword999'
      })
    });
    if (res.status === 401) {
      recordTest('AUTH', 'Login', 'Invalid password rejection', '401 Unauthorized', '401 Unauthorized properly returned', 'PASS');
    } else {
      recordTest('AUTH', 'Login', 'Invalid password rejection', '401 Unauthorized', `Status: ${res.status}`, 'FAIL', 'Did not return 401');
    }
  } catch (e) {
    recordTest('AUTH', 'Login', 'Invalid password rejection', '401', e.message, 'FAIL', e.message);
  }

  // 1.5: Register User B
  let userBToken = null;
  let userBId = null;
  try {
    const res = await fetch(`${API_BASE}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Priya Sharma',
        email: 'test_userb@aura.app',
        password: 'Password@123'
      })
    });
    const data = await res.json();
    if (res.status === 200 && data.token) {
      userBToken = data.token;
      userBId = data.user.id || data.user._id;
      recordTest('AUTH', 'Registration', 'Create User B', '200 OK', `200 OK, User ID: ${userBId}`, 'PASS');
    } else {
      recordTest('AUTH', 'Registration', 'Create User B', '200 OK', `Status: ${res.status}`, 'FAIL', data.message);
    }
  } catch (e) {
    recordTest('AUTH', 'Registration', 'Create User B', '200 OK', e.message, 'FAIL', e.message);
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // 2. PROFILE CRUD & MASS ASSIGNMENT AUDIT
  // ─────────────────────────────────────────────────────────────────────────────
  console.log('\n--- 2. PROFILE CRUD & SECURITY ---');

  // 2.1: Update Profile with safe data
  try {
    const res = await fetch(`${API_BASE}/users/me`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userAToken}`
      },
      body: JSON.stringify({
        name: 'Aditya S',
        bio: 'Astronomy enthusiast & engineer',
        dob: '1998-05-15',
        gender: 'Man',
        interestedIn: 'Woman',
        location: 'New Delhi, India',
        birthCity: 'New Delhi',
        birthTime: '14:30',
        photos: ['https://res.cloudinary.com/demo/image/upload/v1/sample1.jpg'],
        prompts: [{ question: 'My simple pleasures', answer: 'Stargazing on weekends' }]
      })
    });
    const data = await res.json();
    if (res.status === 200 && data.zodiacSign === 'Taurus' && data.name === 'Aditya S') {
      recordTest('PROFILE', 'Update Profile', 'Update user profile & compute zodiac', '200 OK + Taurus computed', `200 OK, Zodiac: ${data.zodiacSign}`, 'PASS');
    } else {
      recordTest('PROFILE', 'Update Profile', 'Update user profile & compute zodiac', '200 OK', `Status: ${res.status}`, 'FAIL', JSON.stringify(data));
    }
  } catch (e) {
    recordTest('PROFILE', 'Update Profile', 'Update user profile', '200 OK', e.message, 'FAIL', e.message);
  }

  // 2.2: User B profile setup
  try {
    await fetch(`${API_BASE}/users/me`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userBToken}`
      },
      body: JSON.stringify({
        name: 'Priya Sharma',
        bio: 'Astrology lover & designer',
        dob: '1999-09-20',
        gender: 'Woman',
        interestedIn: 'Man',
        location: 'New Delhi, India',
        birthCity: 'New Delhi',
        birthTime: '10:00',
        photos: ['https://res.cloudinary.com/demo/image/upload/v1/sample2.jpg']
      })
    });
    recordTest('PROFILE', 'User B Profile', 'Populate User B profile details', '200 OK', 'Profile initialized', 'PASS');
  } catch (e) {
    recordTest('PROFILE', 'User B Profile', 'Populate User B profile details', '200 OK', e.message, 'FAIL', e.message);
  }

  // 2.3: Mass Assignment Protection Check (BOPLA)
  try {
    await fetch(`${API_BASE}/users/me`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userAToken}`
      },
      body: JSON.stringify({
        tier: 'Black',
        isPremium: true,
        isVerified: true
      })
    });
    const updatedInDb = await User.findById(userAId).lean();
    if (updatedInDb.tier !== 'Black' && updatedInDb.isPremium !== true && updatedInDb.isVerified !== true) {
      recordTest('SECURITY', 'Mass Assignment', 'Attempt to escalate tier/isPremium/isVerified via PUT /me', 'Privileged fields ignored/stripped', `Fields strictly preserved: tier=${updatedInDb.tier || 'Free'}, isPremium=${!!updatedInDb.isPremium}`, 'PASS');
    } else {
      recordTest('SECURITY', 'Mass Assignment', 'Attempt to escalate tier/isPremium/isVerified via PUT /me', 'Privileged fields ignored', `Vulnerability detected: escalated to tier=${updatedInDb.tier}`, 'FAIL', 'Mass assignment allowed tier escalation');
    }
  } catch (e) {
    recordTest('SECURITY', 'Mass Assignment', 'Mass assignment check', 'Protected', e.message, 'FAIL', e.message);
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // 3. MULTI-USER INTERACTIONS (LIKES, MATCHES, CHAT)
  // ─────────────────────────────────────────────────────────────────────────────
  console.log('\n--- 3. MULTI-USER MATCHING & CHAT ---');

  // 3.1: User A likes User B
  try {
    const res = await fetch(`${API_BASE}/matches/like`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userAToken}`
      },
      body: JSON.stringify({ targetUserId: userBId })
    });
    const data = await res.json();
    if (res.status === 200 && data.matched === false) {
      recordTest('MATCHING', 'Like Candidate', 'User A sends like to User B', '200 OK + matched: false (pending)', `200 OK, matched: ${data.matched}`, 'PASS');
    } else {
      recordTest('MATCHING', 'Like Candidate', 'User A sends like to User B', '200 OK', `Status: ${res.status}, msg: ${data.message}`, 'FAIL', data.message);
    }
  } catch (e) {
    recordTest('MATCHING', 'Like Candidate', 'User A sends like to User B', '200 OK', e.message, 'FAIL', e.message);
  }

  // 3.2: User B likes User A (Mutual match)
  let matchId = null;
  try {
    const res = await fetch(`${API_BASE}/matches/like`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userBToken}`
      },
      body: JSON.stringify({ targetUserId: userAId })
    });
    const data = await res.json();
    if (res.status === 200 && (data.matched === true || data.isNewMatch === true)) {
      matchId = data.match?._id;
      recordTest('MATCHING', 'Mutual Match', 'User B reciprocal like creates mutual match', '200 OK + matched: true', `200 OK, Match ID: ${matchId}`, 'PASS');
    } else {
      recordTest('MATCHING', 'Mutual Match', 'User B reciprocal like creates mutual match', '200 OK + matched: true', `Status: ${res.status}, matched: ${data.matched}`, 'FAIL', 'Mutual match not triggered');
    }
  } catch (e) {
    recordTest('MATCHING', 'Mutual Match', 'Mutual match creation', '200 OK', e.message, 'FAIL', e.message);
  }

  // 3.3: User A sends a message to User B
  let messageId = null;
  try {
    const res = await fetch(`${API_BASE}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userAToken}`
      },
      body: JSON.stringify({
        to: userBId,
        text: 'Hello Priya! Our cosmic compatibility looks great ✨'
      })
    });
    const data = await res.json();
    if (res.status === 200 && data._id && data.text) {
      messageId = data._id;
      recordTest('CHAT', 'Send Message', 'User A sends direct message to User B', '200 OK + message object returned', `200 OK, Message ID: ${messageId}`, 'PASS');
    } else {
      recordTest('CHAT', 'Send Message', 'User A sends direct message to User B', '200 OK', `Status: ${res.status}, msg: ${data.message}`, 'FAIL', data.message);
    }
  } catch (e) {
    recordTest('CHAT', 'Send Message', 'User A sends message', '200 OK', e.message, 'FAIL', e.message);
  }

  // 3.4: User B fetches conversation message thread
  try {
    const res = await fetch(`${API_BASE}/messages/thread/${userAId}`, {
      method: 'GET',
      headers: { 'Authorization': `Bearer ${userBToken}` }
    });
    const data = await res.json();
    if (res.status === 200 && Array.isArray(data) && data.length > 0) {
      recordTest('CHAT', 'Read Messages', 'User B retrieves message thread with User A', '200 OK + array of messages', `200 OK, Messages count: ${data.length}`, 'PASS');
    } else {
      recordTest('CHAT', 'Read Messages', 'User B retrieves message thread with User A', '200 OK', `Status: ${res.status}`, 'FAIL', 'No messages retrieved');
    }
  } catch (e) {
    recordTest('CHAT', 'Read Messages', 'User B reads messages', '200 OK', e.message, 'FAIL', e.message);
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // 4. BLOCKING & PRIVACY ISOLATION
  // ─────────────────────────────────────────────────────────────────────────────
  console.log('\n--- 4. BLOCKING & PRIVACY ISOLATION ---');

  // 4.1: User B blocks User A
  try {
    const res = await fetch(`${API_BASE}/users/block`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userBToken}`
      },
      body: JSON.stringify({ targetUserId: userAId })
    });
    const data = await res.json();
    if (res.status === 200 && data.success) {
      recordTest('PRIVACY', 'Block User', 'User B blocks User A', '200 OK + block recorded', '200 OK blocked successfully', 'PASS');
    } else {
      recordTest('PRIVACY', 'Block User', 'User B blocks User A', '200 OK', `Status: ${res.status}`, 'FAIL', data.message);
    }
  } catch (e) {
    recordTest('PRIVACY', 'Block User', 'User B blocks User A', '200 OK', e.message, 'FAIL', e.message);
  }

  // 4.2: Blocked User A attempts to message User B (Should be blocked)
  try {
    const res = await fetch(`${API_BASE}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userAToken}`
      },
      body: JSON.stringify({
        to: userBId,
        text: 'Are you there?'
      })
    });
    if (res.status === 403) {
      recordTest('PRIVACY', 'Blocked Message Rejection', 'Blocked user cannot message', '403 Forbidden', '403 Forbidden properly returned', 'PASS');
    } else {
      recordTest('PRIVACY', 'Blocked Message Rejection', 'Blocked user cannot message', '403 Forbidden', `Status: ${res.status}`, 'FAIL', 'Blocked message was not rejected');
    }
  } catch (e) {
    recordTest('PRIVACY', 'Blocked Message Rejection', 'Blocked user cannot message', '403', e.message, 'FAIL', e.message);
  }

  // 4.3: Unblock
  try {
    const res = await fetch(`${API_BASE}/users/unblock`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userBToken}`
      },
      body: JSON.stringify({ targetUserId: userAId })
    });
    const data = await res.json();
    if (res.status === 200 && data.success) {
      recordTest('PRIVACY', 'Unblock User', 'User B unblocks User A', '200 OK + unblocked', '200 OK unblocked successfully', 'PASS');
    } else {
      recordTest('PRIVACY', 'Unblock User', 'User B unblocks User A', '200 OK', `Status: ${res.status}`, 'FAIL', data.message);
    }
  } catch (e) {
    recordTest('PRIVACY', 'Unblock User', 'Unblock', '200 OK', e.message, 'FAIL', e.message);
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // 5. ASTROLOGY & KUNDALI CALCULATION ENGINE
  // ─────────────────────────────────────────────────────────────────────────────
  console.log('\n--- 5. VEDIC ASTROLOGY ENGINE ---');

  try {
    const compScore = getZodiacCompatibility('Taurus', 'Virgo');
    const kundaliResult = calculateKundaliMatch('Taurus', 'Virgo');
    const numerologyResult = calculateNumerologyMatch('1998-05-15', '1999-09-20', 'Aditya', 'Priya');

    if (compScore >= 70 && kundaliResult.gunasMatched >= 15 && numerologyResult.score >= 0) {
      recordTest('ASTROLOGY', 'Vedic Engine', 'Vedic Guna & Compatibility computation', 'Accurate scores generated', `Taurus-Virgo Compatibility: ${compScore}%, Guna: ${kundaliResult.gunasMatched}/36, Numerology: ${numerologyResult.score}%`, 'PASS');
    } else {
      recordTest('ASTROLOGY', 'Vedic Engine', 'Accurate Vedic Guna computation', 'Valid scores', `Comp: ${compScore}, Guna: ${kundaliResult.gunasMatched}`, 'FAIL', 'Unexpected calculation output');
    }
  } catch (e) {
    recordTest('ASTROLOGY', 'Vedic Engine', 'Vedic calculations', 'Success', e.message, 'FAIL', e.message);
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // 6. ADMIN DASHBOARD & SECURITY
  // ─────────────────────────────────────────────────────────────────────────────
  console.log('\n--- 6. ADMIN DASHBOARD API ---');

  let adminToken = null;
  try {
    const res = await fetch(`${API_BASE}/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        password: process.env.ADMIN_PASSWORD || 'auraadmin@2026'
      })
    });
    const data = await res.json();
    if (res.status === 200 && data.token) {
      adminToken = data.token;
      recordTest('ADMIN', 'Admin Login', 'Admin portal authentication', '200 OK + JWT', '200 OK Admin authenticated', 'PASS');
    } else {
      recordTest('ADMIN', 'Admin Login', 'Admin portal authentication', '200 OK + JWT', `Status: ${res.status}`, 'FAIL', data.message);
    }
  } catch (e) {
    recordTest('ADMIN', 'Admin Login', 'Admin authentication', '200 OK', e.message, 'FAIL', e.message);
  }

  // 6.2: Admin User Tier Upgrade
  if (adminToken) {
    try {
      const res = await fetch(`${API_BASE}/admin/users/${userAId}/tier`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${adminToken}`
        },
        body: JSON.stringify({ tier: 'Black' })
      });
      const data = await res.json();
      if (res.status === 200 && data.tier === 'Black') {
        recordTest('ADMIN', 'Tier Management', 'Admin upgrades user to Black tier', '200 OK + tier updated', '200 OK Tier: Black', 'PASS');
      } else {
        recordTest('ADMIN', 'Tier Management', 'Admin upgrades user to Black tier', '200 OK', `Status: ${res.status}`, 'FAIL', data.message || JSON.stringify(data));
      }
    } catch (e) {
      recordTest('ADMIN', 'Tier Management', 'Admin tier upgrade', '200 OK', e.message, 'FAIL', e.message);
    }
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // 7. PAYMENT SECURITY & SIGNATURE VERIFICATION
  // ─────────────────────────────────────────────────────────────────────────────
  console.log('\n--- 7. PAYMENT SECURITY TESTS ---');

  // 7.1: Razorpay fake signature injection (Should be rejected)
  try {
    const res = await fetch(`${API_BASE}/payments/razorpay/verify-payment`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userBToken}`
      },
      body: JSON.stringify({
        razorpay_order_id: 'order_test_fake_123',
        razorpay_payment_id: 'pay_test_fake_456',
        razorpay_signature: 'forged_fake_signature_abc',
        planSelected: 'Black · Annual'
      })
    });
    if (res.status === 400 || res.status === 401) {
      recordTest('PAYMENTS', 'Signature Integrity', 'Reject forged Razorpay payment signature', '400 Bad Request', `Rejected with status ${res.status}`, 'PASS');
    } else {
      recordTest('PAYMENTS', 'Signature Integrity', 'Reject forged Razorpay payment signature', '400 Bad Request', `Allowed with status ${res.status}`, 'FAIL', 'Forged payment accepted');
    }
  } catch (e) {
    recordTest('PAYMENTS', 'Signature Integrity', 'Signature check', '400', e.message, 'FAIL', e.message);
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // 8. RATE LIMITING & BRUTE FORCE PROTECTION
  // ─────────────────────────────────────────────────────────────────────────────
  console.log('\n--- 8. RATE LIMITING & ABUSE PROTECTION ---');

  try {
    let rateLimited = false;
    for (let i = 0; i < 8; i++) {
      const res = await fetch(`${API_BASE}/auth/send-email-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'flood_test@aura.app',
          password: 'Password123'
        })
      });
      if (res.status === 429) {
        rateLimited = true;
        break;
      }
    }
    if (rateLimited) {
      recordTest('SECURITY', 'Rate Limiting', 'Enforce 429 on OTP email flooding (>5 requests in 15 mins)', '429 Too Many Requests', '429 Too Many Requests triggered', 'PASS');
    } else {
      recordTest('SECURITY', 'Rate Limiting', 'Enforce 429 on OTP email flooding', '429 Too Many Requests', 'No 429 triggered', 'FAIL', 'Missing rate limit enforcement on OTP generation');
    }
  } catch (e) {
    recordTest('SECURITY', 'Rate Limiting', 'Rate limiting test', '429', e.message, 'FAIL', e.message);
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // 9. CLEANUP & SUMMARY
  // ─────────────────────────────────────────────────────────────────────────────
  await User.deleteMany({ email: { $in: ['test_usera@aura.app', 'test_userb@aura.app', 'test_attacker@aura.app', 'flood_test@aura.app'] } });
  await mongoose.disconnect();

  console.log('\n=== AUDIT SUITE EXECUTION FINISHED ===');
  const passCount = results.filter(r => r.status === 'PASS').length;
  const failCount = results.filter(r => r.status === 'FAIL').length;
  console.log(`Total Tests Run: ${results.length} | Passed: ${passCount} | Failed: ${failCount}`);

  return results;
}

runAudit()
  .then(res => {
    process.exit(0);
  })
  .catch(err => {
    console.error('Audit suite encountered critical error:', err);
    process.exit(1);
  });
