console.log('Starting Astro Backend Server...');
require('dotenv').config();
const dns = require('dns');
if (dns.setDefaultResultOrder) {
  dns.setDefaultResultOrder('ipv4first');
}
const express = require('express');
const morgan = require('morgan');
const cors = require('cors');
const http = require('http');
const { Server } = require('socket.io');
const connectDB = require('./config/db');

const compression = require('compression');

const app = express();
app.disable('x-powered-by');
app.use(compression());

// Security headers
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

if (process.env.NODE_ENV !== 'production' && !process.env.LOAD_TEST) {
  app.use(morgan('dev'));
}
app.use(cors());
app.use(express.json({ limit: '50mb', verify: (req, res, buf) => { req.rawBody = buf; } }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));
const { mongoSanitize } = require('./middleware/mongoSanitize');
app.use(mongoSanitize);

// Connect to MongoDB
connectDB();

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  }
});

// Configure Socket.IO multi-instance adapter if Redis is configured
if (process.env.REDIS_URL) {
  try {
    const { createAdapter } = require('@socket.io/redis-adapter');
    const { createClient } = require('redis');
    const pubClient = createClient({ url: process.env.REDIS_URL });
    const subClient = pubClient.duplicate();
    Promise.all([pubClient.connect(), subClient.connect()]).then(() => {
      io.adapter(createAdapter(pubClient, subClient));
      console.log('[Socket.IO] Redis adapter active for multi-instance event routing.');
    }).catch(rErr => {
      console.error('[Socket.IO] Redis adapter connection error:', rErr.message);
    });
  } catch (adapterErr) {
    console.warn('[Socket.IO] Redis adapter package not found. Multi-instance event routing requires @socket.io/redis-adapter.');
  }
} else {
  // Explicitly document the single-instance operational boundary
  if (process.env.NODE_ENV === 'production') {
    console.warn('[Socket.IO] NOTICE: In-memory adapter active. Real-time events are confined to a single process. Multi-instance scaling on Render requires REDIS_URL.');
  }
}

// Store io instance on app to use in routers
app.set('io', io);
const { setSocketIO } = require('./utils/notifications');
setSocketIO(io);

// Socket.io Handshake Authentication & Authorization Middleware
const { verifyToken } = require('./config/jwt');
const User = require('./models/User');
const Match = require('./models/Match');

io.use(async (socket, next) => {
  const token = socket.handshake.auth?.token ||
                (socket.handshake.headers?.authorization && socket.handshake.headers.authorization.replace(/^Bearer\s+/i, '')) ||
                socket.handshake.query?.token;

  if (!token) {
    return next(new Error('Authentication required: Token missing in handshake'));
  }

  try {
    const decoded = verifyToken(token);
    const userId = (decoded.id || decoded._id || decoded.userId)?.toString();
    if (!userId) {
      return next(new Error('Authentication failed: Invalid token payload'));
    }

    // Load user from database to verify active account and session validity
    const user = await User.findById(userId).select('currentSessionId isBanned');
    if (!user) {
      return next(new Error('Authentication failed: User account not found'));
    }

    if (user.isBanned) {
      return next(new Error('Authentication failed: Account has been suspended'));
    }

    // Verify session ID matches active session (single-device & logout invalidation)
    if (user.currentSessionId && (!decoded.sessionId || user.currentSessionId !== decoded.sessionId)) {
      return next(new Error('Authentication failed: Session expired or revoked. Please log in again.'));
    }

    socket.userId = userId;
    next();
  } catch (err) {
    return next(new Error(err.message || 'Authentication failed: Invalid or expired token'));
  }
});

