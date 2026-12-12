const mongoose = require('mongoose');

const messageSchema = new mongoose.Schema({
  from: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  to: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  text: { type: String, required: true, maxlength: 2000 },
  clientMsgId: { type: String, trim: true, sparse: true },
  isRead: { type: Boolean, default: false },
  readAt: { type: Date },
  isEdited: { type: Boolean, default: false },
  editedAt: { type: Date },
  reactions: [{
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    emoji: { type: String, required: true, maxlength: 16 },
    createdAt: { type: Date, default: Date.now }
  }],
  deletedFor: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  createdAt: { type: Date, default: Date.now }
});

messageSchema.index({ from: 1, to: 1, createdAt: -1 });
messageSchema.index({ to: 1, from: 1, createdAt: -1 });
messageSchema.index({ from: 1, to: 1, isRead: 1 });
messageSchema.index({ createdAt: -1 });
messageSchema.index(
  { from: 1, clientMsgId: 1 },
  { unique: true, partialFilterExpression: { clientMsgId: { $type: 'string' } } }
);

module.exports = mongoose.model('Message', messageSchema);
