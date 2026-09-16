require('dotenv').config();
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const User = require('./models/User');
const Subscription = require('./models/Subscription');

const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/astro';

async function createTestAccount() {
  console.log('Connecting to MongoDB...');
  await mongoose.connect(MONGO_URI);
  console.log('Connected.');

  const salt = await bcrypt.genSalt(10);
  const hashedPassword = await bcrypt.hash('password123', salt);

  const testAccounts = [
    {
      email: 'test@aura.app',
      phone: '+919999999999',
      name: 'Aura Tester',
      gender: 'Woman',
      interestedIn: 'Men',
      dob: new Date('1998-05-15'),
      location: 'Mumbai, Maharashtra',
      bio: 'Celestial explorer, design curator, and astrology aficionado. ✨💫',
      photos: [
        'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=800',
        'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=800',
        'https://images.unsplash.com/photo-1524504388940-b1c1722653e1?w=800'
      ],
      zodiacSign: 'Taurus',
      moonSign: 'Scorpio',
      mulank: 6,
      bhagyank: 7,
      height: "5'7\"",
      education: 'Design Institute',
      profession: 'Product Designer',
      religion: 'Spiritual',
      smoke: 'Never',
      drink: 'Socially',
      interests: ['Astrology', 'Art', 'Design', 'Music', 'Travel'],
      relationshipIntent: 'Long-term relationship',
      tier: 'Black',
      planSelected: 'Aura Black · Annual',
      amount: 9999
    },
    {
      email: 'tester@aura.app',
      phone: '+919999999998',
      name: 'Cosmic Tester',
      gender: 'Man',
      interestedIn: 'Women',
      dob: new Date('1996-10-20'),
      location: 'Delhi NCR',
      bio: 'Engineer & stargazing enthusiast. Looking for cosmic synergy. 🌌🚀',
      photos: [
        'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?w=800',
        'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=800'
      ],
      zodiacSign: 'Libra',
      moonSign: 'Sagittarius',
      mulank: 2,
      bhagyank: 9,
      height: "6'0\"",
      education: 'Tech University',
      profession: 'Software Engineer',
      religion: 'Spiritual',
      smoke: 'Never',
      drink: 'Socially',
      interests: ['Astrology', 'Tech', 'Music', 'Fitness'],
      relationshipIntent: 'Long-term relationship',
      tier: 'Black',
      planSelected: 'Aura Black · Annual',
      amount: 9999
    }
  ];

  const now = new Date();
  const oneYearFromNow = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);

  for (const acc of testAccounts) {
    let user = await User.findOne({ email: acc.email });
    if (!user) {
      user = await User.findOne({ phone: acc.phone });
    }

    const userData = {
      name: acc.name,
      email: acc.email,
      phone: acc.phone,
      password: hashedPassword,
      dob: acc.dob,
      gender: acc.gender,
      interestedIn: acc.interestedIn,
      location: acc.location,
      bio: acc.bio,
      photos: acc.photos,
      zodiacSign: acc.zodiacSign,
      moonSign: acc.moonSign,
      mulank: acc.mulank,
      bhagyank: acc.bhagyank,
      height: acc.height,
      education: acc.education,
      profession: acc.profession,
      religion: acc.religion,
      smoke: acc.smoke,
      drink: acc.drink,
      interests: acc.interests,
      relationshipIntent: acc.relationshipIntent,
      onboardingCompleted: true,
      emailVerified: true,
      isVerified: true,
      verificationStatus: 'VERIFIED',
      verificationScore: 99,
      isPremium: true,
      tier: acc.tier,
      planSelected: acc.planSelected,
      planActivatedAt: now,
      subscriptionExpiresAt: oneYearFromNow,
      nextBillingDate: oneYearFromNow,
      autoRenew: true,
      dailyLikesCount: 0,
      weeklySuperLikesCount: 0,
      dailyRewindsCount: 0,
      readReceiptsEnabled: true,
      astroFactor: true,
      otp: '123456',
      otpExpires: oneYearFromNow,
      emailOtp: '123456',
      emailOtpExpires: oneYearFromNow,
      vedicChart: {
        suryaRashi: acc.zodiacSign,
        chandraRashi: acc.moonSign,
        mulank: acc.mulank,
        bhagyank: acc.bhagyank,
        summaryText: `Planetary harmony in ${acc.zodiacSign} with Moon in ${acc.moonSign}. High celestial synergy.`,
        updatedAt: now
      },
      prompts: [
        { question: 'The hallmark of a good relationship is...', answer: 'Emotional intelligence & deep communication.' },
        { question: 'A non-negotiable for me is...', answer: 'Kindness, ambition & curiosity.' }
      ]
    };

    if (user) {
      Object.assign(user, userData);
      await user.save();
      console.log(`[Updated] Test account: ${acc.email} / password: password123`);
    } else {
      user = await User.create(userData);
      console.log(`[Created] Test account: ${acc.email} / password: password123`);
    }

    // Ensure active subscription is linked
    let sub = await Subscription.findOne({ user: user._id });
    if (!sub) {
      sub = await Subscription.create({
        user: user._id,
        orderId: `order_test_${user._id.toString().slice(-6)}`,
        subscriptionId: `sub_test_${user._id.toString().slice(-6)}`,
        gateway: 'manual',
        tier: acc.tier,
        planSelected: acc.planSelected,
        amount: acc.amount,
        currency: 'INR',
        billingCycle: 'Annual',
        autoRenew: true,
        status: 'active',
        currentPeriodStart: now,
        currentPeriodEnd: oneYearFromNow,
      });
    } else {
      sub.tier = acc.tier;
      sub.planSelected = acc.planSelected;
      sub.status = 'active';
      sub.currentPeriodEnd = oneYearFromNow;
      await sub.save();
    }

    user.subscription = sub._id;
    await user.save();
  }

  console.log('\n======================================================');
  console.log('✅ TEST ACCOUNTS READY:');
  console.log('1. Email: test@aura.app');
  console.log('   Password: password123');
  console.log('   Phone: +919999999999 (OTP: 123456)');
  console.log('2. Email: tester@aura.app');
  console.log('   Password: password123');
  console.log('   Phone: +919999999998 (OTP: 123456)');
  console.log('======================================================\n');

  await mongoose.disconnect();
  process.exit(0);
}

createTestAccount().catch(err => {
  console.error('Error creating test account:', err);
  process.exit(1);
});
