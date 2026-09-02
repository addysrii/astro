const express = require('express');
const router = express.Router();
const asyncHandler = require('express-async-handler');
const { protect } = require('../middleware/auth');
const Notification = require('../models/Notification');
const User = require('../models/User');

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

router.post('/remove-push-token', asyncHandler(async (req, res) => {
  const { token } = req.body || {};
  const userId = req.user?._id;
  if (userId) {
    await User.findByIdAndUpdate(userId, { $unset: { pushToken: 1 } });
  }
  if (token) {
    await User.updateMany({ pushToken: token }, { $unset: { pushToken: 1 } });
  }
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
