const mongoose = require('mongoose');

const giftOrderSchema = new mongoose.Schema({
  senderId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true
  },
  recipientId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true
  },
  giftItemId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'GiftItem',
    required: true
  },
  giftSnapshot: {
    title: String,
    category: String,
    priceInInr: Number,
    solarRadianceBonus: Number,
    boostDurationHours: Number,
    iconUrl: String,
    brandPartnerName: String
  },
  amountPaid: {
    type: Number,
    required: true,
    min: 0
  },
  currency: {
    type: String,
    default: 'INR'
  },
  paymentGateway: {
    type: String,
    enum: ['RAZORPAY', 'CASHFREE', 'APPLE_IAP', 'MOCK'],
    default: 'RAZORPAY'
  },
  paymentOrderId: {
    type: String,
    required: true,
    index: true
  },
  paymentId: {
    type: String,
    default: null
  },
  paymentStatus: {
    type: String,
    enum: ['PENDING', 'PAID', 'FAILED', 'REFUNDED'],
    default: 'PENDING',
    index: true
  },
  message: {
    type: String,
    maxlength: 300,
    default: ''
  },
  // Physical fulfillment tracking (for Brand Partner Gifts)
  fulfillmentStatus: {
    type: String,
    enum: [
      'NOT_APPLICABLE',
      'AWAITING_RECIPIENT_ADDRESS',
      'ADDRESS_SUBMITTED',
      'PROCESSING',
      'DISPATCHED',
      'DELIVERED'
    ],
    default: 'NOT_APPLICABLE',
    index: true
  },
  encryptedShippingDetails: {
    type: String,
    default: null // Recipient's shipping info encrypted with server secret; sender never sees it
  },
  shippingSubmittedAt: {
    type: Date,
    default: null
  },
  partnerTrackingUrl: {
    type: String,
    default: null
  },
  isOpenedByRecipient: {
    type: Boolean,
    default: false,
    index: true
  },
  openedAt: {
    type: Date,
    default: null
  }
}, {
  timestamps: true
});

module.exports = mongoose.model('GiftOrder', giftOrderSchema);
