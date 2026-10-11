const asyncHandler = require('express-async-handler');
const User = require('../models/User');
const { verifyToken } = require('../config/jwt');

const protect = asyncHandler(async (req, res, next) => {
  let token;
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    token = auth.split(' ')[1];
  }
  if (!token) {
    res.status(401);
    throw new Error('Not authorized, token missing');
  }
  try {
    const decoded = verifyToken(token);
    const user = await User.findById(decoded.id).select('-password');
    if (!user) {
      res.status(401);
      throw new Error('Not authorized, user not found');
    }
    if (user.isBanned) {
      res.status(403);
      throw new Error('Your account has been suspended by administration.');
    }
    // Single-device session validation:
    // If user has an active session ID recorded and the token has a different (or missing) session ID,
    // reject with 401 so the previous device is logged out automatically.
    if (user.currentSessionId && (!decoded.sessionId || user.currentSessionId !== decoded.sessionId)) {
      res.status(401);
      throw new Error('You have been logged out because your account was logged in from another device.');
    }
    req.user = user;
    next();
  } catch (err) {
    res.status(401);
    throw new Error(err.message || 'Not authorized, token invalid');
  }
});

module.exports = { protect };
