const express = require('express');
const router = express.Router();
const asyncHandler = require('express-async-handler');
const { protect } = require('../middleware/auth');
const Notification = require('../models/Notification');
const User = require('../models/User');
const { verifyToken } = require('../config/jwt');

// Helper: extract userId from Bearer token without throwing on expiry/invalid
const tryDecodeUserId = (req) => {
  try {
    const authHeader = req.headers?.authorization || '';
    if (!authHeader.startsWith('Bearer ')) return null;
    const decoded = verifyToken(authHeader.split(' ')[1]);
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

// Unregister / remove push token on logout (authenticated user only)
router.delete('/push-token', protect, asyncHandler(async (req, res) => {
  const { token } = req.body || {};
  const user = await User.findById(req.user._id);
  if (!user) {
    res.status(404);
    throw new Error('User not found');
  }

  // Ensure user can remove only their own registered push token
  if (token && user.pushToken && user.pushToken !== token) {
    res.status(403);
    throw new Error('Unauthorized: You can only remove your own registered push token');
  }

  user.pushToken = undefined;
  await user.save();
  res.json({ success: true, message: 'Push token removed successfully' });
}));

// POST /remove-push-token — called on logout (strictly requires authenticated user)
router.post('/remove-push-token', protect, asyncHandler(async (req, res) => {
  const { token } = req.body || {};
  const user = await User.findById(req.user._id);
  if (!user) {
    res.status(404);
    throw new Error('User not found');
  }

  // Ensure user can remove only their own registered push token
  if (token && user.pushToken && user.pushToken !== token) {
    res.status(403);
    throw new Error('Unauthorized: You can only remove your own registered push token');
  }

  user.pushToken = undefined;
  await user.save();

  console.log(`[Push Cleanup] Removed push token for authenticated user: ${req.user._id}`);
  res.json({ success: true, message: 'Push token removed successfully' });
}));

// Get all notifications for user (filtering out blocked users)
router.get('/', protect, asyncHandler(async (req, res) => {
  const [currentUser, blockedMe] = await Promise.all([
    User.findById(req.user._id).select('blockedUsers').lean(),
    User.find({ blockedUsers: req.user._id }).select('_id').lean()
  ]);
  const blockedIds = (currentUser?.blockedUsers || []).map(id => id.toString());
  const blockedMeIds = (blockedMe || []).map(u => u._id.toString());
  const allBlockedIds = [...new Set([...blockedIds, ...blockedMeIds])];

  const query = { recipient: req.user._id };
  if (allBlockedIds.length > 0) {
    query.sender = { $nin: allBlockedIds };
  }

  const notifications = await Notification.find(query)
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
