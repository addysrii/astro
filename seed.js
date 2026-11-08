require('dotenv').config();
const mongoose = require('mongoose');
const User = require('./models/User');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/astro';

const SEED_USERS = [
  {
    name: 'Veronica',
    email: 'veronica@auradating.co.in',
    phone: '+919811223344',
    dob: new Date('2004-06-15T14:30:00.000Z'),
    gender: 'Woman',
    interestedIn: 'Men',
    location: 'Gurugram, Haryana',
    birthCity: 'Gurugram, India',
    birthTime: '08:00 PM',
    bio: 'Late night conversations, vinyl records, and finding someone who truly matches my energy. Where astrology meets attraction. 🍸✨',
    photos: [
      'https://res.cloudinary.com/dnnl72vrp/image/upload/v1793408436/aura-app/profile-photos/o2yzj6alo1xyv5wlioeo.jpg',
      'https://res.cloudinary.com/dnnl72vrp/image/upload/v1793408438/aura-app/profile-photos/s3cgozovd0f58dxmc60j.jpg'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Music', 'Astrology', 'Cocktails', 'Art', 'Travel'],
    zodiacSign: 'Gemini',
    moonSign: 'Taurus',
    mulank: 6,
    bhagyank: 9,
    height: "5'6\"",
    education: 'Lady Shri Ram College',
    profession: 'Brand Strategist & Stylist',
    religion: 'Spiritual',
    smoke: 'Socially',
    drink: 'Cocktails & Wine',
    prompts: [
      { question: 'The hallmark of a good relationship is...', answer: 'Finding someone who truly matches your energy, sharing comfortable silences, and connecting with intention.' },
      { question: 'My sign explains...', answer: 'Why I curate vinyl playlists for every mood and love deep conversations about our celestial charts over drinks.' },
      { question: 'Together, we could...', answer: 'Hunt down hidden speakeasy bars in Gurugram, curate a vinyl collection, and see where the chemistry takes us.' }
    ]
  },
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
      'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=800',
      'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=800'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Astrology', 'Music', 'Coffee', 'Art'],
    zodiacSign: 'Pisces',
    moonSign: 'Cancer',
    mulank: 5,
    bhagyank: 8,
    height: "5'5\"",
    education: "St. Xavier's College, Mumbai",
    profession: 'Digital Artist & Designer',
    religion: 'Spiritual',
    smoke: 'Never',
    drink: 'Occasionally',
    prompts: [
      { question: 'The hallmark of a good relationship is...', answer: 'being able to sit in silence at a chai tapri and still feel like the conversation is going great' },
      { question: 'My sign explains...', answer: 'why I reread my texts four times before sending.' }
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
      'https://images.unsplash.com/photo-1524504388940-b1c1722653e1?w=800'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Music', 'Coffee', 'Astrology', 'Photography'],
    zodiacSign: 'Taurus',
    moonSign: 'Virgo',
    mulank: 2,
    bhagyank: 5,
    height: "5'4\"",
    profession: 'UI/UX Designer',
    smoke: 'Never',
    drink: 'Occasionally'
  },
  {
    name: 'Sofia',
    email: 'sofia@aura.app',
    phone: '+919810245673',
    dob: new Date('1999-08-12'),
    gender: 'Woman',
    interestedIn: 'Men',
    location: 'Delhi, NCR',
    bio: 'Plant mom, yoga teacher & tech founder. Seeking someone to share quiet mornings & big adventures 🌿',
    photos: [
      'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=800'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Yoga', 'Fitness', 'Tech', 'Travel'],
    zodiacSign: 'Leo',
    moonSign: 'Aries',
    mulank: 3,
    bhagyank: 3,
    height: "5'7\"",
    profession: 'Yoga Instructor',
    smoke: 'Never',
    drink: 'No'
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
      'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=800'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Reading', 'Astrology', 'Music', 'Pets'],
    zodiacSign: 'Scorpio',
    moonSign: 'Pisces',
    mulank: 4,
    bhagyank: 9,
    height: "5'6\"",
    profession: 'Content Writer',
    smoke: 'Never',
    drink: 'Occasionally'
  },
  {
    name: 'Riya',
    email: 'riya@aura.app',
    phone: '+919810245678',
    dob: new Date('1997-12-28'),
    gender: 'Woman',
    interestedIn: 'Men',
    location: 'Bangalore, Karnataka',
    bio: 'Architect by day, salsa dancer by night. Passionate about urban aesthetics and filter coffee ☕💃',
    photos: [
      'https://images.unsplash.com/photo-1529626455594-4ff0802cfb7e?w=800'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Art', 'Coffee', 'Fitness', 'Travel'],
    zodiacSign: 'Capricorn',
    moonSign: 'Taurus',
    mulank: 1,
    bhagyank: 4,
    height: "5'8\"",
    profession: 'Architect',
    smoke: 'Never',
    drink: 'Occasionally'
  },
  {
    name: 'Meera',
    email: 'meera@aura.app',
    phone: '+919810245679',
    dob: new Date('1996-04-18'),
    gender: 'Woman',
    interestedIn: 'Men',
    location: 'Pune, Maharashtra',
    bio: 'Food enthusiast, book collector and nature camper. Let us exchange book recommendations! 📚🏕️',
    photos: [
      'https://images.unsplash.com/photo-1488426862026-3ee34a7d66df?w=800'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Reading', 'Cooking', 'Travel', 'Pets'],
    zodiacSign: 'Aries',
    moonSign: 'Sagittarius',
    mulank: 9,
    bhagyank: 2,
    height: "5'3\"",
    profession: 'Product Manager',
    smoke: 'Never',
    drink: 'No'
  },
  {
    name: 'Tara',
    email: 'tara@aura.app',
    phone: '+919810245680',
    dob: new Date('1999-06-25'),
    gender: 'Woman',
    interestedIn: 'Men',
    location: 'Goa',
    bio: 'Ocean lover, certified scuba diver, and sunset photographer 🌊📸',
    photos: [
      'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=800'
    ],
    relationshipIntent: 'Casual & Open',
    interests: ['Photography', 'Travel', 'Fitness', 'Music'],
    zodiacSign: 'Cancer',
    moonSign: 'Scorpio',
    mulank: 7,
    bhagyank: 6,
    height: "5'5\"",
    profession: 'Photographer',
    smoke: 'Occasionally',
    drink: 'Yes'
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
    interests: ['Coffee', 'Fitness', 'Music', 'Photography'],
    zodiacSign: 'Aquarius',
    moonSign: 'Gemini',
    mulank: 9,
    bhagyank: 3,
    height: "6'1\"",
    profession: 'Coffee Roaster',
    smoke: 'Never',
    drink: 'Yes'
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
      'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=800'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Tech', 'Coffee', 'Reading', 'Astrology'],
    zodiacSign: 'Libra',
    moonSign: 'Aquarius',
    mulank: 7,
    bhagyank: 6,
    height: "5'11\"",
    profession: 'Software Engineer',
    smoke: 'Never',
    drink: 'Occasionally'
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
      'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=800'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Reading', 'Cooking', 'Travel'],
    zodiacSign: 'Capricorn',
    moonSign: 'Taurus',
    mulank: 6,
    bhagyank: 1,
    height: "5'4\"",
    profession: 'Architect',
    smoke: 'Never',
    drink: 'No'
  }
];

async function seedDB() {
  try {
    await mongoose.connect(MONGODB_URI);
    console.log('[Seed] Connected to MongoDB database successfully.');

    // Upsert users
    for (const uData of SEED_USERS) {
      let u = await User.findOne({
        $or: [{ phone: uData.phone }, { email: uData.email }]
      });
      if (!u) {
        u = await User.create(uData);
        console.log(`[Seed] Created user: ${u.name}`);
      } else {
        Object.assign(u, uData);
        await u.save();
        console.log(`[Seed] Updated user: ${u.name}`);
      }
    }

    console.log('[Seed] Database seeding completed successfully!');
    process.exit(0);
  } catch (err) {
    console.error('[Seed] Database seeding error:', err);
    process.exit(1);
  }
}

seedDB();
