const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const asyncHandler = require('express-async-handler');
const User = require('../models/User');
const Message = require('../models/Message');
const Match = require('../models/Match');
const Payment = require('../models/Payment');
const Notification = require('../models/Notification');
const { createNotification } = require('../utils/notifications');

const { createRateLimiter } = require('../middleware/rateLimiter');

if (process.env.NODE_ENV === 'production' && (!process.env.ADMIN_PASSWORD || process.env.ADMIN_PASSWORD === 'auraadmin@2026')) {
  console.error('[CRITICAL SECURITY WARNING] ADMIN_PASSWORD must be changed from default in production!');
}

const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'auraadmin@2026';
const ADMIN_SECRET = process.env.ADMIN_SECRET || 'aura_admin_secure_jwt_secret_token_key_2026';

const adminLoginLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: 'Too many admin login attempts. Please wait 15 minutes.'
});

// ── POST /api/admin/login: Admin Dashboard Login ─────────────────────────────
router.post('/login', adminLoginLimiter, asyncHandler(async (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    res.status(400);
    throw new Error('Please enter username and password');
  }

  if (username.trim() !== ADMIN_USERNAME || password !== ADMIN_PASSWORD) {
    res.status(401);
    throw new Error('Invalid admin credentials');
  }

  const token = jwt.sign(
    { role: 'admin', user: username.trim() },
    ADMIN_SECRET,
    { expiresIn: '7d' }
  );

  res.json({
    success: true,
    message: 'Admin authentication successful',
    token,
    username: ADMIN_USERNAME
  });
}));

// ── Admin Route Protection Middleware ────────────────────────────────────────
const adminProtect = (req, res, next) => {
  const authHeader = req.headers.authorization || req.headers['x-admin-token'];
  let token = null;

  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.split(' ')[1];
  } else if (authHeader) {
    token = authHeader;
  }

  if (!token) {
    return res.status(401).json({ success: false, error: 'Unauthorized: Admin token required' });
  }

  try {
    const decoded = jwt.verify(token, ADMIN_SECRET);
    if (!decoded || decoded.role !== 'admin') {
      return res.status(403).json({ success: false, error: 'Forbidden: Insufficient privileges' });
    }
    req.admin = decoded;
    next();
  } catch (err) {
    return res.status(401).json({ success: false, error: 'Unauthorized: Invalid or expired admin token' });
  }
};

// Protect all admin management endpoints
router.use(adminProtect);

// ── GET /api/admin/stats: Real-time Analytics & Business Growth Metrics ──────
router.get('/stats', asyncHandler(async (req, res) => {
  const now = new Date();
  const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  // 1. User Metrics
  const [
    totalUsers,
    users24h,
    users7d,
    users30d,
    verifiedUsersCount,
    usersWithPushToken
  ] = await Promise.all([
    User.countDocuments(),
    User.countDocuments({ createdAt: { $gte: oneDayAgo } }),
    User.countDocuments({ createdAt: { $gte: sevenDaysAgo } }),
    User.countDocuments({ createdAt: { $gte: thirtyDaysAgo } }),
    User.countDocuments({ isVerified: true }),
    User.countDocuments({ pushToken: { $exists: true, $ne: null } })
  ]);

  // 2. Real-time Concurrent Online Users
  const getOnlineUsers = req.app.get('getOnlineUsers');
  const onlineUserIds = getOnlineUsers ? getOnlineUsers() : [];
  const concurrentOnlineCount = onlineUserIds.length;

  // 3. Message Volume
  const [totalMessages, messages24h, messages7d] = await Promise.all([
    Message.countDocuments(),
    Message.countDocuments({ createdAt: { $gte: oneDayAgo } }),
    Message.countDocuments({ createdAt: { $gte: sevenDaysAgo } })
  ]);

  // 4. Match Volume
  const [totalMatches, matches24h, matches7d] = await Promise.all([
    Match.countDocuments(),
    Match.countDocuments({ createdAt: { $gte: oneDayAgo } }),
    Match.countDocuments({ createdAt: { $gte: sevenDaysAgo } })
  ]);

  // 5. Subscription Tier Breakdown
  const tierAggregation = await User.aggregate([
    {
      $group: {
        _id: { $ifNull: ['$subscriptionTier', '$tier'] },
        count: { $sum: 1 }
      }
    }
  ]);

  const tierCounts = {
    Free: 0,
    Premium: 0,
    Elite: 0,
    Platinum: 0,
    Black: 0
  };
  tierAggregation.forEach(item => {
    const rawKey = (item._id || 'Free').toString();
    const normalized = rawKey.charAt(0).toUpperCase() + rawKey.slice(1).toLowerCase();
    // Normalize older 'Plus' -> 'Premium', 'Gold' -> 'Elite'
    let mapped = normalized;
    if (normalized === 'Plus') mapped = 'Premium';
    if (normalized === 'Gold') mapped = 'Elite';

    if (tierCounts[mapped] !== undefined) {
      tierCounts[mapped] += item.count;
    } else {
      tierCounts[mapped] = item.count;
    }
  });

  // 6. Revenue Aggregation
  const revenueAggregation = await Payment.aggregate([
    { $match: { status: 'completed' } },
    { $group: { _id: null, totalRevenue: { $sum: '$amount' }, count: { $sum: 1 } } }
  ]);
  const totalRevenue = revenueAggregation.length > 0 ? (revenueAggregation[0].totalRevenue || 0) : 0;

  // 7. 14-Day Timeline for Charts
  const dailyStatsMap = {};
  for (let i = 13; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
    const dateKey = d.toISOString().split('T')[0];
    dailyStatsMap[dateKey] = { date: dateKey, signups: 0, messages: 0 };
  }

  const fourteenDaysAgo = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);

  const [recentSignups, recentMessages] = await Promise.all([
    User.aggregate([
      { $match: { createdAt: { $gte: fourteenDaysAgo } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          count: { $sum: 1 }
        }
      }
    ]),
    Message.aggregate([
      { $match: { createdAt: { $gte: fourteenDaysAgo } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          count: { $sum: 1 }
        }
      }
    ])
  ]);

  recentSignups.forEach(item => {
    if (dailyStatsMap[item._id]) {
      dailyStatsMap[item._id].signups = item.count;
    }
  });

  recentMessages.forEach(item => {
    if (dailyStatsMap[item._id]) {
      dailyStatsMap[item._id].messages = item.count;
    }
  });

  const timeline = Object.values(dailyStatsMap);

  res.json({
    success: true,
    overview: {
      totalUsers,
      users24h,
      users7d,
      users30d,
      verifiedUsersCount,
      usersWithPushToken,
      concurrentOnlineCount,
      totalMessages,
      messages24h,
      messages7d,
      totalMatches,
      matches24h,
      matches7d,
      totalRevenue
    },
    tierCounts,
    timeline
  });
}));

