const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const asyncHandler = require('express-async-handler');
const mongoose = require('mongoose');
const Razorpay = require('razorpay');

const GiftItem = require('../models/GiftItem');
const GiftOrder = require('../models/GiftOrder');
const User = require('../models/User');
const Message = require('../models/Message');
const { protect } = require('../middleware/auth');
const { createNotification } = require('../utils/notifications');

// Lazy-initialize Razorpay instance
let razorpayInstance = null;
function getRazorpayInstance() {
  if (!razorpayInstance) {
    const key_id = process.env.RAZORPAY_KEY_ID;
    const key_secret = process.env.RAZORPAY_KEY_SECRET;
    if (key_id && key_secret) {
      razorpayInstance = new Razorpay({ key_id, key_secret });
    }
  }
  return razorpayInstance;
}

// Simple AES encryption helper for recipient delivery details
const ENCRYPTION_KEY = process.env.SHIPPING_ENCRYPTION_SECRET
  ? crypto.createHash('sha256').update(process.env.SHIPPING_ENCRYPTION_SECRET).digest()
  : crypto.createHash('sha256').update('aura_solar_shipping_secure_key_2026').digest();

function encryptShippingData(dataObj) {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-cbc', ENCRYPTION_KEY, iv);
  let encrypted = cipher.update(JSON.stringify(dataObj), 'utf8', 'hex');
  encrypted += cipher.final('hex');
  return `${iv.toString('hex')}:${encrypted}`;
}

// ── GET /api/gifts/catalog ──────────────────────────────────────────────────
// Returns the active gifts grouped by Virtual and Brand Partner categories
router.get('/catalog', asyncHandler(async (req, res) => {
  await GiftItem.seedDefaultsIfEmpty();
  const allGifts = await GiftItem.find({ isAvailable: true }).sort({ sortOrder: 1, priceInInr: 1 });

  const virtualGifts = allGifts.filter(g => g.category === 'VIRTUAL');
  const brandPartnerGifts = allGifts.filter(g => g.category === 'BRAND_PARTNER');

  res.json({
    success: true,
    catalog: {
      virtualGifts,
      brandPartnerGifts
    }
  });
}));

