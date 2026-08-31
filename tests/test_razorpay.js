const crypto = require('crypto');

const API_BASE = 'http://localhost:4000/api';
const KEY_SECRET = 'S4hXhLTSOenAst5svUEUIQmQ';
const KEY_ID = 'rzp_test_TUqZtwoJ6Rl5zl';

async function runTests() {
  console.log('--- STARTING RAZORPAY INTEGRATION VERIFICATION ---');
  let passed = 0;
  let failed = 0;

  // Test 1: Amount < 100 paise should fail validation
  try {
    const res = await fetch(`${API_BASE}/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: 50, isPaise: true })
    });
    if (res.status === 400) {
      console.log('✅ TEST 1 PASSED: Low amount (< 100 paise) correctly rejected with 400');
      passed++;
    } else {
      console.error(`❌ TEST 1 FAILED: Expected 400 but got ${res.status}`);
      failed++;
    }
  } catch (err) {
    console.error('❌ TEST 1 ERROR:', err.message);
    failed++;
  }

  // Test 2: Create Order via /api/create-order (and /api/payments/razorpay/create-order)
  let orderData = null;
  try {
    const res = await fetch(`${API_BASE}/payments/razorpay/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        planSelected: 'Premium · 1 Month',
        amount: 699,
        currency: 'INR'
      })
    });
    orderData = await res.json();
    if (res.status === 200 && orderData.success && orderData.order_id && orderData.key_id === KEY_ID) {
      console.log(`✅ TEST 2 PASSED: Order created successfully (ID: ${orderData.order_id}, Amount: ₹${orderData.amountInRupees})`);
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
      const res = await fetch(`${API_BASE}/payments/razorpay/checkout/${orderData.order_id}?plan=Premium&amount=699`);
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
    const res = await fetch(`${API_BASE}/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
    const res = await fetch(`${API_BASE}/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        razorpay_order_id: 'order_fake_999',
        razorpay_payment_id: 'pay_fake_888',
        razorpay_signature: 'invalid_signature_hex_code_1234567890'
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

  // Test 6: Valid HMAC-SHA256 signature should pass verification
  if (orderData && orderData.order_id) {
    try {
      const paymentId = `pay_test_${Date.now()}`;
      const payload = `${orderData.order_id}|${paymentId}`;
      const validSignature = crypto
        .createHmac('sha256', KEY_SECRET)
        .update(payload)
        .digest('hex');

      const res = await fetch(`${API_BASE}/payments/razorpay/verify-payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          razorpay_order_id: orderData.order_id,
          razorpay_payment_id: paymentId,
          razorpay_signature: validSignature,
          planSelected: 'Premium · 1 Month',
          amount: 699
        })
      });
      const verifyData = await res.json();
      if (res.status === 200 && verifyData.success && verifyData.isPaid) {
        console.log('✅ TEST 6 PASSED: Valid HMAC-SHA256 signature verified and plan unlocked');
        passed++;
      } else {
        console.error('❌ TEST 6 FAILED: Valid verification failed:', verifyData);
        failed++;
      }
    } catch (err) {
      console.error('❌ TEST 6 ERROR:', err.message);
      failed++;
    }
  }

  console.log(`\n--- SUMMARY: ${passed} PASSED, ${failed} FAILED ---`);
  if (failed > 0) process.exit(1);
}

runTests();
