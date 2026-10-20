const express = require('express');
const router = express.Router();
const asyncHandler = require('express-async-handler');
const Story = require('../models/Story');
const User = require('../models/User');
const Match = require('../models/Match');
const Message = require('../models/Message');
const { protect } = require('../middleware/auth');
const { createNotification } = require('../utils/notifications');

// GET /api/stories - Get active stories of matched users and current user
router.get('/', protect, asyncHandler(async (req, res) => {
  const currentUserId = req.user._id;
  const now = new Date();

  // Find all active matches for current user
  const matches = await Match.find({ users: currentUserId }).select('users').lean();
  const matchedUserIds = matches.flatMap(m => (m.users || []).filter(u => u && u.toString() !== currentUserId.toString()));

  // Blocked users filter
  const [currentUser, blockedMe] = await Promise.all([
    User.findById(currentUserId).select('blockedUsers').lean(),
    User.find({ blockedUsers: currentUserId }).select('_id').lean()
  ]);
  const blockedIds = currentUser?.blockedUsers ? currentUser.blockedUsers.map(id => id.toString()) : [];
  const blockedMeIds = (blockedMe || []).map(u => u._id.toString());
  const allBlockedIds = new Set([...blockedIds, ...blockedMeIds]);

  // Allowed users: current user + all matched users (excluding blocked users)
  const validMatchedUserIds = matchedUserIds.filter(id => !allBlockedIds.has(id.toString()));
  const allowedUserIds = [currentUserId, ...validMatchedUserIds];

  // Fetch all non-expired stories strictly from matched users and current user
  const stories = await Story.find({
    user: { $in: allowedUserIds },
    expiresAt: { $gt: now }
  })
  .populate('user', 'name photos photo dob zodiacSign')
  .sort({ createdAt: 1 })
  .lean();

  // Group stories by user
  const userStoryMap = new Map();

  stories.forEach(story => {
    if (!story.user) return;
    const storyUserId = story.user._id.toString();

    // Check if the current user has viewed this specific story
    const hasViewed = (story.viewers || []).some(
      v => v.user && v.user.toString() === currentUserId.toString()
    );

    const storyItem = {
      _id: story._id,
      id: story._id,
      mediaUrl: story.mediaUrl,
      mediaType: story.mediaType || 'image',
      caption: story.caption || '',
      createdAt: story.createdAt,
      expiresAt: story.expiresAt,
      viewed: hasViewed,
      viewersCount: (story.viewers || []).length
    };

    if (!userStoryMap.has(storyUserId)) {
      userStoryMap.set(storyUserId, {
        user: story.user,
        userId: storyUserId,
        isOwnStory: storyUserId === currentUserId.toString(),
        stories: [storyItem],
        hasUnseen: !hasViewed,
        latestStoryAt: story.createdAt
      });
    } else {
      const entry = userStoryMap.get(storyUserId);
      entry.stories.push(storyItem);
      if (!hasViewed) {
        entry.hasUnseen = true;
      }
      if (new Date(story.createdAt) > new Date(entry.latestStoryAt)) {
        entry.latestStoryAt = story.createdAt;
      }
    }
  });

  const storyGroups = Array.from(userStoryMap.values());

  // Sort groups: own story first, then unseen stories (most recent first), then seen stories
  storyGroups.sort((a, b) => {
    if (a.isOwnStory) return -1;
    if (b.isOwnStory) return 1;
    if (a.hasUnseen && !b.hasUnseen) return -1;
    if (!a.hasUnseen && b.hasUnseen) return 1;
    return new Date(b.latestStoryAt) - new Date(a.latestStoryAt);
  });

  res.json(storyGroups);
}));

// POST /api/stories - Upload a new story
router.post('/', protect, asyncHandler(async (req, res) => {
  const { mediaUrl, mediaType = 'image', caption = '', textStyle = {} } = req.body;

  if (!mediaUrl || typeof mediaUrl !== 'string' || mediaUrl.trim().length === 0) {
    res.status(400);
    throw new Error('Media URL is required to post a story');
  }

  const story = await Story.create({
    user: req.user._id,
    mediaUrl: mediaUrl.trim(),
    mediaType,
    caption: caption.trim(),
    textStyle,
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
  });

  const populated = await Story.findById(story._id).populate('user', 'name photos photo dob zodiacSign');

  // Broadcast new_story socket event strictly to author and their matches
  const io = req.app.get('io');
  if (io) {
    const matches = await Match.find({ users: req.user._id }).select('users').lean();
    const matchedUserIds = matches.flatMap(m => (m.users || []).filter(u => u && u.toString() !== req.user._id.toString()));
    
    io.to(req.user._id.toString()).emit('new_story', {
      storyId: story._id,
      userId: req.user._id,
      userName: req.user.name
    });

    matchedUserIds.forEach(id => {
      io.to(id.toString()).emit('new_story', {
        storyId: story._id,
        userId: req.user._id,
        userName: req.user.name
      });
    });
  }

  res.status(201).json(populated);
}));

