/**
 * Aura Dating - Staging Sandbox Lifecycle Verification Script
 * Validates:
 * 1. Successful sandbox payment creation and verification
 * 2. Duplicate webhook idempotency
 * 3. Failed payment status update
 * 4. Refund event processing and tier revocation
 * 5. Subscription AutoPay cancellation
 */
const crypto = require('crypto');
const mongoose = require('mongoose');
require('dotenv').config({ path: __dirname + '/../.env' });
const { signToken } = require('../config/jwt');
const User = require('../models/User');
const Payment = require('../models/Payment');
const Subscription = require('../models/Subscription');

const API_BASE = 'http://localhost:4000/api';
const KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || 'S4hXhLTSOenAst5svUEUIQmQ';
const WEBHOOK_SECRET = 'staging_mock_webhook_secret_32bytes_hex';
process.env.RAZORPAY_WEBHOOK_SECRET = WEBHOOK_SECRET;

async function runStagingVerification() {
  console.log('=== STARTING STAGING SANDBOX PAYMENT LIFECYCLE VERIFICATION ===\n');
  const mongoUri = process.env.MONGO_URI || 'mongodb://localhost:27017/astrodating';
  await mongoose.connect(mongoUri);

  const testEmail = `staging-audit-${Date.now()}@auradating.com`;
  const testPhone = `+9198${Math.floor(10000000 + Math.random() * 90000000)}`;
  
  const stagingUser = await User.create({
    name: 'Staging Auditor',
    email: testEmail,
    phone: testPhone,
    isPhoneVerified: true,
    gender: 'female',
    targetGender: 'male',
    dateOfBirth: new Date('1997-08-20'),
    isPremium: false,
    tier: 'Free'
  });

  const authToken = signToken({ id: stagingUser._id.toString(), email: testEmail });
  const authHeaders = {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${authToken}`
  };

  let passed = 0;
  let total = 0;

  function record(desc, ok, details = '') {
    total++;
    if (ok) {
      passed++;
      console.log(` ✅ [PASS] SCENARIO ${total}: ${desc}`);
    } else {
      console.error(` ❌ [FAIL] SCENARIO ${total}: ${desc}`);
      if (details) console.error(`    Details: ${details}`);
    }
  }

  try {
    // ----------------------------------------------------
    // Scenario 1: Successful Sandbox Payment Order & Verification
    // ----------------------------------------------------
    const createOrderRes = await fetch(`${API_BASE}/payments/razorpay/create-order`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ planSelected: 'Premium · 1 Month' })
    });
    const orderData = await createOrderRes.json();
    const orderCreatedOk = createOrderRes.status === 200 && orderData.success && orderData.order_id;
    record('Create Razorpay Sandbox Order (₹10 server-calculated)', orderCreatedOk, JSON.stringify(orderData));

    const orderId = orderData.order_id;
    const paymentId = `pay_sandbox_${Date.now()}`;
    const payload = `${orderId}|${paymentId}`;
    const validSignature = crypto.createHmac('sha256', KEY_SECRET).update(payload).digest('hex');

    const verifyRes = await fetch(`${API_BASE}/payments/razorpay/verify-payment`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        razorpay_order_id: orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: validSignature,
        planSelected: 'Premium · 1 Month'
      })
    });
    const verifyData = await verifyRes.json();
    const verifiedOk = verifyRes.status === 200 && verifyData.success && verifyData.isPaid;
    record('Verify Valid HMAC Sandbox Signature & Activate Premium', verifiedOk, JSON.stringify(verifyData));

    // Verify DB State
    const userAfterPayment = await User.findById(stagingUser._id);
    const dbVerified = userAfterPayment.isPremium === true && userAfterPayment.tier === 'Premium';
    record('Database State: User isPremium = true & tier = Premium', dbVerified);

    const initialExpiry = new Date(userAfterPayment.subscriptionExpiresAt).getTime();

    // ----------------------------------------------------
    // Scenario 2: Duplicate Webhook Idempotency Check
    // ----------------------------------------------------
    const webhookPayload = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: paymentId,
            order_id: orderId,
            status: 'captured',
            amount: 1000,
            notes: {
              userId: stagingUser._id.toString(),
              planSelected: 'Premium · 1 Month'
            }
          }
        }
      }
    });

    const webhookSignature = crypto.createHmac('sha256', WEBHOOK_SECRET).update(webhookPayload).digest('hex');
    const webhookRes = await fetch(`${API_BASE}/payments/razorpay/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': webhookSignature
      },
      body: webhookPayload
    });

    const webhookData = await webhookRes.json();
    const webhookOk = webhookRes.status === 200 && (webhookData.message?.includes('already processed') || webhookData.status === 'ok');
    
    // Check that expiry date was NOT pushed forward
    const userAfterDupWebhook = await User.findById(stagingUser._id);
    const expiryUnchanged = new Date(userAfterDupWebhook.subscriptionExpiresAt).getTime() === initialExpiry;
    record('Duplicate Webhook Idempotency: Acknowledged 200 without shifting expiry date', webhookOk && expiryUnchanged);

    // ----------------------------------------------------
    // Scenario 3: Failed Payment Processing
    // ----------------------------------------------------
    const failOrderRes = await fetch(`${API_BASE}/payments/razorpay/create-order`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ planSelected: 'Elite' })
    });
    const failOrderData = await failOrderRes.json();
    const failedOrderId = failOrderData.order_id;
    const failedPaymentId = `pay_failed_${Date.now()}`;

    const failWebhookPayload = JSON.stringify({
      event: 'payment.failed',
      payload: {
        payment: {
          entity: {
            id: failedPaymentId,
            order_id: failedOrderId,
            status: 'failed',
            error_code: 'BAD_REQUEST_ERROR',
            error_description: 'Payment was declined by issuing bank'
          }
        }
      }
    });
    const failWebhookSig = crypto.createHmac('sha256', WEBHOOK_SECRET).update(failWebhookPayload).digest('hex');
    const failWebhookRes = await fetch(`${API_BASE}/payments/razorpay/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': failWebhookSig
      },
      body: failWebhookPayload
    });

    const failedPaymentRecord = await Payment.findOne({ orderId: failedOrderId });
    const failStatusOk = failedPaymentRecord && failedPaymentRecord.status === 'failed';
    record('Failed Payment Webhook: Correctly marked payment as "failed" in database', failStatusOk);

    // ----------------------------------------------------
    // Scenario 4: Refund Event & Entitlement Revocation
    // ----------------------------------------------------
    const refundWebhookPayload = JSON.stringify({
      event: 'refund.processed',
      payload: {
        refund: {
          entity: {
            id: `rfnd_${Date.now()}`,
            payment_id: paymentId,
            amount: 1000,
            status: 'processed'
          }
        }
      }
    });
    const refundWebhookSig = crypto.createHmac('sha256', WEBHOOK_SECRET).update(refundWebhookPayload).digest('hex');
    const refundWebhookRes = await fetch(`${API_BASE}/payments/razorpay/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': refundWebhookSig
      },
      body: refundWebhookPayload
    });

    const refundedPaymentRecord = await Payment.findOne({ paymentId });
    const userAfterRefund = await User.findById(stagingUser._id);
    const subAfterRefund = await Subscription.findOne({ user: stagingUser._id, status: 'cancelled' });
    const refundOk = refundedPaymentRecord.status === 'refunded' && userAfterRefund.isPremium === false && userAfterRefund.tier === 'Free';
    record('Refund Processing: Payment marked "refunded" & user downgraded to Free', refundOk);

    // ----------------------------------------------------
    // Scenario 5: AutoPay Cancellation
    // ----------------------------------------------------
    // Re-activate subscription to test AutoPay cancellation
    await User.findByIdAndUpdate(stagingUser._id, {
      isPremium: true,
      tier: 'Premium',
      autoRenew: true,
      subscriptionExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
    });
    await Subscription.create({
      user: stagingUser._id,
      orderId: `ord_cancel_test_${Date.now()}`,
      tier: 'Premium',
      planSelected: 'Premium · 1 Month',
      status: 'active',
      autoRenew: true,
      amount: 10,
      currency: 'INR',
      currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
    });

    const cancelRes = await fetch(`${API_BASE}/payments/subscription/cancel-autorenew`, {
      method: 'POST',
      headers: authHeaders
    });
    const cancelData = await cancelRes.json();
    const userAfterCancel = await User.findById(stagingUser._id);
    const cancelOk = cancelRes.status === 200 && cancelData.success && userAfterCancel.autoRenew === false && userAfterCancel.isPremium === true;
    record('AutoPay Cancellation: Pauses renewal (autoRenew=false) while keeping tier active until expiry', cancelOk);

  } finally {
    // Cleanup staging test data
    await User.findByIdAndDelete(stagingUser._id);
    await Payment.deleteMany({ user: stagingUser._id });
    await Subscription.deleteMany({ user: stagingUser._id });
    await mongoose.disconnect();
  }

  console.log(`\n=== STAGING SUMMARY: ${passed}/${total} SCENARIOS PASSED ===`);
  if (passed !== total) process.exit(1);
}

runStagingVerification().catch(err => {
  console.error('Fatal staging verification error:', err);
  process.exit(1);
});
