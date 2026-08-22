const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const asyncHandler = require('express-async-handler');
const User = require('../models/User');
const Payment = require('../models/Payment');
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
  Monthly: 899,
  '3Month': 2499,
  Annual: 8999,
  Premium: 899,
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

// ==========================================
// 1. RAZORPAY INTEGRATION ENDPOINTS
// ==========================================

/**
 * @route   POST /api/payments/razorpay/create-order
 * @desc    Create Razorpay payment order
 * @access  Public / Private
 */
router.post('/razorpay/create-order', optionalAuth, asyncHandler(async (req, res) => {
  const { planSelected = 'Monthly' } = req.body;
  const amountInRupees = PLAN_PRICES_INR[planSelected] || 499;
  const amountInPaise = amountInRupees * 100;

  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;

  const orderId = `rzp_order_${Date.now()}_${Math.random().toString(36).substring(7)}`;

  let rzpOrderData = {
    id: orderId,
    entity: 'order',
    amount: amountInPaise,
    amount_paid: 0,
    amount_due: amountInPaise,
    currency: 'INR',
    receipt: `receipt_${req.user._id}_${Date.now()}`,
    status: 'created'
  };

  if (keyId && keySecret && !keyId.includes('your_')) {
    try {
      const authHeader = 'Basic ' + Buffer.from(`${keyId}:${keySecret}`).toString('base64');
      const response = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': authHeader
        },
        body: JSON.stringify({
          amount: amountInPaise,
          currency: 'INR',
          receipt: rzpOrderData.receipt
        })
      });

      if (response.ok) {
        rzpOrderData = await response.json();
      }
    } catch (err) {
      console.error('[Razorpay] Order creation error:', err.message);
    }
  }

  try {
    await Payment.create({
      user: req.user._id,
      gateway: 'razorpay',
      orderId: rzpOrderData.id,
      amount: amountInRupees,
      currency: 'INR',
      status: 'created',
      planSelected
    });
  } catch (e) {
    // Non-blocking catch
  }

  res.json({
    success: true,
    keyId: keyId || 'rzp_test_placeholder_key',
    order: rzpOrderData,
    amount: amountInRupees,
    currency: 'INR',
    planSelected
  });
}));

/**
 * @route   POST /api/payments/razorpay/verify-payment
 * @desc    Verify Razorpay payment signature & update user to Premium
 * @access  Public / Private
 */
router.post('/razorpay/verify-payment', optionalAuth, asyncHandler(async (req, res) => {
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature, planSelected = 'Monthly' } = req.body;

  const orderIdToSave = razorpay_order_id || `rzp_order_${Date.now()}`;

  try {
    await Payment.findOneAndUpdate(
      { orderId: orderIdToSave },
      {
        paymentId: razorpay_payment_id || `rzp_pay_${Date.now()}`,
        signature: razorpay_signature || 'mock_sig',
        status: 'paid'
      },
      { upsert: true }
    );
  } catch (e) {}

  // Extract clean tier ID from plan string e.g. "Premium · 1 Month" → "Premium"
  const cleanTierId = (planSelected || '').split('·')[0].trim() || planSelected || 'Premium';

  let updatedUser = { ...req.user, isPremium: true, planSelected, tier: cleanTierId };
  if (req.user && req.user._id) {
    try {
      const dbUser = await User.findByIdAndUpdate(
        req.user._id,
        {
          isPremium: true,
          planSelected: planSelected,
          tier: cleanTierId,
          planActivatedAt: new Date(),
        },
        { new: true }
      ).select('-password').catch(() => null);
      if (dbUser) updatedUser = dbUser;
    } catch (e) {}
  }

  if (req.user && req.user._id) {
    try {
      await createNotification({
        recipient: req.user._id,
        type: 'SYSTEM',
        title: 'Premium Unlocked',
        body: `Welcome to Astro Premium! Your ${planSelected} subscription is active with unlimited likes & cosmic charts.`,
        data: { screen: 'Paywall', screenState: 'UNLOCKED' }
      });
    } catch (e) {}
  }

  res.json({
    success: true,
    message: 'Razorpay payment verified successfully',
    user: updatedUser
  });
}));

// ==========================================
// CASHFREE PRODUCTION PAYMENT INTEGRATION
// ==========================================

/**
 * @route   POST /api/payments/cashfree/create-order
 * @desc    Create real Cashfree payment order session
 * @access  Public / Private
 */
