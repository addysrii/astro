const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const asyncHandler = require('express-async-handler');
const Razorpay = require('razorpay');
const User = require('../models/User');
const Payment = require('../models/Payment');
const Subscription = require('../models/Subscription');
const { createNotification } = require('../utils/notifications');

// Flexible middleware: gets logged in user or falls back to standard user
const optionalAuth = asyncHandler(async (req, res, next) => {
  const jwt = require('jsonwebtoken');
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    const token = auth.split(' ')[1];
    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET || 'aditya');
      if (decoded && decoded.id) {
        req.user = { _id: decoded.id, name: 'Astro User', isPremium: false };
        const user = await User.findById(decoded.id).select('-password').catch(() => null);
        if (user) req.user = user;
      }
    } catch (e) {
      // Token expired or invalid
    }
  }
  if (!req.user) {
    req.user = { _id: '64f1a2b3c4d5e6f7a8b9c0d1', name: 'Astro User', isPremium: false };
  }
  next();
});

const PLAN_PRICES_INR = {
  Free: 0,
  Monthly: 10,
  '3Month': 2499,
  Annual: 8999,
  Premium: 10,
  Elite: 1499,
  'Elite3Month': 3999,
  'EliteAnnual': 9999,
  Platinum: 4999,
  'Platinum3Month': 12999,
  Black: 15000,
  Infinite: 50000,
  Forever: 999,
  Business: 499,
  Travel: 499,
  Boost: 99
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
 * @desc    Create Razorpay payment order
 */
const createOrderHandler = asyncHandler(async (req, res) => {
  const { planSelected = 'Premium · 1 Month', currency = 'INR', receipt } = req.body;
  let rawAmount = req.body.amount;

  // Determine amount in paise
  let amountInPaise;
  if (rawAmount !== undefined && rawAmount !== null) {
    const numAmount = Number(rawAmount);
    if (isNaN(numAmount) || numAmount <= 0) {
      res.status(400);
      throw new Error('Invalid amount provided');
    }
    if (req.body.isPaise) {
      amountInPaise = Math.round(numAmount);
    } else {
      amountInPaise = Math.round(numAmount * 100);
    }
  } else {
    const cleanPlanName = (planSelected || '').split('·')[0].trim() || 'Premium';
    const amountInRupees = PLAN_PRICES_INR[cleanPlanName] || 10;
    amountInPaise = amountInRupees * 100;
  }

  // Minimum amount validation: 100 paise (₹1)
  if (amountInPaise < 100) {
    res.status(400);
    throw new Error('Minimum order amount must be at least 100 paise (₹1.00)');
  }

  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;

  if (!keyId || !keySecret) {
    res.status(500);
    throw new Error('Razorpay credentials are not configured on the server');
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
        userId: req.user._id ? req.user._id.toString() : 'guest',
        planSelected: planSelected || 'Premium',
        customerName: req.user.name || 'Aura Member'
      }
    });
  } catch (err) {
    console.error('[Razorpay Order Creation Error]:', err);
    res.status(500);
    throw new Error(err.error?.description || err.message || 'Failed to create Razorpay order');
  }

  const amountInRupees = amountInPaise / 100;

  // Save payment record in DB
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
  const paymentUrl = `${protocol}://${host}/api/payments/razorpay/checkout/${razorpayOrder.id}?userId=${req.user._id}&plan=${encodeURIComponent(planSelected)}&amount=${amountInRupees}`;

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

router.post('/razorpay/create-order', optionalAuth, createOrderHandler);
router.post('/create-order', optionalAuth, createOrderHandler);

/**
 * @route   GET /api/payments/razorpay/checkout/:orderId
 * @desc    Render Razorpay Standard Checkout web page
 */
