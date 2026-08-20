require('dotenv').config();
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const User = require('./models/User');
const Subscription = require('./models/Subscription');
const Payment = require('./models/Payment');

const MONGO_URI = process.env.MONGO_URI || process.env.MONGODB_URI || 'mongodb://localhost:27017/astro';

const TEST_USERS = [
  {
    name: 'Aarav Sharma',
    email: 'testuser1@aura.app',
    phone: '+919999000001',
    gender: 'Man',
    interestedIn: 'Women',
    dob: new Date('1997-04-18'),
    location: 'Mumbai, Maharashtra',
    bio: 'Fintech architect by day, stargazer & indie acoustic guitarist by night. 🎸✨',
    photos: [
      'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?w=800',
      'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=800'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Astrology', 'Music', 'Fitness', 'Travel'],
    zodiacSign: 'Aries',
    moonSign: 'Leo',
    mulank: 9,
    bhagyank: 3,
    height: "5'11\"",
    education: 'IIT Bombay',
    profession: 'Software Architect',
    religion: 'Spiritual',
    smoke: 'Never',
    drink: 'Socially',
    tier: 'Black',
    planSelected: 'Aura Black · Annual',
    amount: 9999,
  },
  {
    name: 'Riya Sen',
    email: 'testuser2@aura.app',
    phone: '+919999000002',
    gender: 'Woman',
    interestedIn: 'Men',
    dob: new Date('1999-08-23'),
    location: 'Delhi NCR',
    bio: 'Art curator & espresso enthusiast. Looking for someone who gets deep conversations & late-night drives. ☕🎨',
    photos: [
      'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=800',
      'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=800'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Art', 'Coffee', 'Astrology', 'Books'],
    zodiacSign: 'Virgo',
    moonSign: 'Taurus',
    mulank: 5,
    bhagyank: 1,
    height: "5'6\"",
    education: 'NIFT Delhi',
    profession: 'Creative Director',
    religion: 'Spiritual',
    smoke: 'Never',
    drink: 'Occasionally',
    tier: 'Platinum',
    planSelected: 'Aura Platinum · 6 Months',
    amount: 4999,
  },
  {
    name: 'Kabir Mehta',
    email: 'testuser3@aura.app',
    phone: '+919999000003',
    gender: 'Man',
    interestedIn: 'Women',
    dob: new Date('1996-11-12'),
    location: 'Bengaluru, Karnataka',
    bio: 'Venture scout, avid reader & mountain trekker. Seeking a soulful alignment under the stars. 🏔️📖',
    photos: [
      'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=800',
      'https://images.unsplash.com/photo-1492562080023-ab3db95bfbce?w=800'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Reading', 'Hiking', 'Astrology', 'Philosophy'],
    zodiacSign: 'Scorpio',
    moonSign: 'Cancer',
    mulank: 3,
    bhagyank: 7,
    height: "6'0\"",
    education: 'IIM Bangalore',
    profession: 'Venture Capitalist',
    religion: 'Hindu',
    smoke: 'Never',
    drink: 'Socially',
    tier: 'Black',
    planSelected: 'Aura Black · Annual',
    amount: 9999,
  },
  {
    name: 'Ananya Roy',
    email: 'testuser4@aura.app',
    phone: '+919999000004',
    gender: 'Woman',
    interestedIn: 'Men',
    dob: new Date('2000-02-14'),
    location: 'Kolkata, West Bengal',
    bio: 'Classical pianist, vintage soul & tea connoisseur. Let our cosmic charts talk! 🎹✨',
    photos: [
      'https://images.unsplash.com/photo-1524504388940-b1c1722653e1?w=800',
      'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=800'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Music', 'Astrology', 'Tea', 'Museums'],
    zodiacSign: 'Aquarius',
    moonSign: 'Gemini',
    mulank: 5,
    bhagyank: 6,
    height: "5'5\"",
    education: 'Calcutta University',
    profession: 'Musician & Teacher',
    religion: 'Spiritual',
    smoke: 'Never',
    drink: 'Never',
    tier: 'Elite',
    planSelected: 'Aura Elite · 3 Months',
    amount: 2999,
  },
  {
    name: 'Devansh Singhal',
    email: 'testuser5@aura.app',
    phone: '+919999000005',
    gender: 'Man',
    interestedIn: 'Women',
    dob: new Date('1998-06-21'),
    location: 'Hyderabad, Telangana',
    bio: 'Culinary experimenter & fitness enthusiast. Believe in good vibes, karma, and serendipity. 🍳⚡',
    photos: [
      'https://images.unsplash.com/photo-1539571696357-5a69c17a67c6?w=800',
      'https://images.unsplash.com/photo-1519085360753-af0119f7cbe7?w=800'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Cooking', 'Gym', 'Astrology', 'Cinema'],
    zodiacSign: 'Gemini',
    moonSign: 'Aries',
    mulank: 3,
    bhagyank: 8,
    height: "5'10\"",
    education: 'BITS Pilani',
    profession: 'Product Manager',
    religion: 'Spiritual',
    smoke: 'Occasionally',
    drink: 'Socially',
    tier: 'Platinum',
    planSelected: 'Aura Platinum · 6 Months',
    amount: 4999,
  },
  {
    name: 'Tara Kapoor',
    email: 'testuser6@aura.app',
    phone: '+919999000006',
    gender: 'Woman',
    interestedIn: 'Men',
    dob: new Date('1997-10-05'),
    location: 'Mumbai, Maharashtra',
    bio: 'Wildlife photographer & yoga practitioner. Exploring the synchronicities of the universe. 🌿🧘‍♀️',
    photos: [
      'https://images.unsplash.com/photo-1529626455594-4ff0802cfb7e?w=800',
      'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=800'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Yoga', 'Photography', 'Astrology', 'Nature'],
    zodiacSign: 'Libra',
    moonSign: 'Sagittarius',
    mulank: 5,
    bhagyank: 5,
    height: "5'7\"",
    education: 'St. Xavier’s College',
    profession: 'Documentary Filmmaker',
    religion: 'Spiritual',
    smoke: 'Never',
    drink: 'Occasionally',
    tier: 'Premium',
    planSelected: 'Aura Premium · 1 Month',
    amount: 999,
  },
  {
    name: 'Vikramaditya Rana',
    email: 'testuser7@aura.app',
    phone: '+919999000007',
    gender: 'Man',
    interestedIn: 'Women',
    dob: new Date('1995-01-19'),
    location: 'Jaipur, Rajasthan',
    bio: 'Heritage architect & polo player. Chasing sunsets and cosmic connections. 🏰🌅',
    photos: [
      'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?w=800',
      'https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?w=800'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Architecture', 'Horses', 'Astrology', 'History'],
    zodiacSign: 'Capricorn',
    moonSign: 'Taurus',
    mulank: 1,
    bhagyank: 8,
    height: "6'1\"",
    education: 'CEPT University',
    profession: 'Architectural Consultant',
    religion: 'Hindu',
    smoke: 'Never',
    drink: 'Socially',
    tier: 'Black',
    planSelected: 'Aura Black · Annual',
    amount: 9999,
  },
  {
    name: 'Meera Deshmukh',
    email: 'testuser8@aura.app',
    phone: '+919999000008',
    gender: 'Woman',
    interestedIn: 'Men',
    dob: new Date('2001-07-09'),
    location: 'Pune, Maharashtra',
    bio: 'Astronomer in the making & amateur baker. Let’s talk black holes and sourdough recipes. 🔭🍰',
    photos: [
      'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=800',
      'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=800'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Astronomy', 'Baking', 'Astrology', 'Podcasts'],
    zodiacSign: 'Cancer',
    moonSign: 'Pisces',
    mulank: 9,
    bhagyank: 1,
    height: "5'4\"",
    education: 'IISER Pune',
    profession: 'Astrophysics Researcher',
    religion: 'Spiritual',
    smoke: 'Never',
    drink: 'Never',
    tier: 'Platinum',
    planSelected: 'Aura Platinum · 6 Months',
    amount: 4999,
  },
  {
    name: 'Sameer Joshi',
    email: 'testuser9@aura.app',
    phone: '+919999000009',
    gender: 'Man',
    interestedIn: 'Women',
    dob: new Date('1997-09-30'),
    location: 'Pune, Maharashtra',
    bio: 'Game designer & vinyl collector. Always up for board games, deep chats, & street food hunts. 🎮🎧',
    photos: [
      'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=800',
      'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=800'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Gaming', 'Music', 'Astrology', 'Food'],
    zodiacSign: 'Libra',
    moonSign: 'Aquarius',
    mulank: 3,
    bhagyank: 2,
    height: "5'10\"",
    education: 'COEP Pune',
    profession: 'Game Developer',
    religion: 'Hindu',
    smoke: 'Never',
    drink: 'Socially',
    tier: 'Elite',
    planSelected: 'Aura Elite · 3 Months',
    amount: 2999,
  },
  {
    name: 'Zoya Khan',
    email: 'testuser10@aura.app',
    phone: '+919999000010',
    gender: 'Woman',
    interestedIn: 'Men',
    dob: new Date('1998-12-03'),
    location: 'Delhi NCR',
    bio: 'Fashion stylist & astrology enthusiast. Big believer that timing and celestial alignment are everything. 💫👠',
    photos: [
      'https://images.unsplash.com/photo-1524504388940-b1c1722653e1?w=800',
      'https://images.unsplash.com/photo-1529626455594-4ff0802cfb7e?w=800'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Fashion', 'Astrology', 'Design', 'Travel'],
    zodiacSign: 'Sagittarius',
    moonSign: 'Leo',
    mulank: 3,
    bhagyank: 6,
    height: "5'8\"",
    education: 'Pearl Academy',
    profession: 'Fashion Stylist',
    religion: 'Spiritual',
    smoke: 'Never',
    drink: 'Socially',
    tier: 'Black',
    planSelected: 'Aura Black · Annual',
    amount: 9999,
  }
];

const DEFAULT_PASSWORD = 'Password123!';

async function seedTestUsers() {
  console.log('Connecting to MongoDB at:', MONGO_URI.replace(/:([^:@]+)@/, ':****@'));
  await mongoose.connect(MONGO_URI);
  console.log('Connected to MongoDB successfully.');

  const salt = await bcrypt.genSalt(10);
  const hashedPassword = await bcrypt.hash(DEFAULT_PASSWORD, salt);

  const oneYearFromNow = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
  const now = new Date();

  console.log('\nCreating/Updating 10 Test Users with Paid Plans...\n');

  for (const u of TEST_USERS) {
    const existing = await User.findOne({
      $or: [{ email: u.email }, { phone: u.phone }]
    });

    const userData = {
      name: u.name,
      email: u.email,
      phone: u.phone,
      password: hashedPassword,
      dob: u.dob,
      gender: u.gender,
      interestedIn: u.interestedIn,
      location: u.location,
      bio: u.bio,
      photos: u.photos,
      relationshipIntent: u.relationshipIntent,
      interests: u.interests,
      zodiacSign: u.zodiacSign,
      moonSign: u.moonSign,
      mulank: u.mulank,
      bhagyank: u.bhagyank,
      height: u.height,
      education: u.education,
      profession: u.profession,
      religion: u.religion,
      smoke: u.smoke,
      drink: u.drink,
      onboardingCompleted: true,
      emailVerified: true,
      isVerified: true,
      verificationStatus: 'VERIFIED',
      verificationScore: 98,
      isPremium: true,
      tier: u.tier,
      planSelected: u.planSelected,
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
      otpExpires: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000), // long-lived OTP for test phone login
      vedicChart: {
        suryaRashi: u.zodiacSign,
        chandraRashi: u.moonSign,
        mulank: u.mulank,
        bhagyank: u.bhagyank,
        summaryText: `Strong planetary alignment in ${u.zodiacSign} with Moon in ${u.moonSign}. High celestial synergy.`,
        updatedAt: now
      },
      prompts: [
        { question: 'The hallmark of a good relationship is...', answer: 'Being comfortable in shared silence & endless deep conversations.' },
        { question: 'A non-negotiable for me is...', answer: 'Emotional intelligence & good coffee.' }
      ]
    };

    let savedUser;
    if (existing) {
      Object.assign(existing, userData);
      savedUser = await existing.save();
      console.log(`[Updated] ${u.name} (${u.email}) - Tier: ${u.tier}`);
    } else {
      savedUser = await User.create(userData);
      console.log(`[Created] ${u.name} (${u.email}) - Tier: ${u.tier}`);
    }

    // Create / Update active Subscription record
    const subOrderId = `order_test_${savedUser._id.toString().slice(-6)}_${Date.now()}`;
    let sub = await Subscription.findOne({ user: savedUser._id });
    if (!sub) {
      sub = await Subscription.create({
        user: savedUser._id,
        orderId: subOrderId,
        subscriptionId: `sub_test_${savedUser._id.toString().slice(-6)}`,
        gateway: 'cashfree',
        tier: u.tier,
        planSelected: u.planSelected,
        amount: u.amount,
        currency: 'INR',
        billingCycle: 'Annual',
        autoRenew: true,
        status: 'active',
        currentPeriodStart: now,
        currentPeriodEnd: oneYearFromNow,
      });
    } else {
      sub.tier = u.tier;
      sub.planSelected = u.planSelected;
      sub.amount = u.amount;
      sub.status = 'active';
      sub.currentPeriodEnd = oneYearFromNow;
      await sub.save();
    }

    // Link subscription to user
    savedUser.subscription = sub._id;
    await savedUser.save();

    // Create Payment log record
    await Payment.create({
      user: savedUser._id,
      orderId: subOrderId,
      paymentId: `pay_test_${savedUser._id.toString().slice(-6)}`,
      gateway: 'cashfree',
      amount: u.amount,
      currency: 'INR',
      tier: u.tier,
      planSelected: u.planSelected,
      status: 'PAID',
      paymentMethod: 'UPI',
      notes: 'Test seeded VIP account'
    }).catch(() => {});
  }

  console.log('\n======================================================');
  console.log('✅ ALL 10 TEST USERS SEEDED & PAID PLANS ACTIVATED!');
  console.log('======================================================\n');

  await mongoose.disconnect();
  process.exit(0);
}

seedTestUsers().catch((err) => {
  console.error('Error seeding test users:', err);
  process.exit(1);
});