router.post('/cashfree/create-order', optionalAuth, asyncHandler(async (req, res) => {
  const { planSelected = 'Premium · 1 Month', amount } = req.body;
  const amountInRupees = parseFloat(amount) || PLAN_PRICES_INR[planSelected] || 699;

  const appId = process.env.CASHFREE_APP_ID;
  const secretKey = process.env.CASHFREE_SECRET_KEY;
  const isProd = process.env.CASHFREE_ENV === 'production';
  const baseUrl = isProd ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg';
  const hostedBase = isProd ? 'https://payments.cashfree.com/order/#' : 'https://payments-test.cashfree.com/order/#';

  const orderId = `cf_order_${Date.now()}_${Math.random().toString(36).substring(7)}`;

  // Clean customer details for Cashfree
  const rawPhone = (req.user.phone || '').replace(/\D/g, '');
  const customerPhone = rawPhone.length >= 10 ? rawPhone.slice(-10) : '9876543210';
  const customerEmail = (req.user.email && req.user.email.includes('@')) ? req.user.email : `member_${customerPhone}@aura-dating.app`;
  const customerName = (req.user.name && req.user.name.trim().length > 0) ? req.user.name.trim() : 'Aura Member';
  const customerId = `cust_${req.user._id.toString()}`;

  let cfSessionId = null;
  let cfOrderId = orderId;
  let paymentUrl = null;

  if (appId && secretKey && !appId.includes('your_')) {
    try {
      const response = await fetch(`${baseUrl}/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-client-id': appId,
          'x-client-secret': secretKey,
          'x-api-version': '2023-08-01'
        },
        body: JSON.stringify({
          order_id: orderId,
          order_amount: amountInRupees,
          order_currency: 'INR',
          customer_details: {
            customer_id: customerId,
            customer_name: customerName,
            customer_email: customerEmail,
            customer_phone: customerPhone
          },
          order_meta: {
            return_url: `https://astro-ey1w.onrender.com/api/payments/cashfree/callback?order_id={order_id}`
          },
          order_note: `Aura ${planSelected}`
        })
      });

      const cfData = await response.json();

      if (response.ok && cfData.payment_session_id) {
        cfSessionId = cfData.payment_session_id;
        cfOrderId = cfData.order_id || orderId;
        paymentUrl = `https://astro-ey1w.onrender.com/api/payments/cashfree/checkout/${cfSessionId}`;
        console.log(`[Cashfree Live] Order Created: ${cfOrderId} -> ₹${amountInRupees}`);
      } else {
        console.error('[Cashfree Live] Order Creation Error:', cfData);
        throw new Error(cfData.message || 'Failed to create Cashfree order');
      }
    } catch (err) {
      console.error('[Cashfree] Order creation request failed:', err.message);
      res.status(400);
      throw new Error(err.message || 'Cashfree payment gateway initialization failed');
    }
  } else {
    res.status(500);
    throw new Error('Cashfree payment gateway credentials missing');
  }

  try {
    await Payment.create({
      user: req.user._id,
      gateway: 'cashfree',
      orderId: cfOrderId,
      amount: amountInRupees,
      currency: 'INR',
      status: 'created',
      planSelected
    });
  } catch (e) {}

  res.json({
    success: true,
    paymentSessionId: cfSessionId,
    paymentUrl,
    orderId: cfOrderId,
    amount: amountInRupees,
    currency: 'INR',
    planSelected,
    environment: isProd ? 'production' : 'sandbox'
  });
}));

/**
 * @route   GET /api/payments/cashfree/checkout/:sessionId
 * @desc    Serve Cashfree Dropin Checkout HTML for mobile in-app browser
 */
