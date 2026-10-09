const mongoose = require('mongoose');

const auditLogSchema = new mongoose.Schema({
  adminUser: {
    type: String,
    default: 'admin',
    index: true,
  },
  action: {
    type: String,
    required: true,
    index: true,
  },
  targetType: {
    type: String,
    enum: ['User', 'Coupon', 'Config', 'Ticket', 'Payment', 'Broadcast', 'Other'],
    default: 'Other',
  },
  targetId: {
    type: String,
    default: '',
  },
  targetName: {
    type: String,
    default: '',
  },
  details: {
    type: mongoose.Schema.Types.Mixed,
    default: {},
  },
  ipAddress: {
    type: String,
    default: '',
  },
  createdAt: {
    type: Date,
    default: Date.now,
    index: true,
  },
});

auditLogSchema.index({ createdAt: -1 });

module.exports = mongoose.model('AuditLog', auditLogSchema);
