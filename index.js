console.log('Starting Astro Backend Server...');
require('dotenv').config();
const express = require('express');
const morgan = require('morgan');
const cors = require('cors');
const http = require('http');
const { Server } = require('socket.io');
const connectDB = require('./config/db');

const app = express();
app.use(morgan('dev'));
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));
console.log("yes")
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

// Real-time online presence tracker: userId -> Set of socketIds
const onlineUsersMap = new Map();
const disconnectTimeouts = new Map();
app.set('getOnlineUsers', () => Array.from(onlineUsersMap.keys()));

io.on('connection', (socket) => {
  socket.on('join', (userId) => {
    if (userId) {
      const uIdStr = userId.toString();
      socket.userId = uIdStr;
      socket.join(uIdStr);

      if (disconnectTimeouts.has(uIdStr)) {
        clearTimeout(disconnectTimeouts.get(uIdStr));
        disconnectTimeouts.delete(uIdStr);
      }

      if (!onlineUsersMap.has(uIdStr)) {
        onlineUsersMap.set(uIdStr, new Set());
      }
      onlineUsersMap.get(uIdStr).add(socket.id);

      // Broadcast user online status immediately
      io.emit('user_status', { userId: uIdStr, status: 'online' });

      // Send the currently active online user IDs to the joining socket
      socket.emit('online_users_list', Array.from(onlineUsersMap.keys()));
    }
  });

  socket.on('get_online_users', () => {
    socket.emit('online_users_list', Array.from(onlineUsersMap.keys()));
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

  socket.on('disconnect', () => {
    const uIdStr = socket.userId;
    if (uIdStr && onlineUsersMap.has(uIdStr)) {
      const socketsSet = onlineUsersMap.get(uIdStr);
      socketsSet.delete(socket.id);
      if (socketsSet.size === 0) {
        if (disconnectTimeouts.has(uIdStr)) {
          clearTimeout(disconnectTimeouts.get(uIdStr));
        }

        // 12-second grace period for mobile app transitions & short packet renegotiations
        const timeout = setTimeout(() => {
          disconnectTimeouts.delete(uIdStr);
          if (onlineUsersMap.has(uIdStr) && onlineUsersMap.get(uIdStr).size === 0) {
            onlineUsersMap.delete(uIdStr);
            io.emit('user_status', {
              userId: uIdStr,
              status: 'offline',
              lastActive: new Date().toISOString()
            });
          }
        }, 12000);

        disconnectTimeouts.set(uIdStr, timeout);
      }
    }
  });
});

const path = require('path');

// Routes
app.use('/api/auth', require('./routes/auth'));
app.use('/api/users', require('./routes/users'));
app.use('/api/matches', require('./routes/matches'));
app.use('/api/messages', require('./routes/messages'));
app.use('/api/notifications', require('./routes/notifications'));
app.use('/api/payments', require('./routes/payments'));
app.use('/api/upload', require('./routes/upload'));
app.use('/api/stories', require('./routes/stories'));
app.use('/api/admin', require('./routes/admin'));

// Serve Admin Dashboard Web App
app.use('/admin', express.static(path.join(__dirname, 'public/admin')));
app.get('/admin/*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public/admin/index.html'));
});

// Error handling middleware
app.use((err, req, res, next) => {
  const statusCode = (res.statusCode && res.statusCode !== 200) ? res.statusCode : 400;
  res.status(statusCode).json({
    message: err.message || 'An error occurred',
  });
});

const PORT = process.env.PORT || 4000;
server.listen(PORT, () => console.log(`Server listening on port ${PORT}`));
