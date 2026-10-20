// In-Memory Sliding Window Rate Limiter Middleware for Auth & Sensitive Operations
const rateLimits = new Map();

/**
 * Creates an Express rate-limiting middleware.
 * @param {Object} options
 * @param {number} options.windowMs - Time window in milliseconds (e.g. 15 * 60 * 1000 for 15 mins)
 * @param {number} options.max - Max requests allowed per IP / key within the window
 * @param {string} options.message - Error response message
 */
const createRateLimiter = ({
  windowMs = 15 * 60 * 1000,
  max = 10,
  message = 'Too many requests, please try again later.',
  keyGenerator = null
}) => {
  return (req, res, next) => {
    let key;
    if (typeof keyGenerator === 'function') {
      key = keyGenerator(req);
    } else {
      const forwarded = req.headers['x-forwarded-for'];
      const ip = forwarded ? forwarded.split(',')[0].trim() : (req.socket.remoteAddress || 'unknown');
      key = `${req.path}_${ip}`;
    }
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
}, 10 * 60 * 1000).unref();

// Dedicated rate limiter for media & profile photo uploads
const uploadLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 30, // 30 uploads per 15 minutes per user
  message: 'Upload rate limit exceeded. Please wait a few minutes before uploading more media.',
  keyGenerator: (req) => {
    return req.user?._id ? `upload_user_${req.user._id}` : `upload_ip_${req.ip || 'anon'}`;
  }
});

// Dedicated sliding-window rate limiter for chat message creation
const messageRateLimiter = createRateLimiter({
  windowMs: 60 * 1000, // 1 minute window
  max: parseInt(process.env.CHAT_MESSAGE_RATE_LIMIT || '30', 10), // 30 messages/minute per user
  message: 'Message rate limit exceeded. Please wait a few moments before sending another message.',
  keyGenerator: (req) => {
    return req.user?._id ? `msg_rate_${req.user._id}` : `msg_rate_${req.ip || 'anon'}`;
  }
});

// Dedicated sliding-window rate limiter for user block actions
const blockRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes window
  max: 20, // max 20 blocks per 15 mins per user
  message: 'Too many block requests submitted. Please try again later.',
  keyGenerator: (req) => {
    return req.user?._id ? `block_user_${req.user._id}` : `block_ip_${req.ip || 'anon'}`;
  }
});

// Dedicated sliding-window rate limiter for AI alignment reports (LLM protection)
const aiReportRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes window
  max: 10, // max 10 AI reports per 15 minutes per user
  message: 'AI report generation limit reached. Please wait a few minutes before generating more reports.',
  keyGenerator: (req) => {
    return req.user?._id ? `ai_report_${req.user._id}` : `ai_report_${req.ip || 'anon'}`;
  }
});

// Dedicated sliding-window rate limiter for AI Coach suggestions (LLM protection)
const aiCoachRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes window
  max: 15, // max 15 requests per 15 mins per user
  message: 'AI coach rate limit exceeded. Please wait a few minutes before requesting more coaching suggestions.',
  keyGenerator: (req) => {
    return req.user?._id ? `ai_coach_${req.user._id}` : `ai_coach_${req.ip || 'anon'}`;
  }
});

module.exports = {
  createRateLimiter,
  uploadLimiter,
  messageRateLimiter,
  blockRateLimiter,
  aiReportRateLimiter,
  aiCoachRateLimiter
};

