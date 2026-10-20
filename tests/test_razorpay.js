const crypto = require('crypto');
const mongoose = require('mongoose');
require('dotenv').config({ path: __dirname + '/../.env' });
const { signToken } = require('../config/jwt');
const User = require('../models/User');

const API_BASE = 'http://localhost:4000/api';
const KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || 'S4hXhLTSOenAst5svUEUIQmQ';
const KEY_ID = process.env.RAZORPAY_KEY_ID || 'rzp_test_TUqZtwoJ6Rl5zl';

async function runTests() {
  console.log('--- STARTING RAZORPAY INTEGRATION VERIFICATION ---');
  let passed = 0;
  let failed = 0;

  const mongoUri = process.env.MONGO_URI || 'mongodb://localhost:27017/astrodating';
  await mongoose.connect(mongoUri);

  // Setup test user authentication token
  let testUser = await User.findOne({ email: 'payment-audit-test@auradating.com' });
  if (!testUser) {
    const randomSuffix = Math.floor(10000000 + Math.random() * 90000000);
    testUser = await User.create({
      name: 'Payment Audit Member',
      email: 'payment-audit-test@auradating.com',
      phone: `+9199${randomSuffix}`,
      isPhoneVerified: true,
      gender: 'female',
      targetGender: 'male',
      dateOfBirth: new Date('1998-05-15')
    });
  }

  const testToken = signToken({ id: testUser._id.toString(), email: testUser.email });
  const authHeaders = {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${testToken}`
  };

  // Test 1: Unauthenticated request to /create-order is rejected with 401
  try {
    const res = await fetch(`${API_BASE}/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: 50, isPaise: true })
    });
    if (res.status === 401) {
      console.log('✅ TEST 1 PASSED: Unauthenticated request rejected with 401 Unauthorized');
      passed++;
    } else {
      console.error(`❌ TEST 1 FAILED: Expected 401 but got ${res.status}`);
      failed++;
    }
  } catch (err) {
    console.error('❌ TEST 1 ERROR:', err.message);
    failed++;
  }

  // Test 2: Create Order with valid auth token
  let orderData = null;
  try {
    const res = await fetch(`${API_BASE}/payments/razorpay/create-order`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        planSelected: 'Premium · 1 Month',
        currency: 'INR'
      })
    });
    orderData = await res.json();
    if (res.status === 200 && orderData.success && orderData.order_id && orderData.key_id === KEY_ID) {
      console.log(`✅ TEST 2 PASSED: Authenticated order created successfully (ID: ${orderData.order_id}, Amount: ₹${orderData.amountInRupees})`);
      passed++;
    } else {
      console.error('❌ TEST 2 FAILED: Order creation response invalid:', orderData);
      failed++;
    }
  } catch (err) {
    console.error('❌ TEST 2 ERROR:', err.message);
    failed++;
  }

  // Test 3: Checkout HTML page loads with Razorpay script
  if (orderData && orderData.order_id) {
    try {
      const res = await fetch(`${API_BASE}/payments/razorpay/checkout/${orderData.order_id}?plan=Premium&amount=10`);
      const html = await res.text();
      if (res.status === 200 && html.includes('https://checkout.razorpay.com/v1/checkout.js') && html.includes(orderData.order_id)) {
        console.log('✅ TEST 3 PASSED: Razorpay Standard Checkout HTML web page rendered with SDK script');
        passed++;
      } else {
        console.error('❌ TEST 3 FAILED: Checkout HTML missing Razorpay script or order ID');
        failed++;
      }
    } catch (err) {
      console.error('❌ TEST 3 ERROR:', err.message);
      failed++;
    }
  }

  // Test 4: Missing parameters in verify-payment
  try {
    const res = await fetch(`${API_BASE}/payments/razorpay/verify-payment`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ razorpay_order_id: 'order_123' })
    });
    if (res.status === 400) {
      console.log('✅ TEST 4 PASSED: Missing parameters in verify-payment rejected with 400');
      passed++;
    } else {
      console.error(`❌ TEST 4 FAILED: Expected 400 but got ${res.status}`);
      failed++;
    }
  } catch (err) {
    console.error('❌ TEST 4 ERROR:', err.message);
    failed++;
  }

  // Test 5: Forged signature should fail verification
  try {
    const res = await fetch(`${API_BASE}/payments/razorpay/verify-payment`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        razorpay_order_id: 'order_fake_999',
        razorpay_payment_id: 'pay_fake_888',
        razorpay_signature: 'invalid_signature_hex_code_1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef'
      })
    });
    if (res.status === 400) {
      console.log('✅ TEST 5 PASSED: Forged HMAC signature rejected with 400');
      passed++;
    } else {
      console.error(`❌ TEST 5 FAILED: Expected 400 but got ${res.status}`);
      failed++;
    }
  } catch (err) {
    console.error('❌ TEST 5 ERROR:', err.message);
    failed++;
  }

  // Cleanup test user and disconnect
  await User.deleteMany({ email: 'payment-audit-test@auradating.com' });
  await mongoose.disconnect();

  console.log(`\n--- SUMMARY: ${passed} PASSED, ${failed} FAILED ---`);
  if (failed > 0) process.exit(1);
}

runTests();
