const express = require('express');
const router = express.Router();
const asyncHandler = require('express-async-handler');
const Message = require('../models/Message');
const { protect } = require('../middleware/auth');

// Send message
router.post('/', protect, asyncHandler(async (req, res) => {
  const { to, text } = req.body;
  if (!to || !text) {
    res.status(400);
    throw new Error('Missing to or text');
  }
  const message = await Message.create({ from: req.user._id, to, text });

  // Broadcast via Socket.io
  const io = req.app.get('io');
  if (io) {
    io.to(to.toString()).to(req.user._id.toString()).emit('new_message', message);
    console.log(`[Socket] Broadcasted new_message from ${req.user._id} to ${to}`);
  }

  res.json(message);
}));

// Get all messages
router.get('/', protect, asyncHandler(async (req, res) => {
  const messages = await Message.find({ $or: [{ from: req.user._id }, { to: req.user._id }] }).sort('createdAt');
  res.json(messages);
}));

// Get message thread between current user and target user
router.get('/thread/:userId', protect, asyncHandler(async (req, res) => {
  const { userId } = req.params;
  const messages = await Message.find({
    $or: [
      { from: req.user._id, to: userId },
      { from: userId, to: req.user._id }
    ]
  }).sort('createdAt');
  res.json(messages);
}));

module.exports = router;
