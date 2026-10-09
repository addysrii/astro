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

// Connect to MongoDB
connectDB();

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  }
});

// Store io instance on app to use in routers
app.set('io', io);
const { setSocketIO } = require('./utils/notifications');
setSocketIO(io);

io.on('connection', (socket) => {
  socket.on('join', (userId) => {
    if (userId) {
      const uIdStr = userId.toString();
      socket.userId = uIdStr;
      socket.join(uIdStr);
    }
  });

  socket.on('typing', ({ from, to }) => {
    if (to) {
      socket.to(to.toString()).emit('typing', { from });
    }
  });

  socket.on('stop_typing', ({ from, to }) => {
    if (to) {
      socket.to(to.toString()).emit('stop_typing', { from });
    }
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
server.listen(PORT, () => console.log(`Server listening on port ${PORT}`));
