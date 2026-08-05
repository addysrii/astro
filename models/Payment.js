const mongoose = require('mongoose');

const paymentSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  gateway: {
    type: String,
    enum: ['razorpay', 'cashfree'],
    required: true
  },
  orderId: {
    type: String,
    required: true,
    unique: true
  },
  paymentId: {
    type: String
  },
  signature: {
    type: String
  },
  amount: {
    type: Number,
    required: true
  },
  currency: {
    type: String,
    default: 'INR'
  },
  status: {
    type: String,
    enum: ['created', 'paid', 'failed'],
    default: 'created'
  },
  planSelected: {
    type: String,
    enum: ['Weekly', 'Monthly', 'Annual', 'Boost'],
    default: 'Monthly'
  },
  meta: {
    type: Object
  }
}, {
  timestamps: true
});

module.exports = mongoose.model('Payment', paymentSchema);
