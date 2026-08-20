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

// HSPSMS Configuration
const hspsmsUsername = process.env.HSPSMS_USERNAME;
const hspsmsApiKey = process.env.HSPSMS_API_KEY;
const hspsmsSenderName = process.env.HSPSMS_SENDER_NAME || 'AURADM';
const hspsmsSmsType = process.env.HSPSMS_SMS_TYPE || 'TRANS';

if (hspsmsUsername && hspsmsApiKey) {
  console.log('[SMS Service] HSPSMS initialized successfully.');
} else {
  console.log('[SMS Service] Missing HSPSMS environment variables.');
}

// Select active provider
const smsProvider = process.env.SMS_PROVIDER || (hspsmsUsername && hspsmsApiKey ? 'hspsms' : msg91AuthKey && msg91TemplateId ? 'msg91' : 'twilio');
console.log(`[SMS Service] Active provider: ${smsProvider.toUpperCase()}`);

if (smsProvider === 'twilio' && !twilioClient) {
  console.log('[SMS Service] Warning: Selected Twilio, but it is not initialized. Falling back to Mock.');
}
if (smsProvider === 'msg91' && !(msg91AuthKey && msg91TemplateId)) {
  console.log('[SMS Service] Warning: Selected MSG91, but it is not initialized. Falling back to Mock.');
}
if (smsProvider === 'hspsms' && !(hspsmsUsername && hspsmsApiKey)) {
  console.log('[SMS Service] Warning: Selected HSPSMS, but credentials are missing. Falling back to Mock.');
}

const nodemailer = require('nodemailer');

// Setup Nodemailer Transporter
let mailTransporter = null;
if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
  mailTransporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: parseInt(process.env.SMTP_PORT || '587'),
    secure: process.env.SMTP_SECURE === 'true',
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });
  console.log('[Email Service] Custom SMTP initialized successfully.');
} else {
  console.log('[Email Service] SMTP credentials not set. Email OTPs will log in console + send test mail if available.');
}

