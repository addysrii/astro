const express = require('express');
const router = express.Router();
const asyncHandler = require('express-async-handler');
const Message = require('../models/Message');
const User = require('../models/User');
const { protect } = require('../middleware/auth');
const { createNotification } = require('../utils/notifications');

// Send message
router.post('/', protect, asyncHandler(async (req, res) => {
  const { to, text } = req.body;
  if (!to || !text) {
    res.status(400);
    throw new Error('Missing to or text');
  }

  const currentUser = await User.findById(req.user._id);
  const targetUser = await User.findById(to);

  if (!targetUser) {
    res.status(404);
    throw new Error('Recipient not found');
  }

  const isBlocked = (currentUser.blockedUsers && currentUser.blockedUsers.some(id => id.toString() === to.toString())) ||
                    (targetUser.blockedUsers && targetUser.blockedUsers.some(id => id.toString() === req.user._id.toString()));

  if (isBlocked) {
    res.status(403);
    throw new Error('Cannot send messages to a blocked user');
  }

  const message = await Message.create({ from: req.user._id, to, text });

  // Send message push and in-app notification
  await createNotification({
    recipient: to,
    sender: req.user._id,
    type: 'message',
    title: `${currentUser.name || 'New Message'} 💬`,
    body: text.length > 65 ? `${text.substring(0, 65)}...` : text,
    data: { senderId: req.user._id.toString() }
  });

  // Broadcast via Socket.io
  const io = req.app.get('io');
  if (io) {
    io.to(to.toString()).to(req.user._id.toString()).emit('new_message', message);
    console.log(`[Socket] Broadcasted new_message from ${req.user._id} to ${to}`);
  }

  res.json(message);
}));

// Get all messages (excluding blocked/blocking users)
router.get('/', protect, asyncHandler(async (req, res) => {
  const currentUser = await User.findById(req.user._id);
  const blockedIds = currentUser.blockedUsers ? currentUser.blockedUsers.map(id => id.toString()) : [];
  
  // Find users who have blocked current user
  const blockedMe = await User.find({ blockedUsers: req.user._id }).select('_id');
  const blockedMeIds = blockedMe.map(u => u._id.toString());
  
  const allBlockedIds = [...blockedIds, ...blockedMeIds];

  const messages = await Message.find({
    $and: [
      { $or: [{ from: req.user._id }, { to: req.user._id }] },
      { from: { $nin: allBlockedIds } },
      { to: { $nin: allBlockedIds } }
    ]
  }).sort('createdAt');
  
  res.json(messages);
}));

// Get message thread between current user and target user
router.get('/thread/:userId', protect, asyncHandler(async (req, res) => {
  const { userId } = req.params;

  const currentUser = await User.findById(req.user._id);
  const targetUser = await User.findById(userId);

  if (!targetUser) {
    res.status(404);
    throw new Error('User not found');
  }

  const isBlocked = (currentUser.blockedUsers && currentUser.blockedUsers.some(id => id.toString() === userId.toString())) ||
                    (targetUser.blockedUsers && targetUser.blockedUsers.some(id => id.toString() === req.user._id.toString()));

  if (isBlocked) {
    res.status(403);
    throw new Error('Access denied');
  }

  const messages = await Message.find({
    $or: [
      { from: req.user._id, to: userId },
      { from: userId, to: req.user._id }
    ]
  }).sort('createdAt');
  res.json(messages);
}));

module.exports = router;
