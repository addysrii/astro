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

io.on('connection', (socket) => {
  console.log(`[Socket] Client connected: ${socket.id}`);

  socket.on('join', (userId) => {
    if (userId) {
      socket.join(userId.toString());
      console.log(`[Socket] Client ${socket.id} joined room for user: ${userId}`);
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

  socket.on('disconnect', () => {
    console.log(`[Socket] Client disconnected: ${socket.id}`);
  });
});

// Routes
app.use('/api/auth', require('./routes/auth'));
app.use('/api/users', require('./routes/users'));
app.use('/api/matches', require('./routes/matches'));
app.use('/api/messages', require('./routes/messages'));
app.use('/api/notifications', require('./routes/notifications'));
app.use('/api/payments', require('./routes/payments'));
app.use('/api/upload', require('./routes/upload'));

// Error handling middleware
app.use((err, req, res, next) => {
  const statusCode = (res.statusCode && res.statusCode !== 200) ? res.statusCode : 400;
  res.status(statusCode).json({
    message: err.message || 'An error occurred',
  });
});

const PORT = process.env.PORT || 4000;
server.listen(PORT, () => console.log(`Server listening on port ${PORT}`));