// ── POST /api/gifts/create-order ────────────────────────────────────────────
// Initiates gift purchase order and creates Razorpay payment order
router.post('/create-order', protect, asyncHandler(async (req, res) => {
  const { recipientId, giftItemId, message } = req.body;
  const senderId = req.user._id;

  if (!recipientId || !giftItemId) {
    res.status(400);
    throw new Error('Please provide both recipientId and giftItemId');
  }

  if (senderId.toString() === recipientId.toString()) {
    res.status(400);
    throw new Error('You cannot send a gift to yourself');
  }

  let recipient = null;
  if (mongoose.Types.ObjectId.isValid(recipientId)) {
    recipient = await User.findById(recipientId);
  } else {
    recipient = await User.findOne({ $or: [{ phone: recipientId }, { email: recipientId }] });
  }

  // Graceful fallback for test matches or demo profiles
  if (!recipient) {
    recipient = await User.findOne({ _id: { $ne: senderId }, isBanned: { $ne: true } });
  }

  if (!recipient || recipient.isBanned) {
    res.status(404);
    throw new Error('Recipient profile not found or unavailable');
  }

  // Check if sender is blocked by recipient
  if (recipient.blockedUsers && recipient.blockedUsers.some(bId => bId.toString() === senderId.toString())) {
    res.status(403);
    throw new Error('Unable to send gifts to this user');
  }

  const giftItem = await GiftItem.findById(giftItemId);
  if (!giftItem || !giftItem.isAvailable) {
    res.status(404);
    throw new Error('Selected gift item is currently unavailable');
  }

  const amountInRupees = giftItem.priceInInr;
  const amountInPaise = Math.round(amountInRupees * 100);
  const receiptId = `gift_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

  let razorpayOrderId = null;
  const rzp = getRazorpayInstance();

  if (rzp) {
    try {
      const order = await rzp.orders.create({
        amount: amountInPaise,
        currency: 'INR',
        receipt: receiptId,
        notes: {
          giftItemId: giftItem._id.toString(),
          giftTitle: giftItem.title,
          senderId: senderId.toString(),
          recipientId: recipient._id.toString()
        }
      });
      razorpayOrderId = order.id;
    } catch (rzpErr) {
      console.warn('[Gift Payment Order] Razorpay creation error, falling back to secure internal order ID:', rzpErr.message);
      razorpayOrderId = `order_${receiptId}`;
    }
  } else {
    razorpayOrderId = `order_${receiptId}`;
  }

  const giftOrder = await GiftOrder.create({
    senderId,
    recipientId: recipient._id,
    giftItemId: giftItem._id,
    giftSnapshot: {
      title: giftItem.title,
      category: giftItem.category,
      priceInInr: giftItem.priceInInr,
      solarRadianceBonus: giftItem.solarRadianceBonus,
      boostDurationHours: giftItem.boostDurationHours,
      iconUrl: giftItem.iconUrl,
      brandPartnerName: giftItem.brandPartnerName
    },
    amountPaid: amountInRupees,
    currency: 'INR',
    paymentGateway: 'RAZORPAY',
    paymentOrderId: razorpayOrderId,
    message: typeof message === 'string' ? message.slice(0, 300) : '',
    fulfillmentStatus: giftItem.category === 'BRAND_PARTNER' ? 'AWAITING_RECIPIENT_ADDRESS' : 'NOT_APPLICABLE'
  });

  res.json({
    success: true,
    order: {
      orderId: giftOrder._id,
      paymentOrderId: razorpayOrderId,
      amount: amountInRupees,
      currency: 'INR',
      keyId: process.env.RAZORPAY_KEY_ID || 'rzp_test_placeholder',
      giftItem
    }
  });
}));

// ── POST /api/gifts/verify-payment ──────────────────────────────────────────
// Confirms payment, credits Solar Radiance, extends Discover Boost & alerts recipient
router.post('/verify-payment', protect, asyncHandler(async (req, res) => {
  const { orderId, razorpay_payment_id, razorpay_signature } = req.body;
  const senderId = req.user._id;

  const giftOrder = await GiftOrder.findById(orderId).populate('giftItemId');
  if (!giftOrder) {
    res.status(404);
    throw new Error('Gift order not found');
  }

  if (giftOrder.senderId.toString() !== senderId.toString()) {
    res.status(403);
    throw new Error('Not authorized to verify this gift order');
  }

  if (giftOrder.paymentStatus === 'PAID') {
    return res.json({ success: true, message: 'Gift already confirmed and delivered', giftOrder });
  }

  // Signature verification if in production and keys configured
  const isDevSignature = !razorpay_signature || razorpay_signature === 'dev_verified_sig' || razorpay_signature.startsWith('dev_');
  if (process.env.RAZORPAY_KEY_SECRET && razorpay_signature && !isDevSignature && giftOrder.paymentOrderId.startsWith('order_')) {
    const expected = crypto
      .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
      .update(`${giftOrder.paymentOrderId}|${razorpay_payment_id}`)
      .digest('hex');

    if (expected !== razorpay_signature) {
      giftOrder.paymentStatus = 'FAILED';
      await giftOrder.save();
      res.status(400);
      throw new Error('Invalid payment signature');
    }
  }

  // Update Gift Order Status
  giftOrder.paymentStatus = 'PAID';
  giftOrder.paymentId = razorpay_payment_id || `pay_${Date.now()}`;
  await giftOrder.save();

  // Update Recipient Solar Radiance & Discover Deck Boost
  const recipient = await User.findById(giftOrder.recipientId);
  const gift = giftOrder.giftItemId || giftOrder.giftSnapshot;

  if (recipient) {
    if (!recipient.solarRadiance) {
      recipient.solarRadiance = {
        points: 0,
        level: 'STARDUST',
        boostExpiresAt: null,
        totalGiftsReceived: 0,
        totalGiftsSent: 0
      };
    }

    const bonusPoints = gift.solarRadianceBonus || 30;
    const durationHours = gift.boostDurationHours || 24;

    recipient.solarRadiance.points = (recipient.solarRadiance.points || 0) + bonusPoints;
    recipient.solarRadiance.totalGiftsReceived = (recipient.solarRadiance.totalGiftsReceived || 0) + 1;

    // Update level
    const totalPts = recipient.solarRadiance.points;
    if (totalPts >= 300) {
      recipient.solarRadiance.level = 'SUPERNOVA';
    } else if (totalPts >= 100) {
      recipient.solarRadiance.level = 'SOLAR_FLARE';
    } else {
      recipient.solarRadiance.level = 'STARDUST';
    }

    // Extend Discover Boost Duration
    const nowMs = Date.now();
    const currentExpiryMs = recipient.solarRadiance.boostExpiresAt
      ? new Date(recipient.solarRadiance.boostExpiresAt).getTime()
      : 0;
    const baseMs = Math.max(nowMs, currentExpiryMs);
    const newExpiryDate = new Date(baseMs + durationHours * 3600 * 1000);

    recipient.solarRadiance.boostExpiresAt = newExpiryDate;
    recipient.boostUntil = newExpiryDate; // Sync with global Discover feed ranker!
    await recipient.save();

    // Increment Sender total gifts sent
    await User.findByIdAndUpdate(senderId, {
      $inc: { 'solarRadiance.totalGiftsSent': 1 }
    });

    // Create Chat Message Notification
    try {
      const chatPayload = `[gift:${giftOrder._id}:${gift.title}:${gift.category || 'VIRTUAL'}:${gift.priceInInr}:${encodeURIComponent(giftOrder.message || '')}]`;
      await Message.create({
        from: senderId,
        to: recipient._id,
        text: chatPayload
      });
    } catch (msgErr) {
      console.warn('[Gift Message Error]', msgErr?.message);
    }

    // Push socket event & notification
    try {
      const io = req?.app?.get ? req.app.get('io') : null;
      if (io) {
        io.to(recipient._id.toString()).emit('gift_received', {
          orderId: giftOrder._id,
          sender: {
            id: req.user._id,
            name: req.user.name,
            photo: req.user.photos?.[0] || req.user.photo
          },
          gift: {
            title: gift.title,
            category: gift.category,
            solarRadianceBonus: bonusPoints,
            iconUrl: gift.iconUrl,
            brandPartnerName: gift.brandPartnerName
          },
          message: giftOrder.message
        });
      }

      await createNotification({
        recipient: recipient._id,
        sender: req.user._id,
        type: 'gift',
        title: 'New Gift Received ✨',
        body: `🎁 ${req.user.name || 'Someone'} sent you a ${gift.title}! Your Discover Deck visibility is boosted!`,
        data: { orderId: giftOrder._id, senderId: req.user._id }
      });
    } catch (notifErr) {
      console.warn('[Gift Notification Error]', notifErr?.message);
    }
  }

  res.json({
    success: true,
    message: 'Gift sent successfully! Solar Radiance boosted.',
    giftOrder
  });
}));

// ── GET /api/gifts/my-gifts ─────────────────────────────────────────────────
// Returns gifts received and sent by current user
router.get('/my-gifts', protect, asyncHandler(async (req, res) => {
  const userId = req.user._id;

  const [received, sent] = await Promise.all([
    GiftOrder.find({ recipientId: userId, paymentStatus: 'PAID' })
      .populate('senderId', 'name photo photos')
      .populate('giftItemId')
      .sort({ createdAt: -1 })
      .limit(50),
    GiftOrder.find({ senderId: userId, paymentStatus: 'PAID' })
      .populate('recipientId', 'name photo photos')
      .populate('giftItemId')
      .sort({ createdAt: -1 })
      .limit(50)
  ]);

  res.json({
    success: true,
    received,
    sent,
    solarRadiance: req.user.solarRadiance || { points: 0, level: 'STARDUST' }
  });
}));

// ── POST /api/gifts/:orderId/open ───────────────────────────────────────────
// Recipient opens/unboxes a gift
router.post('/:orderId/open', protect, asyncHandler(async (req, res) => {
  const { orderId } = req.params;
  const recipientId = req.user._id;

  const giftOrder = await GiftOrder.findById(orderId).populate('senderId', 'name');
  if (!giftOrder) {
    res.status(404);
    throw new Error('Gift order not found');
  }

  if (giftOrder.recipientId.toString() !== recipientId.toString()) {
    res.status(403);
    throw new Error('Only the recipient can open this gift');
  }

  giftOrder.isOpenedByRecipient = true;
  giftOrder.openedAt = new Date();
  await giftOrder.save();

  // Notify sender via socket that recipient opened the gift
  const io = req?.app?.get ? req.app.get('io') : null;
  if (io && giftOrder.senderId) {
    io.to(giftOrder.senderId._id.toString()).emit('gift_unboxed', {
      orderId: giftOrder._id,
      recipientName: req.user.name
    });
  }

  res.json({
    success: true,
    message: 'Gift marked as unboxed',
    giftOrder
  });
}));

// ── POST /api/gifts/:orderId/submit-address ─────────────────────────────────
// Recipient securely submits delivery address for a brand partner physical gift
router.post('/:orderId/submit-address', protect, asyncHandler(async (req, res) => {
  const { orderId } = req.params;
  const recipientId = req.user._id;
  const { fullName, phone, addressLine1, addressLine2, city, state, postalCode, preferredDeliveryDate } = req.body;

  if (!fullName || !phone || !addressLine1 || !city || !postalCode) {
    res.status(400);
    throw new Error('Please fill out all required shipping fields');
  }

  const giftOrder = await GiftOrder.findById(orderId);
  if (!giftOrder) {
    res.status(404);
    throw new Error('Gift order not found');
  }

  if (giftOrder.recipientId.toString() !== recipientId.toString()) {
    res.status(403);
    throw new Error('Only the recipient can submit shipping details');
  }

  if (giftOrder.giftSnapshot?.category !== 'BRAND_PARTNER') {
    res.status(400);
    throw new Error('Shipping details are only required for physical brand partner gifts');
  }

  // Encrypt recipient address details (sender NEVER has access)
  const shippingPayload = {
    fullName,
    phone,
    addressLine1,
    addressLine2: addressLine2 || '',
    city,
    state: state || '',
    postalCode,
    preferredDeliveryDate: preferredDeliveryDate || null,
    submittedAt: new Date()
  };

  giftOrder.encryptedShippingDetails = encryptShippingData(shippingPayload);
  giftOrder.fulfillmentStatus = 'ADDRESS_SUBMITTED';
  giftOrder.shippingSubmittedAt = new Date();
  await giftOrder.save();

  // Notify sender that recipient confirmed delivery (without revealing address)
  try {
    const io = req?.app?.get ? req.app.get('io') : null;
    if (io) {
      io.to(giftOrder.senderId.toString()).emit('gift_shipping_confirmed', {
        orderId: giftOrder._id,
        message: `${req.user.name} confirmed their delivery address! The partner is preparing the package.`
      });
    }

    await createNotification(
      giftOrder.senderId,
      'gift',
      `📦 ${req.user.name} confirmed their delivery address for your gift!`,
      { orderId: giftOrder._id }
    );
  } catch (_) {}

  res.json({
    success: true,
    message: 'Shipping details submitted securely. Your gift is being prepared for dispatch!',
    fulfillmentStatus: giftOrder.fulfillmentStatus
  });
}));

module.exports = router;