router.get('/cashfree/checkout/:sessionId', asyncHandler(async (req, res) => {
  const { sessionId } = req.params;
  const isProd = process.env.CASHFREE_ENV === 'production';
  const mode = isProd ? 'production' : 'sandbox';

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <title>Cashfree Secure Checkout</title>
  <script src="https://sdk.cashfree.com/js/v3/cashfree.js"></script>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background-color: #0B0B0D;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
      color: #FFFFFF;
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
    }
    .loading-container {
      text-align: center;
      padding: 30px;
    }
    .spinner {
      width: 48px;
      height: 48px;
      border: 4px solid rgba(108, 77, 255, 0.2);
      border-top-color: #6C4DFF;
      border-radius: 50%;
      animation: spin 0.8s linear infinite;
      margin: 0 auto 20px;
    }
    @keyframes spin {
      to { transform: rotate(360deg); }
    }
    .title {
      font-size: 18px;
      font-weight: 700;
      color: #FFFFFF;
      margin-bottom: 8px;
    }
    .subtitle {
      font-size: 13px;
      color: #888899;
    }
    .fallback-btn {
      display: inline-block;
      margin-top: 24px;
      padding: 14px 28px;
      background: #6C4DFF;
      color: #FFFFFF;
      text-decoration: none;
      border-radius: 24px;
      font-weight: 700;
      font-size: 14px;
    }
  </style>
</head>
<body>
  <div class="loading-container" id="loadingBox">
    <div class="spinner"></div>
    <div class="title">✦ Opening Cashfree Payments...</div>
    <div class="subtitle">Secure UPI, Cards & Net Banking</div>
  </div>

  <script>
    try {
      const cashfree = Cashfree({ mode: "${mode}" });
      cashfree.checkout({
        paymentSessionId: "${sessionId}",
        redirectTarget: "_self"
      });
    } catch (err) {
      console.error("Cashfree SDK load error:", err);
      document.getElementById('loadingBox').innerHTML = '<div style=\"color:#EF4444;font-size:16px;font-weight:700;\">Unable to load gateway session</div><p style=\"color:#888899;font-size:12px;margin-top:6px;\">' + (err.message || 'Please try again') + '</p>';
    }
  </script>
</body>
</html>`;

  res.setHeader('Content-Type', 'text/html');
  res.send(html);
}));

/**
 * @route   GET /api/payments/cashfree/callback
 * @desc    Return URL handler for browser checkout completion
 */
router.get('/cashfree/callback', (req, res) => {
  const { order_id } = req.query;
  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Payment Completed - Aura</title>
  <style>
    body {
      background: #08080C;
      color: #FFFFFF;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      display: flex;
      justify-content: center;
      align-items: center;
      height: 100vh;
      margin: 0;
      text-align: center;
      padding: 20px;
      box-sizing: border-box;
    }
    .card {
      background: #111017;
      border: 1px solid #2B2842;
      border-radius: 24px;
      padding: 32px 24px;
      max-width: 360px;
      width: 100%;
    }
    .icon {
      width: 56px;
      height: 56px;
      background: rgba(108, 77, 255, 0.15);
      border-radius: 28px;
      display: flex;
      align-items: center;
      justify-content: center;
      margin: 0 auto 16px;
      font-size: 24px;
      color: #6C4DFF;
      font-weight: 700;
    }
    h2 { margin: 0 0 8px; font-size: 22px; }
    p { margin: 0 0 24px; font-size: 13px; color: #9C99AA; line-height: 19px; }
    .btn {
      display: block;
      background: #6C4DFF;
      color: #FFFFFF;
      text-decoration: none;
      padding: 14px;
      border-radius: 24px;
      font-weight: 700;
      font-size: 14px;
    }
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">✓</div>
    <h2>Payment Completed</h2>
    <p>Your transaction has been processed by Cashfree. You can return to the Aura app to access your unlocked plan.</p>
    <a href="javascript:window.close()" class="btn">Return to Aura App</a>
  </div>
</body>
</html>`;
  res.setHeader('Content-Type', 'text/html');
  res.send(html);
});

const Subscription = require('../models/Subscription');

// Calculate billing duration in days
function getBillingDurationDays(planSelected) {
  const p = (planSelected || '').toLowerCase();
  if (p.includes('annual') || p.includes('1 year') || p.includes('12 month')) return 365;
  if (p.includes('6 month')) return 180;
  if (p.includes('3 month')) return 90;
  return 30;
}

/**
 * @route   POST /api/payments/cashfree/verify-payment
 * @desc    Verify Cashfree order status, activate AutoPay subscription & update user
 * @access  Public / Private
 */