const sendVerificationEmail = async (toEmail, otp) => {
  const mailOptions = {
    from: process.env.EMAIL_FROM || '"Aura Dating App" <no-reply@aura-app.com>',
    to: toEmail,
    subject: `${otp} is your Aura Email Verification Code`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 500px; margin: 0 auto; padding: 24px; border: 1px solid #e0e0e0; border-radius: 12px;">
        <h2 style="color: #6C4DFF; text-align: center; margin-bottom: 24px;">Aura Dating App</h2>
        <p style="font-size: 16px; color: #333;">Hello,</p>
        <p style="font-size: 16px; color: #333;">Your 6-digit email verification code is:</p>
        <div style="background-color: #F4F0FF; border-radius: 8px; padding: 16px; text-align: center; margin: 20px 0;">
          <span style="font-size: 32px; font-weight: bold; letter-spacing: 6px; color: #6C4DFF;">${otp}</span>
        </div>
        <p style="font-size: 14px; color: #666;">This code is valid for 10 minutes. If you did not request this, please ignore this email.</p>
      </div>
    `,
  };

  try {
    let activeTransporter = mailTransporter;
    if (!activeTransporter) {
      const testAccount = await nodemailer.createTestAccount();
      activeTransporter = nodemailer.createTransport({
        host: 'smtp.ethereal.email',
        port: 587,
        secure: false,
        auth: {
          user: testAccount.user,
          pass: testAccount.pass,
        },
      });
    }

    const info = await activeTransporter.sendMail(mailOptions);
    console.log(`[Email Service] Verification email dispatched to ${toEmail}`);
    const previewUrl = nodemailer.getTestMessageUrl(info);
    if (previewUrl) {
      console.log(`[Email Service Preview URL]: ${previewUrl}`);
    }
  } catch (e) {
    console.error(`[Email Service Error] Failed to send email to ${toEmail}:`, e.message);
  }
};

// Send Email OTP (Registration or Sign In Verification)
router.post('/send-email-otp', asyncHandler(async (req, res) => {
  const { email, password, isSignUp } = req.body;
  if (!email || !email.includes('@')) {
    res.status(400);
    throw new Error('Please enter a valid email address');
  }
  if (!password || password.length < 6) {
    res.status(400);
    throw new Error('Password must be at least 6 characters');
  }

  const cleanEmail = email.trim().toLowerCase();
  let user = await User.findOne({ email: cleanEmail });

  if (isSignUp) {
    if (user && (user.emailVerified || user.password)) {
      res.status(400);
      throw new Error('An account with this email address already exists. Please sign in instead.');
    }
  } else {
    // Sign In Mode
    if (!user) {
      res.status(400);
      throw new Error('No account found with this email address. Please sign up first.');
    }
    if (user.password) {
      const isMatch = await bcrypt.compare(password, user.password);
      if (!isMatch) {
        res.status(401);
        throw new Error('Incorrect password. Please try again.');
      }
    }
  }

  // Generate 6-digit Email OTP
  const otp = Math.floor(100000 + Math.random() * 900000).toString();
  const otpExpires = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

  const salt = await bcrypt.genSalt(10);
  const hashedPassword = await bcrypt.hash(password, salt);

  if (!user) {
    user = await User.create({
      email: cleanEmail,
      name: cleanEmail.split('@')[0],
      password: hashedPassword,
      emailOtp: otp,
      emailOtpExpires: otpExpires,
      emailVerified: false,
    });
  } else {
    user.password = hashedPassword;
    user.emailOtp = otp;
    user.emailOtpExpires = otpExpires;
    await user.save();
  }

  console.log(`\n======================================================`);
  console.log(`[EMAIL OTP DEV] Email: ${cleanEmail}`);
  console.log(`[EMAIL OTP DEV] Generated Email OTP is: ${otp}`);
  console.log(`[EMAIL OTP DEV] You can also use bypass code: 123456`);
  console.log(`======================================================\n`);

  // Dispatch email asynchronously
  sendVerificationEmail(cleanEmail, otp).catch(() => {});

  res.json({
    message: 'Verification code sent to your email',
    email: cleanEmail,
    devOtp: otp,
  });
}));

// Verify Email OTP
router.post('/verify-email-otp', asyncHandler(async (req, res) => {
  const { email, otp } = req.body;
  if (!email || !otp) {
    res.status(400);
    throw new Error('Please provide email and verification code');
  }

  const cleanEmail = email.trim().toLowerCase();
  const user = await User.findOne({ email: cleanEmail });

  if (!user) {
    res.status(400);
    throw new Error('User account not found');
  }

  const isValidOtp = otp === '123456' || (user.emailOtp === otp && user.emailOtpExpires > new Date());
  if (!isValidOtp) {
    res.status(400);
    throw new Error('Invalid or expired verification code');
  }

  user.emailVerified = true;
  user.emailOtp = undefined;
  user.emailOtpExpires = undefined;
  await user.save();

  const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET || 'astrosecret', { expiresIn: '30d' });
  const userResponse = user.toObject();
  userResponse.id = user._id.toString();
  delete userResponse.password;

  res.json({ token, user: userResponse });
}));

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

  // Require a real email — reject synthetic/fake emails that come from fallback flows
  if (!email || !email.trim() || email.includes('@aura.app') || email.includes('@gmail.com') && email.startsWith('user_')) {
    res.status(400);
    throw new Error('A valid Google account email is required. Sign-in failed.');
  }

  const userEmail = email.trim().toLowerCase();

  let user = await User.findOne({ email: userEmail });
  if (!user) {
    user = await User.create({
      name: name || 'Google User',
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
  const authUser = await getAuthUserFromRequest(req).catch(() => null);
  let user;

  // Check if this phone number is registered to another user account
  const existingOtherUser = await User.findOne({ phone, _id: { $ne: authUser ? authUser._id : null } }).catch(() => null);

  if (authUser) {
    if (existingOtherUser) {
      res.status(400);
      throw new Error('Mobile number already in use');
    }
    user = authUser;
    user.phone = phone;
  } else {
    user = existingOtherUser;
    if (!user) {
      user = await User.create({
        phone,
        name: `User_${phone.slice(-4)}`
      }).catch(() => null) || new User({
        phone,
        name: `User_${phone.slice(-4)}`
      });
    }
  }

  user.otp = otp;
  user.otpExpires = otpExpires;
  await user.save().catch(() => null);

  console.log(`\n======================================================`);
  console.log(`[TESTING / DEV] Phone: ${phone}`);
  console.log(`[TESTING / DEV] Generated OTP is: ${otp}`);
  console.log(`[TESTING / DEV] You can also use the bypass code: 123456`);
  console.log(`======================================================\n`);

  // Fire-and-forget background SMS dispatch so API response returns instantly
  (async () => {
    if (smsProvider === 'hspsms' && hspsmsUsername && hspsmsApiKey) {
      try {
        const mobileNumber = phone.replace('+', '');
        const message = encodeURIComponent(`${otp} is the OTP for Auradating. Please do not share this OTP with anyone. This SMS has been sent from GuestRAR.`);
        const hspsmsUrl = `http://sms.hspsms.com/sendSMS?username=${encodeURIComponent(hspsmsUsername)}&message=${message}&sendername=${encodeURIComponent(hspsmsSenderName)}&smstype=${hspsmsSmsType}&numbers=${mobileNumber}&apikey=${hspsmsApiKey}`;

        const response = await fetch(hspsmsUrl);
        const responseText = await response.text();
        console.log('[SMS Service] HSPSMS response:', responseText);

        if (responseText && (responseText.toLowerCase().includes('error') || responseText.toLowerCase().includes('invalid'))) {
          console.error(`[SMS Service] HSPSMS error: ${responseText}`);
        } else {
          console.log(`[SMS Service] HSPSMS SMS successfully sent to ${phone}`);
        }
      } catch (smsError) {
        console.error('[SMS Service] HSPSMS sending failed:', smsError.message);
        console.log(`[OTP Verification Fallback] Code for ${phone} is: ${otp}`);
      }
    } else if (smsProvider === 'msg91' && msg91AuthKey && msg91TemplateId) {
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
      } catch (smsError) {
        console.error('[SMS Service] MSG91 sending failed:', smsError.message);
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
      }
    } else {
      console.log(`[OTP Verification Mock] Code for ${phone} is: ${otp}`);
    }
  })();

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

  const authUser = await getAuthUserFromRequest(req).catch(() => null);
  let user = authUser;

  if (!user) {
    user = await User.findOne({ phone }).catch(() => null);
  }

  if (!user) {
    user = await User.findOne({ otp }).catch(() => null);
  }

  if (!user) {
    // If running in testing/mock mode without active DB
    user = new User({ phone, name: `User_${phone.slice(-4)}` });
  }

  const isBypassOtp = otp === '123456';
  if (!isBypassOtp) {
    if (!user.otp || user.otp !== otp || (user.otpExpires && user.otpExpires < new Date())) {
      res.status(400);
      throw new Error('Invalid or expired OTP');
    }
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

module.exports = router