// POST /api/stories/:id/view - Mark a story as viewed by current user
router.post('/:id/view', protect, asyncHandler(async (req, res) => {
  const story = await Story.findById(req.params.id);
  if (!story) {
    res.status(404);
    throw new Error('Story not found');
  }

  const alreadyViewed = story.viewers.some(
    v => v.user && v.user.toString() === req.user._id.toString()
  );

  if (!alreadyViewed && story.user.toString() !== req.user._id.toString()) {
    story.viewers.push({
      user: req.user._id,
      viewedAt: new Date()
    });
    await story.save();
  }

  res.json({ success: true, viewersCount: story.viewers.length });
}));

// DELETE /api/stories/:id - Delete a story
router.delete('/:id', protect, asyncHandler(async (req, res) => {
  const story = await Story.findOneAndDelete({
    _id: req.params.id,
    user: req.user._id
  });

  if (!story) {
    const exists = await Story.findById(req.params.id);
    if (exists) {
      res.status(403);
      throw new Error('You can only delete your own stories');
    }
    return res.json({ success: true, message: 'Story already removed' });
  }

  res.json({ success: true, message: 'Story deleted' });
}));

const { messageRateLimiter } = require('../middleware/rateLimiter');

// POST /api/stories/:id/reply - Reply or react to a story directly into DM chat
router.post('/:id/reply', protect, messageRateLimiter, asyncHandler(async (req, res) => {
  const { text } = req.body;
  const trimmedText = typeof text === 'string' ? text.trim() : '';

  if (!trimmedText) {
    return res.status(400).json({ success: false, message: 'Reply text is required' });
  }

  if (trimmedText.length > 2000) {
    return res.status(400).json({ success: false, message: 'Reply text exceeds maximum length of 2,000 characters' });
  }

  const story = await Story.findById(req.params.id).populate('user', 'name photos photo blockedUsers');
  if (!story || !story.user) {
    return res.status(404).json({ success: false, message: 'Story not found or expired' });
  }

  const recipientId = story.user._id;

  if (recipientId.toString() === req.user._id.toString()) {
    return res.status(400).json({ success: false, message: 'You cannot reply to your own story' });
  }

  // Strictly enforce mutual match requirement before allowing DM creation via story reply
  const isMatched = await Match.exists({ users: { $all: [req.user._id, recipientId] } });
  if (!isMatched) {
    return res.status(403).json({ success: false, message: 'Cannot reply to stories of users you are not matched with' });
  }

  // Block check
  const currentUser = await User.findById(req.user._id).select('name photos photo blockedUsers');
  const isBlocked = (story.user.blockedUsers || []).some(id => id.toString() === req.user._id.toString()) ||
                    (currentUser?.blockedUsers || []).some(id => id.toString() === recipientId.toString());

  if (isBlocked) {
    return res.status(403).json({ success: false, message: 'Cannot interact with this story' });
  }

  const replyMessageText = `Replied to story: ${trimmedText}`;

  const message = await Message.create({
    from: req.user._id,
    to: recipientId,
    text: replyMessageText,
    createdAt: new Date()
  });

  const senderPhoto = (currentUser?.photos && currentUser.photos.length > 0) ? currentUser.photos[0] : (currentUser?.photo || null);

  // Real-time socket dispatch (data minimization: minimal avatar only, never full photos array)
  const io = req.app.get('io');
  if (io) {
    const socketPayload = {
      _id: message._id,
      id: message._id,
      from: {
        _id: req.user._id,
        name: currentUser?.name || 'Match',
        photo: senderPhoto
      },
      to: recipientId,
      text: replyMessageText,
      isRead: false,
      createdAt: message.createdAt
    };
    io.to(recipientId.toString()).emit('new_message', socketPayload);
    io.to(req.user._id.toString()).emit('new_message', socketPayload);
  }

  await createNotification({
    recipient: recipientId,
    sender: req.user._id,
    type: 'message',
    title: `${currentUser?.name || 'Someone'} replied to your story`,
    body: 'Replied to your story',
    data: { messageId: message._id, storyId: story._id }
  });

  res.status(201).json({ success: true, message });
}));

module.exports = router;
