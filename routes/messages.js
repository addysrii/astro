const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const asyncHandler = require('express-async-handler');
const Message = require('../models/Message');
const Match = require('../models/Match');
const User = require('../models/User');
const { protect } = require('../middleware/auth');
const { messageRateLimiter, aiReportRateLimiter, aiCoachRateLimiter } = require('../middleware/rateLimiter');
const { isSubscriptionActive } = require('../utils/tierLimits');
const { createNotification } = require('../utils/notifications');

async function verifyTargetMatchAndBlocks(currentUserId, targetUserId) {
  if (!targetUserId || !mongoose.Types.ObjectId.isValid(targetUserId)) {
    return { status: 400, message: 'Valid target user ID is required' };
  }
  if (targetUserId.toString() === currentUserId.toString()) {
    return { status: 400, message: 'Cannot perform action with yourself' };
  }

  const [currentUser, targetUser] = await Promise.all([
    User.findById(currentUserId).select('name photos photo vedicChart blockedUsers isPremium tier planSelected subscriptionExpiresAt'),
    User.findById(targetUserId).select('name photos photo vedicChart blockedUsers isPremium')
  ]);

  if (!targetUser) {
    return { status: 404, message: 'Target user not found' };
  }

  const isBlocked = (targetUser.blockedUsers || []).some(id => id.toString() === currentUserId.toString()) ||
                    (currentUser?.blockedUsers || []).some(id => id.toString() === targetUserId.toString());
  if (isBlocked) {
    return { status: 403, message: 'Action not allowed for blocked user' };
  }

  const isMatched = await Match.exists({ users: { $all: [currentUserId, targetUserId] } });
  if (!isMatched) {
    return { status: 403, message: 'Feature is only accessible between mutual active matches' };
  }

  return { status: 200, currentUser, targetUser };
}

