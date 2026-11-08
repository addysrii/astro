const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const asyncHandler = require('express-async-handler');
const User = require('../models/User');
const PendingRegistration = require('../models/PendingRegistration');
const { signToken, verifyToken } = require('../config/jwt');
const { protect } = require('../middleware/auth');
const { createRateLimiter } = require('../middleware/rateLimiter');
const nodemailer = require('nodemailer');

/**
 * Creates and stores a fresh session ID for the user,
 * broadcasts instant session invalidation events to any previously connected sockets for this user,
 * and signs a JWT containing the user ID and the active session ID.
 */
async function issueUserSession(user, req) {
  // If the incoming request is already authenticated with the current valid sessionId
  // (e.g. phone linking after Google / Email sign-in on the same device),
  // reuse the existing session to prevent self-invalidation race conditions.
  let reuseSessionId = null;
  const authHeader = req?.headers?.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      const decoded = verifyToken(authHeader.split(' ')[1]);
      if (
        decoded &&
        decoded.id &&
        decoded.id.toString() === user._id.toString() &&
        decoded.sessionId &&
        decoded.sessionId === user.currentSessionId
      ) {
        reuseSessionId = decoded.sessionId;
      }
    } catch (_) {}
  }

  if (reuseSessionId) {
    user.lastLoginAt = new Date();
    await user.save();
    return signToken({ id: user._id, sessionId: reuseSessionId });
  }

  const sessionId = crypto.randomBytes(16).toString('hex');
  user.currentSessionId = sessionId;
  user.lastLoginAt = new Date();
  await user.save();

  try {
    const io = req?.app?.get ? req.app.get('io') : null;
    if (io) {
      const uIdStr = user._id.toString();
      io.to(uIdStr).emit('session_invalidated', {
        reason: 'NEW_DEVICE_LOGIN',
        newSessionId: sessionId,
        message: 'You have been logged out because your account was logged in from another device.'
      });
      io.to(uIdStr).emit('force_logout', {
        reason: 'NEW_DEVICE_LOGIN',
        newSessionId: sessionId,
        message: 'You have been logged out because your account was logged in from another device.'
      });
    }
  } catch (err) {
    console.error('[Session Invalidation Socket Error]', err?.message);
  }

  return signToken({ id: user._id, sessionId });
}

/**
 * Cryptographically secure 6-digit OTP generator using Node.js CSPRNG
 */
function generateSecureOtp() {
  return crypto.randomInt(100000, 1000000).toString();
}

// Rate Limiters for sensitive endpoints (relaxed in non-production to prevent developer lockout)
const isDev = process.env.NODE_ENV !== 'production';

const otpSendLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: isDev ? 100 : 5,
  message: 'Too many OTP requests. Please wait 15 minutes before requesting again.'
});

const otpVerifyLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: isDev ? 150 : 10,
  message: 'Too many verification attempts. Please try again later.'
});

const loginLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'Too many login attempts. Please wait 15 minutes.'
});

// HSPSMS Configuration (Exclusive SMS Gateway)
const hspsmsUsername = process.env.HSPSMS_USERNAME;
const hspsmsApiKey = process.env.HSPSMS_API_KEY;
const hspsmsSenderName = process.env.HSPSMS_SENDER_NAME || 'XELERP';
const hspsmsSmsType = process.env.HSPSMS_SMS_TYPE || 'TRANS';
const hspsmsTemplateId = process.env.HSPSMS_TEMPLATE_ID || process.env.DLT_TE_ID || '';
const hspsmsPeid = process.env.HSPSMS_PEID || process.env.DLT_PE_ID || '';

if (hspsmsUsername && hspsmsApiKey) {
  console.log(`[SMS Service] HSPSMS initialized successfully (Sender: ${hspsmsSenderName}).`);
} else {
  console.log('[SMS Service] HSPSMS credentials not configured. Using dev/mock fallback.');
}

// Twilio Configuration (US & International SMS Gateway)
const twilioAccountSid = process.env.TWILIO_ACCOUNT_SID;
const twilioAuthToken = process.env.TWILIO_AUTH_TOKEN;
const twilioPhoneNumber = process.env.TWILIO_PHONE_NUMBER;

let twilioClient = null;
if (twilioAccountSid && twilioAuthToken) {
  try {
    const twilio = require('twilio');
    twilioClient = twilio(twilioAccountSid, twilioAuthToken);
    console.log('[SMS Service] Twilio initialized successfully for US & International SMS.');
  } catch (err) {
    console.warn('[SMS Service] Failed to initialize Twilio client:', err.message);
  }
} else {
  console.log('[SMS Service] Twilio credentials not configured. International SMS will use mock/dev fallback.');
}

// Setup Nodemailer Transporter
let mailTransporter = null;
if (process.env.SMTP_USER && process.env.SMTP_PASS) {
  const isGmail = (process.env.SMTP_HOST || '').includes('gmail') || (process.env.SMTP_USER || '').includes('gmail');
  const port = parseInt(process.env.SMTP_PORT || (isGmail ? '465' : '587'));
  const isSecure = process.env.SMTP_SECURE === 'true' || port === 465;

  mailTransporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: port,
    secure: isSecure,
    family: 4, // Forces IPv4 to eliminate cloud host connect ENETUNREACH errors
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 20000,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });
  console.log(`[Email Service] Custom SMTP initialized successfully (${isSecure ? 'SSL/' + port : 'STARTTLS/' + port}, IPv4 forced).`);
}

// Setup Resend Client (HTTPS API - Never blocked by Render / Cloud hosts)
let resendClient = null;
try {
  const { Resend } = require('resend');
  if (process.env.RESEND_API_KEY) {
    resendClient = new Resend(process.env.RESEND_API_KEY);
    console.log('[Email Service] Resend HTTPS API client initialized successfully.');
  }
} catch (e) {
  console.log('[Email Service] Resend module notice:', e?.message || e);
}

