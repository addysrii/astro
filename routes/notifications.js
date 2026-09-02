const express = require('express');
const router = express.Router();
const asyncHandler = require('express-async-handler');
const { protect } = require('../middleware/auth');
const Notification = require('../models/Notification');
const User = require('../models/User');
const jwt = require('jsonwebtoken');

// Helper: extract userId from Bearer token without throwing on expiry/invalid
const tryDecodeUserId = (req) => {
  try {
    const authHeader = req.headers?.authorization || '';
    if (!authHeader.startsWith('Bearer ')) return null;
    const decoded = jwt.verify(authHeader.split(' ')[1], process.env.JWT_SECRET || 'secret');
    return decoded?.id || decoded?._id || null;
  } catch (_) {
    return null;
  }
};

// Register push token (automatically unsets this device token from any previous user accounts)
router.post('/push-token', protect, asyncHandler(async (req, res) => {
  const { token } = req.body;
  if (!token) {
    res.status(400);
    throw new Error('Push token is required');
  }

  // Ensure this physical device token is removed from all previous/other user accounts
  await User.updateMany(
    { _id: { $ne: req.user._id }, pushToken: token },
    { $unset: { pushToken: 1 } }
  );

  const updatedUser = await User.findByIdAndUpdate(req.user._id, { pushToken: token }, { new: true });
  res.json({ success: true, message: 'Push token updated successfully', pushToken: token });
}));

// Unregister / remove push token on logout (supports both authenticated user and token-based cleanup)
router.delete('/push-token', protect, asyncHandler(async (req, res) => {
  const { token } = req.body || {};
  if (req.user?._id) {
    await User.findByIdAndUpdate(req.user._id, { $unset: { pushToken: 1 } });
  }
  if (token) {
    await User.updateMany({ pushToken: token }, { $unset: { pushToken: 1 } });
  }
  res.json({ success: true, message: 'Push token removed successfully' });
}));

// POST /remove-push-token — called on logout (no protect, but decodes JWT optionally)
router.post('/remove-push-token', asyncHandler(async (req, res) => {
  const { token } = req.body || {};

  // Try to identify user from Authorization header (token may already be invalidated client-side)
  const userId = req.user?._id || tryDecodeUserId(req);

  const ops = [];
  if (userId) {
    ops.push(User.findByIdAndUpdate(userId, { $unset: { pushToken: 1 } }));
  }
  if (token) {
    // Wipe the device push token from ANY user that has it registered
    ops.push(User.updateMany({ pushToken: token }, { $unset: { pushToken: 1 } }));
  }

  if (ops.length === 0) {
    return res.status(400).json({ success: false, message: 'No user or token provided' });
  }

  await Promise.all(ops);
  console.log(`[Push Cleanup] Removed push token — userId: ${userId}, deviceToken: ${token ? token.substring(0, 30) + '...' : 'none'}`);
  res.json({ success: true, message: 'Push token removed successfully' });
}));

// Get all notifications for user
router.get('/', protect, asyncHandler(async (req, res) => {
  const notifications = await Notification.find({ recipient: req.user._id })
    .populate('sender', 'name photos dob gender zodiacSign location')
    .sort({ createdAt: -1 })
    .limit(50);
  res.json(notifications);
}));

// Mark specific or all notifications as read
router.post('/mark-read', protect, asyncHandler(async (req, res) => {
  const { notificationId } = req.body;

  if (notificationId) {
    await Notification.updateOne(
      { _id: notificationId, recipient: req.user._id },
      { isRead: true }
    );
  } else {
    await Notification.updateMany(
      { recipient: req.user._id, isRead: false },
      { isRead: true }
    );
  }

  res.json({ success: true });
}));

module.exports = router;