io.on('connection', (socket) => {
  // Automatically join authenticated user to their own private room
  if (socket.userId) {
    socket.join(socket.userId);
  }

  // Strictly enforce that users can only join their own room
  socket.on('join', (userId) => {
    if (userId && socket.userId && userId.toString() === socket.userId) {
      socket.join(socket.userId);
    }
  });

  // Authorized typing indicator: validates recipient format, mutual match, and block status
  socket.on('typing', async ({ to }) => {
    if (!to || !socket.userId || !mongoose.Types.ObjectId.isValid(to) || to.toString() === socket.userId) {
      return;
    }
    try {
      const [isMatched, currentUser, targetUser] = await Promise.all([
        Match.exists({ users: { $all: [socket.userId, to] } }),
        User.findById(socket.userId).select('blockedUsers').lean(),
        User.findById(to).select('blockedUsers').lean()
      ]);

      if (!isMatched || !currentUser || !targetUser) return;

      const isBlocked = (currentUser.blockedUsers && currentUser.blockedUsers.some(id => id.toString() === to.toString())) ||
                        (targetUser.blockedUsers && targetUser.blockedUsers.some(id => id.toString() === socket.userId));
      if (isBlocked) return;

      socket.to(to.toString()).emit('typing', { from: socket.userId });
    } catch (_) {}
  });

  // Authorized stop typing indicator: validates recipient format, mutual match, and block status
  socket.on('stop_typing', async ({ to }) => {
    if (!to || !socket.userId || !mongoose.Types.ObjectId.isValid(to) || to.toString() === socket.userId) {
      return;
    }
    try {
      const [isMatched, currentUser, targetUser] = await Promise.all([
        Match.exists({ users: { $all: [socket.userId, to] } }),
        User.findById(socket.userId).select('blockedUsers').lean(),
        User.findById(to).select('blockedUsers').lean()
      ]);

      if (!isMatched || !currentUser || !targetUser) return;

      const isBlocked = (currentUser.blockedUsers && currentUser.blockedUsers.some(id => id.toString() === to.toString())) ||
                        (targetUser.blockedUsers && targetUser.blockedUsers.some(id => id.toString() === socket.userId));
      if (isBlocked) return;

      socket.to(to.toString()).emit('stop_typing', { from: socket.userId });
    } catch (_) {}
  });
});

const path = require('path');

// Instant health check & warmup ping endpoint
app.get(['/api/health', '/health'], (req, res) => {
  res.status(200).json({ status: 'ok', service: 'aura-backend', timestamp: Date.now() });
});

// Public App Remote Config & Version Check Endpoint (Mobile Clients)
app.get(['/api/app-config', '/app-config'], async (req, res) => {
  try {
    const AppConfig = require('./models/AppConfig');
    let config = await AppConfig.findOne({ key: 'global_config' });
    if (!config) {
      config = await AppConfig.create({ key: 'global_config' });
    }
    res.json({
      success: true,
      minIosVersion: config.minIosVersion,
      minAndroidVersion: config.minAndroidVersion,
      forceUpdate: config.forceUpdate,
      updateMessage: config.updateMessage,
      storeUrlIos: config.storeUrlIos,
      storeUrlAndroid: config.storeUrlAndroid,
      maintenanceMode: config.maintenanceMode,
      maintenanceMessage: config.maintenanceMessage,
      freeDailySwipes: config.freeDailySwipes,
      freeSuperLikesWeekly: config.freeSuperLikesWeekly,
      freeMissHeartsDaily: config.freeMissHeartsDaily,
      announcementBanner: config.announcementBanner,
      marketingBanners: config.marketingBanners || [],
      launchPromoModal: config.launchPromoModal || null,
    });
  } catch (err) {
    res.json({
      success: true,
      minIosVersion: '0.2.4',
      minAndroidVersion: '0.2.4',
      forceUpdate: false,
      maintenanceMode: false,
    });
  }
});

// Pre-warm Google and Apple public certs in background on server start
try {
  fetch('https://www.googleapis.com/oauth2/v3/certs').catch(() => {});
  fetch('https://appleid.apple.com/auth/keys').catch(() => {});
} catch (_) {}

// Routes
app.use('/api/auth', require('./routes/auth'));
app.use('/api/users', require('./routes/users'));
app.use('/api/matches', require('./routes/matches'));
app.use('/api/messages', require('./routes/messages'));
app.use('/api/notifications', require('./routes/notifications'));
app.use('/api/payments', require('./routes/payments'));
app.use('/api', require('./routes/payments'));
app.use('/api/upload', require('./routes/upload'));
app.use('/api/stories', require('./routes/stories'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/gifts', require('./routes/gifts'));

// Serve public brand assets (used as Razorpay checkout logo)
app.use('/brand', express.static(path.join(__dirname, 'public/brand'), { maxAge: '7d' }));

// Serve Admin Dashboard Web App
app.use('/admin', express.static(path.join(__dirname, 'public/admin')));
app.get('/admin/*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public/admin/index.html'));
});