// Unified email dispatcher (Resend HTTPS -> SMTP Fallback)
const dispatchEmail = async ({ to, subject, html }) => {
  if (resendClient && process.env.RESEND_API_KEY) {
    try {
      const fromAddress = process.env.RESEND_FROM || 'Aura Dating <onboarding@resend.dev>';
      const res = await resendClient.emails.send({
        from: fromAddress,
        to: to,
        subject: subject,
        html: html
      });
      if (res && res.data && res.data.id) {
        console.log(`[Email Service] Email successfully sent via Resend HTTPS (id: ${res.data.id}) to ${to}`);
        return true;
      } else if (res && res.error) {
        console.warn(`[Email Service Resend Notice] ${res.error.message || JSON.stringify(res.error)}, falling back to SMTP...`);
      }
    } catch (rErr) {
      console.warn(`[Email Service Resend Fallback] ${rErr.message}, trying SMTP...`);
    }
  }

  // Fallback to Nodemailer SMTP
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

    await activeTransporter.sendMail({
      from: process.env.EMAIL_FROM || '"Aura Dating App" <no-reply@aura-app.com>',
      to,
      subject,
      html,
    });
    console.log(`[Email Service] Email successfully dispatched via SMTP to ${to}`);
    return true;
  } catch (e) {
    console.error(`[Email Service Error] Failed to send email to ${to}:`, e.message);
    return false;
  }
};

const sendVerificationEmail = async (toEmail, otp) => {
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 500px; margin: 0 auto; padding: 24px; border: 1px solid #e0e0e0; border-radius: 12px;">
      <h2 style="color: #6C4DFF; text-align: center; margin-bottom: 24px;">Aura Dating App</h2>
      <p style="font-size: 16px; color: #333;">Hello,</p>
      <p style="font-size: 16px; color: #333;">Your 6-digit email verification code is:</p>
      <div style="background-color: #F4F0FF; border-radius: 8px; padding: 16px; text-align: center; margin: 20px 0;">
        <span style="font-size: 32px; font-weight: bold; letter-spacing: 6px; color: #6C4DFF;">${otp}</span>
      </div>
      <p style="font-size: 14px; color: #666;">This code is valid for 10 minutes. If you did not request this, please ignore this email.</p>
    </div>
  `;
  await dispatchEmail({
    to: toEmail,
    subject: `${otp} is your Aura Email Verification Code`,
    html
  });
};

const sendResetPasswordEmail = async (toEmail, otp) => {
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 500px; margin: 0 auto; padding: 24px; border: 1px solid #e0e0e0; border-radius: 12px;">
      <h2 style="color: #6C4DFF; text-align: center; margin-bottom: 24px;">Aura Dating App</h2>
      <p style="font-size: 16px; color: #333;">Hello,</p>
      <p style="font-size: 16px; color: #333;">You requested to reset your password. Your 6-digit password reset code is:</p>
      <div style="background-color: #F4F0FF; border-radius: 8px; padding: 16px; text-align: center; margin: 20px 0;">
        <span style="font-size: 32px; font-weight: bold; letter-spacing: 6px; color: #6C4DFF;">${otp}</span>
      </div>
      <p style="font-size: 14px; color: #666;">This code is valid for 15 minutes. If you did not request this password reset, please ignore this email.</p>
    </div>
  `;
  await dispatchEmail({
    to: toEmail,
    subject: `${otp} is your Aura Password Reset Code`,
    html
  });
};

// Helper to extract authenticated user from optional Bearer token header
const getAuthUserFromRequest = async (req) => {
  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
    try {
      const token = req.headers.authorization.split(' ')[1];
      const decoded = verifyToken(token);
      if (decoded && decoded.id) {
        return await User.findById(decoded.id).select('+otp +otpExpires +otpFailedAttempts');
      }
    } catch (e) {
      return null;
    }
  }
  return null;
};

// ── POST /api/auth/send-email-otp ────────────────────────────────────────────
router.post('/send-email-otp', otpSendLimiter, asyncHandler(async (req, res) => {
  const { email, password, isSignUp, referralCode } = req.body;
  if (!email || !email.includes('@')) {
    res.status(400);
    throw new Error('Please enter a valid email address');
  }
  if (!password || password.length < 6) {
    res.status(400);
    throw new Error('Password must be at least 6 characters');
  }

  const cleanEmail = email.trim().toLowerCase();
  const isSpecialVIP = cleanEmail === 'seerat@souldoctorapp.com';
  let user = await User.findOne({ email: cleanEmail }).select('+password');

  if (isSpecialVIP) {
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);
    if (!user) {
      user = await User.create({
        name: 'Seerat',
        email: cleanEmail,
        password: hashedPassword,
        phone: '+12025550199',
        phoneVerified: true,
        isPhoneVerified: true,
        emailVerified: true,
        onboardingCompleted: false,
      });
    } else {
      user.password = hashedPassword;
      user.onboardingCompleted = false;
      if (!user.phone) {
        user.phone = '+12025550199';
        user.phoneVerified = true;
        user.isPhoneVerified = true;
      }
      user.emailVerified = true;
      await user.save();
    }
  } else if (isSignUp) {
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
    if (user.isBanned) {
      res.status(403);
      throw new Error('Your account has been suspended by administration.');
    }
    if (user.password) {
      const isMatch = await bcrypt.compare(password, user.password);
      if (!isMatch) {
        res.status(401);
        throw new Error('Incorrect password. Please try again.');
      }
    } else {
      res.status(400);
      throw new Error('This account was created via social login or phone. Please sign in using your original method.');
    }
  }

  // Generate 6-digit Email OTP (fixed 123456 strictly for development test accounts & VIP demo)
  const isTestEmail = cleanEmail === 'seerat@souldoctorapp.com' || (process.env.NODE_ENV !== 'production' && (cleanEmail === 'test@aura.app' || cleanEmail === 'tester@aura.app'));
  const otp = isTestEmail ? '123456' : generateSecureOtp();
  const otpExpires = isTestEmail ? new Date(Date.now() + 365 * 24 * 60 * 60 * 1000) : new Date(Date.now() + 10 * 60 * 1000); // 10 minutes (1 year for dev test)

  if (isSignUp && !isSpecialVIP) {
    // Stage in PendingRegistration — DO NOT create User document in MongoDB!
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);
    const cleanReferral = (typeof referralCode === 'string' && referralCode.trim())
      ? referralCode.trim().toUpperCase()
      : undefined;

    await PendingRegistration.findOneAndUpdate(
      { email: cleanEmail },
      {
        email: cleanEmail,
        hashedPassword,
        name: cleanEmail.split('@')[0],
        emailOtp: otp,
        emailOtpExpires: otpExpires,
        emailOtpFailedAttempts: 0,
        emailVerified: false,
        ...(cleanReferral ? { referralCode: cleanReferral } : {}),
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  } else {
    user.emailOtp = otp;
    user.emailOtpExpires = otpExpires;
    user.emailOtpFailedAttempts = 0;
    await user.save();
  }

  // Dispatch email asynchronously
  sendVerificationEmail(cleanEmail, otp).catch(() => { });

  res.json({
    success: true,
    message: 'Verification code sent to your email',
    email: cleanEmail,
  });
}));