// ── GET /api/admin/users: Searchable, Filterable User Directory ───────────────
router.get('/users', asyncHandler(async (req, res) => {
  const { search, tier, gender, verified, limit = 50, page = 1 } = req.query;

  const query = {};

  if (search) {
    query.$or = [
      { name: { $regex: search, $options: 'i' } },
      { phone: { $regex: search, $options: 'i' } },
      { email: { $regex: search, $options: 'i' } },
      { location: { $regex: search, $options: 'i' } }
    ];
  }

  if (tier && tier !== 'all') {
    query.tier = tier;
  }

  if (gender && gender !== 'all') {
    query.gender = gender;
  }

  if (verified === 'true') {
    query.isVerified = true;
  } else if (verified === 'false') {
    query.isVerified = { $ne: true };
  }

  const parsedLimit = Math.min(parseInt(limit, 10) || 50, 100);
  const skip = ((parseInt(page, 10) || 1) - 1) * parsedLimit;

  const [users, totalCount] = await Promise.all([
    User.find(query)
      .select('name phone email photos isVerified tier isPremium gender location zodiacSign createdAt pushToken isBanned')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(parsedLimit),
    User.countDocuments(query)
  ]);

  const getOnlineUsers = req.app.get('getOnlineUsers');
  const onlineSet = new Set(getOnlineUsers ? getOnlineUsers().map(String) : []);

  const usersWithOnlineStatus = users.map(u => {
    const uObj = u.toObject();
    uObj.isOnline = onlineSet.has(String(u._id));
    return uObj;
  });

  res.json({
    success: true,
    users: usersWithOnlineStatus,
    pagination: {
      total: totalCount,
      page: parseInt(page, 10) || 1,
      pages: Math.ceil(totalCount / parsedLimit)
    }
  });
}));

// ── POST /api/admin/users/:id/action: Moderation (Verify / Ban) ──────────────
router.post('/users/:id/action', asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { action } = req.body;

  const user = await User.findById(id);
  if (!user) {
    res.status(404);
    throw new Error('User not found');
  }

  if (action === 'toggle-verify') {
    user.isVerified = !user.isVerified;
    await user.save();
    return res.json({ success: true, message: `Verification status set to ${user.isVerified}`, isVerified: user.isVerified });
  }

  if (action === 'toggle-ban') {
    user.isBanned = !user.isBanned;
    await user.save();

    if (user.isBanned) {
      const io = req.app.get('io');
      if (io) {
        io.to(user._id.toString()).emit('account_banned', {
          message: 'Your account has been suspended by administration.'
        });
        io.in(user._id.toString()).disconnectSockets(true);
      }
    }
    return res.json({ success: true, message: `Account ban status updated: ${user.isBanned ? 'BANNED 🛑' : 'ACTIVE ✅'}`, isBanned: user.isBanned });
  }

  res.status(400).json({ error: 'Invalid action' });
}));

