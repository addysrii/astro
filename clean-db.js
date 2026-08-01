require('dotenv').config();
const mongoose = require('mongoose');
const User = require('./models/User');
const Match = require('./models/Match');
const Message = require('./models/Message');
const Notification = require('./models/Notification');

const MONGO_URI = process.env.MONGO_URI || process.env.MONGODB_URI || 'mongodb://localhost:27017/astro';

const SEED_USERS = [
  {
    name: 'Ananya',
    email: 'ananya@aura.app',
    phone: '+919810245671',
    dob: new Date('1998-03-14'),
    gender: 'Woman',
    interestedIn: 'Men',
    location: 'Mumbai, Maharashtra',
    bio: 'Digital artist & ambient music collector. Looking for deep conversations under starry skies. 🌌',
    photos: [
      'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=800'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Pisces Moon', 'Virgo Rising', 'Music', 'Chai'],
    zodiacSign: 'Cancer',
    moonSign: 'Pisces',
    education: "St. Xavier's College, Mumbai",
    profession: 'Digital Artist & Designer',
    religion: 'Spiritual',
    smoke: 'Never',
    drink: 'Occasionally',
    onboardingCompleted: true,
    prompts: [
      { question: 'The hallmark of a good relationship is...', answer: 'being able to sit in silence at a chai tapri and still feel like the conversation is going great' },
      { question: 'Astrology prompt · My sign explains...', answer: 'why I reread my texts four times before sending. Classic Virgo rising.' }
    ]
  },
  {
    name: 'Elena',
    email: 'elena@aura.app',
    phone: '+919810245672',
    dob: new Date('2000-05-20'),
    gender: 'Woman',
    interestedIn: 'Men',
    location: 'Mumbai, Maharashtra',
    bio: 'Ambient music lover & vinyl collector. Always hunting for quiet coffee spots. ☕',
    photos: [
      'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=800'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Creativity', 'Astrology', 'Vinyl', 'Night Walks'],
    zodiacSign: 'Taurus',
    profession: 'UI/UX Designer',
    smoke: 'Never',
    drink: 'Occasionally',
    onboardingCompleted: true
  },
  {
    name: 'Sofia',
    email: 'sofia@aura.app',
    phone: '+919810245673',
    dob: new Date('1999-08-12'),
    gender: 'Woman',
    interestedIn: 'Men',
    location: 'Mumbai, Maharashtra',
    bio: 'Plant mom, yoga teacher & tech founder. Seeking someone to share quiet mornings & big adventures 🌿',
    photos: [
      'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=800'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Yoga', 'Meditation', 'Startups', 'Nature'],
    zodiacSign: 'Leo',
    profession: 'Yoga Instructor',
    smoke: 'Never',
    drink: 'No',
    onboardingCompleted: true
  },
  {
    name: 'Aria',
    email: 'aria@aura.app',
    phone: '+919810245674',
    dob: new Date('2001-11-04'),
    gender: 'Woman',
    interestedIn: 'Men',
    location: 'Mumbai, Maharashtra',
    bio: 'Poet, tea connoisseur & stargazing dreamer. Tell me your favorite indie song. ☕📖',
    photos: [
      'https://images.unsplash.com/photo-1524504388940-b1c1722653e1?w=800'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Poetry', 'Stargazing', 'Indie Pop', 'Matcha'],
    zodiacSign: 'Scorpio',
    profession: 'Content Writer',
    smoke: 'Never',
    drink: 'Occasionally',
    onboardingCompleted: true
  },
  {
    name: 'Marcus',
    email: 'marcus@aura.app',
    phone: '+919810245675',
    dob: new Date('1997-02-18'),
    gender: 'Man',
    interestedIn: 'Women',
    location: 'Mumbai, Maharashtra',
    bio: 'Specialty coffee roast master, rock climber, & synthwave enthusiast. ☕🧗‍♂️',
    photos: [
      'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=800'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Bouldering', 'Coffee', 'Indie Rock', 'Photography'],
    zodiacSign: 'Aquarius',
    profession: 'Coffee Roaster',
    smoke: 'Never',
    drink: 'Yes',
    onboardingCompleted: true
  },
  {
    name: 'Kabir',
    email: 'kabir@aura.app',
    phone: '+919810245676',
    dob: new Date('1996-09-25'),
    gender: 'Man',
    interestedIn: 'Women',
    location: 'Bangalore, Karnataka',
    bio: 'Quiz enthusiast, techie & filter coffee lover. ☕',
    photos: [
      'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=800'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Quizzing', 'Filter Coffee', 'Tech'],
    zodiacSign: 'Libra',
    profession: 'Software Engineer',
    smoke: 'Never',
    drink: 'Occasionally',
    onboardingCompleted: true
  },
  {
    name: 'Sana',
    email: 'sana@aura.app',
    phone: '+919810245677',
    dob: new Date('2000-01-15'),
    gender: 'Woman',
    interestedIn: 'Men',
    location: 'Mumbai, Maharashtra',
    bio: 'Foodie, Maggi defender & book lover. 📚',
    photos: [
      'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=800'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Reading', 'Food', 'Travel'],
    zodiacSign: 'Capricorn',
    profession: 'Architect',
    smoke: 'Never',
    drink: 'No',
    onboardingCompleted: true
  }
];

async function cleanDB() {
  try {
    console.log('[CleanDB] Connecting to MongoDB database...');
    await mongoose.connect(MONGO_URI);
    console.log('[CleanDB] Connected to MongoDB database successfully.');

    console.log('[CleanDB] Wiping collections (Users, Matches, Messages, Notifications)...');
    await User.deleteMany({});
    await Match.deleteMany({});
    await Message.deleteMany({});
    await Notification.deleteMany({});
    console.log('[CleanDB] Collections cleared.');

    console.log('[CleanDB] Seeding clean baseline dataset...');
    for (const uData of SEED_USERS) {
      const u = await User.create(uData);
      console.log(`[CleanDB] Seeded user: ${u.name} (${u.email})`);
    }

    console.log('[CleanDB] Database successfully cleaned and re-seeded!');
    process.exit(0);
  } catch (err) {
    console.error('[CleanDB] Error during database cleanup:', err);
    process.exit(1);
  }
}

cleanDB();