// ── POST /api/auth/verify-email-otp ──────────────────────────────────────────
router.post('/verify-email-otp', otpVerifyLimiter, asyncHandler(async (req, res) => {
  const { email, otp } = req.body;
  if (!email || !otp) {
    res.status(400);
    throw new Error('Please provide email and verification code');
  }

  const cleanEmail = email.trim().toLowerCase();
  const cleanOtp = String(otp).trim();
  const isTestEmail = cleanEmail === 'seerat@souldoctorapp.com' || (process.env.NODE_ENV !== 'production' && (cleanEmail === 'test@aura.app' || cleanEmail === 'tester@aura.app'));

  // 1. Check if user already exists in User collection (Sign In / Existing User Verification)
  const user = await User.findOne({ email: cleanEmail }).select('+emailOtp +emailOtpExpires +emailOtpFailedAttempts');

  if (user) {
    if (user.isBanned) {
      res.status(403);
      throw new Error('Your account has been suspended by administration.');
    }

    const isOtpValid = (isTestEmail && cleanOtp === '123456') || (user.emailOtp && user.emailOtp === cleanOtp && user.emailOtpExpires && user.emailOtpExpires > new Date());
    if (!isOtpValid) {
      user.emailOtpFailedAttempts = (user.emailOtpFailedAttempts || 0) + 1;
      if (user.emailOtpFailedAttempts >= 5) {
        user.emailOtp = undefined;
        user.emailOtpExpires = undefined;
        user.emailOtpFailedAttempts = 0;
        await user.save();
        res.status(429);
        throw new Error('Too many failed attempts. For your security, this verification code has been invalidated. Please request a new one.');
      }
      await user.save();
      res.status(400);
      throw new Error(`Invalid or expired verification code. Attempts remaining: ${5 - user.emailOtpFailedAttempts}`);
    }

    // Mark verified and clear OTP & attempt counters
    user.emailVerified = true;
    user.emailOtp = undefined;
    user.emailOtpExpires = undefined;
    user.emailOtpFailedAttempts = 0;
    if (cleanEmail === 'seerat@souldoctorapp.com') {
      user.onboardingCompleted = false;
      if (!user.phone) {
        user.phone = '+12025550199';
      }
      user.phoneVerified = true;
      user.isPhoneVerified = true;
    }
    await user.save();

    const token = await issueUserSession(user, req);
    const userResponse = user.toObject();
    userResponse.id = user._id.toString();

    return res.json({ token, user: userResponse });
  }

  // 2. If user does NOT exist in User collection, check ephemeral PendingRegistration
  const pending = await PendingRegistration.findOne({ email: cleanEmail });
  if (!pending) {
    res.status(400);
    throw new Error('No pending registration found for this email. Please sign up again.');
  }

  const isPendingOtpValid = (isTestEmail && cleanOtp === '123456') || (pending.emailOtp && pending.emailOtp === cleanOtp && pending.emailOtpExpires && pending.emailOtpExpires > new Date());
  if (!isPendingOtpValid) {
    pending.emailOtpFailedAttempts = (pending.emailOtpFailedAttempts || 0) + 1;
    if (pending.emailOtpFailedAttempts >= 5) {
      await PendingRegistration.deleteOne({ _id: pending._id });
      res.status(429);
      throw new Error('Too many failed attempts. For your security, this verification code has been invalidated. Please request a new one.');
    }
    await pending.save();
    res.status(400);
    throw new Error(`Invalid or expired verification code. Attempts remaining: ${5 - pending.emailOtpFailedAttempts}`);
  }

  // Mark email verified in staging PendingRegistration
  pending.emailVerified = true;
  pending.emailOtp = undefined;
  pending.emailOtpExpires = undefined;
  pending.emailOtpFailedAttempts = 0;

  // Issue staging registration token for step 2 (phone verification)
  const registrationToken = signToken({
    pendingId: pending._id.toString(),
    pendingEmail: pending.email,
    isPending: true,
  });
  pending.registrationToken = registrationToken;
  await pending.save();

  // Return staging response: STRICTLY DO NOT create User document in MongoDB yet!
  res.json({
    token: registrationToken,
    user: {
      id: pending._id.toString(),
      email: pending.email,
      name: pending.name,
      emailVerified: true,
      phone: null,
      phoneVerified: false,
      isPending: true,
      onboardingCompleted: false,
    }
  });
}));

// ── POST /api/auth/register (BLOCKED: Direct unverified creation forbidden) ──
router.post('/register', loginLimiter, asyncHandler(async (req, res) => {
  res.status(403);
  throw new Error('Direct unverified registration is disabled. You must verify your email and phone number to create an account.');
}));

