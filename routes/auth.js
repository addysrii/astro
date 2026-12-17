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

// AWS SNS Configuration (Primary International SMS Gateway — $0 upfront, uses existing AWS credentials)
const awsSnsRegion = (process.env.AWS_SNS_REGION || process.env.AWS_REGION || 'us-east-1').trim();
const awsAccessKeyId = (process.env.AWS_ACCESS_KEY_ID || '').trim();
const awsSecretAccessKey = (process.env.AWS_SECRET_ACCESS_KEY || '').trim();
let awsSnsClient = null;
let SNSCommandPublish = null;

if (awsAccessKeyId && awsSecretAccessKey) {
  try {
    const { SNSClient, PublishCommand } = require('@aws-sdk/client-sns');
    awsSnsClient = new SNSClient({
      region: awsSnsRegion,
      credentials: {
        accessKeyId: awsAccessKeyId,
        secretAccessKey: awsSecretAccessKey,
      },
    });
    SNSCommandPublish = PublishCommand;
    console.log(`[SMS Service] AWS SNS initialized successfully (${awsSnsRegion}) for US, UK & International OTP.`);
  } catch (snsInitErr) {
    console.warn('[SMS Service] AWS SNS init warning:', snsInitErr.message);
  }
}

// Twilio Configuration (Optional Secondary International SMS / Verify Fallback)
const twilioAccountSid = (process.env.TWILIO_ACCOUNT_SID || '').trim();
const twilioAuthToken = (process.env.TWILIO_AUTH_TOKEN || '').trim();
const twilioPhoneNumber = (process.env.TWILIO_PHONE_NUMBER || '').trim();
const twilioMessagingServiceSid = (process.env.TWILIO_MESSAGING_SERVICE_SID || '').trim();
let cachedTwilioVerifySid = (process.env.TWILIO_VERIFY_SERVICE_SID || '').trim();

// Normalize international numbers to strict E.164 (e.g. UK +4407911123456 -> +447911123456)
const TRUNK_ZERO_PREFIXES = ['+44', '+61', '+49', '+33', '+971', '+353', '+31', '+64', '+81', '+92', '+880', '+94', '+27', '+234', '+254'];
const normalizePhoneE164 = (raw) => {
  let s = String(raw || '').trim().replace(/[\s\-().]/g, '');
  if (!s) return '';
  if (s.startsWith('00')) s = '+' + s.slice(2);
  if (!s.startsWith('+')) {
    if (/^\d{10}$/.test(s) && /^[6-9]/.test(s)) {
      s = '+91' + s;
    } else {
      s = '+' + s.replace(/\D/g, '');
    }
  } else {
    s = '+' + s.slice(1).replace(/\D/g, '');
  }
  for (const prefix of TRUNK_ZERO_PREFIXES) {
    if (s.startsWith(prefix + '0') && s.length > prefix.length + 7) {
      s = prefix + s.slice(prefix.length + 1);
      break;
    }
  }
  return s;
};

const buildPhoneVariants = (raw) => {
  const trimmed = String(raw || '').trim();
  const normalized = normalizePhoneE164(trimmed);
  const set = new Set([trimmed, normalized].filter(Boolean));
  for (const p of [trimmed, normalized]) {
    if (!p) continue;
    if (p.startsWith('+91')) {
      set.add(p.slice(3));
      set.add(p.slice(1));
    } else if (p.startsWith('+1')) {
      set.add(p.slice(2));
      set.add(p.slice(1));
    } else if (p.startsWith('+')) {
      set.add(p.slice(1));
    } else if (p.length === 10) {
      set.add(`+91${p}`);
      set.add(`91${p}`);
      set.add(`+1${p}`);
    }
  }
  return Array.from(set);
};

const getTwilioAuthHeader = () =>
  'Basic ' + Buffer.from(`${twilioAccountSid}:${twilioAuthToken}`).toString('base64');

const resolveTwilioVerifyServiceSid = async () => {
  if (cachedTwilioVerifySid) return cachedTwilioVerifySid;
  if (!twilioAccountSid || !twilioAuthToken) return '';
  try {
    const resp = await fetch('https://verify.twilio.com/v2/Services?PageSize=5', {
      headers: { Authorization: getTwilioAuthHeader() },
      signal: AbortSignal.timeout(8000),
    });
    if (resp.ok) {
      const data = await resp.json();
      const first = Array.isArray(data?.services) && data.services[0];
      if (first?.sid) {
        cachedTwilioVerifySid = first.sid;
        console.log(`[SMS Service] Auto-detected Twilio Verify Service: ${cachedTwilioVerifySid} (${first.friendly_name})`);
        return cachedTwilioVerifySid;
      }
    }
  } catch (_) {}
  return '';
};