// ── POST /api/admin/broadcast: Zomato-Style Rich Push Campaign Composer ─────
router.post('/broadcast', asyncHandler(async (req, res) => {
  const {
    title,
    body,
    screen = 'Matches',
    targetGender,
    targetTier,
    targetCity
  } = req.body;

  if (!title || !body) {
    res.status(400);
    throw new Error('Title and body are required for broadcast');
  }

  const query = {
    notifMarketing: { $ne: false } // Respect user preference
  };

  if (targetGender && targetGender !== 'all') {
    query.gender = targetGender;
  }

  if (targetTier && targetTier !== 'all') {
    query.subscriptionTier = targetTier;
  }

  if (targetCity) {
    query.location = { $regex: targetCity.trim(), $options: 'i' };
  }

  const targetUsers = await User.find(query).select('_id name pushToken');

  if (targetUsers.length === 0) {
    return res.json({ success: true, count: 0, message: 'No users matched the targeting criteria.' });
  }

  console.log(`[Admin Campaign] Broadcasting "${title}" to ${targetUsers.length} users...`);

  // 1. Dual delivery: Create in-app notifications and emit live socket events
  const io = req.app.get('io');
  const inAppPromises = targetUsers.map(async (u) => {
    try {
      const notif = await Notification.create({
        recipient: u._id,
        type: 'marketing',
        title,
        body,
        data: { screen }
      });
      if (io) {
        io.to(u._id.toString()).emit('notification', notif);
        io.to(u._id.toString()).emit('new_notification', notif);
        console.log(`[Admin Campaign] Emitted socket notification to user room ${u._id}`);
      }
    } catch (e) {
      console.error('[Admin Campaign Error]', e.message);
    }
  });

  // Execute in-app creation non-blocking
  Promise.all(inAppPromises).catch(err => console.error('[Campaign InApp Error]', err.message));

  // 2. Filter users with push tokens and dispatch to Expo Push Gateway
  const pushUsers = targetUsers.filter(u => u.pushToken && typeof u.pushToken === 'string');
  const pushMessages = pushUsers.map(u => ({
    to: u.pushToken,
    sound: 'default',
    title,
    body,
    priority: 'high',
    channelId: 'marketing-campaigns',
    _displayInForeground: true,
    data: {
      screen,
      type: 'marketing'
    }
  }));

  let dispatchedCount = 0;
  if (pushMessages.length > 0) {
    const CHUNK_SIZE = 100;
    for (let i = 0; i < pushMessages.length; i += CHUNK_SIZE) {
      const chunk = pushMessages.slice(i, i + CHUNK_SIZE);
      try {
        await fetch('https://exp.host/--/api/v2/push/send', {
          method: 'POST',
          headers: {
            'Accept': 'application/json',
            'Accept-encoding': 'gzip, deflate',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(chunk),
        });
        dispatchedCount += chunk.length;
      } catch (err) {
        console.error('[Campaign Push Gateway Error]', err.message);
      }
    }
  }

  res.json({
    success: true,
    message: `Broadcast successfully sent to ${targetUsers.length} users (${dispatchedCount} push notifications delivered).`,
    recipientCount: targetUsers.length,
    pushDelivered: dispatchedCount
  });
}));

// ── GET /api/admin/matches: Live Matches Explorer ────────────────────────────
router.get('/matches', asyncHandler(async (req, res) => {
  const { limit = 50 } = req.query;
  const matches = await Match.find()
    .populate('users', 'name photos photo dob zodiacSign location phone email')
    .sort({ createdAt: -1 })
    .limit(parseInt(limit, 10))
    .lean();

  res.json({
    success: true,
    matches: matches.filter(m => m.users && m.users.length >= 2)
  });
}));

// ── GET /api/admin/messages: Live Message Moderation Stream ───────────────────
router.get('/messages', asyncHandler(async (req, res) => {
  const { limit = 60, search = '' } = req.query;
  const query = {};
  if (search) {
    query.text = { $regex: search.trim(), $options: 'i' };
  }

  const messages = await Message.find(query)
    .populate('from', 'name photos photo phone email')
    .populate('to', 'name photos photo phone email')
    .sort({ createdAt: -1 })
    .limit(parseInt(limit, 10))
    .lean();

  res.json({
    success: true,
    messages
  });
}));

// ── POST /api/admin/users/:id/tier: Update User Subscription Tier ────────────
router.post('/users/:id/tier', asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { tier } = req.body;

  const validTiers = ['Free', 'Premium', 'Elite', 'Platinum', 'Black'];
  const formattedTier = tier ? tier.charAt(0).toUpperCase() + tier.slice(1).toLowerCase() : 'Free';

  const user = await User.findById(id);
  if (!user) {
    res.status(404);
    throw new Error('User not found');
  }

  user.subscriptionTier = formattedTier;
  user.tier = formattedTier;
  user.planSelected = formattedTier;

  if (formattedTier !== 'Free') {
    user.isPremium = true;
    user.planActivatedAt = new Date();
    user.subscriptionExpiresAt = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000); // 1 year VIP access
  } else {
    user.isPremium = false;
    user.subscriptionExpiresAt = null;
  }
  await user.save();

  res.json({
    success: true,
    message: `Subscription tier updated to ${formattedTier}`,
    tier: formattedTier
  });
}));

