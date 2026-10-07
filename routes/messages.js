const express = require('express');
const router = express.Router();
const asyncHandler = require('express-async-handler');
const Message = require('../models/Message');
const User = require('../models/User');
const { protect } = require('../middleware/auth');
const { createNotification } = require('../utils/notifications');

// Send message (ultra-low-latency dispatch)
router.post('/', protect, asyncHandler(async (req, res) => {
  const { to, text } = req.body;
  if (!to || !text) {
    res.status(400);
    throw new Error('Missing to or text');
  }

  // Parallel user lookups for speed
  const [currentUser, targetUser] = await Promise.all([
    User.findById(req.user._id).select('name photos photo blockedUsers pushToken'),
    User.findById(to).select('name photos photo blockedUsers pushToken notifMessages')
  ]);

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

  const senderPhoto = (currentUser.photos && currentUser.photos.length > 0)
    ? currentUser.photos[0]
    : (currentUser.photo || null);

  // Instant Socket.io broadcast to recipient room and sender room
  const io = req.app.get('io');
  if (io) {
    const payload = {
      _id: message._id,
      id: message._id,
      from: {
        _id: req.user._id,
        name: currentUser.name || 'Match',
        photo: senderPhoto,
        photos: currentUser.photos || []
      },
      to,
      text,
      isRead: false,
      createdAt: message.createdAt
    };
    io.to(to.toString()).emit('new_message', payload);
    io.to(req.user._id.toString()).emit('new_message', payload);
  }

  // Send HTTP response immediately
  res.json(message);

  // Background in-app and push notification dispatch (only if recipient enabled message notifications)
  if (targetUser.notifMessages !== false) {
    const isEncrypted = typeof text === 'string' && (text.startsWith('e2ee:v1:') || text.includes('e2ee:v1:'));
    const isAudioMsg = Boolean(req.body.isAudio || (typeof text === 'string' && (text.startsWith('[audio') || text.startsWith('voice:') || text.includes('/voice-notes/'))));
    const isStoryReply = typeof text === 'string' && text.startsWith('Replied to story:');
    const isImageMsg = !isAudioMsg && typeof text === 'string' && (text.startsWith('http://') || text.startsWith('https://') || text.includes('cloudinary.com'));
    let notificationBody = 'Sent you a message';
    if (isAudioMsg) {
      notificationBody = '🎤 Sent a voice note';
    } else if (isStoryReply) {
      notificationBody = 'Replied to your story';
    } else if (isEncrypted) {
      notificationBody = 'Sent you a message';
    } else if (isImageMsg) {
      notificationBody = '📷 Sent a photo';
    } else if (typeof text === 'string') {
      notificationBody = text.length > 65 ? `${text.substring(0, 65)}...` : text;
    }

    createNotification({
      recipient: to,
      sender: req.user._id,
      type: 'message',
      title: currentUser.name || 'New Message',
      body: notificationBody,
      data: {
        senderId: req.user._id.toString(),
        senderPhoto: senderPhoto,
        senderName: currentUser.name || 'New Message'
      }
    }).catch(nErr => console.error('[Notification dispatch error]', nErr.message));
  }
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
  const currentUserId = req.user._id;

  const [currentUser, targetUser, rawMessages] = await Promise.all([
    User.findById(currentUserId).select('blockedUsers readReceiptsEnabled').lean(),
    User.findById(userId).select('blockedUsers readReceiptsEnabled').lean(),
    Message.find({
      $or: [
        { from: currentUserId, to: userId },
        { from: userId, to: currentUserId }
      ],
      deletedFor: { $ne: currentUserId }
    })
    .select('text from to isRead isEdited createdAt')
    .sort('createdAt')
    .lean()
  ]);

  if (!targetUser) {
    return res.json([]);
  }

  const isBlocked = (currentUser?.blockedUsers && currentUser.blockedUsers.some(id => id.toString() === userId.toString())) ||
                    (targetUser?.blockedUsers && targetUser.blockedUsers.some(id => id.toString() === currentUserId.toString()));

  if (isBlocked) {
    return res.json([]);
  }

  const currentAllows = currentUser?.readReceiptsEnabled !== false;
  const targetAllows = targetUser?.readReceiptsEnabled !== false;
  const readReceiptsEnabled = currentAllows && targetAllows;

  // If read receipts are disabled by either user, mask isRead as false for messages sent by current user
  const messages = rawMessages.map(m => {
    if (!readReceiptsEnabled && m.from.toString() === currentUserId.toString()) {
      return { ...m, isRead: false };
    }
    return m;
  });

  res.json(messages);
}));