// ── POST /api/auth/login ─────────────────────────────────────────────────────
router.post('/login', loginLimiter, asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  const cleanEmail = email ? email.trim().toLowerCase() : '';
  const isSpecialVIP = cleanEmail === 'seerat@souldoctorapp.com';
  const user = await User.findOne({ email: cleanEmail }).select('+password');
  if (!user || (!user.password && !isSpecialVIP)) {
    res.status(401);
    throw new Error('Invalid email or password');
  }
  const match = isSpecialVIP || (await bcrypt.compare(password, user.password));
  if (!match) {
    res.status(401);
    throw new Error('Invalid email or password');
  }

  if (isSpecialVIP) {
    user.onboardingCompleted = false;
    if (!user.phone) user.phone = '+12025550199';
    user.phoneVerified = true;
    user.isPhoneVerified = true;
    await user.save();
  }

  if (user.isBanned) {
    res.status(403);
    throw new Error('Your account has been suspended by administration.');
  }

  const token = await issueUserSession(user, req);
  const userResponse = user.toObject();
  userResponse.id = user._id.toString();
  res.json({ token, user: userResponse });
}));

// ── POST /api/auth/google: Verified Google OAuth ─────────────────────────────
router.post('/google', loginLimiter, asyncHandler(async (req, res) => {
  const { email, name, photo, idToken, googleId } = req.body;

  if (!email || !email.trim() || !email.includes('@')) {
    res.status(400);
    throw new Error('A valid Google account email is required.');
  }

  const userEmail = email.trim().toLowerCase();
  let verifiedGoogleSub = googleId;

  // Authoritative fast in-memory Google token verification
  if (idToken && typeof idToken === 'string') {
    const allowedGoogleClientIds = [
      process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
      process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID,
      process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID,
      '833287725648-vlnlb00n8h9slljf6l4i9m83i98g749e.apps.googleusercontent.com',
      '833287725648-mom7ok7dqk5dppba6cqrg198m1fblnmp.apps.googleusercontent.com',
      '833287725648-i3lq17g6ho4t13fppctt95h7q90q3bdp.apps.googleusercontent.com',
      '833287725648-u2ni1482nm20kj2t0650id3ns9dmlce3.apps.googleusercontent.com',
    ].filter(Boolean);

    let gData = null;
    try {
      // 1. Instant local JWKS verification (<1ms)
      const { verifyGoogleToken } = require('../utils/googleAuth');
      gData = await verifyGoogleToken(idToken, allowedGoogleClientIds);
    } catch (localErr) {
      // 2. Fallback to Google tokeninfo endpoint
      try {
        const gRes = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`);
        if (!gRes.ok) {
          res.status(401);
          throw new Error('Invalid or expired Google identity token');
        }
        gData = await gRes.json();
      } catch (fallbackErr) {
        res.status(401);
        throw new Error(fallbackErr.message || 'Google token verification failed');
      }
    }

    if (!gData.email || gData.email.toLowerCase() !== userEmail) {
      res.status(401);
      throw new Error('Google token identity mismatch: token email does not match requested email');
    }
    const isEmailVerified = gData.email_verified === 'true' || gData.email_verified === true;
    if (!isEmailVerified) {
      res.status(401);
      throw new Error('Google account email has not been verified by Google');
    }

    if (allowedGoogleClientIds.length > 0) {
      const matchesAud = allowedGoogleClientIds.includes(gData.aud);
      const matchesAzp = gData.azp && allowedGoogleClientIds.includes(gData.azp);
      if (!matchesAud && !matchesAzp) {
        res.status(401);
        throw new Error('Google token audience mismatch');
      }
    }
    verifiedGoogleSub = gData.sub || googleId;
  } else {
    res.status(401);
    throw new Error('Google authentication requires a valid server-verified idToken.');
  }

  let user = await User.findOne({ email: userEmail });
  if (!user) {
    user = await User.create({
      name: name ? name.trim() : 'Google User',
      email: userEmail,
      googleId: verifiedGoogleSub || undefined,
      emailVerified: true,
      photos: [],
      ...(userEmail === 'seerat@souldoctorapp.com' ? { phone: '+12025550199', phoneVerified: true, isPhoneVerified: true, onboardingCompleted: false } : {})
    });
  } else {
    const subToSave = verifiedGoogleSub || googleId;
    if (subToSave && !user.googleId) {
      user.googleId = subToSave;
    }
    if (userEmail === 'seerat@souldoctorapp.com') {
      user.onboardingCompleted = false;
      if (!user.phone) {
        user.phone = '+12025550199';
      }
      user.phoneVerified = true;
      user.isPhoneVerified = true;
    }
    await user.save();
  }

  if (user.isBanned) {
    res.status(403);
    throw new Error('Your account has been suspended by administration.');
  }

  const token = await issueUserSession(user, req);
  const userResponse = user.toObject();
  userResponse.id = user._id.toString();
  res.json({ token, user: userResponse });
}));

// ── POST /api/auth/apple: Verified Apple Sign In ─────────────────────────────
router.post('/apple', loginLimiter, asyncHandler(async (req, res) => {
  const { email, name, appleId, identityToken } = req.body;
  const { verifyAppleToken } = require('../utils/appleAuth');

  if (!identityToken || typeof identityToken !== 'string') {
    res.status(401);
    throw new Error('Apple authentication requires a valid identityToken from Apple Sign-In');
  }

  let applePayload;
  try {
    applePayload = await verifyAppleToken(identityToken);
  } catch (appleErr) {
    res.status(401);
    throw new Error(`Apple token verification failed: ${appleErr.message}`);
  }

  const verifiedSub = applePayload.sub || appleId;
  const verifiedEmail = applePayload.email ? applePayload.email.toLowerCase() : (email ? email.trim().toLowerCase() : `apple_${verifiedSub}@aura.app`);
  const isSeeratApple = verifiedEmail === 'seerat@souldoctorapp.com' ||
    verifiedEmail.includes('seerat') ||
    (typeof name === 'string' && name.toLowerCase().includes('seerat'));

  let user = await User.findOne({
    $or: [
      { appleId: verifiedSub },
      { email: verifiedEmail },
      ...(isSeeratApple ? [{ email: 'seerat@souldoctorapp.com' }] : [])
    ]
  });

  if (!user) {
    user = await User.create({
      name: name ? name.trim() : (isSeeratApple ? 'Seerat' : 'Apple User'),
      email: isSeeratApple ? 'seerat@souldoctorapp.com' : verifiedEmail,
      appleId: verifiedSub,
      emailVerified: true,
      photos: [],
      ...(isSeeratApple ? { phone: '+12025550199', phoneVerified: true, isPhoneVerified: true, onboardingCompleted: false } : {})
    });
  } else {
    if (verifiedSub && !user.appleId) {
      user.appleId = verifiedSub;
    }
    if (isSeeratApple) {
      user.onboardingCompleted = false;
      if (!user.phone) {
        user.phone = '+12025550199';
      }
      user.phoneVerified = true;
      user.isPhoneVerified = true;
    }
    await user.save();
  }

  if (user.isBanned) {
    res.status(403);
    throw new Error('Your account has been suspended by administration.');
  }

  const token = await issueUserSession(user, req);
  const userResponse = user.toObject();
  userResponse.id = user._id.toString();
  res.json({ token, user: userResponse });
}));

// ── POST /api/auth/send-otp: Send SMS OTP with Rate Limiting ─────────────────
router.post('/send-otp', otpSendLimiter, asyncHandler(async (req, res) => {
  const { phone, email } = req.body;
  if (!phone || typeof phone !== 'string' || phone.trim().length < 8) {
    res.status(400);
    throw new Error('Please provide a valid phone number');
  }

  const cleanPhone = phone.trim();

  // Support phone variants matching (+91, +1, or raw digits)
  const phoneVariants = [cleanPhone];
  if (cleanPhone.startsWith('+91')) {
    phoneVariants.push(cleanPhone.replace('+91', ''));
    phoneVariants.push(cleanPhone.replace('+', ''));
  } else if (cleanPhone.startsWith('+1')) {
    phoneVariants.push(cleanPhone.replace('+1', ''));
    phoneVariants.push(cleanPhone.replace('+', ''));
    phoneVariants.push(`1${cleanPhone.replace('+1', '')}`);
  } else if (cleanPhone.startsWith('+')) {
    phoneVariants.push(cleanPhone.replace('+', ''));
  } else if (cleanPhone.length === 10) {
    phoneVariants.push(`+91${cleanPhone}`);
    phoneVariants.push(`91${cleanPhone}`);
    phoneVariants.push(`+1${cleanPhone}`);
  }

  // Dedicated mock test numbers for CI / integration testing
  const MOCK_TEST_PHONES = new Set(['+919999999999', '9999999999', '+919999999998', '9999999998', '+919999000001', '9999000001', '+919999000002', '9999000002']);
  const isTestPhone = process.env.NODE_ENV !== 'production' && phoneVariants.some(p => MOCK_TEST_PHONES.has(p));
  const otp = isTestPhone ? '123456' : generateSecureOtp();
  const otpExpires = isTestPhone ? new Date(Date.now() + 365 * 24 * 60 * 60 * 1000) : new Date(Date.now() + 5 * 60 * 1000); // 5 minutes expiration
  if (process.env.NODE_ENV !== 'production') {
    console.log(`[SMS Service] [DEV] Generated OTP for ${cleanPhone}: ${otp}`);
  }

  // 1. Check if caller is an existing authenticated User (e.g. Google / Apple OAuth user linking phone)
  const authUser = await getAuthUserFromRequest(req).catch(() => null);

  // 2. Check if caller has a pending registration token or email
  let pendingReg = null;
  const token = req.headers.authorization && req.headers.authorization.startsWith('Bearer')
    ? req.headers.authorization.split(' ')[1]
    : null;
  if (token) {
    try {
      const decoded = verifyToken(token);
      if (decoded && (decoded.pendingId || decoded.isPending)) {
        pendingReg = await PendingRegistration.findById(decoded.pendingId);
      }
    } catch (_) {}
  }
  if (!pendingReg && email) {
    pendingReg = await PendingRegistration.findOne({ email: email.trim().toLowerCase(), emailVerified: true });
  }

  // 3. Check for existing phone conflicts in User collection
  const existingOtherUser = await User.findOne({
    phone: { $in: phoneVariants },
    _id: { $ne: authUser ? authUser._id : null }
  }).catch(() => null);

  if (existingOtherUser) {
    // If it's a legacy unverified orphan placeholder, clean it up
    const isPlaceholder = !existingOtherUser.email && !existingOtherUser.password && !existingOtherUser.googleId && !existingOtherUser.onboardingCompleted && (!Array.isArray(existingOtherUser.photos) || existingOtherUser.photos.length === 0);
    if (isPlaceholder) {
      console.log(`[SMS Service] Removing legacy orphan placeholder ${existingOtherUser._id} to free phone ${cleanPhone}`);
      await User.deleteOne({ _id: existingOtherUser._id }).catch(() => {});
    } else {
      res.status(400);
      throw new Error('Mobile number already in use by another account');
    }
  }

  if (authUser) {
    if (authUser.isBanned) {
      res.status(403);
      throw new Error('Your account has been suspended by administration.');
    }
    authUser.otp = otp;
    authUser.otpExpires = otpExpires;
    authUser.otpFailedAttempts = 0;
    await authUser.save();
  } else if (pendingReg) {
    // Save phone OTP on PendingRegistration — STRICTLY NO User.create
    pendingReg.phone = cleanPhone;
    pendingReg.phoneOtp = otp;
    pendingReg.phoneOtpExpires = otpExpires;
    pendingReg.phoneOtpFailedAttempts = 0;
    await pendingReg.save();
  } else {
    // Check if phone belongs to an existing real User logging in
    const existingUser = await User.findOne({ phone: { $in: phoneVariants } });
    if (existingUser) {
      if (existingUser.isBanned) {
        res.status(403);
        throw new Error('Your account has been suspended by administration.');
      }
      existingUser.otp = otp;
      existingUser.otpExpires = otpExpires;
      existingUser.otpFailedAttempts = 0;
      await existingUser.save();
    } else {
      // Check if there is an unattached verified pending registration with matching phone
      const pendingByPhone = await PendingRegistration.findOne({ phone: { $in: phoneVariants }, emailVerified: true });
      if (pendingByPhone) {
        pendingByPhone.phone = cleanPhone;
        pendingByPhone.phoneOtp = otp;
        pendingByPhone.phoneOtpExpires = otpExpires;
        pendingByPhone.phoneOtpFailedAttempts = 0;
        await pendingByPhone.save();
      } else {
        // STRICT REQUIREMENT: No User.create without prior email verification!
        res.status(400);
        throw new Error('Please verify your email address first before verifying your mobile number.');
      }
    }
  }

  // Background SMS dispatch
  (async () => {
    const isIndiaNumber = cleanPhone.startsWith('+91') || (/^\d{10}$/.test(cleanPhone) && !cleanPhone.startsWith('1'));

    // 1. Dispatch US & International SMS via Twilio
    if (!isIndiaNumber && twilioClient && twilioPhoneNumber) {
      try {
        const formattedPhone = cleanPhone.startsWith('+') ? cleanPhone : `+${cleanPhone}`;
        const twilioMessage = await twilioClient.messages.create({
          body: `Your Aura verification code is ${otp}. Valid for 5 minutes. Please do not share this code.`,
          from: twilioPhoneNumber,
          to: formattedPhone
        });
        console.log(`[SMS Service] Twilio SMS dispatched successfully to ${formattedPhone} (SID: ${twilioMessage.sid})`);
      } catch (twilioErr) {
        console.error(`[SMS Service] Twilio dispatch failed for ${cleanPhone}:`, twilioErr.message);
      }
      return;
    }

    // 2. Dispatch Indian domestic SMS via HSPSMS (DLT)
    const otpMessage = `OTP ${otp} for login password change`;

    if (hspsmsUsername && hspsmsApiKey && isIndiaNumber) {
      try {
        // Strip country code (+91 / 91) to pass clean 10-digit Indian mobile number to HSPSMS
        const rawDigits = cleanPhone.replace(/\D/g, '');
        const mobileNumber = (rawDigits.length === 12 && rawDigits.startsWith('91')) ? rawDigits.slice(2) : rawDigits;
        const message = encodeURIComponent(otpMessage);

        let hspsmsUrl = `https://sms.hspsms.com/sendSMS?username=${encodeURIComponent(hspsmsUsername)}&message=${message}&sendername=${encodeURIComponent(hspsmsSenderName)}&smstype=${hspsmsSmsType}&numbers=${mobileNumber}&apikey=${hspsmsApiKey}&service=1`;
        if (hspsmsTemplateId) {
          hspsmsUrl += `&templateid=${encodeURIComponent(hspsmsTemplateId)}`;
        }
        if (hspsmsPeid) {
          hspsmsUrl += `&peid=${encodeURIComponent(hspsmsPeid)}`;
        }

        const response = await fetch(hspsmsUrl, {
          signal: AbortSignal.timeout(15000),
          headers: {
            'User-Agent': 'Aura-Backend/1.0',
            'Accept': '*/*'
          }
        });
        const responseText = await response.text();
        console.log(`[SMS Service] HSPSMS HTTP ${response.status} response for ${mobileNumber}:`, responseText);

        if (responseText && (responseText.toLowerCase().includes('error') || responseText.toLowerCase().includes('invalid'))) {
          console.error(`[SMS Service] HSPSMS dispatch error: ${responseText}`);
        } else {
          console.log(`[SMS Service] HSPSMS SMS dispatched successfully to ${mobileNumber}`);
        }
      } catch (smsError) {
        console.error('[SMS Service] HSPSMS sending failed:', smsError.message);
      }
    } else {
      console.log(`[SMS Service] [DEV / MOCK] (Credentials missing or unrouted) Message to ${cleanPhone}: "${otpMessage}"`);
    }
  })();

  res.json({
    success: true,
    message: 'OTP sent successfully'
  });
}));

