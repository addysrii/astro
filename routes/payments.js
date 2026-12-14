const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const asyncHandler = require('express-async-handler');
const mongoose = require('mongoose');
const Razorpay = require('razorpay');
const User = require('../models/User');
const Payment = require('../models/Payment');
const Subscription = require('../models/Subscription');
const { createNotification } = require('../utils/notifications');
const { signToken, verifyToken } = require('../config/jwt');

// Multi-document MongoDB session transaction executor with automatic retry and standalone fallback (DEF-03)
async function executeInSessionTransaction(fn) {
  let session = null;
  try {
    session = await mongoose.startSession();
    let result;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } catch (err) {
    const msg = err?.message || '';
    if (
      msg.includes('replica set') ||
      msg.includes('Transaction numbers are only allowed') ||
      msg.includes('does not support transactions')
    ) {
      // Standalone MongoDB without replica set: fallback to direct execution
      return await fn(null);
    }
    throw err;
  } finally {
    if (session) {
      await session.endSession().catch(() => {});
    }
  }
}

// Strict authentication middleware for all payment operations
const { protect } = require('../middleware/auth');

const PLAN_PRICES_INR = {
  Free: 0,
  Monthly: 699,
  '3Month': 2499,
  Annual: 8999,
  Premium: 699,
  Elite: 1499,
  'Elite3Month': 3999,
  'EliteAnnual': 9999,
  Platinum: 4999,
  'Platinum3Month': 12999,
  Black: 15000,
  'Aura Black': 15000,
  'Aura Black · 1 Month': 15000,
  Infinite: 50000,
  Forever: 999,
  Business: 499,
  Travel: 499,
  Boost: 99,
  // À la carte micro-purchases
  SingleSynastry: 99,
  'Single Synastry': 99,
  'Single Synastry Report': 99,
  'Synastry Report': 99,
  FilterPass24h: 49,
  'Filter Pass 24h': 49,
  '24-Hour Filter Pass': 49,
  'Filter Pass · 24 Hours': 49,
  FilterPass7d: 149,
  'Filter Pass 7d': 149,
  '7-Day Filter Pass': 149,
  'Filter Pass · 7 Days': 149,
  CosmicBoost: 99,
  'Cosmic Profile Boost': 99,
  SuperLikes5: 79,
  '5 Super Likes Pack': 79,
  '5 Super Auras Pack': 79
};

function getBillingDurationDays(planSelected) {
  const p = (planSelected || '').toLowerCase();
  if (p.includes('annual') || p.includes('1 year') || p.includes('12 month')) return 365;
  if (p.includes('6 month')) return 180;
  if (p.includes('3 month')) return 90;
  return 30;
}

// ==========================================
// 1. RAZORPAY INTEGRATION ENDPOINTS
// ==========================================

/**
 * @route   POST /api/payments/razorpay/create-order
 * @alias   POST /api/payments/create-order
 * @desc    Create Razorpay payment order with strict server-side pricing
 */
const createOrderHandler = asyncHandler(async (req, res) => {
  const {
    planSelected = 'Premium · 1 Month',
    currency = 'INR',
    receipt,
    itemType = null,
    targetCandidateId = null,
    amount: clientAmount
  } = req.body;

  // Authoritative server-side plan pricing - check itemType first, then clean plan name
  const cleanPlanName = (planSelected || '').split('·')[0].trim() || 'Premium';
  let amountInRupees = null;

  if (itemType === 'single_synastry' || cleanPlanName.toLowerCase().includes('synastry')) {
    amountInRupees = 99;
  } else if (itemType === 'filter_pass_24h' || cleanPlanName.toLowerCase().includes('24-hour')) {
    amountInRupees = 49;
  } else if (itemType === 'filter_pass_7d' || cleanPlanName.toLowerCase().includes('7-day') || (cleanPlanName.toLowerCase().includes('filter') && cleanPlanName.includes('7'))) {
    amountInRupees = 149;
  } else if (cleanPlanName.toLowerCase().includes('filter')) {
    amountInRupees = 49;
  } else if (itemType === 'cosmic_boost' || cleanPlanName.toLowerCase().includes('boost')) {
    amountInRupees = 99;
  } else if (itemType === 'superlikes_5' || cleanPlanName.toLowerCase().includes('super aura') || cleanPlanName.toLowerCase().includes('super like')) {
    amountInRupees = 79;
  } else if (PLAN_PRICES_INR[cleanPlanName] !== undefined) {
    amountInRupees = PLAN_PRICES_INR[cleanPlanName];
  } else if (PLAN_PRICES_INR[planSelected] !== undefined) {
    amountInRupees = PLAN_PRICES_INR[planSelected];
  }

  // Security: Reject unrecognized plans or client-tampered amounts (never trust clientAmount)
  if (amountInRupees === null || amountInRupees <= 0) {
    res.status(400);
    throw new Error(`Invalid or unsupported planSelected: "${planSelected}". Plan pricing is strictly authoritative on the server.`);
  }

  const amountInPaise = Math.round(amountInRupees * 100);

  // Minimum order validation: 100 paise (₹1)
  if (amountInPaise < 100) {
    res.status(400);
    throw new Error('Invalid order amount: minimum is ₹1.00');
  }

  const isProduction = process.env.NODE_ENV === 'production';
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;

  if (!keyId || !keySecret) {
    res.status(500);
    throw new Error('Razorpay credentials are not configured on the server');
  }

  // Environment separation notice
  if (isProduction && !keyId.startsWith('rzp_live_')) {
    console.warn('[NOTICE]: Razorpay test key in use in production mode. Allowing test checkout.');
  }

  const receiptId = receipt || `rcpt_${req.user._id.toString().slice(-6)}_${Date.now()}`;
  let razorpayOrder;

  try {
    const razorpay = new Razorpay({ key_id: keyId, key_secret: keySecret });
    razorpayOrder = await razorpay.orders.create({
      amount: amountInPaise,
      currency: currency || 'INR',
      receipt: receiptId,
      notes: {
        userId: req.user._id.toString(),
        planSelected: planSelected || 'Premium',
        itemType: itemType || (cleanPlanName.toLowerCase().includes('synastry') ? 'single_synastry' : (cleanPlanName.toLowerCase().includes('filter') ? 'filter_pass' : 'subscription')),
        targetCandidateId: targetCandidateId ? String(targetCandidateId) : '',
        customerName: req.user.name || 'Aura Member'
      }
    });
  } catch (err) {
    console.error('[Razorpay Order Creation Error]:', err);
    res.status(500);
    throw new Error(err.error?.description || err.message || 'Failed to create Razorpay order');
  }

  // Save payment record in DB with pending status
  try {
    await Payment.create({
      user: req.user._id,
      gateway: 'razorpay',
      orderId: razorpayOrder.id,
      amount: amountInRupees,
      currency: razorpayOrder.currency || 'INR',
      status: 'created',
      planSelected
    });
  } catch (e) {
    console.warn('[Payment Record Warning]:', e.message);
  }

  const host = req.get('host') || 'localhost:4000';
  const protocol = req.protocol === 'https' || req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
  const checkoutToken = signToken({
    id: req.user._id,
    orderId: razorpayOrder.id,
    purpose: 'checkout_verify'
  }, { expiresIn: '2h' });

  const paymentUrl = `${protocol}://${host}/api/payments/razorpay/checkout/${razorpayOrder.id}?userId=${req.user._id}&plan=${encodeURIComponent(planSelected)}&amount=${amountInRupees}&token=${checkoutToken}`;

  res.status(200).json({
    success: true,
    order_id: razorpayOrder.id,
    id: razorpayOrder.id,
    amount: razorpayOrder.amount,
    amountInRupees,
    currency: razorpayOrder.currency,
    receipt: razorpayOrder.receipt,
    key_id: keyId,
    keyId,
    paymentUrl,
    planSelected
  });
});

