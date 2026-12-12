const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const asyncHandler = require('express-async-handler');
const User = require('../models/User');
const Message = require('../models/Message');
const Match = require('../models/Match');
const Payment = require('../models/Payment');
const Notification = require('../models/Notification');
const AuditLog = require('../models/AuditLog');
const AppConfig = require('../models/AppConfig');
const Coupon = require('../models/Coupon');
const SupportTicket = require('../models/SupportTicket');
const DeletionReason = require('../models/DeletionReason');
const ScheduledCampaign = require('../models/ScheduledCampaign');
const { parseIstDateTime } = require('../utils/istTime');
const { resolveEmailWebhookUrl } = require('../utils/emailWebhook');
const { createNotification } = require('../utils/notifications');
const multer = require('multer');
const { uploadToCloudinary } = require('../utils/cloudinary');

const marketingUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 }, // 8MB max for high-res banners/posters
  fileFilter: (req, file, cb) => {
    if (file.mimetype && file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(new Error('Only image files (JPG, PNG, WebP) are allowed for marketing banners and posters.'));
    }
  },
});

const { createRateLimiter } = require('../middleware/rateLimiter');

// Audit Logger Helper
const logAdminAction = async ({ adminUser = 'admin', action, targetType = 'Other', targetId = '', targetName = '', details = {}, req }) => {
  try {
    const ip = req ? (req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '') : '';
    await AuditLog.create({
      adminUser,
      action,
      targetType,
      targetId: String(targetId || ''),
      targetName: targetName || '',
      details: details || {},
      ipAddress: ip,
    });
  } catch (err) {
    console.error('[AuditLog] Error saving log:', err.message);
  }
};

const KNOWN_INSECURE_ADMIN_PASSWORDS = new Set([
  'auraadmin@2026',
  'admin',
  'password',
  '123456',
  'admin123'
]);

const KNOWN_INSECURE_ADMIN_SECRETS = new Set([
  'aura_admin_secure_jwt_secret_token_key_2026',
  'secret',
  'adminsecret'
]);

function getAdminConfig() {
  const isProduction = process.env.NODE_ENV === 'production';
  const username = process.env.ADMIN_USERNAME || (isProduction ? null : 'admin');
  const password = process.env.ADMIN_PASSWORD || (isProduction ? null : 'auraadmin@2026');
  const secret = process.env.ADMIN_SECRET || (isProduction ? null : 'aura_admin_secure_jwt_secret_token_key_2026');

  if (isProduction) {
    if (!username || !password || !secret) {
      return { isConfigured: false, error: 'Administrator credentials are not configured in production environment.' };
    }
    if (KNOWN_INSECURE_ADMIN_PASSWORDS.has(password) || password.length < 12) {
      return { isConfigured: false, error: 'Insecure or default ADMIN_PASSWORD is not permitted in production.' };
    }
    if (KNOWN_INSECURE_ADMIN_SECRETS.has(secret) || secret.length < 32) {
      return { isConfigured: false, error: 'Insecure or default ADMIN_SECRET is not permitted in production.' };
    }
  }

  return {
    isConfigured: !!(username && password && secret),
    username,
    password,
    secret
  };
}

const adminLoginLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 50,
  message: 'Too many admin login attempts. Please wait 15 minutes.'
});

// ── POST /api/admin/login: Admin Dashboard Login ─────────────────────────────
router.post('/login', adminLoginLimiter, asyncHandler(async (req, res) => {
  const config = getAdminConfig();
  if (!config.isConfigured) {
    res.status(503);
    throw new Error(config.error || 'Administrator authentication service is unavailable or unconfigured.');
  }

  const { username, password } = req.body;

  if (!username || !password) {
    res.status(400);
    throw new Error('Please enter username and password');
  }

  const crypto = require('crypto');
  const safeCompare = (a, b) => {
    try {
      const hashA = crypto.createHash('sha256').update(String(a || '')).digest();
      const hashB = crypto.createHash('sha256').update(String(b || '')).digest();
      return crypto.timingSafeEqual(hashA, hashB);
    } catch (_) {
      return false;
    }
  };

  if (!safeCompare(username.trim(), config.username) || !safeCompare(password, config.password)) {
    res.status(401);
    throw new Error('Invalid admin credentials');
  }

  const token = jwt.sign(
    { role: 'admin', user: username.trim() },
    config.secret,
    { expiresIn: '7d' }
  );

  res.json({
    success: true,
    message: 'Admin authentication successful',
    token,
    username: config.username
  });
}));

