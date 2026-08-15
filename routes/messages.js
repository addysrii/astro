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
  const isImageMsg = typeof text === 'string' && (text.startsWith('http://') || text.startsWith('https://') || text.includes('cloudinary.com'));
  const notificationBody = isImageMsg ? '📷 Sent a photo' : (text.length > 65 ? `${text.substring(0, 65)}...` : text);

  await createNotification({
    recipient: to,
    sender: req.user._id,
    type: 'message',
    title: currentUser.name || 'New Message',
    body: notificationBody,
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

  const currentAllows = currentUser.readReceiptsEnabled !== false;
  const targetAllows = targetUser.readReceiptsEnabled !== false;
  const readReceiptsEnabled = currentAllows && targetAllows;

  let messages = await Message.find({
    $or: [
      { from: req.user._id, to: userId },
      { from: userId, to: req.user._id }
    ]
  }).sort('createdAt');

  // If read receipts are disabled by either user, mask isRead as false for messages sent by req.user._id
  if (!readReceiptsEnabled) {
    messages = messages.map(m => {
      const mObj = m.toObject();
      if (mObj.from.toString() === req.user._id.toString()) {
        mObj.isRead = false;
      }
      return mObj;
    });
  }

  res.json(messages);
}));

// Mark thread messages as read
router.post('/mark-read', protect, asyncHandler(async (req, res) => {
  const { targetUserId } = req.body;
  if (!targetUserId) {
    res.status(400);
    throw new Error('Missing targetUserId');
  }

  const currentUser = await User.findById(req.user._id);
  const targetUser = await User.findById(targetUserId);

  if (!targetUser) {
    res.status(404);
    throw new Error('User not found');
  }

  const currentAllows = currentUser.readReceiptsEnabled !== false;
  const targetAllows = targetUser.readReceiptsEnabled !== false;

  const now = new Date();
  await Message.updateMany(
    { from: targetUserId, to: req.user._id, isRead: false },
    { $set: { isRead: true, readAt: now } }
  );

  const io = req.app.get('io');
  if (io && currentAllows && targetAllows) {
    io.to(targetUserId.toString()).emit('messages_read', {
      byUserId: req.user._id.toString(),
      readAt: now
    });
  }

  res.json({ success: true, readReceiptsEnabled: currentAllows && targetAllows });
}));

// POST /api/messages/ai-coach - Get coached replies
router.post('/ai-coach', protect, asyncHandler(async (req, res) => {
  const { targetUserId, tone } = req.body;
  const { generateCoachedReplies } = require('../services/aiCoachService');
  const targetUser = targetUserId ? await User.findById(targetUserId) : null;
  const replies = generateCoachedReplies(req.user, targetUser, [], tone || 'flirty');
  res.json({ success: true, tone: tone || 'flirty', replies });
}));

// POST /api/messages/analyzer - Get conversation analysis
router.post('/analyzer', protect, asyncHandler(async (req, res) => {
  const { targetUserId } = req.body;
  const { analyzeConversation } = require('../services/aiCoachService');
  const threadMessages = targetUserId ? await Message.find({
    $or: [
      { from: req.user._id, to: targetUserId },
      { from: targetUserId, to: req.user._id }
    ]
  }) : [];
  const analysis = analyzeConversation(threadMessages);
  res.json({ success: true, analysis });
}));

// POST /api/messages/compatibility-report - Get AI Compatibility Breakdown & Astrology Synastry
router.post('/compatibility-report', protect, asyncHandler(async (req, res) => {
  const { targetUserId } = req.body;
  const { generateCompatibilityReport } = require('../services/aiCoachService');
  const { calculateAstrologyCompatibility } = require('../services/astrologyService');
  
  const targetUser = targetUserId ? await User.findById(targetUserId) : null;
  const report = generateCompatibilityReport(req.user, targetUser);
  const astroSynastry = calculateAstrologyCompatibility(req.user.vedicChart, targetUser?.vedicChart);

  res.json({ success: true, report, astroSynastry });
}));

// POST /api/messages/flags-detection - Green & Red Flag Detection
router.post('/flags-detection', protect, asyncHandler(async (req, res) => {
  const { targetUserId } = req.body;
  const { detectFlags } = require('../services/aiCoachService');
  const targetUser = targetUserId ? await User.findById(targetUserId) : null;
  const flags = detectFlags(targetUser);
  res.json({ success: true, ...flags });
}));

// POST /api/messages/date-planner - AI Date Planner
router.post('/date-planner', protect, asyncHandler(async (req, res) => {
  const { targetUserId, location } = req.body;
  const { generateDateIdeas } = require('../services/aiCoachService');
  const targetUser = targetUserId ? await User.findById(targetUserId) : null;
  const datePlan = generateDateIdeas(req.user, targetUser, location || 'City');
  res.json({ success: true, datePlan });
}));

module.exports = router;