// ── POST /api/admin/users/:id/send-push: Direct Push to Single User ──────────
router.post('/users/:id/send-push', asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { title, body, screen = 'Matches' } = req.body;

  const user = await User.findById(id);
  if (!user) {
    res.status(404);
    throw new Error('User not found');
  }

  // 1. In-app notification
  const notif = await Notification.create({
    recipient: user._id,
    type: 'marketing',
    title,
    body,
    data: { screen }
  });

  const io = req.app.get('io');
  if (io) {
    io.to(user._id.toString()).emit('notification', notif);
    io.to(user._id.toString()).emit('new_notification', notif);
  }

  // 2. Push notification if token exists
  let pushSent = false;
  if (user.pushToken) {
    try {
      await fetch('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers: {
          'Accept': 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify([{
          to: user.pushToken,
          sound: 'default',
          title,
          body,
          priority: 'high',
          data: { screen, type: 'marketing' }
        }]),
      });
      pushSent = true;
    } catch (e) {
      console.error('[Direct Push Error]', e.message);
    }
  }

  res.json({
    success: true,
    message: pushSent ? `Push notification delivered to ${user.name}!` : `In-app notification saved (No registered push token found for user).`,
    pushSent
  });
}));

// ── POST /api/admin/matchmaker: Instantly Pair Any Two Users ─────────────────
router.post('/matchmaker', asyncHandler(async (req, res) => {
  const { user1Id, user2Id, score = 88 } = req.body;

  if (!user1Id || !user2Id) {
    res.status(400);
    throw new Error('Both user1Id and user2Id are required');
  }

  const [u1, u2] = await Promise.all([
    User.findById(user1Id),
    User.findById(user2Id)
  ]);

  if (!u1 || !u2) {
    res.status(404);
    throw new Error('One or both users not found');
  }

  if (!u1.likes) u1.likes = [];
  if (!u1.likes.some(id => id.toString() === user2Id.toString())) {
    u1.likes.push(user2Id);
  }
  await u1.save();

  if (!u2.likes) u2.likes = [];
  if (!u2.likes.some(id => id.toString() === user1Id.toString())) {
    u2.likes.push(user1Id);
  }
  await u2.save();

  let match = await Match.findOne({
    users: { $all: [user1Id, user2Id] }
  });

  if (!match) {
    match = await Match.create({
      users: [user1Id, user2Id],
      score: parseInt(score, 10) || 88
    });
  }

  const io = req.app.get('io');
  if (io) {
    io.to(user1Id.toString()).emit('new_story', { matchId: match._id });
    io.to(user2Id.toString()).emit('new_story', { matchId: match._id });
  }

  res.json({
    success: true,
    message: `Successfully matched ${u1.name} and ${u2.name}!`,
    match
  });
}));

// ── GET /api/admin/campaigns: Broadcast Campaign History ──────────────────────
router.get('/campaigns', asyncHandler(async (req, res) => {
  const campaigns = await Notification.aggregate([
    { $match: { type: 'marketing' } },
    {
      $group: {
        _id: { title: '$title', body: '$body' },
        createdAt: { $first: '$createdAt' },
        recipientsCount: { $sum: 1 },
        data: { $first: '$data' }
      }
    },
    { $sort: { createdAt: -1 } },
    { $limit: 20 }
  ]);

  res.json({
    success: true,
    campaigns
  });
}));

// ── GET /api/admin/deletion-reasons: Feedback Analytics on Deleted Accounts ──
router.get('/deletion-reasons', adminProtect, asyncHandler(async (req, res) => {
  const DeletionReason = require('../models/DeletionReason');
  const reasons = await DeletionReason.find().sort({ createdAt: -1 }).limit(100);
  const totalCount = await DeletionReason.countDocuments();
  res.json({
    success: true,
    count: totalCount,
    reasons
  });
}));

module.exports = router;
