const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const mongoose = require('mongoose');
const User = require('../models/User');
const Match = require('../models/Match');
const Message = require('../models/Message');

const { getZodiacSign } = require('./astrology');
const { getMulank, getBhagyank } = require('./numerology');

const mockUsers = [
  {
    name: 'Priya Sharma',
    dob: new Date('2001-07-15'), // Cancer Moon/Rashi
    gender: 'Female',
    interestedIn: 'Male',
    location: 'Delhi',
    latitude: 28.6139,
    longitude: 77.2090,
    bio: 'Celestial dreamer. Lover of poetry, stargazing, and late-night filter coffee. Let’s align our stars.',
    relationshipIntent: 'Long-term',
    communicationStyle: 'Deep conversations',
    interests: ['Reading', 'Stargazing', 'Coffee', 'Music'],
    photos: ['https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=500'],
    zodiacSign: 'Cancer',
    mulank: 6,
    bhagyank: 7
  },
  {
    name: 'Neha Goel',
    dob: new Date('1999-08-10'), // Leo Moon/Rashi
    gender: 'Female',
    interestedIn: 'Male',
    location: 'Mumbai',
    latitude: 19.0760,
    longitude: 72.8777,
    bio: 'Art director, design enthusiast, and amateur astronomer. Always searching for beauty in design and stars.',
    relationshipIntent: 'Long-term',
    communicationStyle: 'Direct and honest',
    interests: ['Design', 'Art', 'Astrophotography', 'Travel'],
    photos: ['https://images.unsplash.com/photo-1524504388940-b1c1722653e1?w=500'],
    zodiacSign: 'Leo',
    mulank: 1,
    bhagyank: 1
  },
  {
    name: 'Rohan Mehta',
    dob: new Date('1998-04-11'), // Aries Moon/Rashi
    gender: 'Male',
    interestedIn: 'Female',
    location: 'Delhi',
    latitude: 28.6304,
    longitude: 77.2177,
    bio: 'Product builder. Guided by logic, inspired by the cosmos. Looking for someone to explore the mysteries of life with.',
    relationshipIntent: 'Casual',
    communicationStyle: 'Playful banter',
    interests: ['Tech', 'Hiking', 'Cooking', 'Astrology'],
    photos: ['https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=500'],
    zodiacSign: 'Aries',
    mulank: 2,
    bhagyank: 3
  },
  {
    name: 'Kabir Verma',
    dob: new Date('2000-10-15'), // Libra Moon/Rashi
    gender: 'Male',
    interestedIn: 'Female',
    location: 'Delhi',
    latitude: 28.5800,
    longitude: 77.2300,
    bio: 'Violinist and software developer. Seeking harmony in code, chords, and compatibility.',
    relationshipIntent: 'Long-term',
    communicationStyle: 'Deep conversations',
    interests: ['Music', 'Coding', 'Philosophy', 'Photography'],
    photos: ['https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=500'],
    zodiacSign: 'Libra',
    mulank: 6,
    bhagyank: 8
  }
];

const seedDatabase = async () => {
  const uri = process.env.MONGO_URI;
  if (!uri) {
    console.error('MONGO_URI not set in environment');
    process.exit(1);
  }
  try {
    console.log(`Connecting to MongoDB...`);
    await mongoose.connect(uri);
    console.log('Connected successfully.');

    console.log('Deleting existing data...');
    await User.deleteMany({});
    await Match.deleteMany({});
    await Message.deleteMany({});

    console.log('Inserting mock profiles...');
    // Add computed astro values to mock users
    const usersWithAstro = mockUsers.map(u => {
      const dobStr = u.dob.toISOString().split('T')[0];
      return {
        ...u,
        zodiacSign: getZodiacSign(dobStr),
        mulank: getMulank(dobStr),
        bhagyank: getBhagyank(dobStr)
      };
    });

    const createdUsers = await User.insertMany(usersWithAstro);
    console.log(`Successfully seeded ${createdUsers.length} mock profiles.`);
    process.exit(0);
  } catch (err) {
    console.error('Seeding error:', err.message);
    process.exit(1);
  }
};

seedDatabase();