// Mark thread messages as read
router.post('/mark-read', protect, asyncHandler(async (req, res) => {
  const { targetUserId } = req.body;
  if (!targetUserId) {
    return res.json({ success: true, count: 0 });
  }

  const currentUser = await User.findById(req.user._id);
  const targetUser = await User.findById(targetUserId);

  if (!targetUser) {
    return res.json({ success: true, count: 0 });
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

// POST /api/messages/wingman-generate - Live LLM Cosmic Wingman
router.post('/wingman-generate', protect, asyncHandler(async (req, res) => {
  const { targetUserId, mode = 'icebreakers', lastMessages = [] } = req.body;
  const { generateLlmWingman } = require('../services/aiCoachService');
  const targetUser = targetUserId ? await User.findById(targetUserId) : null;
  const result = await generateLlmWingman({
    currentUser: req.user,
    targetUser,
    mode,
    lastMessages
  });
  res.json({ success: Boolean(result), data: result });
}));

// POST /api/messages/bio-polish - AI Profile Doctor Bio Polish
router.post('/bio-polish', protect, asyncHandler(async (req, res) => {
  const { currentBio = '', interests = [] } = req.body;
  const { generateBioPolish } = require('../services/aiCoachService');
  const result = await generateBioPolish({
    currentUser: req.user,
    currentBio,
    interests: interests.length ? interests : (req.user.interests || [])
  });
  res.json({ success: Boolean(result), data: result });
}));

// POST /api/messages/miss-minutes-chat - Interactive Conversational Miss Hearts / Miss Minutes
router.post('/miss-minutes-chat', protect, asyncHandler(async (req, res) => {
  const { candidateUserId, candidateData, question, history = [] } = req.body;
  const { chatWithMissMinutes } = require('../services/aiCoachService');
  const { getUserTierPermissions } = require('../utils/tierLimits');

  if (!question || !question.trim()) {
    res.status(400);
    throw new Error('Question is required');
  }

  const permissions = getUserTierPermissions(req.user);
  const limit = permissions.missHeartsQuestions !== undefined ? permissions.missHeartsQuestions : 5;
  const currentCount = req.user.missHeartsQuestionsCount || 0;

  if (currentCount >= limit) {
    return res.status(403).json({
      success: false,
      limitReached: true,
      message: `You've used all ${limit} of your free questions with Miss Hearts! Upgrade to Premium for unlimited cosmic guidance ✦`,
      tierRequired: 'Premium',
      limit,
      questionsUsed: currentCount,
      questionsRemaining: 0
    });
  }

  let targetUser = candidateData;
  if (candidateUserId && (!targetUser || !targetUser.name)) {
    const fetched = await User.findById(candidateUserId);
    if (fetched) {
      targetUser = { ...fetched.toObject(), ...targetUser };
    }
  }

  const result = await chatWithMissMinutes({
    currentUser: req.user,
    candidateUser: targetUser,
    question,
    history
  });

  if (result && result.reply) {
    req.user.missHeartsQuestionsCount = currentCount + 1;
    await req.user.save();
  }

  const questionsRemaining = limit === Infinity
    ? 'Unlimited'
    : Math.max(0, limit - (req.user.missHeartsQuestionsCount || 0));

  res.json({
    success: Boolean(result),
    data: result,
    questionsUsed: req.user.missHeartsQuestionsCount || 0,
    questionsRemaining,
    limitReached: false
  });
}));

// Edit a message — PUT /api/messages/:id
router.put('/:id', protect, asyncHandler(async (req, res) => {
  const { text } = req.body;

  if (!text || !text.trim()) {
    res.status(400);
    throw new Error('Message text cannot be empty');
  }

  const message = await Message.findById(req.params.id);

  if (!message) {
    res.status(404);
    throw new Error('Message not found');
  }

  // Only the original sender can edit
  if (message.from.toString() !== req.user._id.toString()) {
    res.status(403);
    throw new Error('Not authorized to edit this message');
  }

  // Disallow editing image/URL messages
  const isImageMsg =
    message.text.startsWith('http://') ||
    message.text.startsWith('https://') ||
    message.text.includes('cloudinary.com');
  if (isImageMsg) {
    res.status(400);
    throw new Error('Image messages cannot be edited');
  }

  message.text = text.trim();
  message.isEdited = true;
  message.editedAt = new Date();
  await message.save();

  // Broadcast to both users in real-time
  const io = req.app.get('io');
  if (io) {
    const payload = {
      _id: message._id.toString(),
      text: message.text,
      isEdited: true,
      editedAt: message.editedAt
    };
    io.to(message.from.toString()).to(message.to.toString()).emit('message_edited', payload);
  }

  res.json(message);
}));

// Delete a message — DELETE /api/messages/:id
// Body: { deleteType: 'forMe' | 'forEveryone' }
router.delete('/:id', protect, asyncHandler(async (req, res) => {
  const { deleteType } = req.body;

  if (!deleteType || !['forMe', 'forEveryone'].includes(deleteType)) {
    res.status(400);
    throw new Error('deleteType must be forMe or forEveryone');
  }

  const mongoose = require('mongoose');
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    res.status(404);
    throw new Error('Message not found');
  }

  const message = await Message.findById(req.params.id);
  if (!message) {
    res.status(404);
    throw new Error('Message not found');
  }

  const currentUserId = req.user._id.toString();
  const isParticipant = (message.from && message.from.toString() === currentUserId) ||
                        (message.to && message.to.toString() === currentUserId);

  if (!isParticipant) {
    res.status(403);
    throw new Error('Unauthorized: You are not a participant in this conversation');
  }

  if (deleteType === 'forMe') {
    // Soft delete — add current user to deletedFor if not already there
    if (!message.deletedFor.some(id => id.toString() === currentUserId)) {
      message.deletedFor.push(req.user._id);
      await message.save();
    }
    return res.json({ success: true, deleteType: 'forMe', _id: message._id.toString() });
  }

  if (deleteType === 'forEveryone') {
    // Only the original sender can delete for everyone
    if (message.from.toString() !== currentUserId) {
      res.status(403);
      throw new Error('Only the sender can delete a message for everyone');
    }
    const msgId = message._id.toString();
    const toUserId = message.to.toString();
    await message.deleteOne();

    // Broadcast real-time deletion to both users
    const io = req.app.get('io');
    if (io) {
      io.to(currentUserId).to(toUserId).emit('message_deleted', { _id: msgId });
    }

    return res.json({ success: true, deleteType: 'forEveryone', _id: msgId });
  }
}));

module.exports = router;