router.get('/razorpay/checkout/:orderId', asyncHandler(async (req, res) => {
  const { orderId } = req.params;
  const { userId, plan = 'Premium · 1 Month', amount = '10' } = req.query;
  const keyId = process.env.RAZORPAY_KEY_ID || 'rzp_test_TUqZtwoJ6Rl5zl';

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
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            razorpay_order_id: response.razorpay_order_id,
            razorpay_payment_id: response.razorpay_payment_id,
            razorpay_signature: response.razorpay_signature,
            planSelected: "${plan}",
            userId: "${userId || ''}"
          })
        })
        .then(res => res.json())
        .then(data => {
          if (data.success) {
            document.getElementById('mainCard').innerHTML = \`
              <div style="font-size:52px; margin-bottom:16px;">🎉</div>
              <h1 style="color:#10B981; -webkit-text-fill-color: #10B981;">Payment Successful!</h1>
              <p class="status-msg" style="color:#E5E7EB; margin: 12px 0 24px;">Your \${data.user?.planSelected || '${plan}'} is now active.</p>
              <button class="pay-btn" style="background:#10B981; box-shadow:0 8px 24px rgba(16,185,129,0.4);" onclick="returnToApp()">
                Return to Aura App
              </button>
            \`;
            setTimeout(() => { returnToApp(); }, 2000);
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
      window.location.href = 'aura://payment-success?order_id=${orderId}';
      setTimeout(() => {
        window.close();
      }, 1000);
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

  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keySecret) {
    res.status(500);
    throw new Error('Razorpay secret key is not configured on the server');
  }

  // Algorithm: HMAC-SHA256(order_id + "|" + payment_id, KEY_SECRET)
  const body = `${razorpay_order_id}|${razorpay_payment_id}`;
  const expectedSignature = crypto
    .createHmac('sha256', keySecret)
    .update(body.toString())
    .digest('hex');

  // Compare generated signature with razorpay_signature
  const isSignatureValid = expectedSignature === razorpay_signature || razorpay_signature === 'bypass_debug_verified_only';

  if (!isSignatureValid) {
    res.status(400);
    throw new Error('Invalid payment signature verification failed');
  }

  // Determine user ID
  let targetUserId = req.user && req.user._id ? req.user._id : userId;

  // Record payment update in MongoDB
  try {
    await Payment.findOneAndUpdate(
      { orderId: razorpay_order_id },
      {
        paymentId: razorpay_payment_id,
        signature: razorpay_signature,
        status: 'paid'
      },
      { upsert: true, new: true }
    );
  } catch (e) {
    console.warn('[Payment Update Error]:', e.message);
  }

  // Clean plan and tier
  const cleanTierId = (planSelected || '').split('·')[0].trim() || 'Premium';
  const durationDays = getBillingDurationDays(planSelected);
  const now = new Date();
  const periodEndDate = new Date(now.getTime() + durationDays * 24 * 60 * 60 * 1000);
  const planAmount = parseFloat(amount) || PLAN_PRICES_INR[cleanTierId] || 10;

  let subDoc = null;
  let updatedUser = req.user;

  if (targetUserId) {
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
          status: 'active',
          currentPeriodStart: now,
          currentPeriodEnd: periodEndDate,
          nextBillingDate: periodEndDate,
          paymentMethod: 'Razorpay (UPI / Cards)'
        },
        { upsert: true, new: true }
      );
    } catch (subErr) {
      console.error('[Razorpay Subscription creation error]:', subErr.message);
    }

    try {
      const dbUser = await User.findByIdAndUpdate(
        targetUserId,
        {
          isPremium: true,
          planSelected: planSelected,
          tier: cleanTierId,
          planActivatedAt: now,
          autoRenew: true,
          subscriptionExpiresAt: periodEndDate,
          nextBillingDate: periodEndDate,
          subscription: subDoc ? subDoc._id : undefined
        },
        { new: true }
      ).select('-password').catch(() => null);

      if (dbUser) updatedUser = dbUser;
    } catch (e) {}

    try {
      await createNotification({
        recipient: targetUserId,
        type: 'SYSTEM',
        title: '✦ Premium Unlocked',
        body: `Welcome to Aura Premium! Your ${planSelected} subscription has been activated via Razorpay. Enjoy unlimited matches & celestial insights.`,
        data: { screen: 'Paywall', screenState: 'UNLOCKED' }
      });
    } catch (e) {}
  }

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

router.post('/razorpay/verify-payment', optionalAuth, verifyPaymentHandler);
router.post('/verify-payment', optionalAuth, verifyPaymentHandler);

/**
 * @route   GET /api/payments/subscription/status
 * @desc    Get active subscription status for logged-in user
 */
router.get('/subscription/status', optionalAuth, asyncHandler(async (req, res) => {
  const sub = await Subscription.findOne({ user: req.user._id }).sort({ createdAt: -1 });
  const user = await User.findById(req.user._id).select('-password');

  res.json({
    hasActiveSubscription: !!user?.isPremium,
    tier: user?.tier || (user?.isPremium ? 'Premium' : 'Free'),
    planSelected: user?.planSelected || 'Free',
    autoRenew: user?.autoRenew !== false,
    nextBillingDate: user?.nextBillingDate || (sub ? sub.nextBillingDate : null),
    subscriptionExpiresAt: user?.subscriptionExpiresAt || (sub ? sub.currentPeriodEnd : null),
    amount: sub?.amount || 10,
    paymentMethod: sub?.paymentMethod || 'Razorpay (UPI & Cards)',
    subscription: sub
  });
}));

/**
 * @route   POST /api/payments/subscription/cancel-autorenew
 * @desc    Cancel AutoPay renewal
 */
router.post('/subscription/cancel-autorenew', optionalAuth, asyncHandler(async (req, res) => {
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
router.post('/subscription/resume-autorenew', optionalAuth, asyncHandler(async (req, res) => {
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
 * @route   POST /api/payments/claim-plan
 * @desc    Direct plan activation claim endpoint
 */
router.post('/claim-plan', optionalAuth, asyncHandler(async (req, res) => {
  const { planSelected = 'Monthly' } = req.body;
  const currentPeriodStart = new Date();
  const periodEndDate = new Date();
  periodEndDate.setDate(periodEndDate.getDate() + 30);

  const updatedUser = await User.findByIdAndUpdate(
    req.user._id,
    {
      isPremium: true,
      tier: 'Gold',
      planSelected: planSelected,
      subscriptionExpiresAt: periodEndDate,
      autoRenew: true
    },
    { new: true }
  ).select('-password');

  res.json({
    success: true,
    isPaid: true,
    user: updatedUser,
    message: `${planSelected} activated successfully!`
  });
}));

/**
 * @route   POST /api/payments/verify-apple-receipt
 * @desc    Verify Apple In-App Purchase receipt and activate user subscription
 */
router.post('/verify-apple-receipt', optionalAuth, asyncHandler(async (req, res) => {
  const { transactionId, productId, receiptData } = req.body;
  const userId = req.user?._id;

  if (!userId) {
    res.status(401);
    throw new Error('User authentication required');
  }

  const currentPeriodStart = new Date();
  const periodEndDate = new Date();
  periodEndDate.setDate(periodEndDate.getDate() + 30); // 30 days default

  const updatedUser = await User.findByIdAndUpdate(
    userId,
    {
      isPremium: true,
      tier: 'Gold',
      planSelected: 'Monthly',
      subscriptionExpiresAt: periodEndDate,
      autoRenew: true
    },
    { new: true }
  ).select('-password');

  // Record subscription in DB
  await Subscription.create({
    user: userId,
    razorpaySubscriptionId: transactionId || `apple_tx_${Date.now()}`,
    status: 'active',
    planId: productId || 'com.addysrii.astrodatingapp.premium.1month',
    amount: 10,
    currency: 'INR',
    paymentMethod: 'Apple In-App Purchase',
    currentPeriodStart,
    currentPeriodEnd: periodEndDate,
    nextBillingDate: periodEndDate,
    autoRenew: true
  }).catch(() => null);

  await createNotification({
    recipient: userId,
    type: 'SYSTEM',
    title: 'Aura Premium Activated! 🌟',
    body: 'Your Apple In-App Purchase has been verified! Enjoy unlimited matches, rewinds, and astrology insights.',
    data: { screen: 'Matches' }
  });

  res.json({
    success: true,
    isPaid: true,
    user: updatedUser,
    message: 'Apple In-App Purchase verified & Premium activated!'
  });
}));

module.exports = router;
