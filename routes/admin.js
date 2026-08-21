const express = require('express');
const router = express.Router();
const asyncHandler = require('express-async-handler');
const User = require('../models/User');
const Message = require('../models/Message');
const Match = require('../models/Match');
const Payment = require('../models/Payment');
const Notification = require('../models/Notification');
const { createNotification } = require('../utils/notifications');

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
        _id: { $ifNull: ['$subscriptionTier', 'free'] },
        count: { $sum: 1 }
      }
    }
  ]);

  const tierCounts = {
    free: 0,
    plus: 0,
    gold: 0,
    platinum: 0,
    black: 0
  };
  tierAggregation.forEach(item => {
    const key = (item._id || 'free').toLowerCase();
    if (tierCounts[key] !== undefined) {
      tierCounts[key] = item.count;
    } else {
      tierCounts[key] = item.count;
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
    query.subscriptionTier = tier;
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
      .select('name phone email photos isVerified subscriptionTier gender location zodiacSign createdAt pushToken isBanned')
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
    return res.json({ success: true, message: `Ban status set to ${user.isBanned}`, isBanned: user.isBanned });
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

module.exports = router;
