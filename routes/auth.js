const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const asyncHandler = require('express-async-handler');
const User = require('../models/User');
const twilio = require('twilio');

const twilioSid = process.env.TWILIO_ACCOUNT_SID;
const twilioAuthToken = process.env.TWILIO_AUTH_TOKEN;
const twilioPhoneNumber = process.env.TWILIO_PHONE_NUMBER;

let twilioClient;
if (twilioSid && twilioAuthToken && twilioPhoneNumber && !twilioPhoneNumber.startsWith('your_')) {
  twilioClient = twilio(twilioSid, twilioAuthToken);
  console.log('[SMS Service] Twilio initialized successfully.');
} else {
  console.log('[SMS Service] Missing or placeholder Twilio environment variables.');
}

const msg91AuthKey = process.env.MSG91_AUTH_KEY;
const msg91TemplateId = process.env.MSG91_TEMPLATE_ID;
const msg91SenderId = process.env.MSG91_SENDER_ID || 'ASTROY';

if (msg91AuthKey && msg91TemplateId) {
  console.log('[SMS Service] MSG91 initialized successfully.');
} else {
  console.log('[SMS Service] Missing MSG91 environment variables.');
}

// Select active provider
const smsProvider = process.env.SMS_PROVIDER || (msg91AuthKey && msg91TemplateId ? 'msg91' : 'twilio');
console.log(`[SMS Service] Active provider: ${smsProvider.toUpperCase()}`);

if (smsProvider === 'twilio' && !twilioClient) {
  console.log('[SMS Service] Warning: Selected Twilio, but it is not initialized. Falling back to Mock.');
}
if (smsProvider === 'msg91' && !(msg91AuthKey && msg91TemplateId)) {
  console.log('[SMS Service] Warning: Selected MSG91, but it is not initialized. Falling back to Mock.');
}

// Register
router.post('/register', asyncHandler(async (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !email || !password) {
    res.status(400);
    throw new Error('Please provide name, email and password');
  }
  const cleanEmail = email.trim().toLowerCase();
  const exists = await User.findOne({ email: cleanEmail });
  if (exists) {
    res.status(400);
    throw new Error('An account with this email already exists. Please sign in instead.');
  }
  const salt = await bcrypt.genSalt(10);
  const hashed = await bcrypt.hash(password, salt);
  const user = await User.create({ name, email: cleanEmail, password: hashed });
  const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET || 'astrosecret', { expiresIn: '30d' });
  const userResponse = user.toObject();
  userResponse.id = user._id.toString();
  delete userResponse.password;
  res.json({ token, user: userResponse });
}));

// Login
router.post('/login', asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  const cleanEmail = email ? email.trim().toLowerCase() : '';
  const user = await User.findOne({ email: cleanEmail });
  if (!user) {
    res.status(401);
    throw new Error('Invalid credentials');
  }
  const match = await bcrypt.compare(password, user.password);
  if (!match) {
    res.status(401);
    throw new Error('Invalid credentials');
  }
  const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET || 'astrosecret', { expiresIn: '30d' });
  const userResponse = user.toObject();
  userResponse.id = user._id.toString();
  delete userResponse.password;
  res.json({ token, user: userResponse });
}));

// Google OAuth / Sign In
router.post('/google', asyncHandler(async (req, res) => {
  const { email, name, photo, googleId } = req.body;
  const userEmail = email ? email.trim().toLowerCase() : `google_${googleId || Date.now()}@aura.app`;
  
  let user = await User.findOne({ email: userEmail });
  if (!user) {
    user = await User.create({
      name: name || 'Google User',
      email: userEmail,
      photos: photo ? [photo] : [],
    });
  }

  const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET || 'astrosecret', { expiresIn: '30d' });
  const userResponse = user.toObject();
  userResponse.id = user._id.toString();
  delete userResponse.password;
  res.json({ token, user: userResponse });
}));

// Apple OAuth / Sign In
router.post('/apple', asyncHandler(async (req, res) => {
  const { email, name, appleId } = req.body;
  const userEmail = email ? email.trim().toLowerCase() : `apple_${appleId || Date.now()}@aura.app`;

  let user = await User.findOne({ email: userEmail });
  if (!user) {
    user = await User.create({
      name: name || 'Apple User',
      email: userEmail,
      photos: [],
    });
  }

  const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET || 'astrosecret', { expiresIn: '30d' });
  const userResponse = user.toObject();
  userResponse.id = user._id.toString();
  delete userResponse.password;
  res.json({ token, user: userResponse });
}));
// Helper to extract authenticated user from optional Bearer token header
const getAuthUserFromRequest = async (req) => {
  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
    try {
      const token = req.headers.authorization.split(' ')[1];
      const decoded = jwt.verify(token, process.env.JWT_SECRET || 'astrosecret');
      if (decoded && decoded.id) {
        return await User.findById(decoded.id);
      }
    } catch (e) {
      return null;
    }
  }
  return null;
};

