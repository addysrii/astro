const mongoose = require('mongoose');

const subscriptionSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true
  },
  subscriptionId: {
    type: String,
    unique: true,
    sparse: true
  },
  orderId: {
    type: String,
    required: true
  },
  gateway: {
    type: String,
    default: 'razorpay'
  },
  tier: {
    type: String,
    required: true,
    enum: ['Free', 'Premium', 'Elite', 'Platinum', 'Black']
  },
  planSelected: {
    type: String,
    required: true
  },
  amount: {
    type: Number,
    required: true
  },
  currency: {
    type: String,
    default: 'INR'
  },
  billingCycle: {
    type: String,
    enum: ['1 Month', '3 Months', '6 Months', 'Annual', 'Monthly'],
    default: '1 Month'
  },
  autoRenew: {
    type: Boolean,
    default: true
  },
  status: {
    type: String,
    enum: ['active', 'cancelled', 'expired'],
    default: 'active'
  },
  currentPeriodStart: {
    type: Date,
    default: Date.now
  },
  currentPeriodEnd: {
    type: Date,
    required: true
  },
  nextBillingDate: {
    type: Date
  },
  cancelledAt: {
    type: Date
  },
  paymentMethod: {
    type: String,
    default: 'UPI AutoPay & Cards'
  }
}, { timestamps: true });

module.exports = mongoose.model('Subscription', subscriptionSchema);