// Send message (ultra-low-latency dispatch with match authorization & idempotency)
router.post('/', protect, messageRateLimiter, asyncHandler(async (req, res) => {
  const { to, text, clientMsgId } = req.body;
  if (!to || !text) {
    return res.status(400).json({ success: false, message: 'Missing recipient (to) or message text', error: 'Missing recipient (to) or message text' });
  }

  const trimmedText = typeof text === 'string' ? text.trim() : '';
  if (!trimmedText) {
    return res.status(400).json({ success: false, message: 'Message text cannot be empty', error: 'Message text cannot be empty' });
  }

  if (trimmedText.length > 2000) {
    return res.status(400).json({ success: false, message: 'Message text exceeds maximum length of 2,000 characters', error: 'Message text exceeds maximum length of 2,000 characters' });
  }

  if (!mongoose.Types.ObjectId.isValid(to)) {
    return res.status(400).json({ success: false, message: 'Invalid recipient ID format', error: 'Invalid recipient ID format' });
  }

  if (req.user._id.toString() === to.toString()) {
    return res.status(400).json({ success: false, message: 'Cannot send messages to yourself', error: 'Cannot send messages to yourself' });
  }

  // Parallel user and active match lookups for security and performance
  const [currentUser, targetUser, activeMatch] = await Promise.all([
    User.findById(req.user._id).select('name photos photo blockedUsers pushToken'),
    User.findById(to).select('name photo blockedUsers pushToken notifMessages'),
    Match.exists({ users: { $all: [req.user._id, to] } })
  ]);

  if (!targetUser) {
    return res.status(404).json({ success: false, message: 'Recipient not found', error: 'Recipient not found' });
  }

  // Strictly enforce that users must have an active mutual match to exchange messages
  if (!activeMatch) {
    return res.status(403).json({ success: false, message: 'Cannot send messages to a user you are not matched with', error: 'Cannot send messages to a user you are not matched with' });
  }

  const isBlocked = (currentUser.blockedUsers && currentUser.blockedUsers.some(id => id.toString() === to.toString())) ||
                    (targetUser.blockedUsers && targetUser.blockedUsers.some(id => id.toString() === req.user._id.toString()));

  if (isBlocked) {
    return res.status(403).json({ success: false, message: 'Cannot send messages to a blocked user', error: 'Cannot send messages to a blocked user' });
  }

  // Idempotency: Deduplicate on (sender, clientMsgId) to handle network retries safely
  let message;
  let isDuplicateRetry = false;
  const sanitizedClientMsgId = clientMsgId ? String(clientMsgId).trim() : undefined;

  try {
    message = await Message.create({
      from: req.user._id,
      to,
      text: trimmedText,
      clientMsgId: sanitizedClientMsgId
    });
  } catch (createErr) {
    if (createErr.code === 11000 && sanitizedClientMsgId) {
      isDuplicateRetry = true;
      message = await Message.findOne({ from: req.user._id, clientMsgId: sanitizedClientMsgId });
      if (!message) throw createErr;
    } else {
      throw createErr;
    }
  }

  // If this was an idempotent retry, return the existing message without duplicate broadcast
  if (isDuplicateRetry) {
    return res.status(200).json(message);
  }

  const senderPhoto = (currentUser.photos && currentUser.photos.length > 0) ? currentUser.photos[0] : (currentUser.photo || null);

  // Instant Socket.io broadcast to recipient room and sender room (data minimization: minimal avatar only)
  const io = req.app.get('io');
  if (io) {
    const payload = {
      _id: message._id,
      id: message._id,
      from: {
        _id: req.user._id,
        name: currentUser.name || 'Match',
        photo: senderPhoto
      },
      to,
      text: trimmedText,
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
    const isImageMsg = !isAudioMsg && typeof text === 'string' && (text.startsWith('http://') || text.startsWith('https://') || text.includes('cloudinary.com') || text.includes('imagekit.io'));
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
      { to: { $nin: allBlockedIds } },
      { deletedFor: { $ne: req.user._id } }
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
router.post('/ai-coach', protect, aiCoachRateLimiter, asyncHandler(async (req, res) => {
  const { targetUserId, tone } = req.body;
  const authCheck = await verifyTargetMatchAndBlocks(req.user._id, targetUserId);
  if (authCheck.status !== 200) {
    return res.status(authCheck.status).json({ success: false, message: authCheck.message });
  }

  const { generateCoachedReplies } = require('../services/aiCoachService');
  const replies = generateCoachedReplies(authCheck.currentUser, authCheck.targetUser, [], tone || 'flirty');
  res.json({ success: true, tone: tone || 'flirty', replies });
}));

// POST /api/messages/analyzer - Get conversation analysis
router.post('/analyzer', protect, asyncHandler(async (req, res) => {
  const { targetUserId } = req.body;
  const authCheck = await verifyTargetMatchAndBlocks(req.user._id, targetUserId);
  if (authCheck.status !== 200) {
    return res.status(authCheck.status).json({ success: false, message: authCheck.message });
  }

  const { analyzeConversation } = require('../services/aiCoachService');
  const threadMessages = await Message.find({
    $or: [
      { from: req.user._id, to: targetUserId },
      { from: targetUserId, to: req.user._id }
    ]
  });
  const analysis = analyzeConversation(threadMessages);
  res.json({ success: true, analysis });
}));

// POST /api/messages/compatibility-report - Get AI Compatibility Breakdown & Astrology Synastry
router.post('/compatibility-report', protect, aiReportRateLimiter, asyncHandler(async (req, res) => {
  const { targetUserId } = req.body;
  const authCheck = await verifyTargetMatchAndBlocks(req.user._id, targetUserId);
  if (authCheck.status !== 200) {
    return res.status(authCheck.status).json({ success: false, message: authCheck.message });
  }

  if (!isSubscriptionActive(authCheck.currentUser)) {
    return res.status(403).json({
      success: false,
      isPremiumLocked: true,
      message: 'Upgrade to Premium to unlock full AI compatibility reports and astrology synastry.'
    });
  }

  const { generateCompatibilityReport } = require('../services/aiCoachService');
  const { calculateAstrologyCompatibility } = require('../services/astrologyService');
  
  const report = generateCompatibilityReport(authCheck.currentUser, authCheck.targetUser);
  const astroSynastry = calculateAstrologyCompatibility(authCheck.currentUser.vedicChart, authCheck.targetUser?.vedicChart);

  res.json({ success: true, report, astroSynastry });
}));

// POST /api/messages/flags-detection - Green & Red Flag Detection
router.post('/flags-detection', protect, asyncHandler(async (req, res) => {
  const { targetUserId } = req.body;
  const authCheck = await verifyTargetMatchAndBlocks(req.user._id, targetUserId);
  if (authCheck.status !== 200) {
    return res.status(authCheck.status).json({ success: false, message: authCheck.message });
  }

  const { detectFlags } = require('../services/aiCoachService');
  const flags = detectFlags(authCheck.targetUser);
  res.json({ success: true, ...flags });
}));

// POST /api/messages/date-planner - AI Date Planner
router.post('/date-planner', protect, asyncHandler(async (req, res) => {
  const { targetUserId, location } = req.body;
  const authCheck = await verifyTargetMatchAndBlocks(req.user._id, targetUserId);
  if (authCheck.status !== 200) {
    return res.status(authCheck.status).json({ success: false, message: authCheck.message });
  }

  const { generateDateIdeas } = require('../services/aiCoachService');
  const datePlan = generateDateIdeas(authCheck.currentUser, authCheck.targetUser, location || 'City');
  res.json({ success: true, datePlan });
}));

// POST /api/messages/wingman-generate - Live LLM Cosmic Wingman
router.post('/wingman-generate', protect, asyncHandler(async (req, res) => {
  const { targetUserId, mode = 'icebreakers', lastMessages = [] } = req.body;
  const authCheck = await verifyTargetMatchAndBlocks(req.user._id, targetUserId);
  if (authCheck.status !== 200) {
    return res.status(authCheck.status).json({ success: false, message: authCheck.message });
  }

  const { generateLlmWingman } = require('../services/aiCoachService');
  const result = await generateLlmWingman({
    currentUser: authCheck.currentUser,
    targetUser: authCheck.targetUser,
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

  let targetUser = candidateData || null;
  if (candidateUserId) {
    const fetched = await User.findById(candidateUserId).select(
      'name age gender bio city location job occupation education lookingFor zodiacSign sunSign moonSign nakshatra risingSign interests prompts astroChart birthDate'
    );
    if (fetched) {
      targetUser = { ...(targetUser || {}), ...fetched.toObject() };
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
  const trimmedText = typeof text === 'string' ? text.trim() : '';
  if (!trimmedText) {
    return res.status(400).json({ success: false, message: 'Message text cannot be empty', error: 'Message text cannot be empty' });
  }

  if (trimmedText.length > 2000) {
    return res.status(400).json({ success: false, message: 'Message text exceeds maximum length of 2,000 characters', error: 'Message text exceeds maximum length of 2,000 characters' });
  }

  const message = await Message.findById(req.params.id);

  if (!message) {
    return res.status(404).json({ success: false, message: 'Message not found', error: 'Message not found' });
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
    message.text.includes('cloudinary.com') ||
    message.text.includes('imagekit.io');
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

// Toggle emoji reaction on a message — POST /api/messages/:id/react
// Body: { emoji: '❤️' }
router.post('/:id/react', protect, asyncHandler(async (req, res) => {
  const rawEmoji = typeof req.body?.emoji === 'string' ? req.body.emoji.trim() : '';
  if (!rawEmoji || rawEmoji.length > 16) {
    res.status(400);
    throw new Error('A valid reaction emoji is required');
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
  const isParticipant =
    (message.from && message.from.toString() === currentUserId) ||
    (message.to && message.to.toString() === currentUserId);

  if (!isParticipant) {
    res.status(403);
    throw new Error('Unauthorized: You are not a participant in this conversation');
  }

  message.reactions = Array.isArray(message.reactions) ? message.reactions : [];
  const existingIdx = message.reactions.findIndex(
    (r) => r.userId && r.userId.toString() === currentUserId
  );

  if (existingIdx >= 0) {
    if (message.reactions[existingIdx].emoji === rawEmoji) {
      // Toggle off same reaction
      message.reactions.splice(existingIdx, 1);
    } else {
      // Switch to new reaction
      message.reactions[existingIdx].emoji = rawEmoji;
      message.reactions[existingIdx].createdAt = new Date();
    }
  } else {
    message.reactions.push({
      userId: req.user._id,
      emoji: rawEmoji,
      createdAt: new Date(),
    });
  }

  await message.save();

  const normalizedReactions = message.reactions.map((r) => ({
    userId: r.userId.toString(),
    emoji: r.emoji,
  }));

  const io = req.app.get('io');
  if (io) {
    io.to(message.from.toString()).to(message.to.toString()).emit('message_reaction', {
      _id: message._id.toString(),
      reactions: normalizedReactions,
    });
  }

  res.json({
    success: true,
    _id: message._id.toString(),
    reactions: normalizedReactions,
  });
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
    message.deletedFor = message.deletedFor || [];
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