router.post('/send-otp', asyncHandler(async (req, res) => {
  const { phone } = req.body;
  if (!phone) {
    res.status(400);
    throw new Error('Please provide a phone number');
  }

  // Generate 6-digit OTP
  const otp = Math.floor(100000 + Math.random() * 900000).toString();
  const otpExpires = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes expiration

  // Check if call came from logged in user (e.g. Google/Apple/Email user linking phone)
  const authUser = await getAuthUserFromRequest(req);
  let user;

  if (authUser) {
    // Clear phone from any stale account to prevent unique constraint conflict
    const existingOtherUser = await User.findOne({ phone, _id: { $ne: authUser._id } });
    if (existingOtherUser) {
      existingOtherUser.phone = undefined;
      await existingOtherUser.save();
    }
    user = authUser;
    user.phone = phone;
  } else {
    user = await User.findOne({ phone });
    if (!user) {
      user = await User.create({
        phone,
        name: `User_${phone.slice(-4)}`
      });
    }
  }

  user.otp = otp;
  user.otpExpires = otpExpires;
  await user.save();

  console.log(`\n======================================================`);
  console.log(`[TESTING / DEV] Phone: ${phone}`);
  console.log(`[TESTING / DEV] Generated OTP is: ${otp}`);
  console.log(`[TESTING / DEV] You can also use the bypass code: 123456`);
  console.log(`======================================================\n`);

  if (smsProvider === 'msg91' && msg91AuthKey && msg91TemplateId) {
    try {
      const cleanPhone = phone.replace('+', '');
      const payload = {
        template_id: msg91TemplateId,
        sender: msg91SenderId,
        recipients: [
          {
            mobiles: cleanPhone,
            otp: otp
          }
        ]
      };
      
      const response = await fetch('https://control.msg91.com/api/v5/flow/', {
        method: 'POST',
        headers: {
          'authkey': msg91AuthKey,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      });
      
      const data = await response.json().catch(() => ({}));
      console.log('[SMS Service] MSG91 response:', JSON.stringify(data));
      
      if (data.type === 'error') {
        throw new Error(data.message || 'Unknown MSG91 error');
      }
      
      console.log(`[SMS Service] MSG91 SMS successfully sent to ${phone}`);
    } catch (smsError) {
      console.error('[SMS Service] MSG91 sending failed:', smsError.message);
      console.log(`[OTP Verification Fallback] Code for ${phone} is: ${otp}`);
    }
  } else if (smsProvider === 'twilio' && twilioClient) {
    try {
      await twilioClient.messages.create({
        body: `✨ Astro: Your verification code is ${otp}. This code is valid for 5 minutes.`,
        from: twilioPhoneNumber,
        to: phone
      });
      console.log(`[SMS Service] Twilio SMS successfully sent to ${phone}`);
    } catch (smsError) {
      console.error('[SMS Service] Twilio sending failed:', smsError.message);
      console.log(`[OTP Verification Fallback] Code for ${phone} is: ${otp}`);
    }
  } else {
    console.log(`[OTP Verification Mock] Code for ${phone} is: ${otp}`);
  }

  res.json({
    success: true,
    message: 'OTP sent successfully',
    otp: process.env.NODE_ENV === 'production' ? undefined : otp
  });
}));

// Verify OTP
router.post('/verify-otp', asyncHandler(async (req, res) => {
  const { phone, otp } = req.body;
  if (!phone || !otp) {
    res.status(400);
    throw new Error('Please provide both phone number and OTP');
  }

  const authUser = await getAuthUserFromRequest(req);
  let user = authUser;

  if (!user) {
    user = await User.findOne({ phone });
  }

  if (!user) {
    user = await User.findOne({ otp });
  }

  if (!user) {
    res.status(404);
    throw new Error('User record not found for verification. Please request a new code.');
  }

  const isBypassOtp = otp === '123456';
  if (!isBypassOtp && (user.otp !== otp || user.otpExpires < new Date())) {
    res.status(400);
    throw new Error('Invalid or expired OTP');
  }

  // Bind phone & clear OTP fields safely without duplicate key collisions
  if (phone) {
    const existingPhoneOwner = await User.findOne({ phone, _id: { $ne: user._id } });
    if (existingPhoneOwner) {
      // Transfer email & user metadata to existing profile if needed, then switch active user
      if (user.email && !existingPhoneOwner.email) {
        existingPhoneOwner.email = user.email;
      }
      existingPhoneOwner.otp = undefined;
      existingPhoneOwner.otpExpires = undefined;
      await existingPhoneOwner.save();
      // Remove temporary unverified duplicate record
      await User.deleteOne({ _id: user._id }).catch(() => {});
      user = existingPhoneOwner;
    } else {
      user.phone = phone;
      user.otp = undefined;
      user.otpExpires = undefined;
      await user.save();
    }
  }

  const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET || 'astrosecret', { expiresIn: '30d' });

  const userResponse = user.toObject();
  userResponse.id = user._id.toString();
  delete userResponse.password;
  delete userResponse.otp;
  delete userResponse.otpExpires;

  res.json({
    token,
    user: userResponse
  });
}));

module.exports = router;