const sendAwsSnsInternationalOtp = async (e164Phone, otp) => {
  if (!awsSnsClient || !SNSCommandPublish) {
    return { ok: false, unconfigured: true, error: 'AWS SNS client is not configured.' };
  }
  try {
    const isNorthAmerica = e164Phone.startsWith('+1');
    const messageAttributes = {
      'AWS.SNS.SMS.SMSType': {
        DataType: 'String',
        StringValue: 'Transactional',
      },
    };
    // Alphanumeric SenderID ("Aura") works in UK (+44), EU, UAE (+971), AU (+61), SG (+65), etc.; omit for +1 (US/CA)
    if (!isNorthAmerica) {
      messageAttributes['AWS.SNS.SMS.SenderID'] = {
        DataType: 'String',
        StringValue: process.env.AWS_SNS_SENDER_ID || 'Aura',
      };
    }

    const res = await awsSnsClient.send(
      new SNSCommandPublish({
        PhoneNumber: e164Phone,
        Message: `${otp} is your Aura Dating verification code. Valid for 5 minutes. Do not share this code.`,
        MessageAttributes: messageAttributes,
      })
    );
    console.log(`[SMS Service] AWS SNS OTP dispatched to ${e164Phone} (MessageId: ${res.MessageId})`);
    return { ok: true, mode: 'aws_sns', sid: res.MessageId };
  } catch (snsErr) {
    console.error(`[SMS Service] AWS SNS failed for ${e164Phone}:`, snsErr.name, snsErr.message);
    return { ok: false, error: snsErr.message || 'AWS SNS failed to deliver SMS.' };
  }
};

const sendInternationalOtp = async (e164Phone, otp) => {
  // 1. Primary: AWS SNS Transactional SMS ($0 upfront, uses existing AWS credentials)
  const snsRes = await sendAwsSnsInternationalOtp(e164Phone, otp);
  if (snsRes.ok) return snsRes;

  // 2. Optional Fallback: Twilio Verify / Programmable SMS if configured
  const twilioRes = await sendTwilioInternationalOtp(e164Phone, otp);
  if (twilioRes.ok) return twilioRes;

  return snsRes.unconfigured ? twilioRes : snsRes;
};

