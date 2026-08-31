// In-Memory Sliding Window Rate Limiter Middleware for Auth & Sensitive Operations
const rateLimits = new Map();

/**
 * Creates an Express rate-limiting middleware.
 * @param {Object} options
 * @param {number} options.windowMs - Time window in milliseconds (e.g. 15 * 60 * 1000 for 15 mins)
 * @param {number} options.max - Max requests allowed per IP / key within the window
 * @param {string} options.message - Error response message
 */
const createRateLimiter = ({ windowMs = 15 * 60 * 1000, max = 10, message = 'Too many requests, please try again later.' }) => {
  return (req, res, next) => {
    const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown';
    const key = `${req.path}_${ip}`;
    const now = Date.now();

    let record = rateLimits.get(key);

    if (!record) {
      record = { count: 1, resetTime: now + windowMs };
      rateLimits.set(key, record);
    } else {
      if (now > record.resetTime) {
        // Window expired, reset
        record.count = 1;
        record.resetTime = now + windowMs;
      } else {
        record.count++;
      }
    }

    // Set rate limit headers
    res.setHeader('X-RateLimit-Limit', max);
    res.setHeader('X-RateLimit-Remaining', Math.max(0, max - record.count));
    res.setHeader('X-RateLimit-Reset', Math.ceil(record.resetTime / 1000));

    if (record.count > max) {
      return res.status(429).json({
        success: false,
        error: message,
        retryAfterSeconds: Math.ceil((record.resetTime - now) / 1000)
      });
    }

    next();
  };
};

// Clean up stale memory records periodically (every 10 minutes)
setInterval(() => {
  const now = Date.now();
  for (const [key, record] of rateLimits.entries()) {
    if (now > record.resetTime) {
      rateLimits.delete(key);
    }
  }
}, 10 * 60 * 1000);

module.exports = { createRateLimiter };
