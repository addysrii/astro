const jwt = require('jsonwebtoken');
const asyncHandler = require('express-async-handler');
const User = require('../models/User');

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
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'aditya');
    const user = await User.findById(decoded.id).select('-password');
    if (!user) {
      res.status(401);
      throw new Error('Not authorized, user not found');
    }
    if (user.isBanned) {
      res.status(403);
      throw new Error('Your account has been suspended by administration.');
    }
    req.user = user;
    next();
  } catch (err) {
    res.status(401);
    throw new Error(err.message || 'Not authorized, token invalid');
  }
});

module.exports = { protect };