// ── Admin Route Protection Middleware ────────────────────────────────────────
const adminProtect = (req, res, next) => {
  const config = getAdminConfig();
  if (!config.isConfigured || !config.secret) {
    return res.status(503).json({ success: false, error: 'Administrator service is unconfigured or unavailable.' });
  }

  const authHeader = req.headers.authorization || req.headers['x-admin-token'];
  let token = null;

  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.split(' ')[1];
  } else if (authHeader) {
    token = authHeader;
  } else if (process.env.NODE_ENV !== 'production' && req.query && req.query.token) {
    token = req.query.token;
  }

  if (!token) {
    return res.status(401).json({ success: false, error: 'Unauthorized: Admin token required' });
  }

  try {
    const decoded = jwt.verify(token, config.secret);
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

const getScheduledAt = (value) => {
  const scheduledAt = parseIstDateTime(value);
  if (scheduledAt.getTime() < Date.now() + 60 * 1000) {
    throw new Error('Choose a send time at least one minute in the future (IST).');
  }
  if (scheduledAt.getTime() > Date.now() + 365 * 24 * 60 * 60 * 1000) {
    throw new Error('Email campaigns can only be scheduled up to one year ahead.');
  }
  return scheduledAt;
};

const runScheduleDatabaseOperation = async (res, operation) => {
  if (mongoose.connection.readyState !== 1) {
    res.status(503);
    throw new Error('Email scheduling is temporarily unavailable because MongoDB is not connected.');
  }

  try {
    return await operation();
  } catch (error) {
    if (error.name === 'ValidationError' || error.name === 'CastError') {
      res.status(400);
      throw error;
    }

    console.error('[Email Schedule] MongoDB operation failed:', error.message);
    res.status(503);
    throw new Error('Email scheduling is temporarily unavailable because MongoDB could not complete the request.');
  }
};

const validateCampaignFields = (body) => {
  const requiredTextFields = ['subject', 'headline', 'bodyText'];
  for (const field of requiredTextFields) {
    if (typeof body[field] !== 'string' || !body[field].trim()) {
      throw new Error(`${field} is required.`);
    }
  }

  if (body.subject.length > 200 || body.headline.length > 200 || body.bodyText.length > 20000) {
    throw new Error('Campaign content exceeds the allowed length.');
  }

  if (body.ctaUrl) {
    let ctaUrl;
    try {
      ctaUrl = new URL(body.ctaUrl);
    } catch (_) {
      throw new Error('Button destination must be a valid URL.');
    }
    if (!['http:', 'https:'].includes(ctaUrl.protocol)) {
      throw new Error('Button destination must use HTTP or HTTPS.');
    }
  }

  if (body.logoUrl) {
    let logoUrl;
    try {
      logoUrl = new URL(body.logoUrl);
    } catch (_) {
      throw new Error('Brand logo must be a valid URL.');
    }
    if (!['http:', 'https:'].includes(logoUrl.protocol)) {
      throw new Error('Brand logo URL must use HTTP or HTTPS.');
    }
  }

  if (body.senderEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.senderEmail)) {
    throw new Error('Sender email must be valid.');
  }
};

router.get('/email-schedules', asyncHandler(async (req, res) => {
  const schedules = await runScheduleDatabaseOperation(res, () => ScheduledCampaign.find()
    .sort({ scheduledAt: -1 })
    .limit(100)
    .lean());
  res.json({ success: true, schedules });
}));

router.post('/email-schedules', asyncHandler(async (req, res) => {
  validateCampaignFields(req.body);
  const scheduledAt = getScheduledAt(req.body.scheduledAt);
  const isTest = req.body.isTest === true;
  if (
    isTest &&
    (typeof req.body.testEmail !== 'string' ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(req.body.testEmail.trim()))
  ) {
    res.status(400);
    throw new Error('Enter a valid test recipient email address.');
  }

  const schedule = await runScheduleDatabaseOperation(res, () => ScheduledCampaign.create({
    subject: req.body.subject.trim(),
    headline: req.body.headline.trim(),
    bodyText: req.body.bodyText,
    ctaText: typeof req.body.ctaText === 'string' ? req.body.ctaText.trim() : '',
    ctaUrl: typeof req.body.ctaUrl === 'string' ? req.body.ctaUrl.trim() : '',
    senderEmail: typeof req.body.senderEmail === 'string' ? req.body.senderEmail.trim() : '',
    logoUrl: typeof req.body.logoUrl === 'string' ? req.body.logoUrl.trim() : '',
    webhookUrl: resolveEmailWebhookUrl(req.body.webhookUrl),
    filterCity: typeof req.body.filterCity === 'string' ? req.body.filterCity.trim() : 'all',
    filterInterest: typeof req.body.filterInterest === 'string' ? req.body.filterInterest.trim() : 'all',
    isTest,
    testEmail: isTest ? req.body.testEmail.trim() : '',
    timezone: 'Asia/Kolkata',
    scheduledAt,
    nextAttemptAt: scheduledAt,
    createdBy: req.admin?.user || 'admin',
  }));

  res.status(201).json({ success: true, schedule });
}));