// Production-ready safe error handling middleware
app.use((err, req, res, next) => {
  const statusCode = (res.statusCode && res.statusCode !== 200) ? res.statusCode : 400;
  const isProd = process.env.NODE_ENV === 'production';
  
  if (isProd && statusCode >= 500) {
    console.error(`[Server Error] ${req.method} ${req.originalUrl}:`, err);
    return res.status(statusCode).json({
      success: false,
      message: 'Request could not be completed. Please try again later.'
    });
  }

  res.status(statusCode).json({
    success: false,
    message: err.message || 'An error occurred'
  });
});

const PORT = process.env.PORT || 4000;
server.listen(PORT, () => {
  console.log(`Server listening on port ${PORT}`);
  if (process.env.NODE_ENV !== 'test') {
    const { startSubscriptionExpiryCron } = require('./services/subscriptionExpiryWorker');
    startSubscriptionExpiryCron({ intervalMs: 10 * 60 * 1000 });
    const { startEmailScheduleWorker } = require('./services/emailScheduleWorker');
    startEmailScheduleWorker();

    // Pre-warm Google OAuth certs in background so first login verifies instantly in <1ms
    try {
      const { getGooglePublicKeys } = require('./utils/googleAuth');
      getGooglePublicKeys().catch(e => console.log('[Google Auth] JWKS prewarm notice:', e?.message || e));
    } catch (_) {}
  }
});

// ── Graceful Shutdown Infrastructure ─────────────────────────────────────────
let isShuttingDown = false;

const gracefulShutdown = async (signal = 'SIGTERM', options = {}) => {
  if (isShuttingDown) {
    console.log(`[Process] Shutdown already in progress. Ignoring duplicate signal: ${signal}`);
    return { status: 'already_shutting_down' };
  }
  isShuttingDown = true;
  console.log(`[Process] Received ${signal}. Initiating graceful shutdown...`);

  const exitProcess = options.exitProcess !== undefined ? options.exitProcess : true;
  const timeoutMs = options.timeoutMs || 10000;

  // Bounded force-termination safety timer
  const forceTimer = setTimeout(() => {
    console.error(`[Process] Force shutdown triggered: in-flight operations exceeded ${timeoutMs}ms drain period.`);
    if (exitProcess) {
      process.exit(1);
    }
  }, timeoutMs);
  if (forceTimer.unref) forceTimer.unref();

  // 1. Stop background recurring jobs
  try {
    const { stopSubscriptionExpiryCron } = require('./services/subscriptionExpiryWorker');
    stopSubscriptionExpiryCron();
    console.log('[Worker] Stopped subscription expiry worker.');
  } catch (workerErr) {
    console.error('[Worker] Error stopping subscription worker:', workerErr.message);
  }
  try {
    const { stopEmailScheduleWorker } = require('./services/emailScheduleWorker');
    stopEmailScheduleWorker();
    console.log('[Email Schedule] Stopped campaign worker.');
  } catch (workerErr) {
    console.error('[Email Schedule] Error stopping campaign worker:', workerErr.message);
  }

  // 2. Stop accepting new Socket.IO connections & disconnect active sockets
  try {
    if (io) {
      if (typeof io.disconnectSockets === 'function') {
        io.disconnectSockets(true);
      }
      await new Promise((resolve) => io.close(() => resolve()));
      console.log('[Socket.IO] Closed all socket connections cleanly.');
    }
  } catch (ioErr) {
    console.error('[Socket.IO] Error closing Socket.IO:', ioErr.message);
  }

  // 3. Stop accepting new HTTP connections and drain in-flight requests
  try {
    if (server && server.listening) {
      if (typeof server.closeIdleConnections === 'function') {
        server.closeIdleConnections();
      }
      await new Promise((resolve) => server.close(() => resolve()));
      console.log('[HTTP Server] Drained in-flight requests and closed listeners.');
    }
  } catch (httpErr) {
    console.error('[HTTP Server] Error closing server:', httpErr.message);
  }

  // 4. Close MongoDB connection pool cleanly
  try {
    const mongoose = require('mongoose');
    if (mongoose.connection && mongoose.connection.readyState !== 0) {
      await mongoose.connection.close(false);
      console.log('[MongoDB] Closed connection pool cleanly.');
    }
  } catch (dbErr) {
    console.error('[MongoDB] Error closing MongoDB connection:', dbErr.message);
  }

  clearTimeout(forceTimer);
  console.log('[Process] Graceful shutdown completed cleanly.');
  if (exitProcess) {
    process.exit(0);
  }
  return { status: 'shutdown_complete' };
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

module.exports = {
  app,
  server,
  io,
  gracefulShutdown
};