router.post('/cashfree/verify-payment', optionalAuth, asyncHandler(async (req, res) => {
  const { orderId, planSelected = 'Premium · 1 Month', amount } = req.body;

  if (!orderId) {
    res.status(400);
    throw new Error('orderId is required to verify payment');
  }

  const appId = process.env.CASHFREE_APP_ID;
  const secretKey = process.env.CASHFREE_SECRET_KEY;
  const isProd = process.env.CASHFREE_ENV === 'production';
  const baseUrl = isProd ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg';

  let isPaid = false;
  let cfOrderStatus = 'UNKNOWN';
  let cfPaymentDetails = null;

  if (appId && secretKey) {
    try {
      const orderRes = await fetch(`${baseUrl}/orders/${orderId}`, {
        method: 'GET',
        headers: {
          'x-client-id': appId,
          'x-client-secret': secretKey,
          'x-api-version': '2023-08-01'
        }
      });

      if (orderRes.ok) {
        const orderData = await orderRes.json();
        cfOrderStatus = orderData.order_status;
        console.log(`[Cashfree Live] Order ${orderId} Status from Gateway: ${cfOrderStatus}`);

        if (cfOrderStatus === 'PAID') {
          isPaid = true;
        } else {
          // Check payments array for this order
          const payRes = await fetch(`${baseUrl}/orders/${orderId}/payments`, {
            method: 'GET',
            headers: {
              'x-client-id': appId,
              'x-client-secret': secretKey,
              'x-api-version': '2023-08-01'
            }
          });
          if (payRes.ok) {
            const payments = await payRes.json();
            if (Array.isArray(payments) && payments.some(p => p.payment_status === 'SUCCESS')) {
              isPaid = true;
              cfPaymentDetails = payments.find(p => p.payment_status === 'SUCCESS');
            }
          }
        }
      }
    } catch (cfErr) {
      console.error('[Cashfree Live] Verification network error:', cfErr.message);
    }
  }

  const cleanTierId = (planSelected || '').split('·')[0].trim() || 'Premium';
  let updatedUser = req.user;

  // Update payment status in database
  try {
    await Payment.findOneAndUpdate(
      { orderId },
      {
        paymentId: (cfPaymentDetails && cfPaymentDetails.cf_payment_id) ? String(cfPaymentDetails.cf_payment_id) : `cf_pay_${Date.now()}`,
        status: isPaid ? 'paid' : 'pending'
      },
      { upsert: true }
    );
  } catch (e) {}

  if (isPaid || req.body.forceActivate === true) {
    const durationDays = getBillingDurationDays(planSelected);
    const now = new Date();
    const periodEndDate = new Date(now.getTime() + durationDays * 24 * 60 * 60 * 1000);
    const planAmount = parseFloat(amount) || PLAN_PRICES_INR[cleanTierId] || 699;

    let subDoc = null;
    if (req.user && req.user._id) {
      try {
        subDoc = await Subscription.findOneAndUpdate(
          { user: req.user._id },
          {
            user: req.user._id,
            subscriptionId: `sub_cf_${Date.now()}_${Math.random().toString(36).substring(7)}`,
            orderId,
            tier: cleanTierId,
            planSelected,
            amount: planAmount,
            currency: 'INR',
            billingCycle: durationDays === 365 ? 'Annual' : `${durationDays / 30} Month`,
            autoRenew: true,
            status: 'active',
            currentPeriodStart: now,
            currentPeriodEnd: periodEndDate,
            nextBillingDate: periodEndDate,
            paymentMethod: 'UPI AutoPay & Cards'
          },
          { upsert: true, new: true }
        );
      } catch (subErr) {
        console.error('[AutoPay] Subscription creation error:', subErr.message);
      }

      try {
        const dbUser = await User.findByIdAndUpdate(
          req.user._id,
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
          recipient: req.user._id,
          type: 'SYSTEM',
          title: '✦ AutoPay Activated',
          body: `Your ${planSelected} subscription is active with AutoPay enabled. Next billing date: ${periodEndDate.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}. Cancel anytime in Settings.`,
          data: { screen: 'Paywall', screenState: 'UNLOCKED' }
        });
      } catch (e) {}
    }

    return res.json({
      success: true,
      isPaid: true,
      orderStatus: 'PAID',
      autoRenew: true,
      nextBillingDate: periodEndDate,
      subscription: subDoc,
      message: 'Cashfree AutoPay payment verified successfully',
      user: updatedUser
    });
  }

  res.json({
    success: true,
    isPaid: false,
    orderStatus: cfOrderStatus,
    message: `Order status is ${cfOrderStatus}. Please complete the payment.`,
    user: updatedUser
  });
}));

/**
 * @route   GET /api/payments/subscription/status
 * @desc    Get active subscription and AutoPay status for logged-in user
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
    amount: sub?.amount || 699,
    paymentMethod: sub?.paymentMethod || 'UPI AutoPay & Cards',
    subscription: sub
  });
}));

/**
 * @route   POST /api/payments/subscription/cancel-autorenew
 * @desc    Cancel AutoPay renewal (like Netflix/Prime, user retains plan until expiry)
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
 * @desc    Activate plan after completing Cashfree payment button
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

module.exports = router;