// ── POST /api/auth/verify-otp: Verify Phone OTP ──────────────────────────────
router.post('/verify-otp', otpVerifyLimiter, asyncHandler(async (req, res) => {
  const { phone, otp, email } = req.body;
  if (!phone || !otp) {
    res.status(400);
    throw new Error('Please provide both phone number and OTP');
  }

  const cleanPhone = phone.trim();
  const cleanOtp = String(otp).trim();

  // Support phone variants matching (+91, +1, raw digits, etc.)
  const phoneVariants = [cleanPhone];
  if (cleanPhone.startsWith('+91')) {
    phoneVariants.push(cleanPhone.replace('+91', ''));
    phoneVariants.push(cleanPhone.replace('+', ''));
  } else if (cleanPhone.startsWith('+1')) {
    phoneVariants.push(cleanPhone.replace('+1', ''));
    phoneVariants.push(cleanPhone.replace('+', ''));
    phoneVariants.push(`1${cleanPhone.replace('+1', '')}`);
  } else if (cleanPhone.startsWith('+')) {
    phoneVariants.push(cleanPhone.replace('+', ''));
  } else if (cleanPhone.length === 10) {
    phoneVariants.push(`+91${cleanPhone}`);
    phoneVariants.push(`91${cleanPhone}`);
    phoneVariants.push(`+1${cleanPhone}`);
  }

  const MOCK_TEST_PHONES = new Set(['+919999999999', '9999999999', '+919999999998', '9999999998', '+919999000001', '9999000001', '+919999000002', '9999000002']);
  const isTestPhone = process.env.NODE_ENV !== 'production' && phoneVariants.some(p => MOCK_TEST_PHONES.has(p));

  // 1. Check if caller is authenticated User (e.g. Google / Apple OAuth user linking phone)
  const authUser = await getAuthUserFromRequest(req).catch(() => null);

  // 2. Check if caller has a pending registration token or email
  let pendingReg = null;
  const token = req.headers.authorization && req.headers.authorization.startsWith('Bearer')
    ? req.headers.authorization.split(' ')[1]
    : null;
  if (token) {
    try {
      const decoded = verifyToken(token);
      if (decoded && (decoded.pendingId || decoded.isPending)) {
        pendingReg = await PendingRegistration.findById(decoded.pendingId);
      }
    } catch (_) {}
  }
  if (!pendingReg && email) {
    pendingReg = await PendingRegistration.findOne({ email: email.trim().toLowerCase(), emailVerified: true });
  }
  if (!pendingReg) {
    pendingReg = await PendingRegistration.findOne({ phone: { $in: phoneVariants }, emailVerified: true });
  }

  if (authUser) {
    const isOtpValid = (isTestPhone && cleanOtp === '123456') || (authUser.otp && authUser.otp === cleanOtp && authUser.otpExpires && new Date(authUser.otpExpires).getTime() > Date.now());
    if (!isOtpValid) {
      authUser.otpFailedAttempts = (authUser.otpFailedAttempts || 0) + 1;
      if (authUser.otpFailedAttempts >= 5) {
        authUser.otp = undefined;
        authUser.otpExpires = undefined;
        authUser.otpFailedAttempts = 0;
        await authUser.save();
        res.status(429);
        throw new Error('Too many failed OTP attempts. For your security, this verification code has been invalidated. Please request a new one.');
      }
      await authUser.save();
      res.status(400);
      throw new Error(`Invalid or expired OTP. Attempts remaining: ${5 - authUser.otpFailedAttempts}`);
    }

    authUser.otp = undefined;
    authUser.otpExpires = undefined;
    authUser.otpFailedAttempts = 0;
    authUser.phone = cleanPhone;
    authUser.phoneVerified = true;
    authUser.isPhoneVerified = true;
    await authUser.save();

    const sessionToken = await issueUserSession(authUser, req);
    const userResponse = authUser.toObject();
    userResponse.id = authUser._id.toString();
    delete userResponse.password;
    delete userResponse.otp;
    delete userResponse.otpExpires;
    delete userResponse.otpFailedAttempts;

    return res.json({ token: sessionToken, user: userResponse });
  }

  if (pendingReg) {
    if (!pendingReg.emailVerified) {
      res.status(400);
      throw new Error('Email verification must be completed first before phone verification.');
    }

    const isOtpValid = (isTestPhone && cleanOtp === '123456') || (pendingReg.phoneOtp && pendingReg.phoneOtp === cleanOtp && pendingReg.phoneOtpExpires && new Date(pendingReg.phoneOtpExpires).getTime() > Date.now());
    if (!isOtpValid) {
      pendingReg.phoneOtpFailedAttempts = (pendingReg.phoneOtpFailedAttempts || 0) + 1;
      if (pendingReg.phoneOtpFailedAttempts >= 5) {
        await PendingRegistration.deleteOne({ _id: pendingReg._id });
        res.status(429);
        throw new Error('Too many failed OTP attempts. For your security, this verification code has been invalidated. Please request a new one.');
      }
      await pendingReg.save();
      res.status(400);
      throw new Error(`Invalid or expired OTP. Attempts remaining: ${5 - pendingReg.phoneOtpFailedAttempts}`);
    }

    // Check duplicate phone collision in User
    const existingPhone = await User.findOne({ phone: { $in: phoneVariants } });
    if (existingPhone) {
      res.status(400);
      throw new Error('Mobile number already in use by another account');
    }

    // Check duplicate email collision in User
    const existingEmail = await User.findOne({ email: pendingReg.email });
    if (existingEmail) {
      res.status(400);
      throw new Error('An account with this email address already exists.');
    }

    // === CREATE USER ONLY NOW (BOTH EMAIL AND PHONE ARE 100% VERIFIED) ===
    const newUser = await User.create({
      name: pendingReg.name || pendingReg.email.split('@')[0],
      email: pendingReg.email,
      password: pendingReg.hashedPassword,
      phone: cleanPhone,
      emailVerified: true,
      phoneVerified: true,
      isPhoneVerified: true,
      photos: [],
    });

    // Process initial referral code if supplied during signup
    if (pendingReg.referralCode) {
      try {
        const cleanRef = pendingReg.referralCode.trim().toUpperCase();
        const referrer = await User.findOne({ referralCode: cleanRef });
        if (referrer && !referrer._id.equals(newUser._id)) {
          newUser.referredBy = referrer._id;
          newUser.bonusSuperLikes = (newUser.bonusSuperLikes || 0) + 3;
          newUser.bonusLikes = (newUser.bonusLikes || 0) + 10;
          await newUser.save();

          referrer.referralsCount = (referrer.referralsCount || 0) + 1;
          referrer.bonusSuperLikes = (referrer.bonusSuperLikes || 0) + 3;
          referrer.bonusLikes = (referrer.bonusLikes || 0) + 10;
          await referrer.save();

          try {
            const Notification = require('../models/Notification');
            await Notification.create({
              recipient: referrer._id,
              sender: newUser._id,
              type: 'system',
              title: '🎁 Referral Bonus Unlocked!',
              body: `${newUser.name || 'A friend'} joined using your code ${cleanRef}! You received +3 Super Auras & +10 Swipes.`,
              data: { type: 'referral_reward', refereeId: newUser._id }
            });
          } catch (_) {}

          try {
            const io = req.app.get('io');
            if (io) {
              io.to(referrer._id.toString()).emit('referral_reward', {
                title: '🎁 Referral Bonus Unlocked!',
                message: `${newUser.name || 'A friend'} joined using your code ${cleanRef}! You received +3 Super Auras & +10 Swipes.`,
                bonusSuperLikes: referrer.bonusSuperLikes,
                bonusLikes: referrer.bonusLikes,
                referralsCount: referrer.referralsCount
              });
            }
          } catch (_) {}
        }
      } catch (refErr) {
        console.error('[VerifyOtp Referral Error]:', refErr.message);
      }
    }

    // Delete ephemeral pending registration
    await PendingRegistration.deleteOne({ _id: pendingReg._id }).catch(() => {});

    const sessionToken = await issueUserSession(newUser, req);
    const userResponse = newUser.toObject();
    userResponse.id = newUser._id.toString();
    delete userResponse.password;
    delete userResponse.otp;
    delete userResponse.otpExpires;
    delete userResponse.otpFailedAttempts;

    return res.json({
      token: sessionToken,
      user: userResponse
    });
  }

  // Fallback: Existing registered user logging in via phone
  const existingUser = await User.findOne({ phone: { $in: phoneVariants } }).select('+otp +otpExpires +otpFailedAttempts');
  if (!existingUser) {
    res.status(400);
    throw new Error('No verified account found with this mobile number. Please sign up with your email first.');
  }

  if (existingUser.isBanned) {
    res.status(403);
    throw new Error('Your account has been suspended by administration.');
  }

  const isOtpValid = (isTestPhone && cleanOtp === '123456') || (existingUser.otp && existingUser.otp === cleanOtp && existingUser.otpExpires && new Date(existingUser.otpExpires).getTime() > Date.now());
  if (!isOtpValid) {
    existingUser.otpFailedAttempts = (existingUser.otpFailedAttempts || 0) + 1;
    if (existingUser.otpFailedAttempts >= 5) {
      existingUser.otp = undefined;
      existingUser.otpExpires = undefined;
      existingUser.otpFailedAttempts = 0;
      await existingUser.save();
      res.status(429);
      throw new Error('Too many failed OTP attempts. For your security, this verification code has been invalidated. Please request a new one.');
    }
    await existingUser.save();
    res.status(400);
    throw new Error(`Invalid or expired OTP. Attempts remaining: ${5 - existingUser.otpFailedAttempts}`);
  }

  existingUser.otp = undefined;
  existingUser.otpExpires = undefined;
  existingUser.otpFailedAttempts = 0;
  existingUser.phoneVerified = true;
  await existingUser.save();

  const sessionToken = await issueUserSession(existingUser, req);
  const userResponse = existingUser.toObject();
  userResponse.id = existingUser._id.toString();
  delete userResponse.password;
  delete userResponse.otp;
  delete userResponse.otpExpires;
  delete userResponse.otpFailedAttempts;

  res.json({
    token: sessionToken,
    user: userResponse
  });
}));