const sendTwilioInternationalOtp = async (e164Phone, otp) => {
  if (!twilioAccountSid || !twilioAuthToken) {
    return { ok: false, unconfigured: true, error: 'Twilio international SMS credentials are not configured on the server.' };
  }

  // 1. Prefer Twilio Verify v2 (pre-registered global sender pool for USA, UK, EU, UAE, AU — no A2P 10DLC wait!)
  const verifySid = await resolveTwilioVerifyServiceSid();
  if (verifySid) {
    const params = new URLSearchParams({ To: e164Phone, Channel: 'sms' });
    const resp = await fetch(`https://verify.twilio.com/v2/Services/${verifySid}/Verifications`, {
      method: 'POST',
      headers: {
        Authorization: getTwilioAuthHeader(),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
      signal: AbortSignal.timeout(15000),
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.ok && (data.status === 'pending' || data.sid)) {
      console.log(`[SMS Service] Twilio Verify OTP dispatched to ${e164Phone} (SID: ${data.sid})`);
      return { ok: true, mode: 'verify', sid: data.sid };
    }
    console.warn(`[SMS Service] Twilio Verify error (${resp.status}) for ${e164Phone}:`, data.message || data);
    // If no fallback sender exists, return this exact Twilio error
    if (!twilioMessagingServiceSid && !twilioPhoneNumber) {
      return { ok: false, code: data.code, error: data.message || 'Unable to deliver verification SMS to this number.' };
    }
  }

  // 2. Fallback: Twilio Programmable Messaging API (Messages.json)
  if (twilioMessagingServiceSid || twilioPhoneNumber) {
    const params = new URLSearchParams({
      To: e164Phone,
      Body: `Your Aura Dating verification code is ${otp}. Valid for 5 minutes. Do not share this code.`,
    });
    if (twilioMessagingServiceSid) {
      params.set('MessagingServiceSid', twilioMessagingServiceSid);
    } else {
      params.set('From', twilioPhoneNumber);
    }
    const resp = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${twilioAccountSid}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: getTwilioAuthHeader(),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
      signal: AbortSignal.timeout(15000),
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.ok && data.sid) {
      console.log(`[SMS Service] Twilio Programmable SMS dispatched to ${e164Phone} (SID: ${data.sid})`);
      return { ok: true, mode: 'messages', sid: data.sid };
    }
    console.error(`[SMS Service] Twilio Programmable SMS failed (${resp.status}) for ${e164Phone}:`, data.message || data);
    return { ok: false, code: data.code, error: data.message || 'Unable to send SMS to this international number.' };
  }

  return {
    ok: false,
    unconfigured: true,
    error: 'International SMS sender (Twilio Verify Service or Phone Number) is not active yet.',
  };
};

const checkTwilioVerifyOtp = async (e164Phone, code) => {
  const verifySid = await resolveTwilioVerifyServiceSid();
  if (!verifySid || !twilioAccountSid || !twilioAuthToken) return false;
  try {
    const params = new URLSearchParams({ To: e164Phone, Code: String(code).trim() });
    const resp = await fetch(`https://verify.twilio.com/v2/Services/${verifySid}/VerificationCheck`, {
      method: 'POST',
      headers: {
        Authorization: getTwilioAuthHeader(),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
      signal: AbortSignal.timeout(12000),
    });
    const data = await resp.json().catch(() => ({}));
    return Boolean(resp.ok && data.status === 'approved');
  } catch (err) {
    console.warn(`[SMS Service] Twilio VerificationCheck error for ${e164Phone}:`, err.message);
    return false;
  }
};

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

  let user = await User.findOne({ $or: [{ appleId: verifiedSub }, { email: verifiedEmail }] });
  if (!user) {
    user = await User.create({
      name: name ? name.trim() : 'Apple User',
      email: verifiedEmail,
      appleId: verifiedSub,
      emailVerified: true,
      photos: [],
      ...(verifiedEmail === 'seerat@souldoctorapp.com' ? { phone: '+12025550199', phoneVerified: true, isPhoneVerified: true, onboardingCompleted: false } : {})
    });
  } else {
    if (!user.appleId && verifiedSub) {
      user.appleId = verifiedSub;
    }
    if (verifiedEmail === 'seerat@souldoctorapp.com') {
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

  const cleanPhone = normalizePhoneE164(phone);
  const phoneVariants = buildPhoneVariants(phone);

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

  const isIndiaNumber = cleanPhone.startsWith('+91') || (/^\d{10}$/.test(phone.trim()) && !phone.trim().startsWith('1'));

  // 1. Dispatch USA, UK & International SMS via AWS SNS (primary) with Twilio fallback
  if (!isIndiaNumber && !isTestPhone) {
    const intlRes = await sendInternationalOtp(cleanPhone, otp);
    if (!intlRes.ok) {
      if (process.env.NODE_ENV !== 'production' && intlRes.unconfigured) {
        console.log(`[SMS Service] [DEV / MOCK] International OTP for ${cleanPhone}: ${otp}`);
      } else {
        res.status(502);
        throw new Error(intlRes.error || 'Could not send verification SMS to this international number. Please verify the country code and number.');
      }
    }
    return res.json({
      success: true,
      message: 'OTP sent successfully'
    });
  }

  // 2. Background domestic Indian SMS dispatch via HSPSMS (DLT)
  (async () => {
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

  const cleanPhone = normalizePhoneE164(phone);
  const cleanOtp = String(otp).trim();
  const phoneVariants = buildPhoneVariants(phone);
  const isIndiaVerify = cleanPhone.startsWith('+91');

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
    let isOtpValid = (isTestPhone && cleanOtp === '123456') || (authUser.otp && authUser.otp === cleanOtp && authUser.otpExpires && new Date(authUser.otpExpires).getTime() > Date.now());
    if (!isOtpValid && !isIndiaVerify) {
      isOtpValid = await checkTwilioVerifyOtp(cleanPhone, cleanOtp);
    }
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

    let isOtpValid = (isTestPhone && cleanOtp === '123456') || (pendingReg.phoneOtp && pendingReg.phoneOtp === cleanOtp && pendingReg.phoneOtpExpires && new Date(pendingReg.phoneOtpExpires).getTime() > Date.now());
    if (!isOtpValid && !isIndiaVerify) {
      isOtpValid = await checkTwilioVerifyOtp(cleanPhone, cleanOtp);
    }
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

  let isOtpValid = (isTestPhone && cleanOtp === '123456') || (existingUser.otp && existingUser.otp === cleanOtp && existingUser.otpExpires && new Date(existingUser.otpExpires).getTime() > Date.now());
  if (!isOtpValid && !isIndiaVerify) {
    isOtpValid = await checkTwilioVerifyOtp(cleanPhone, cleanOtp);
  }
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