router.put('/email-schedules/:id', asyncHandler(async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    res.status(400);
    throw new Error('Invalid scheduled campaign ID.');
  }

  const scheduledAt = getScheduledAt(req.body.scheduledAt);
  const schedule = await runScheduleDatabaseOperation(res, () => ScheduledCampaign.findOneAndUpdate(
    { _id: req.params.id, status: 'scheduled' },
    {
      $set: {
        scheduledAt,
        nextAttemptAt: scheduledAt,
        attempts: 0,
        lastError: '',
      },
    },
    { new: true, runValidators: true }
  ));

  if (!schedule) {
    res.status(409);
    throw new Error('Only pending scheduled campaigns can be rescheduled.');
  }
  res.json({ success: true, schedule });
}));

router.delete('/email-schedules/:id', asyncHandler(async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    res.status(400);
    throw new Error('Invalid scheduled campaign ID.');
  }

  const schedule = await runScheduleDatabaseOperation(res, () => ScheduledCampaign.findOneAndUpdate(
    { _id: req.params.id, status: 'scheduled' },
    { $set: { status: 'canceled', lockedUntil: null } },
    { new: true }
  ));

  if (!schedule) {
    res.status(409);
    throw new Error('Only pending scheduled campaigns can be canceled.');
  }
  res.json({ success: true, schedule });
}));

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

  if (search && search.trim()) {
    const escaped = search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    query.$or = [
      { name: { $regex: escaped, $options: 'i' } },
      { phone: { $regex: escaped, $options: 'i' } },
      { email: { $regex: escaped, $options: 'i' } },
      { location: { $regex: escaped, $options: 'i' } }
    ];
  }

  if (tier && tier !== 'all') {
    if (tier.toLowerCase() === 'free') {
      query.$or = [
        { tier: { $in: ['Free', null] } },
        { tier: { $exists: false } },
        { subscriptionTier: { $in: ['Free', null] } },
        { subscriptionTier: { $exists: false } }
      ];
    } else {
      query.$or = [
        { tier: new RegExp(`^${tier}$`, 'i') },
        { subscriptionTier: new RegExp(`^${tier}$`, 'i') },
        { planSelected: new RegExp(`^${tier}$`, 'i') }
      ];
    }
  }

  if (gender && gender !== 'all') {
    query.gender = new RegExp(`^${gender}$`, 'i');
  }

  if (verified === 'true' || verified === 'verified') {
    query.isVerified = true;
  } else if (verified === 'false' || verified === 'unverified') {
    query.isVerified = { $ne: true };
  }

  const parsedLimit = Math.min(parseInt(limit, 10) || 50, 100);
  const skip = ((parseInt(page, 10) || 1) - 1) * parsedLimit;

  const [users, totalCount] = await Promise.all([
    User.find(query)
      .select('name phone email photos isVerified tier subscriptionTier isPremium gender location dob age zodiacSign createdAt pushToken isBanned')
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
    uObj.tier = uObj.subscriptionTier || uObj.tier || (uObj.isPremium ? 'Premium' : 'Free');
    if (!uObj.age && uObj.dob) {
      const birth = new Date(uObj.dob);
      if (!isNaN(birth.getTime())) {
        uObj.age = new Date().getFullYear() - birth.getFullYear();
      }
    }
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

// ── GET /api/admin/users/:id: Full Profile Inspection (Module 1) ─────────────
router.get('/users/:id', asyncHandler(async (req, res) => {
  const { id } = req.params;
  const user = await User.findById(id).select('-password -otp -emailOtp -resetPasswordOtp');
  if (!user) {
    res.status(404);
    throw new Error('User not found');
  }

  const [matchCount, ticketCount] = await Promise.all([
    Match.countDocuments({ users: user._id }),
    SupportTicket.countDocuments({ $or: [{ reportedUser: user._id }, { user: user._id }] })
  ]);

  const getOnlineUsers = req.app.get('getOnlineUsers');
  const onlineSet = new Set(getOnlineUsers ? getOnlineUsers().map(String) : []);
  const uObj = user.toObject();
  uObj.isOnline = onlineSet.has(String(user._id));
  uObj.stats = {
    matches: matchCount,
    tickets: ticketCount,
    likesGiven: (user.likes || []).length
  };

  res.json({ success: true, user: uObj });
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

  const query = {};

  if (targetGender && targetGender !== 'all') {
    query.gender = new RegExp(`^${targetGender}$`, 'i');
  }

  if (targetTier && targetTier !== 'all') {
    query.$or = [
      { tier: new RegExp(`^${targetTier}$`, 'i') },
      { subscriptionTier: new RegExp(`^${targetTier}$`, 'i') }
    ];
  }

  if (targetCity && targetCity.trim()) {
    query.location = { $regex: targetCity.trim(), $options: 'i' };
  }

  const targetUsers = await User.find(query).select('_id name pushToken');

  if (targetUsers.length === 0) {
    return res.json({ success: true, count: 0, message: 'No users matched the targeting criteria.' });
  }

  console.log(`[Admin Campaign] Broadcasting "${title}" to ${targetUsers.length} users...`);

  // 1. Dual delivery: Create in-app notifications via fast batch insertMany
  const now = new Date();
  const notifDocs = targetUsers.map(u => ({
    recipient: u._id,
    type: 'marketing',
    title,
    body,
    data: { screen },
    isRead: false,
    createdAt: now
  }));

  const NOTIF_CHUNK = 500;
  for (let i = 0; i < notifDocs.length; i += NOTIF_CHUNK) {
    const chunk = notifDocs.slice(i, i + NOTIF_CHUNK);
    await Notification.insertMany(chunk, { ordered: false }).catch(err => {
      console.error('[Admin Campaign InApp Error]', err.message);
    });
  }

  // Live Socket emission
  const io = req.app.get('io');
  if (io) {
    io.emit('new_notification', {
      type: 'marketing',
      title,
      body,
      data: { screen },
      createdAt: now
    });
  }

  // 2. Filter users with push tokens and dispatch to Expo Push Gateway
  const pushUsers = targetUsers.filter(u => u.pushToken && typeof u.pushToken === 'string' && u.pushToken.startsWith('ExponentPushToken['));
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

// ── GET /api/admin/matchmaker/users: Search or List Users for Matchmaker Pairing ───
router.get('/matchmaker/users', asyncHandler(async (req, res) => {
  const { search, limit = 150 } = req.query;
  const filter = {};
  if (search && search.trim()) {
    const s = search.trim();
    filter.$or = [
      { name: { $regex: s, $options: 'i' } },
      { phone: { $regex: s, $options: 'i' } },
      { email: { $regex: s, $options: 'i' } },
      { location: { $regex: s, $options: 'i' } },
      { birthCity: { $regex: s, $options: 'i' } }
    ];
  }
  const users = await User.find(filter)
    .select('_id name phone email gender location birthCity photos tier subscriptionTier isVerified')
    .sort({ createdAt: -1 })
    .limit(parseInt(limit, 10) || 150);

  res.json({ success: true, users });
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

  // Send cosmic match notifications asynchronously
  createNotification({
    recipient: user2Id,
    sender: user1Id,
    type: 'match',
    title: "It's a Cosmic Match!",
    body: `The stars aligned between you and ${u1.name || 'someone'}. Connect now!`,
    data: { matchId: match._id.toString() }
  }).catch(e => console.error('[Notif error]:', e.message));

  createNotification({
    recipient: user1Id,
    sender: user2Id,
    type: 'match',
    title: "It's a Cosmic Match!",
    body: `The stars aligned between you and ${u2.name || 'someone'}. Connect now!`,
    data: { matchId: match._id.toString() }
  }).catch(e => console.error('[Notif error]:', e.message));

  const io = req.app.get('io');
  if (io) {
    io.to(user1Id.toString()).emit('new_story', { matchId: match._id });
    io.to(user2Id.toString()).emit('new_story', { matchId: match._id });
    io.to(user1Id.toString()).emit('new_match', { matchId: match._id, match, matchedUser: u2 });
    io.to(user2Id.toString()).emit('new_match', { matchId: match._id, match, matchedUser: u1 });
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
  const reasons = await DeletionReason.find().sort({ createdAt: -1 }).limit(100);
  const totalCount = await DeletionReason.countDocuments();
  res.json({
    success: true,
    count: totalCount,
    reasons
  });
}));

// ── MODULE 3: PAYMENTS & TRANSACTIONS ────────────────────────────────────────
router.get('/payments', asyncHandler(async (req, res) => {
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 25;
  const search = req.query.search || '';
  const status = req.query.status || '';
  const gateway = req.query.gateway || '';

  const query = {};
  if (status && status !== 'all') query.status = status;
  if (gateway && gateway !== 'all') query.gateway = gateway;
  if (search) {
    query.$or = [
      { orderId: { $regex: search, $options: 'i' } },
      { paymentId: { $regex: search, $options: 'i' } },
      { planSelected: { $regex: search, $options: 'i' } },
    ];
  }

  const total = await Payment.countDocuments(query);
  const payments = await Payment.find(query)
    .populate('user', 'name phone email tier isPremium photos')
    .sort({ createdAt: -1 })
    .skip((page - 1) * limit)
    .limit(limit);

  const totalPaidAmount = await Payment.aggregate([
    { $match: { status: 'paid' } },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);

  res.json({
    success: true,
    payments,
    total,
    page,
    pages: Math.ceil(total / limit) || 1,
    totalRevenue: totalPaidAmount[0]?.total || 0,
  });
}));

router.post('/payments/:id/status', asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { status, reason } = req.body;
  const payment = await Payment.findById(id).populate('user', 'name phone email');
  if (!payment) {
    res.status(404);
    throw new Error('Payment not found');
  }
  const prevStatus = payment.status;
  payment.status = status;
  await payment.save();

  await logAdminAction({
    adminUser: req.admin?.user || 'admin',
    action: 'UPDATE_PAYMENT_STATUS',
    targetType: 'Payment',
    targetId: payment._id,
    targetName: payment.orderId,
    details: { prevStatus, newStatus: status, reason },
    req,
  });

  res.json({ success: true, payment, message: `Payment status updated to ${status}` });
}));

// ── MODULE 5: REPORTS & CSV EXPORTS ─────────────────────────────────────────
router.get('/reports/users-csv', asyncHandler(async (req, res) => {
  const users = await User.find({})
    .select('name phone email gender tier isPremium isVerified isBanned createdAt birthDate likesSent likesReceived city')
    .sort({ createdAt: -1 });

  const escapeCsv = (v) => `"${String(v || '').replace(/"/g, '""')}"`;
  const csvRows = [
    ['ID', 'Name', 'Phone', 'Email', 'Gender', 'City', 'Tier', 'Is Premium', 'Is Verified', 'Is Banned', 'Joined At', 'Likes Sent', 'Likes Received'].join(',')
  ];

  users.forEach(u => {
    csvRows.push([
      escapeCsv(u._id),
      escapeCsv(u.name),
      escapeCsv(u.phone),
      escapeCsv(u.email),
      escapeCsv(u.gender),
      escapeCsv(u.city),
      escapeCsv(u.tier || 'Free'),
      u.isPremium ? 'YES' : 'NO',
      u.isVerified ? 'YES' : 'NO',
      u.isBanned ? 'YES' : 'NO',
      escapeCsv(u.createdAt ? new Date(u.createdAt).toISOString() : ''),
      u.likesSent?.length || 0,
      u.likesReceived?.length || 0,
    ].join(','));
  });

  await logAdminAction({
    adminUser: req.admin?.user || 'admin',
    action: 'EXPORT_USERS_CSV',
    targetType: 'User',
    details: { count: users.length },
    req,
  });

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="aura-users-export-${Date.now()}.csv"`);
  res.send(csvRows.join('\n'));
}));

router.get('/reports/payments-csv', asyncHandler(async (req, res) => {
  const payments = await Payment.find({})
    .populate('user', 'name phone email')
    .sort({ createdAt: -1 });

  const escapeCsv = (v) => `"${String(v || '').replace(/"/g, '""')}"`;
  const csvRows = [
    ['Order ID', 'Payment ID', 'User Name', 'User Phone', 'User Email', 'Plan', 'Amount (INR)', 'Gateway', 'Status', 'Date'].join(',')
  ];

  payments.forEach(p => {
    csvRows.push([
      escapeCsv(p.orderId),
      escapeCsv(p.paymentId || ''),
      escapeCsv(p.user?.name || 'Unknown'),
      escapeCsv(p.user?.phone || ''),
      escapeCsv(p.user?.email || ''),
      escapeCsv(p.planSelected),
      p.amount,
      escapeCsv(p.gateway),
      escapeCsv(p.status),
      escapeCsv(p.createdAt ? new Date(p.createdAt).toISOString() : ''),
    ].join(','));
  });

  await logAdminAction({
    adminUser: req.admin?.user || 'admin',
    action: 'EXPORT_PAYMENTS_CSV',
    targetType: 'Payment',
    details: { count: payments.length },
    req,
  });

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="aura-payments-export-${Date.now()}.csv"`);
  res.send(csvRows.join('\n'));
}));

// ── MODULE 10: AUDIT LOGS & ACTIVITY HISTORY ─────────────────────────────────
router.get('/audit-logs', asyncHandler(async (req, res) => {
  const limit = parseInt(req.query.limit) || 100;
  const actionFilter = req.query.action || '';
  const query = {};
  if (actionFilter && actionFilter !== 'all') query.action = actionFilter;

  const logs = await AuditLog.find(query).sort({ createdAt: -1 }).limit(limit);
  const total = await AuditLog.countDocuments(query);
  res.json({ success: true, logs, total });
}));

// ── MODULE 11 & 16: FEATURE FLAGS, APP REMOTE CONFIG & VERSION CONTROL ───────
router.get('/config', asyncHandler(async (req, res) => {
  let config = await AppConfig.findOne({ key: 'global_config' });
  if (!config) {
    config = await AppConfig.create({ key: 'global_config' });
  }
  res.json({ success: true, config });
}));

router.put('/config', asyncHandler(async (req, res) => {
  let config = await AppConfig.findOne({ key: 'global_config' });
  if (!config) {
    config = new AppConfig({ key: 'global_config' });
  }

  const allowedFields = [
    'minIosVersion', 'minAndroidVersion', 'forceUpdate', 'updateMessage',
    'storeUrlIos', 'storeUrlAndroid', 'maintenanceMode', 'maintenanceMessage',
    'freeDailySwipes', 'freeSuperLikesWeekly', 'freeMissHeartsDaily', 'announcementBanner',
    'marketingBanners', 'launchPromoModal'
  ];

  allowedFields.forEach(f => {
    if (req.body[f] !== undefined) config[f] = req.body[f];
  });

  config.updatedBy = req.admin?.user || 'admin';
  config.updatedAt = new Date();
  await config.save();

  await logAdminAction({
    adminUser: req.admin?.user || 'admin',
    action: 'UPDATE_APP_CONFIG',
    targetType: 'Config',
    details: req.body,
    req,
  });

  const io = req.app.get('io');
  if (io) {
    io.emit('app_config_updated', {
      maintenanceMode: config.maintenanceMode,
      maintenanceMessage: config.maintenanceMessage,
      announcementBanner: config.announcementBanner,
      marketingBanners: config.marketingBanners,
      launchPromoModal: config.launchPromoModal,
      forceUpdate: config.forceUpdate,
      updateMessage: config.updateMessage,
    });
  }

  res.json({ success: true, message: 'App configuration updated successfully', config });
}));

// ── POST /api/admin/upload-marketing-media: Upload Banner or Poster Image ────
router.post('/upload-marketing-media', marketingUpload.single('image'), asyncHandler(async (req, res) => {
  if (!req.file || !req.file.buffer) {
    return res.status(400).json({ success: false, message: 'No image file provided.' });
  }
  const result = await uploadToCloudinary(req.file.buffer, {
    folder: 'aura-app/marketing',
    resource_type: 'image',
  });
  const url = result?.secure_url || result?.url;
  if (!url) {
    return res.status(500).json({ success: false, message: 'Image upload failed.' });
  }
  res.json({ success: true, url });
}));

// ── MODULE 12: COUPONS & DISCOUNT MANAGEMENT ─────────────────────────────────
router.get('/coupons', asyncHandler(async (req, res) => {
  const coupons = await Coupon.find().sort({ createdAt: -1 });
  res.json({ success: true, coupons });
}));

router.post('/coupons', asyncHandler(async (req, res) => {
  const { code, discountType, discountValue, minOrderAmount, maxDiscount, maxUses, expiresAt, description } = req.body;
  if (!code || !discountValue) {
    res.status(400);
    throw new Error('Coupon code and discount value are required');
  }

  const existing = await Coupon.findOne({ code: code.trim().toUpperCase() });
  if (existing) {
    res.status(400);
    throw new Error('A coupon with this code already exists');
  }

  const coupon = await Coupon.create({
    code: code.trim().toUpperCase(),
    discountType: discountType || 'percent',
    discountValue: Number(discountValue),
    minOrderAmount: Number(minOrderAmount) || 0,
    maxDiscount: Number(maxDiscount) || 1000,
    maxUses: Number(maxUses) || 100,
    expiresAt: expiresAt ? new Date(expiresAt) : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    description: description || '',
    createdBy: req.admin?.user || 'admin',
  });

  await logAdminAction({
    adminUser: req.admin?.user || 'admin',
    action: 'CREATE_COUPON',
    targetType: 'Coupon',
    targetId: coupon._id,
    targetName: coupon.code,
    details: { discountType, discountValue, maxUses },
    req,
  });

  res.status(201).json({ success: true, message: `Coupon ${coupon.code} created!`, coupon });
}));

router.delete('/coupons/:id', asyncHandler(async (req, res) => {
  const coupon = await Coupon.findByIdAndDelete(req.params.id);
  if (!coupon) {
    res.status(404);
    throw new Error('Coupon not found');
  }

  await logAdminAction({
    adminUser: req.admin?.user || 'admin',
    action: 'DELETE_COUPON',
    targetType: 'Coupon',
    targetId: req.params.id,
    targetName: coupon.code,
    req,
  });

  res.json({ success: true, message: `Coupon ${coupon.code} deleted successfully` });
}));

// ── MODULE 8: SUPPORT & TICKET MANAGEMENT ─────────────────────────────────────
router.get('/support/tickets', asyncHandler(async (req, res) => {
  const status = req.query.status || '';
  const category = req.query.category || '';
  const query = {};
  if (status && status !== 'all') query.status = status;
  if (category && category !== 'all') query.category = category;

  const tickets = await SupportTicket.find(query)
    .populate('userId', 'name phone email tier photos')
    .populate('reportedUserId', 'name phone email photos tier')
    .sort({ createdAt: -1 })
    .limit(100);

  const openCount = await SupportTicket.countDocuments({ status: 'open' });
  const resolvedCount = await SupportTicket.countDocuments({ status: 'resolved' });

  res.json({ success: true, tickets, openCount, resolvedCount });
}));

router.post('/support/tickets/:id/resolve', asyncHandler(async (req, res) => {
  const { status = 'resolved', adminNotes = '' } = req.body;
  const ticket = await SupportTicket.findById(req.params.id);
  if (!ticket) {
    res.status(404);
    throw new Error('Support ticket not found');
  }

  ticket.status = status;
  ticket.adminNotes = adminNotes;
  ticket.resolvedAt = new Date();
  ticket.resolvedBy = req.admin?.user || 'admin';
  await ticket.save();

  await logAdminAction({
    adminUser: req.admin?.user || 'admin',
    action: 'RESOLVE_TICKET',
    targetType: 'Ticket',
    targetId: ticket._id,
    targetName: ticket.subject,
    details: { status, adminNotes },
    req,
  });

  res.json({ success: true, message: `Ticket marked as ${status}`, ticket });
}));

// ── MODULE 15: SESSION & DEVICE MANAGEMENT ───────────────────────────────────
router.post('/users/:id/force-logout', asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) {
    res.status(404);
    throw new Error('User not found');
  }

  const previousPush = user.pushToken;
  user.pushToken = null;
  user.expoPushToken = null;
  await user.save();

  const io = req.app.get('io');
  if (io) {
    io.to(user._id.toString()).emit('force_logout', { message: 'Your session has been terminated by administration.' });
    io.in(user._id.toString()).disconnectSockets(true);
  }

  await logAdminAction({
    adminUser: req.admin?.user || 'admin',
    action: 'FORCE_LOGOUT_USER',
    targetType: 'User',
    targetId: user._id,
    targetName: user.name,
    details: { previousPushToken: Boolean(previousPush) },
    req,
  });

  res.json({ success: true, message: `Session and device access revoked for ${user.name}` });
}));

module.exports = router;