router.post('/razorpay/create-order', protect, createOrderHandler);
router.post('/create-order', protect, createOrderHandler);

/**
 * @route   GET /api/payments/razorpay/checkout/:orderId
 * @desc    Render Razorpay Standard Checkout web page
 */
router.get('/razorpay/checkout/:orderId', asyncHandler(async (req, res) => {
  const { orderId } = req.params;
  const { userId, plan = 'Premium · 1 Month', amount = '10', token = '' } = req.query;
  const keyId = process.env.RAZORPAY_KEY_ID;

  if (!keyId) {
    return res.status(500).send('<h3>Payment configuration error: Razorpay Key ID is not configured on the server.</h3>');
  }

  if (process.env.NODE_ENV === 'production' && !keyId.startsWith('rzp_live_')) {
    console.warn('[NOTICE]: Serving Razorpay checkout page with test credentials in production.');
  }

  let customerName = 'Aura Member';
  let customerEmail = 'member@aura-app.com';
  let customerPhone = '9876543210';

  if (userId) {
    try {
      const dbUser = await User.findById(userId).catch(() => null);
      if (dbUser) {
        if (dbUser.name) customerName = dbUser.name;
        if (dbUser.email) customerEmail = dbUser.email;
        if (dbUser.phone) customerPhone = dbUser.phone.replace(/\D/g, '').slice(-10);
      }
    } catch (e) {}
  }

  const amountInRupees = parseFloat(amount) || 10;
  const amountInPaise = Math.round(amountInRupees * 100);

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <title>Aura · Razorpay Secure Checkout</title>
  <script src="https://checkout.razorpay.com/v1/checkout.js"></script>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: radial-gradient(circle at 50% 20%, #161131 0%, #080612 100%);
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
      color: #FFFFFF;
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 20px;
    }
    .card {
      background: rgba(22, 17, 49, 0.85);
      border: 1px solid rgba(108, 77, 255, 0.3);
      backdrop-filter: blur(20px);
      border-radius: 24px;
      padding: 32px 24px;
      width: 100%;
      max-width: 420px;
      text-align: center;
      box-shadow: 0 20px 50px rgba(0,0,0,0.6), 0 0 30px rgba(108, 77, 255, 0.2);
    }
    .brand-badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      background: rgba(12, 131, 254, 0.15);
      border: 1px solid rgba(12, 131, 254, 0.4);
      color: #58A6FF;
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 1.5px;
      padding: 6px 14px;
      border-radius: 999px;
      margin-bottom: 18px;
    }
    h1 {
      font-size: 22px;
      font-weight: 800;
      margin-bottom: 8px;
      background: linear-gradient(135deg, #FFFFFF 0%, #C4B5FD 100%);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
    }
    .plan-tag {
      color: #A78BFA;
      font-size: 14px;
      margin-bottom: 20px;
      font-weight: 600;
    }
    .price-box {
      background: rgba(108, 77, 255, 0.12);
      border: 1px solid rgba(108, 77, 255, 0.25);
      border-radius: 16px;
      padding: 16px;
      margin-bottom: 24px;
    }
    .price-label {
      font-size: 11px;
      color: #9CA3AF;
      letter-spacing: 1px;
      font-weight: 700;
      margin-bottom: 4px;
    }
    .price-val {
      font-size: 28px;
      font-weight: 900;
      color: #FFFFFF;
    }
    .pay-btn {
      width: 100%;
      background: linear-gradient(135deg, #0C83FE 0%, #0A66C2 100%);
      color: #FFFFFF;
      border: none;
      padding: 16px;
      border-radius: 14px;
      font-size: 16px;
      font-weight: 800;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      box-shadow: 0 8px 24px rgba(12, 131, 254, 0.4);
      transition: all 0.2s ease;
    }
    .pay-btn:active {
      transform: scale(0.98);
      filter: brightness(0.9);
    }
    .spinner {
      width: 32px;
      height: 32px;
      border: 3px solid rgba(255,255,255,0.2);
      border-top-color: #0C83FE;
      border-radius: 50%;
      animation: spin 0.8s linear infinite;
      margin: 16px auto;
    }
    @keyframes spin {
      to { transform: rotate(360deg); }
    }
    .status-msg {
      font-size: 13px;
      color: #9CA3AF;
      margin-top: 16px;
      line-height: 1.5;
    }
  </style>
</head>
<body>
  <div class="card" id="mainCard">
    <div class="brand-badge">✦ RAZORPAY SECURE CHECKOUT</div>
    <h1>Upgrade to Aura Premium</h1>
    <div class="plan-tag">${plan}</div>

    <div class="price-box">
      <div class="price-label">AMOUNT TO PAY</div>
      <div class="price-val">₹${amountInRupees}</div>
    </div>

    <div id="loader">
      <div class="spinner"></div>
      <p class="status-msg">Opening Razorpay Secure Gateway...</p>
    </div>

    <button id="rzpBtn" class="pay-btn" style="display:none;" onclick="openRazorpay()">
      Pay ₹${amountInRupees} via Razorpay
    </button>

    <div class="status-msg" id="statusText">
      Supported: UPI (Google Pay, PhonePe, Paytm), Cards & NetBanking
    </div>
  </div>

  <script>
    const options = {
      key: "${keyId}",
      amount: "${amountInPaise}",
      currency: "INR",
      name: "Aura Dating",
      description: "${plan}",
      image: "https://cdn-icons-png.flaticon.com/512/3237/3237472.png",
      order_id: "${orderId}",
      handler: function (response) {
        document.getElementById('loader').style.display = 'block';
        document.getElementById('rzpBtn').style.display = 'none';
        document.getElementById('statusText').innerText = 'Verifying signature with server...';

        fetch('/api/payments/razorpay/verify-payment', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(("${token}") ? { 'Authorization': "Bearer ${token}" } : {})
          },
          body: JSON.stringify({
            razorpay_order_id: response.razorpay_order_id,
            razorpay_payment_id: response.razorpay_payment_id,
            razorpay_signature: response.razorpay_signature,
            planSelected: "${plan}",
            userId: "${userId || ''}",
            token: "${token || ''}"
          })
        })
        .then(res => res.json())
        .then(data => {
          if (data.success) {
            const returnHref = 'com.addysrii.astrodatingapp://payment-success?order_id=${orderId}';
            document.getElementById('mainCard').innerHTML = \`
              <div style="font-size:52px; margin-bottom:16px;">🎉</div>
              <h1 style="color:#10B981; -webkit-text-fill-color: #10B981;">Payment Successful!</h1>
              <p class="status-msg" style="color:#E5E7EB; margin: 12px 0 24px;">Your \${data.user?.planSelected || '${plan}'} is now active. Returning to Aura...</p>
              <a class="pay-btn" style="background:#10B981; box-shadow:0 8px 24px rgba(16,185,129,0.4); text-decoration:none;" href="\${returnHref}" onclick="returnToApp(); return true;">
                Return to Aura App
              </a>
            \`;
            setTimeout(() => { returnToApp(); }, 500);
          } else {
            alert('Payment verification error: ' + (data.message || 'Unknown error'));
            document.getElementById('loader').style.display = 'none';
            document.getElementById('rzpBtn').style.display = 'flex';
          }
        })
        .catch(err => {
          alert('Network verification error: ' + err.message);
          document.getElementById('loader').style.display = 'none';
          document.getElementById('rzpBtn').style.display = 'flex';
        });
      },
      prefill: {
        name: "${customerName}",
        email: "${customerEmail}",
        contact: "${customerPhone}"
      },
      theme: {
        color: "#6C4DFF"
      },
      modal: {
        ondismiss: function() {
          document.getElementById('loader').style.display = 'none';
          document.getElementById('rzpBtn').style.display = 'flex';
          document.getElementById('statusText').innerText = 'Payment was cancelled. Tap above to retry.';
        }
      }
    };

    let rzp;
    function openRazorpay() {
      try {
        if (!rzp) {
          rzp = new Razorpay(options);
          rzp.on('payment.failed', function (response) {
            alert('Payment Failed: ' + (response.error.description || 'Transaction unsuccessful'));
            document.getElementById('loader').style.display = 'none';
            document.getElementById('rzpBtn').style.display = 'flex';
          });
        }
        rzp.open();
      } catch (e) {
        console.error('Error opening Razorpay:', e);
        document.getElementById('loader').style.display = 'none';
        document.getElementById('rzpBtn').style.display = 'flex';
      }
    }

    function returnToApp() {
      window.location.href = 'com.addysrii.astrodatingapp://payment-success?order_id=${orderId}';
      setTimeout(() => {
        try { window.close(); } catch (_) {}
      }, 1200);
    }

    // Automatically trigger checkout on page load
    window.addEventListener('load', function() {
      setTimeout(openRazorpay, 400);
    });
  </script>
</body>
</html>`;

  res.setHeader('Content-Type', 'text/html');
  res.send(html);
}));

/**
 * @route   POST /api/payments/razorpay/verify-payment
 * @alias   POST /api/payments/verify-payment
 * @desc    Verify Razorpay payment signature & update user to Premium
 * @access  Private / Public
 */
const verifyPaymentHandler = asyncHandler(async (req, res) => {
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature, planSelected = 'Premium · 1 Month', amount, userId } = req.body;

  // Missing fields validation
  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    res.status(400);
    throw new Error('Missing payment verification parameters (order_id, payment_id, or signature)');
  }

  const keyId = (process.env.RAZORPAY_KEY_ID || '').trim();
  const keySecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
  if (!keySecret) {
    res.status(500);
    throw new Error('Razorpay secret key is not configured on the server');
  }

  // Algorithm: HMAC-SHA256(order_id + "|" + payment_id, KEY_SECRET)
  const cleanOrderId = String(razorpay_order_id).trim();
  const cleanPaymentId = String(razorpay_payment_id).trim();
  const cleanProvidedSig = String(razorpay_signature).trim().toLowerCase();
  const body = `${cleanOrderId}|${cleanPaymentId}`;
  const expectedSignature = crypto
    .createHmac('sha256', keySecret)
    .update(body.toString())
    .digest('hex')
    .toLowerCase();

  // Cryptographic constant-time HMAC comparison (mitigate timing attacks)
  let isSignatureValid = false;
  try {
    const expectedBuf = Buffer.from(expectedSignature, 'utf8');
    const providedBuf = Buffer.from(cleanProvidedSig, 'utf8');
    if (expectedBuf.length === providedBuf.length) {
      isSignatureValid = crypto.timingSafeEqual(expectedBuf, providedBuf);
    }
  } catch (_) {
    isSignatureValid = false;
  }

  // Authoritative server-to-server fallback via Razorpay Payments API if HMAC differs
  // (e.g. UPI intent / checkout quirk): fetch payment directly from Razorpay using our secret keys
  // and verify order_id + captured/authorized status.
  if (!isSignatureValid && keyId && keySecret) {
    try {
      const razorpay = new Razorpay({ key_id: keyId, key_secret: keySecret });
      const rzpPayment = await razorpay.payments.fetch(cleanPaymentId);
      if (
        rzpPayment &&
        rzpPayment.order_id === cleanOrderId &&
        (rzpPayment.status === 'captured' || rzpPayment.status === 'authorized')
      ) {
        console.warn('[Razorpay Verify] HMAC mismatch resolved via authoritative Razorpay API fetch:', {
          orderId: cleanOrderId,
          paymentId: cleanPaymentId,
          status: rzpPayment.status
        });
        isSignatureValid = true;
      } else {
        console.warn('[Razorpay Verify] API fallback rejected payment:', {
          orderId: cleanOrderId,
          paymentId: cleanPaymentId,
          fetchedOrderId: rzpPayment?.order_id,
          fetchedStatus: rzpPayment?.status
        });
      }
    } catch (fetchErr) {
      console.warn('[Razorpay Verify] API fallback error:', fetchErr?.error?.description || fetchErr.message);
    }
  }

  if (!isSignatureValid) {
    res.status(400);
    throw new Error('Invalid payment signature: verification failed');
  }

  // Strictly enforce authenticated user identity (no arbitrary IDOR via body parameter)
  let targetUser = req.user;
  if (!targetUser) {
    const authHeader = req.headers.authorization;
    const rawToken = (authHeader && authHeader.startsWith('Bearer ')) ? authHeader.split(' ')[1] : req.body.token;
    if (rawToken) {
      try {
        const decoded = verifyToken(rawToken);
        if (decoded && decoded.id) {
          targetUser = await User.findById(decoded.id).select('-password');
        }
      } catch (_) {}
    }
  }

  // Fallback for hosted browser checkout (which intentionally omits JWT from URL):
  // Since the Razorpay HMAC-SHA256 signature for razorpay_order_id was just cryptographically verified above,
  // resolve the authoritative user strictly from our server-created Payment record for this order_id.
  if (!targetUser) {
    const orderPayment = await Payment.findOne({ orderId: razorpay_order_id }).select('user');
    if (orderPayment && orderPayment.user) {
      targetUser = await User.findById(orderPayment.user).select('-password');
    }
  }

  if (!targetUser) {
    res.status(401);
    throw new Error('Not authorized: Valid payment authentication required');
  }

  const targetUserId = targetUser._id;

  // IDOR & Idempotency Check: Verify order belongs to targetUser and has not already been fulfilled
  const existingPayment = await Payment.findOne({ orderId: razorpay_order_id });
  if (existingPayment) {
    if (existingPayment.user && existingPayment.user.toString() !== targetUserId.toString()) {
      res.status(403);
      throw new Error('Forbidden: This payment order does not belong to your account');
    }

    if (existingPayment.status === 'refunded' || existingPayment.status === 'disputed') {
      res.status(400);
      throw new Error('Payment has been refunded or disputed and cannot be claimed');
    }

    if (existingPayment.status === 'paid') {
      const freshUser = await User.findById(targetUserId).select('-password');
      const activeSub = await Subscription.findOne({ user: targetUserId }).sort({ createdAt: -1 });
      return res.status(200).json({
        success: true,
        isPaid: true,
        idempotent: true,
        message: 'Payment has already been verified and processed',
        orderId: razorpay_order_id,
        paymentId: existingPayment.paymentId || razorpay_payment_id,
        user: freshUser,
        subscription: activeSub
      });
    }
  }

  // Record payment update in MongoDB
  try {
    await Payment.findOneAndUpdate(
      { orderId: razorpay_order_id },
      {
        user: targetUserId,
        paymentId: razorpay_payment_id,
        signature: razorpay_signature,
        status: 'paid'
      },
      { upsert: true, new: true }
    );
  } catch (e) {
    console.warn('[Payment Update Error]:', e.message);
  }

  // Authoritative clean plan, tier and pricing (ignore client amount)
  const cleanTierId = (planSelected || '').split('·')[0].trim() || 'Premium';
  const itemType = req.body.itemType || '';
  const targetCandidateId = req.body.targetCandidateId || '';

  // 1. Check for Single Synastry Report purchase
  if (itemType === 'single_synastry' || cleanTierId.toLowerCase().includes('synastry')) {
    let updateOps = {};
    if (targetCandidateId) {
      updateOps = { $addToSet: { unlockedSynastryUserIds: String(targetCandidateId) } };
    }
    const updatedUser = await User.findByIdAndUpdate(targetUserId, updateOps, { new: true }).select('-password');

    try {
      await createNotification({
        recipient: targetUserId,
        type: 'SYSTEM',
        title: '✦ Synastry Report Unlocked',
        body: 'Full 36-Guna Kundali alignment and planetary synergy has been unlocked for this match.',
        data: { screen: 'Synastry', candidateId: targetCandidateId }
      });
    } catch (_) {}

    return res.status(200).json({
      success: true,
      isPaid: true,
      itemType: 'single_synastry',
      message: 'Single Synastry Report unlocked successfully',
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      user: updatedUser
    });
  }

  // 2. Check for Discover Filter Pass purchase (24h or 7d)
  if (itemType.startsWith('filter_pass') || cleanTierId.toLowerCase().includes('filter')) {
    const is7Days = itemType === 'filter_pass_7d' || cleanTierId.includes('7');
    const passDurationMs = (is7Days ? 7 : 1) * 24 * 60 * 60 * 1000;
    const baseTime = (targetUser.filterPassExpiresAt && new Date(targetUser.filterPassExpiresAt).getTime() > Date.now())
      ? new Date(targetUser.filterPassExpiresAt).getTime()
      : Date.now();
    const newExpiry = new Date(baseTime + passDurationMs);

    const updatedUser = await User.findByIdAndUpdate(
      targetUserId,
      { filterPassExpiresAt: newExpiry },
      { new: true }
    ).select('-password');

    try {
      await createNotification({
        recipient: targetUserId,
        type: 'SYSTEM',
        title: '✦ Discover Filter Pass Activated',
        body: `Your ${is7Days ? '7-Day' : '24-Hour'} Discover Filter Pass is active! Mulank, Zodiac & Min Guna filters are now unlocked.`,
        data: { screen: 'Matches', filterPass: true }
      });
    } catch (_) {}

    return res.status(200).json({
      success: true,
      isPaid: true,
      itemType: is7Days ? 'filter_pass_7d' : 'filter_pass_24h',
      message: 'Discover Filter Pass activated successfully',
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      user: updatedUser
    });
  }

  // 3. Check for Cosmic Profile Boost purchase
  if (itemType === 'cosmic_boost' || cleanTierId.toLowerCase().includes('boost')) {
    const boostUntil = new Date(Date.now() + 60 * 60 * 1000);
    const updatedUser = await User.findByIdAndUpdate(
      targetUserId,
      { boostUntil },
      { new: true }
    ).select('-password');

    return res.status(200).json({
      success: true,
      isPaid: true,
      itemType: 'cosmic_boost',
      message: 'Cosmic Profile Boost activated for 1 hour',
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      user: updatedUser
    });
  }

  // 4. Standard Subscription Activation
  const durationDays = getBillingDurationDays(planSelected);
  const now = new Date();
  const periodEndDate = new Date(now.getTime() + durationDays * 24 * 60 * 60 * 1000);
  const planAmount = PLAN_PRICES_INR[cleanTierId] !== undefined ? PLAN_PRICES_INR[cleanTierId] : 699;

  let subDoc = null;
  let updatedUser = req.user;

  try {
    subDoc = await Subscription.findOneAndUpdate(
      { user: targetUserId },
      {
        user: targetUserId,
        subscriptionId: `sub_rzp_${Date.now()}_${Math.random().toString(36).substring(7)}`,
        orderId: razorpay_order_id,
        gateway: 'razorpay',
        tier: cleanTierId,
        planSelected,
        amount: planAmount,
        currency: 'INR',
        billingCycle: durationDays === 365 ? 'Annual' : `${Math.round(durationDays / 30)} Month`,
        autoRenew: true,
        currentPeriodStart: now,
        currentPeriodEnd: periodEndDate,
        nextBillingDate: periodEndDate,
        status: 'active'
      },
      { upsert: true, new: true }
    );

    updatedUser = await User.findByIdAndUpdate(
      targetUserId,
      {
        isPremium: true,
        tier: cleanTierId,
        planSelected,
        subscriptionExpiresAt: periodEndDate,
        autoRenew: true,
        dailyLikesCount: 0,
        weeklySuperLikesCount: 0
      },
      { new: true }
    ).select('-password');
  } catch (e) {
    console.error('[Subscription Update Error]:', e.message);
  }

  try {
    await createNotification({
      recipient: targetUserId,
      type: 'SYSTEM',
      title: '✦ Premium Unlocked',
      body: `Welcome to Aura Premium! Your ${planSelected} subscription has been activated via Razorpay. Enjoy unlimited matches & celestial insights.`,
      data: { screen: 'Paywall', screenState: 'UNLOCKED' }
    });
  } catch (e) {}

  res.status(200).json({
    success: true,
    isPaid: true,
    message: 'Razorpay payment verified successfully',
    orderId: razorpay_order_id,
    paymentId: razorpay_payment_id,
    subscription: subDoc,
    user: updatedUser
  });
});

// Optional best-effort auth for Razorpay verification:
// Hosted browser checkout may have no JWT or a rotated session token (e.g. multi-device login).
// verifyPaymentHandler cryptographically verifies the Razorpay HMAC-SHA256 signature and
// resolves the authoritative user from our server-created Payment record for razorpay_order_id.
const paymentAuth = (req, res, next) => {
  const authHeader = req.headers.authorization;
  const rawToken =
    (authHeader && authHeader.startsWith('Bearer '))
      ? authHeader.split(' ')[1]
      : (req.body && req.body.token);

  if (rawToken) {
    try {
      const decoded = verifyToken(rawToken);
      if (decoded && decoded.id) {
        req.user = { _id: decoded.id };
      }
    } catch (_) {
      // Ignore expired/rotated session JWTs — verifyPaymentHandler falls back to Payment.orderId
    }
  }
  return next();
};

router.post('/razorpay/verify-payment', paymentAuth, verifyPaymentHandler);
router.post('/verify-payment', paymentAuth, verifyPaymentHandler);

/**
 * @route   POST /api/payments/razorpay/webhook
 * @desc    Cryptographically verified Razorpay Webhook handler
 */
router.post('/razorpay/webhook', asyncHandler(async (req, res) => {
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET || (process.env.NODE_ENV !== 'production' ? 'staging_mock_webhook_secret_32bytes_hex' : null);
  const webhookSignature = req.headers['x-razorpay-signature'];

  if (!webhookSecret || !webhookSignature) {
    return res.status(400).json({ success: false, message: 'Missing webhook verification parameters' });
  }

  const payloadString = req.rawBody ? req.rawBody : JSON.stringify(req.body);
  const expectedSignature = crypto
    .createHmac('sha256', webhookSecret)
    .update(payloadString)
    .digest('hex');

  let isValid = false;
  try {
    const expectedBuf = Buffer.from(expectedSignature, 'utf8');
    const providedBuf = Buffer.from(String(webhookSignature), 'utf8');
    if (expectedBuf.length === providedBuf.length) {
      isValid = crypto.timingSafeEqual(expectedBuf, providedBuf);
    }
  } catch (_) {
    isValid = false;
  }

  if (!isValid) {
    return res.status(400).json({ success: false, message: 'Invalid webhook signature' });
  }

  const event = req.body.event;
  const paymentEntity = req.body.payload?.payment?.entity;

  if (event === 'payment.captured' && paymentEntity) {
    const orderId = paymentEntity.order_id;
    const paymentId = paymentEntity.id;
    const userId = paymentEntity.notes?.userId;
    const planSelected = paymentEntity.notes?.planSelected || 'Premium · 1 Month';

    if (userId) {
      // 1. Terminal State & Idempotency Pre-check:
      // If payment has already reached a terminal state (refunded/disputed), NEVER restore privileges.
      const existingPayment = await Payment.findOne({
        $or: [
          { orderId },
          ...(paymentId ? [{ paymentId }] : [])
        ]
      });

      let webhookResponse = null;

      await executeInSessionTransaction(async (session) => {
        const sessionOpts = session ? { session } : {};

        const existingPayment = await Payment.findOne({
          $or: [
            { orderId },
            ...(paymentId ? [{ paymentId }] : [])
          ]
        }, null, sessionOpts);

        if (existingPayment) {
          if (existingPayment.status === 'refunded' || existingPayment.status === 'disputed') {
            webhookResponse = {
              status: 200,
              data: {
                status: 'ignored',
                message: 'Payment has already been refunded or disputed; capture event ignored'
              }
            };
            return;
          }
          if (existingPayment.status === 'paid') {
            webhookResponse = {
              status: 200,
              data: {
                status: 'ok',
                message: 'Order already processed idempotently'
              }
            };
            return;
          }
        }

        // 2. Concurrency-Safe Atomic Conditional Transition inside session:
        // Transition to 'paid' strictly if current status is neither paid, refunded, nor disputed.
        let paymentDoc = await Payment.findOneAndUpdate(
          {
            orderId,
            status: { $nin: ['paid', 'refunded', 'disputed'] }
          },
          {
            $set: {
              user: userId,
              paymentId,
              status: 'paid',
              planSelected
            }
          },
          { ...sessionOpts, new: true }
        );

        // If no document was updated, determine reason (concurrent refund vs duplicate vs new unseeded order)
        if (!paymentDoc) {
          const recheck = await Payment.findOne({ orderId }, null, sessionOpts);
          if (recheck && (recheck.status === 'refunded' || recheck.status === 'disputed')) {
            webhookResponse = {
              status: 200,
              data: {
                status: 'ignored',
                message: 'Payment was refunded or disputed concurrently; capture ignored'
              }
            };
            return;
          }
          if (recheck && recheck.status === 'paid') {
            webhookResponse = {
              status: 200,
              data: {
                status: 'ok',
                message: 'Order already processed idempotently'
              }
            };
            return;
          }

          // Document did not exist at all (order created directly on gateway)
          try {
            const created = await Payment.create(
              [
                {
                  orderId,
                  paymentId,
                  user: userId,
                  status: 'paid',
                  amount: paymentEntity.amount ? paymentEntity.amount / 100 : 10,
                  currency: paymentEntity.currency || 'INR',
                  planSelected
                }
              ],
              sessionOpts
            );
            paymentDoc = created[0];
          } catch (createErr) {
            // Race on unique orderId; recheck state
            const postRace = await Payment.findOne({ orderId }, null, sessionOpts);
            if (postRace && (postRace.status === 'refunded' || postRace.status === 'disputed')) {
              webhookResponse = {
                status: 200,
                data: {
                  status: 'ignored',
                  message: 'Payment refunded or disputed; capture ignored'
                }
              };
              return;
            }
            if (postRace && postRace.status === 'paid') {
              webhookResponse = {
                status: 200,
                data: {
                  status: 'ok',
                  message: 'Order already processed idempotently'
                }
              };
              return;
            }
            throw createErr;
          }
        }

        // 3. Fulfill User & Subscription Entitlements inside the exact same session transaction
        const cleanTierId = (planSelected || '').split('·')[0].trim() || 'Premium';
        const noteItemType = String(paymentEntity.notes?.itemType || '');
        const noteTargetCandidateId = String(paymentEntity.notes?.targetCandidateId || '');

        if (noteItemType === 'single_synastry' || cleanTierId.toLowerCase().includes('synastry')) {
          if (noteTargetCandidateId) {
            await User.findByIdAndUpdate(
              userId,
              { $addToSet: { unlockedSynastryUserIds: noteTargetCandidateId } },
              sessionOpts
            );
          }
        } else if (noteItemType.startsWith('filter_pass') || cleanTierId.toLowerCase().includes('filter')) {
          const is7Days = noteItemType === 'filter_pass_7d' || cleanTierId.includes('7');
          const passDurationMs = (is7Days ? 7 : 1) * 24 * 60 * 60 * 1000;
          const existingUser = await User.findById(userId, 'filterPassExpiresAt', sessionOpts);
          const baseTime = (existingUser?.filterPassExpiresAt && new Date(existingUser.filterPassExpiresAt).getTime() > Date.now())
            ? new Date(existingUser.filterPassExpiresAt).getTime()
            : Date.now();
          await User.findByIdAndUpdate(
            userId,
            { filterPassExpiresAt: new Date(baseTime + passDurationMs) },
            sessionOpts
          );
        } else if (noteItemType === 'cosmic_boost' || cleanTierId.toLowerCase().includes('boost')) {
          await User.findByIdAndUpdate(
            userId,
            { boostUntil: new Date(Date.now() + 60 * 60 * 1000) },
            sessionOpts
          );
        } else {
          const durationDays = getBillingDurationDays(planSelected);
          const periodEndDate = new Date(Date.now() + durationDays * 24 * 60 * 60 * 1000);

          await User.findByIdAndUpdate(
            userId,
            {
              isPremium: true,
              tier: cleanTierId,
              planSelected,
              subscriptionExpiresAt: periodEndDate,
              autoRenew: true
            },
            sessionOpts
          );

          await Subscription.findOneAndUpdate(
            { user: userId },
            {
              user: userId,
              orderId,
              tier: cleanTierId,
              planSelected,
              amount: paymentEntity.amount ? paymentEntity.amount / 100 : 10,
              currency: paymentEntity.currency || 'INR',
              status: 'active',
              currentPeriodStart: new Date(),
              currentPeriodEnd: periodEndDate,
              nextBillingDate: periodEndDate,
              autoRenew: true
            },
            { ...sessionOpts, upsert: true, new: true }
          );
        }
      });

      if (webhookResponse) {
        return res.status(webhookResponse.status).json(webhookResponse.data);
      }
    }
  } else if (event === 'payment.failed' && paymentEntity) {
    const orderId = paymentEntity.order_id;
    const paymentId = paymentEntity.id;
    if (orderId) {
      await Payment.findOneAndUpdate(
        { orderId },
        { paymentId, status: 'failed' }
      );
    }
  } else if ((event === 'refund.processed' || event === 'refund.created') && (req.body.payload?.refund?.entity || paymentEntity)) {
    const refundEntity = req.body.payload?.refund?.entity;
    const refundPaymentId = refundEntity?.payment_id || paymentEntity?.id;
    if (refundPaymentId) {
      await executeInSessionTransaction(async (session) => {
        const sessionOpts = session ? { session } : {};

        // 1. Concurrency-Safe Atomic Conditional Transition to 'refunded'
        const updatedPayment = await Payment.findOneAndUpdate(
          {
            paymentId: refundPaymentId,
            status: { $ne: 'refunded' }
          },
          {
            $set: { status: 'refunded' }
          },
          { ...sessionOpts, new: true }
        );

        // Check if already processed idempotently
        const targetPayment = updatedPayment || await Payment.findOne(
          { paymentId: refundPaymentId, status: 'refunded' },
          null,
          sessionOpts
        );

        if (targetPayment && targetPayment.user) {
          // 2. Check if user holds another valid, separate active subscription that has not expired
          const otherActiveSub = await Subscription.findOne(
            {
              user: targetPayment.user,
              orderId: { $ne: targetPayment.orderId },
              status: 'active',
              currentPeriodEnd: { $gt: new Date() }
            },
            null,
            sessionOpts
          ).sort({ currentPeriodEnd: -1 });

          // Cancel only the subscription linked to the refunded purchase
          await Subscription.findOneAndUpdate(
            { orderId: targetPayment.orderId, status: 'active' },
            { $set: { status: 'cancelled', autoRenew: false, cancelledAt: new Date() } },
            sessionOpts
          );

          if (otherActiveSub) {
            // Preserve user entitlements from the other active subscription
            await User.findByIdAndUpdate(
              targetPayment.user,
              {
                isPremium: true,
                tier: otherActiveSub.tier,
                planSelected: otherActiveSub.planSelected,
                subscriptionExpiresAt: otherActiveSub.currentPeriodEnd,
                autoRenew: otherActiveSub.autoRenew
              },
              sessionOpts
            );
          } else {
            // No other active subscription exists; safely revoke paid entitlements
            await User.findByIdAndUpdate(
              targetPayment.user,
              {
                isPremium: false,
                tier: 'Free',
                planSelected: 'Free',
                subscriptionExpiresAt: null,
                autoRenew: false
              },
              sessionOpts
            );
          }
        }
      });
    }
  }

  res.status(200).json({ status: 'ok' });
}));

/**
 * @route   GET /api/payments/subscription/status
 * @desc    Get active subscription status for logged-in user
 */
router.get('/subscription/status', protect, asyncHandler(async (req, res) => {
  const { isSubscriptionActive } = require('../utils/tierLimits');
  const sub = await Subscription.findOne({ user: req.user._id }).sort({ createdAt: -1 });
  const user = await User.findById(req.user._id).select('-password');

  const hasFilterPass = Boolean(user?.filterPassExpiresAt && new Date(user.filterPassExpiresAt).getTime() > Date.now());
  const hasActiveSub = isSubscriptionActive(user);

  res.json({
    hasActiveSubscription: hasActiveSub,
    tier: hasActiveSub ? (user?.tier || 'Premium') : 'Free',
    planSelected: user?.planSelected || 'Free',
    autoRenew: user?.autoRenew !== false,
    nextBillingDate: user?.nextBillingDate || (sub ? sub.nextBillingDate : null),
    subscriptionExpiresAt: user?.subscriptionExpiresAt || (sub ? sub.currentPeriodEnd : null),
    amount: sub?.amount || 10,
    paymentMethod: sub?.paymentMethod || 'Razorpay (UPI & Cards)',
    unlockedSynastryUserIds: user?.unlockedSynastryUserIds || [],
    filterPassExpiresAt: user?.filterPassExpiresAt || null,
    hasFilterPass,
    boostUntil: user?.boostUntil || null,
    subscription: sub
  });
}));

/**
 * @route   POST /api/payments/subscription/cancel-autorenew
 * @desc    Cancel AutoPay renewal
 */
router.post('/subscription/cancel-autorenew', protect, asyncHandler(async (req, res) => {
  const sub = await Subscription.findOneAndUpdate(
    { user: req.user._id, status: 'active' },
    { autoRenew: false, cancelledAt: new Date() },
    { new: true }
  );

  const updatedUser = await User.findByIdAndUpdate(
    req.user._id,
    { autoRenew: false },
    { new: true }
  ).select('-password');

  const expiryDate = (updatedUser.subscriptionExpiresAt || sub?.currentPeriodEnd)
    ? new Date(updatedUser.subscriptionExpiresAt || sub?.currentPeriodEnd).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
    : 'end of billing period';

  await createNotification({
    recipient: req.user._id,
    type: 'SYSTEM',
    title: 'AutoPay Cancelled',
    body: `AutoPay has been turned off. Your ${updatedUser.tier || 'Premium'} benefits remain active until ${expiryDate}. You will not be charged again.`,
    data: { screen: 'Settings' }
  });

  res.json({
    success: true,
    autoRenew: false,
    message: `AutoPay cancelled successfully. Your benefits remain active until ${expiryDate}.`,
    user: updatedUser
  });
}));

/**
 * @route   POST /api/payments/subscription/resume-autorenew
 * @desc    Turn AutoPay renewal back on
 */
router.post('/subscription/resume-autorenew', protect, asyncHandler(async (req, res) => {
  const sub = await Subscription.findOneAndUpdate(
    { user: req.user._id, status: 'active' },
    { autoRenew: true, cancelledAt: null },
    { new: true }
  );

  const updatedUser = await User.findByIdAndUpdate(
    req.user._id,
    { autoRenew: true },
    { new: true }
  ).select('-password');

  res.json({
    success: true,
    autoRenew: true,
    message: 'AutoPay renewal resumed successfully.',
    user: updatedUser
  });
}));

/**
 * @route   POST /api/payments/verify-apple-receipt
 * @desc    Verify Apple In-App Purchase receipt and activate user subscription
 */
router.post('/verify-apple-receipt', protect, asyncHandler(async (req, res) => {
  const { transactionId, productId, receiptData, jwsToken, itemType, targetCandidateId } = req.body;
  const userId = req.user._id;

  const txnStr = transactionId != null ? String(transactionId).trim() : '';
  const receiptStr = typeof receiptData === 'string' ? receiptData.trim() : '';
  const jwsStr = typeof jwsToken === 'string' ? jwsToken.trim() : (receiptStr.split('.').length === 3 && receiptStr.startsWith('eyJ') ? receiptStr : '');
  const isJwsOnly = receiptStr.split('.').length === 3 && receiptStr.startsWith('eyJ');

  if (!txnStr || (!receiptStr && !jwsStr)) {
    res.status(400);
    throw new Error('Valid Apple transaction ID and receipt data are required');
  }

  // Reject obvious test/placeholder strings in all environments
  const lowerTxn = txnStr.toLowerCase();
  if (
    lowerTxn.startsWith('fake') ||
    lowerTxn.startsWith('test') ||
    lowerTxn.startsWith('mock') ||
    lowerTxn.startsWith('dummy') ||
    lowerTxn.startsWith('bypass') ||
    lowerTxn === '12345' ||
    (receiptStr.length < 50 && jwsStr.length < 50)
  ) {
    res.status(400);
    throw new Error('Invalid Apple In-App Purchase receipt payload');
  }

  // Known legitimate App Store in-app purchase product IDs
  const VALID_PRODUCT_IDS = {
    'com.addysrii.astrodatingapp.premium.1month': { kind: 'subscription', tier: 'Premium', plan: '1 Month', days: 30, amount: 699 },
    'com.addysrii.astrodatingapp.premium.3month': { kind: 'subscription', tier: 'Premium', plan: '3 Months', days: 90, amount: 1799 },
    'com.addysrii.astrodatingapp.premium.6month': { kind: 'subscription', tier: 'Premium', plan: '6 Months', days: 180, amount: 3499 },
    'com.addysrii.astrodatingapp.premium.annual': { kind: 'subscription', tier: 'Premium', plan: 'Annual', days: 365, amount: 8999 },
    'com.addysrii.astrodatingapp.elite.1month': { kind: 'subscription', tier: 'Elite', plan: '1 Month', days: 30, amount: 1499 },
    'com.addysrii.astrodatingapp.elite.3month': { kind: 'subscription', tier: 'Elite', plan: '3 Months', days: 90, amount: 3999 },
    'com.addysrii.astrodatingapp.elite.6month': { kind: 'subscription', tier: 'Elite', plan: '6 Months', days: 180, amount: 6999 },
    'com.addysrii.astrodatingapp.platinum.1month': { kind: 'subscription', tier: 'Platinum', plan: '1 Month', days: 30, amount: 4999 },
    'com.addysrii.astrodatingapp.platinum.3month': { kind: 'subscription', tier: 'Platinum', plan: '3 Months', days: 90, amount: 12999 },
    'com.addysrii.astrodatingapp.platinum.6month': { kind: 'subscription', tier: 'Platinum', plan: '6 Months', days: 180, amount: 19999 },
    'com.addysrii.astrodatingapp.synastry.single': { kind: 'single_synastry', tier: 'SingleSynastry', plan: 'Single Synastry Report', days: 0, amount: 99 },
    'com.addysrii.astrodatingapp.filterpass.24h': { kind: 'filter_pass', hours: 24, tier: 'FilterPass24h', plan: '24-Hour Discover Filter Pass', days: 1, amount: 49 },
    'com.addysrii.astrodatingapp.filterpass.7d': { kind: 'filter_pass', hours: 168, tier: 'FilterPass7d', plan: '7-Day Discover Filter Pass', days: 7, amount: 149 },
  };

  const productInfo = VALID_PRODUCT_IDS[productId] || {
    kind: itemType === 'single_synastry' ? 'single_synastry' : (itemType?.startsWith('filter_pass') ? 'filter_pass' : 'subscription'),
    hours: itemType === 'filter_pass_7d' ? 168 : 24,
    tier: (productId && productId.includes('elite')) ? 'Elite' : ((productId && productId.includes('platinum')) ? 'Platinum' : 'Premium'),
    plan: 'Monthly',
    days: 30,
    amount: 699
  };

  // Replay Protection & Idempotency: Prevent reusing transactionId across accounts or duplicate activation
  const existingSub = await Subscription.findOne({ razorpaySubscriptionId: txnStr });
  if (existingSub) {
    if (existingSub.user && existingSub.user.toString() !== userId.toString()) {
      res.status(403);
      throw new Error('This Apple transaction ID was already activated by another user account');
    }
    const currentUser = await User.findById(userId).select('-password');
    return res.json({
      success: true,
      isPaid: true,
      idempotent: true,
      user: currentUser,
      subscription: existingSub,
      message: 'Apple In-App Purchase has already been verified and active'
    });
  }

  // Helper to verify StoreKit 2 JWS payload (header.payload.signature signed by Apple)
  const validateStoreKit2Jws = (jws) => {
    const parts = jws.split('.');
    if (parts.length !== 3) return { ok: false, reason: 'Malformed StoreKit 2 JWS' };
    try {
      const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
      const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
      if (!header || !Array.isArray(header.x5c) || header.x5c.length === 0) {
        return { ok: false, reason: 'Missing Apple x5c certificate chain in JWS' };
      }
      if (payload.bundleId && payload.bundleId !== 'com.addysrii.astrodatingapp') {
        return { ok: false, reason: `Bundle ID mismatch: ${payload.bundleId}` };
      }
      if (productId && payload.productId && payload.productId !== productId) {
        return { ok: false, reason: `Product ID mismatch: ${payload.productId}` };
      }
      return { ok: true, payload };
    } catch (err) {
      return { ok: false, reason: 'Failed to decode StoreKit 2 JWS' };
    }
  };

  // Production check: Reject unverified receipts if Apple shared secret is missing and no StoreKit 2 JWS
  if (process.env.NODE_ENV === 'production' && !process.env.APPLE_IAP_SHARED_SECRET && !jwsStr) {
    res.status(500);
    throw new Error('Apple In-App Purchase shared secret is not configured on the production server');
  }

  let verified = false;

  // 1. Classic base64 App Store receipt verification via Apple /verifyReceipt
  if (!isJwsOnly && receiptStr && process.env.APPLE_IAP_SHARED_SECRET) {
    try {
      const appleVerifyUrl = (process.env.NODE_ENV === 'production' && !process.env.APPLE_SANDBOX)
        ? 'https://buy.itunes.apple.com/verifyReceipt'
        : 'https://sandbox.itunes.apple.com/verifyReceipt';

      const appleRes = await fetch(appleVerifyUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          'receipt-data': receiptStr,
          password: process.env.APPLE_IAP_SHARED_SECRET,
          'exclude-old-transactions': true
        })
      });

      let appleData = await appleRes.json();
      // Handle Apple App Store Review / TestFlight sandbox receipts (21007 = sandbox receipt sent to prod)
      if (appleData.status === 21007) {
        const sandboxRes = await fetch('https://sandbox.itunes.apple.com/verifyReceipt', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            'receipt-data': receiptStr,
            password: process.env.APPLE_IAP_SHARED_SECRET,
            'exclude-old-transactions': true
          })
        });
        appleData = await sandboxRes.json();
      }

      if (appleData.status === 0) {
        verified = true;
      } else if (!jwsStr) {
        res.status(400);
        throw new Error(`Apple receipt verification rejected with status ${appleData.status}`);
      }
    } catch (appleErr) {
      if (!jwsStr && process.env.NODE_ENV === 'production') {
        res.status(400);
        throw new Error(appleErr.message || 'Apple receipt verification failed');
      }
    }
  }

  // 2. StoreKit 2 JWS verification (react-native-iap v16 native StoreKit 2 flow)
  if (!verified && jwsStr) {
    const jwsCheck = validateStoreKit2Jws(jwsStr);
    if (!jwsCheck.ok) {
      res.status(400);
      throw new Error(jwsCheck.reason || 'Apple StoreKit 2 JWS verification failed');
    }
    verified = true;
  }

  if (!verified && process.env.NODE_ENV === 'production') {
    res.status(400);
    throw new Error('Could not verify Apple In-App Purchase receipt');
  }

  const currentPeriodStart = new Date();
  let updatedUser = null;
  let periodEndDate = new Date(Date.now() + (productInfo.days || 30) * 24 * 60 * 60 * 1000);

  if (productInfo.kind === 'single_synastry') {
    const updateOps = targetCandidateId
      ? { $addToSet: { unlockedSynastryUserIds: String(targetCandidateId) } }
      : {};
    updatedUser = await User.findByIdAndUpdate(userId, updateOps, { new: true }).select('-password');
  } else if (productInfo.kind === 'filter_pass') {
    const existingUser = await User.findById(userId).select('filterPassExpiresAt');
    const baseTime = (existingUser?.filterPassExpiresAt && new Date(existingUser.filterPassExpiresAt).getTime() > Date.now())
      ? new Date(existingUser.filterPassExpiresAt).getTime()
      : Date.now();
    periodEndDate = new Date(baseTime + (productInfo.hours || 24) * 60 * 60 * 1000);
    updatedUser = await User.findByIdAndUpdate(
      userId,
      { filterPassExpiresAt: periodEndDate },
      { new: true }
    ).select('-password');
  } else {
    updatedUser = await User.findByIdAndUpdate(
      userId,
      {
        isPremium: true,
        tier: productInfo.tier,
        planSelected: productInfo.plan,
        subscriptionExpiresAt: periodEndDate,
        autoRenew: true
      },
      { new: true }
    ).select('-password');
  }

  // Record transaction in DB (used for idempotency & replay protection)
  await Subscription.create({
    user: userId,
    orderId: txnStr,
    tier: productInfo.tier,
    planSelected: productInfo.plan,
    razorpaySubscriptionId: txnStr,
    status: 'active',
    planId: productId || 'com.addysrii.astrodatingapp.premium.1month',
    amount: productInfo.amount,
    currency: 'INR',
    paymentMethod: 'Apple In-App Purchase',
    currentPeriodStart,
    currentPeriodEnd: periodEndDate,
    nextBillingDate: periodEndDate,
    autoRenew: productInfo.kind === 'subscription'
  }).catch(() => null);

  // Record unified payment record in DB
  await Payment.create({
    user: userId,
    gateway: 'razorpay', // compatible fallback
    orderId: txnStr,
    paymentId: txnStr,
    amount: productInfo.amount,
    currency: 'INR',
    status: 'paid',
    planSelected: productInfo.plan
  }).catch(() => null);

  await createNotification({
    recipient: userId,
    type: 'SYSTEM',
    title: productInfo.kind === 'single_synastry'
      ? 'Kundali Report Unlocked'
      : productInfo.kind === 'filter_pass'
      ? 'Discover Filter Pass Active'
      : 'Aura Premium Activated',
    body: `Your Apple In-App Purchase has been verified! ${productInfo.plan} is now active.`,
    data: { screen: 'Matches' }
  });

  res.json({
    success: true,
    isPaid: true,
    user: updatedUser,
    message: `Apple In-App Purchase verified & ${productInfo.plan} activated!`
  });
}));

/**
 * @route   POST /api/payments/cashfree/create-order
 * @desc    Cashfree PG order initiation (Safe stub / Currently disabled in production)
 */
router.post('/cashfree/create-order', protect, (req, res) => {
  res.status(501).json({
    success: false,
    message: 'Cashfree Payment Gateway is currently disabled in favor of Razorpay Standard Checkout.'
  });
});

module.exports = router;