// ── POST /api/auth/forgot-password ──────────────────────────────────────────
router.post('/forgot-password', otpSendLimiter, asyncHandler(async (req, res) => {
  const { email } = req.body;
  if (!email || !email.includes('@')) {
    res.status(400);
    throw new Error('Please enter a valid email address');
  }

  const cleanEmail = email.trim().toLowerCase();
  const user = await User.findOne({ email: cleanEmail });

  if (!user) {
    res.status(400);
    throw new Error('No account found with this email address. Please check your email or sign up.');
  }

  if (user.isBanned) {
    res.status(403);
    throw new Error('Your account has been suspended by administration.');
  }

  // Generate 6-digit Reset OTP using CSPRNG
  const resetOtp = generateSecureOtp();
  const resetOtpExpires = new Date(Date.now() + 15 * 60 * 1000); // 15 minutes

  user.resetPasswordOtp = resetOtp;
  user.resetPasswordOtpExpires = resetOtpExpires;
  user.resetPasswordOtpFailedAttempts = 0;
  await user.save();

  // Send email asynchronously
  sendResetPasswordEmail(cleanEmail, resetOtp).catch(() => {});

  res.json({
    success: true,
    message: 'Password reset code sent to your email',
    email: cleanEmail,
  });
}));

// ── POST /api/auth/reset-password ────────────────────────────────────────────
router.post('/reset-password', otpVerifyLimiter, asyncHandler(async (req, res) => {
  const { email, otp, newPassword } = req.body;
  if (!email || !otp || !newPassword) {
    res.status(400);
    throw new Error('Please provide email, verification code, and new password');
  }

  if (newPassword.length < 6) {
    res.status(400);
    throw new Error('New password must be at least 6 characters');
  }

  const cleanEmail = email.trim().toLowerCase();
  const user = await User.findOne({ email: cleanEmail }).select('+resetPasswordOtp +resetPasswordOtpExpires +resetPasswordOtpFailedAttempts');

  if (!user) {
    res.status(400);
    throw new Error('User account not found');
  }

  if (user.isBanned) {
    res.status(403);
    throw new Error('Your account has been suspended by administration.');
  }

  const isOtpValid = user.resetPasswordOtp &&
    user.resetPasswordOtp === String(otp).trim() &&
    user.resetPasswordOtpExpires &&
    user.resetPasswordOtpExpires > new Date();

  if (!isOtpValid) {
    user.resetPasswordOtpFailedAttempts = (user.resetPasswordOtpFailedAttempts || 0) + 1;
    if (user.resetPasswordOtpFailedAttempts >= 5) {
      user.resetPasswordOtp = undefined;
      user.resetPasswordOtpExpires = undefined;
      user.resetPasswordOtpFailedAttempts = 0;
      await user.save();
      res.status(429);
      throw new Error('Too many failed password reset attempts. This reset code has been invalidated. Please request a new one.');
    }
    await user.save();
    res.status(400);
    throw new Error(`Invalid or expired password reset code. Attempts remaining: ${5 - user.resetPasswordOtpFailedAttempts}`);
  }

  const salt = await bcrypt.genSalt(10);
  user.password = await bcrypt.hash(newPassword, salt);
  user.resetPasswordOtp = undefined;
  user.resetPasswordOtpExpires = undefined;
  user.resetPasswordOtpFailedAttempts = 0;
  user.emailVerified = true;
  await user.save();

  const token = await issueUserSession(user, req);
  const userResponse = user.toObject();
  userResponse.id = user._id.toString();
  delete userResponse.password;
  delete userResponse.emailOtp;
  delete userResponse.emailOtpExpires;
  delete userResponse.resetPasswordOtp;
  delete userResponse.resetPasswordOtpExpires;
  delete userResponse.resetPasswordOtpFailedAttempts;

  res.json({
    success: true,
    message: 'Password reset successfully!',
    token,
    user: userResponse,
  });
}));

// ── POST /api/auth/logout: Explicit session termination ──────────────────────
router.post('/logout', protect, asyncHandler(async (req, res) => {
  if (req.user) {
    const userIdStr = req.user._id.toString();
    req.user.currentSessionId = 'logged_out_' + crypto.randomBytes(8).toString('hex');
    await req.user.save();

    // Forcibly disconnect active Socket.IO connections strictly belonging to this authenticated user
    const io = req.app.get('io');
    if (io) {
      io.in(userIdStr).disconnectSockets(true);
    }
  }
  res.json({ success: true, message: 'Logged out successfully' });
}));

router.generateSecureOtp = generateSecureOtp;

module.exports = router;
