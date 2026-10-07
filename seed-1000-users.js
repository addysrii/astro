require('dotenv').config({ path: __dirname + '/.env' });
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const path = require('path');

const User = require('./models/User');
const { getZodiacSign } = require('./utils/astrology');
const { getMulank, getBhagyank } = require('./utils/numerology');
const { calculateVedicBirthChart } = require('./services/vedicAstrology');

const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/astro';
const DEFAULT_PASSWORD = 'AuraTest@123';

// ── NAME DATASETS ──────────────────────────────────────────────────────────
const FEMALE_FIRST_NAMES = [
  'Aanya', 'Aarohi', 'Aditi', 'Ahana', 'Aishwarya', 'Akanksha', 'Ananya', 'Anika', 'Anushka', 'Avani',
  'Bhavna', 'Charu', 'Devika', 'Diya', 'Divya', 'Drishti', 'Esha', 'Gauri', 'Gayatri', 'Ishani',
  'Ishita', 'Jhanvi', 'Juhi', 'Kalyani', 'Kashish', 'Kavya', 'Khushi', 'Kriti', 'Lavanya', 'Mahika',
  'Meera', 'Mihika', 'Mira', 'Muskan', 'Navya', 'Neha', 'Niharika', 'Nikita', 'Nisha', 'Palak',
  'Parineeti', 'Pooja', 'Prachi', 'Priya', 'Radhika', 'Rhea', 'Riddhi', 'Riya', 'Roshni', 'Sakshi',
  'Samaira', 'Sanjana', 'Sara', 'Shaurya', 'Shreya', 'Siya', 'Sneha', 'Sonam', 'Suhani', 'Tanvi',
  'Tara', 'Tanya', 'Trisha', 'Urvi', 'Vaishnavi', 'Vanshika', 'Vidhi', 'Zara', 'Zoya', 'Alia',
  'Avantika', 'Bani', 'Chhavi', 'Damini', 'Garima', 'Harshita', 'Ipshita', 'Jasmin', 'Kanika', 'Kareena',
  'Komal', 'Mallika', 'Manvi', 'Nandini', 'Pallavi', 'Payal', 'Prerna', 'Raashi', 'Ritika', 'Rupali',
  'Saanvi', 'Saloni', 'Sanya', 'Shambhavi', 'Simran', 'Srishti', 'Swati', 'Tanisha', 'Tripti', 'Yukti'
];

const MALE_FIRST_NAMES = [
  'Aarav', 'Abhimanyu', 'Aditya', 'Advait', 'Agastya', 'Akash', 'Akshay', 'Aman', 'Anand', 'Aniket',
  'Ansh', 'Arjun', 'Armaan', 'Aryan', 'Ayush', 'Chaitanya', 'Daksh', 'Dev', 'Dhruv', 'Divyansh',
  'Farhan', 'Gaurav', 'Harsh', 'Hrithik', 'Ishan', 'Jai', 'Kabir', 'Karan', 'Kartik', 'Kavish',
  'Keshav', 'Kunal', 'Madhav', 'Manan', 'Mayank', 'Mihir', 'Nakul', 'Naman', 'Naveen', 'Nikhil',
  'Pranav', 'Prateek', 'Raghav', 'Rahul', 'Ranveer', 'Rayaan', 'Rishi', 'Rohan', 'Rohit', 'Sahil',
  'Samarth', 'Sameer', 'Samir', 'Sarthak', 'Shaan', 'Shivam', 'Shlok', 'Siddharth', 'Surya', 'Tanmay',
  'Tejas', 'Utkarsh', 'Vaibhav', 'Varun', 'Vedant', 'Vihaan', 'Vikram', 'Viraat', 'Vivaan', 'Yash',
  'Yuvraj', 'Zaid', 'Aayush', 'Abhiram', 'Akhil', 'Anmol', 'Arnav', 'Atharv', 'Bhavya', 'Chirag',
  'Devansh', 'Hitesh', 'Ishaan', 'Jatin', 'Kushal', 'Lakshya', 'Manav', 'Mayur', 'Nirvaan', 'Parth'
];

const LAST_NAMES = [
  'Sharma', 'Verma', 'Gupta', 'Malhotra', 'Kapoor', 'Mehta', 'Chopra', 'Bhatia', 'Saxena', 'Srivastava',
  'Khanna', 'Mishra', 'Pandey', 'Trivedi', 'Joshi', 'Dubey', 'Tiwari', 'Shukla', 'Agrawal', 'Bansal',
  'Garg', 'Goel', 'Jain', 'Singhal', 'Kashyap', 'Chauhan', 'Rajput', 'Rathore', 'Singh', 'Rawat',
  'Bhardwaj', 'Nath', 'Sen', 'Das', 'Roy', 'Banerjee', 'Chatterjee', 'Mukherjee', 'Dutta', 'Bose',
  'Patel', 'Shah', 'Deshmukh', 'Kulkarni', 'Reddy', 'Nair', 'Menon', 'Iyer', 'Pillai', 'Rao'
];

// ── LOCALITIES & COORDINATES ──────────────────────────────────────────────
const DELHI_LOCALITIES = [
  { name: 'Hauz Khas, New Delhi', lat: 28.5494, lng: 77.2001 },
  { name: 'Greater Kailash, New Delhi', lat: 28.5398, lng: 77.2343 },
  { name: 'Connaught Place, New Delhi', lat: 28.6315, lng: 77.2167 },
  { name: 'Vasant Kunj, New Delhi', lat: 28.5244, lng: 77.1565 },
  { name: 'Defence Colony, New Delhi', lat: 28.5724, lng: 77.2322 },
  { name: 'Saket, New Delhi', lat: 28.5246, lng: 77.2066 },
  { name: 'Dwarka, New Delhi', lat: 28.5921, lng: 77.0460 },
  { name: 'Lajpat Nagar, New Delhi', lat: 28.5677, lng: 77.2433 },
  { name: 'Cyber City, Gurgaon', lat: 28.4952, lng: 77.0890 },
  { name: 'Golf Course Road, Gurgaon', lat: 28.4682, lng: 77.1003 },
  { name: 'Sector 18, Noida', lat: 28.5708, lng: 77.3260 },
  { name: 'Chanakyapuri, New Delhi', lat: 28.5983, lng: 77.1970 },
  { name: 'Green Park, New Delhi', lat: 28.5589, lng: 77.2028 },
  { name: 'Khan Market, New Delhi', lat: 28.6003, lng: 77.2270 },
  { name: 'Karol Bagh, New Delhi', lat: 28.6514, lng: 77.1907 },
  { name: 'Civil Lines, North Delhi', lat: 28.6814, lng: 77.2227 },
  { name: 'Rohini, North West Delhi', lat: 28.7159, lng: 77.1100 },
  { name: 'Noida Expressway, Noida', lat: 28.5100, lng: 77.3750 }
];

const KANPUR_LOCALITIES = [
  { name: 'Civil Lines, Kanpur', lat: 26.4727, lng: 80.3475 },
  { name: 'Swaroop Nagar, Kanpur', lat: 26.4800, lng: 80.3200 },
  { name: 'Kakadeo, Kanpur', lat: 26.4780, lng: 80.2980 },
  { name: 'Kidwai Nagar, Kanpur', lat: 26.4350, lng: 80.3340 },
  { name: 'Kalyanpur, Kanpur', lat: 26.4950, lng: 80.2570 },
  { name: 'IIT Kanpur Campus, Kanpur', lat: 26.5123, lng: 80.2329 },
  { name: 'Mall Road, Kanpur', lat: 26.4670, lng: 80.3540 },
  { name: 'Arya Nagar, Kanpur', lat: 26.4850, lng: 80.3250 },
  { name: 'Tilak Nagar, Kanpur', lat: 26.4790, lng: 80.3120 }
];

// ── PHOTO CURATED LIBRARIES ────────────────────────────────────────────────
const FEMALE_PHOTOS = [
  'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1524504388940-b1c1722653e1?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1529626455594-4ff0802cfb7e?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1508214751196-bcfd4ca60f91?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1531746020798-e6953c6e8e04?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1517677208171-0bc6725a3e60?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1526510747491-58f928ec870f?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1548142813-c348350df52b?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1573497019940-1c28c88b4f3e?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1580489944761-15a19d654956?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1567532939604-b6b5b0db2604?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1570295999919-56ceb5ecca61?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1607746882042-944635dfe10e?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1601288496920-b6154fe3626a?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1614204424926-196a80bf0be8?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1617922054703-88b9393683e0?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1594744803329-e58b31de8bf5?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1562572159-4dc8a7b56d66?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1589571894960-20bbe2828d0a?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1597223557154-721c1cecc4b0?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1524504388940-b1c1722653e1?w=800&auto=format&fit=crop&q=80'
];

const MALE_PHOTOS = [
  'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1492562080023-ab3db95bfbce?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1519085360753-af0119f7cbe7?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1501196354995-cbb51c65aaea?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1522075469751-3a6694fb2f61?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1480429370139-e0132c086e2a?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1539571696357-5a69c17a67c6?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1521119989659-a83eee488004?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1519085360753-af0119f7cbe7?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1492562080023-ab3db95bfbce?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1539571696357-5a69c17a67c6?w=800&auto=format&fit=crop&q=80'
];

// ── CAREER & EDUCATION DATASETS ───────────────────────────────────────────
const PROFESSIONS = [
  'Product Manager', 'Senior Software Engineer', 'Fintech Architect', 'UI/UX Designer',
  'Management Consultant', 'Brand Strategy Lead', 'Architect & Urban Planner', 'Commercial Pilot',
  'Corporate Lawyer', 'Venture Capital Associate', 'Creative Director', 'Fashion Stylist',
  'Specialty Coffee Roaster', 'Neuropsychologist', 'Data Scientist', 'Filmmaker & Editor',
  'Investment Banker', 'Interior Architect', 'Digital Growth Strategist', 'Research Scholar'
];

const DELHI_COLLEGES = [
  'St. Stephen’s College, DU', 'Shri Ram College of Commerce (SRCC)', 'Hindu College, Delhi',
  'IIT Delhi', 'NIFT New Delhi', 'Lady Shri Ram College (LSR)', 'Ashoka University',
  'FMS Delhi', 'Delhi Technological University (DTU)', 'Faculty of Law, DU'
];

const KANPUR_COLLEGES = [
  'IIT Kanpur', 'HBTU (HBTI) Kanpur', 'GSVM Medical College Kanpur', 'CSJM University Kanpur',
  'Christ Church College Kanpur', 'PSIT Kanpur', 'DBS College Kanpur'
];

const INTEREST_POOLS = [
  ['Specialty Coffee', 'Astrology', 'Modern Art', 'Indie Rock', 'Film Photography'],
  ['Pottery', 'Weekend Treks', 'Vinyl Records', 'Sufi Poetry', 'Rooftop Cafes'],
  ['Vedic Charts', 'Pilates', 'Contemporary Fiction', 'Culinary Experiments', 'House Plants'],
  ['Formula 1', 'Bouldering', 'Podcasts', 'Acoustic Guitar', 'Late Night Drives'],
  ['Tennis', 'Philosophy', 'Art Exhibitions', 'Live Gigs', 'Vintage Fashion'],
  ['Mindfulness', 'Filter Coffee', 'Stand-up Comedy', 'Travel Blogging', 'Street Food']
];

const PROMPT_SETS = [
  [
    { q: 'The hallmark of a great connection is...', a: 'Comfortable silence over morning coffee, followed by an impromptu deep-dive into our astrological synastry.' },
    { q: 'My sign explains why...', a: 'I overthink aesthetic details, love curated playlists for hyper-specific moods, and collect vintage books.' },
    { q: 'Together, we could...', a: 'Hunt down the best hidden gem cafes in Old Delhi and plan an unhurried mountain getaway.' }
  ],
  [
    { q: 'A quick way to win my heart is...', a: 'Bring me a hot flat white and explain the backstory behind your favorite piece of art or music.' },
    { q: 'Green flags I look for...', a: 'Emotional self-awareness, active listening, and someone who actually laughs at their own silliness.' },
    { q: 'We’ll get along if...', a: 'You believe a lazy Sunday breakfast is incomplete without jazz and great conversation.' }
  ],
  [
    { q: 'Dating me is like...', a: 'Having a built-in DJ, an enthusiastic museum tour guide, and someone who always remembers what makes you smile.' },
    { q: 'My simple pleasures in life...', a: 'Post-monsoon Delhi air, crisp autumn evenings at Sunder Nursery, and finding old vinyl records.' },
    { q: 'Two truths and a lie...', a: 'I have read my entire birth chart in Sanskrit, I can bake authentic sourdough, and I have never lost an argument about coffee.' }
  ]
];

const BIOS = [
  'Design strategist & weekend pottery enthusiast. Deeply passionate about synastry, architecture, and finding the quietest corners in bustling cafes. 🌿☕',
  'Building tech products by day, exploring indie live music and stargazing by night. Looking for genuine banter, witty sarcasm, and high cosmic resonance. ✨🎸',
  'Corporate lawyer with a weakness for street food, old bookstores, and vintage horology. Let us see if our nakshatras align. 🏛️📖',
  'Architect & urban sketcher. Constantly inspired by old city alleys, jazz playlists, and thoughtful long walks. 🎨🏛️',
  'VC analyst & amateur baker. Passionate about philosophy, morning runs, and deep conversations over cortados. 🏃‍♂️☕',
  'Creative director, cat parent, and loyal vinyl collector. Seeking someone with whom quiet moments feel effortless and exciting at once. 🎶🐾'
];

function getRandomItem(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function getRandomDate(startYear = 1994, endYear = 2003) {
  const year = Math.floor(Math.random() * (endYear - startYear + 1)) + startYear;
  const month = Math.floor(Math.random() * 12);
  const day = Math.floor(Math.random() * 28) + 1;
  return new Date(Date.UTC(year, month, day, 12, 0, 0));
}

function getRandomBirthTime() {
  const hour = Math.floor(Math.random() * 12) + 1;
  const min = Math.floor(Math.random() * 60).toString().padStart(2, '0');
  const period = Math.random() > 0.5 ? 'AM' : 'PM';
  return `${hour}:${min} ${period}`;
}

// ── MAIN SEED FUNCTION ────────────────────────────────────────────────────
async function runSeeder() {
  console.log('✦ Connecting to MongoDB...');
  await mongoose.connect(MONGO_URI);
  console.log('✓ Connected successfully.');

  const salt = await bcrypt.genSalt(10);
  const hashedPassword = await bcrypt.hash(DEFAULT_PASSWORD, salt);

  const TOTAL_USERS = 1000;
  const TOTAL_KANPUR = 100;
  const TOTAL_DELHI = 900;

  // Split: 700 Females, 300 Males
  // Of Kanpur (100): 70 Females, 30 Males
  // Of Delhi (900): 630 Females, 270 Males
  const kanpurFemales = 70;
  const kanpurMales = 30;
  const delhiFemales = 630;
  const delhiMales = 270;

  console.log(`✦ Preparing to generate ${TOTAL_USERS} users:`);
  console.log(`  - 700 Females (630 Delhi, 70 Kanpur)`);
  console.log(`  - 300 Males (270 Delhi, 30 Kanpur)`);
  console.log(`  - Standard Password: ${DEFAULT_PASSWORD}`);

  const userBatch = [];
  const sampleAccounts = [];
  let userCounter = 1;

  // Helper generator
  async function generateUser(gender, isKanpur) {
    const isFemale = gender === 'Woman';
    const firstName = isFemale ? getRandomItem(FEMALE_FIRST_NAMES) : getRandomItem(MALE_FIRST_NAMES);
    const lastName = getRandomItem(LAST_NAMES);
    const fullName = `${firstName} ${lastName}`;

    const cityLoc = isKanpur ? getRandomItem(KANPUR_LOCALITIES) : getRandomItem(DELHI_LOCALITIES);
    // Add tiny realistic GPS jitter (~200m - 800m)
    const latOffset = (Math.random() - 0.5) * 0.015;
    const lngOffset = (Math.random() - 0.5) * 0.015;
    const latitude = Number((cityLoc.lat + latOffset).toFixed(6));
    const longitude = Number((cityLoc.lng + lngOffset).toFixed(6));

    const dob = getRandomDate(1994, 2003);
    const birthTime = getRandomBirthTime();
    const birthCity = isKanpur ? 'Kanpur, India' : 'Delhi, India';
    const zodiacSign = getZodiacSign(dob.toISOString());
    const mulank = getMulank(dob.toISOString());
    const bhagyank = getBhagyank(dob.toISOString());

    // Compute genuine Vedic chart details
    let vedic = null;
    let moonSign = 'Taurus';
    let nakshatra = 'Rohini';
    try {
      vedic = await calculateVedicBirthChart({
        dob: dob.toISOString().substring(0, 10),
        birthTime,
        birthCity
      });
      if (vedic && vedic.chandraRashi) {
        moonSign = vedic.chandraRashi.split(' ')[0] || 'Taurus';
      }
      if (vedic && vedic.nakshatra) {
        nakshatra = vedic.nakshatra;
      }
    } catch (e) {
      // Fallback
    }

    // Select 3 random distinct photos
    const photoPool = isFemale ? FEMALE_PHOTOS : MALE_PHOTOS;
    const shuffledPhotos = [...photoPool].sort(() => 0.5 - Math.random());
    const userPhotos = shuffledPhotos.slice(0, 3);

    const prompts = getRandomItem(PROMPT_SETS).map(p => ({
      question: p.q,
      answer: p.a,
      q: p.q,
      a: p.a
    }));

    const college = isKanpur ? getRandomItem(KANPUR_COLLEGES) : getRandomItem(DELHI_COLLEGES);
    const cleanPrefix = fullName.toLowerCase().replace(/[^a-z]/g, '');
    const uniqueNum = String(userCounter).padStart(4, '0');
    const email = `${cleanPrefix}.${uniqueNum}@aura.test`;
    const phone = `+91981${uniqueNum.padStart(7, '0')}`;

    const isVerified = Math.random() < 0.40; // 40% verified
    const isPremium = Math.random() < 0.25; // 25% premium / elite tier
    const assignedTier = isPremium ? getRandomItem(['Premium', 'Elite', 'Platinum']) : 'Free';

    const newUser = {
      name: fullName,
      email,
      phone,
      password: hashedPassword,
      dob,
      gender,
      interestedIn: isFemale ? 'Men' : 'Women',
      location: cityLoc.name,
      birthCity,
      birthTime,
      latitude,
      longitude,
      bio: getRandomItem(BIOS),
      photos: userPhotos,
      relationshipIntent: getRandomItem(['Long-term relationship', 'Life partner', 'Long-term, open to short', 'Dating with intention']),
      relationshipGoals: 'Meaningful cosmic connection',
      communicationStyle: getRandomItem(['Frequent texting', 'Thoughtful phone calls', 'Deep in-person chats']),
      interests: getRandomItem(INTEREST_POOLS),
      prompts,
      zodiacSign,
      moonSign,
      nakshatra,
      mulank,
      bhagyank,
      vedicChart: vedic || {},
      height: isFemale ? `${Math.floor(Math.random() * 5) + 5}'${Math.floor(Math.random() * 8) + 1}"` : `5'${Math.floor(Math.random() * 6) + 8}"`,
      education: college,
      profession: getRandomItem(PROFESSIONS),
      religion: getRandomItem(['Hindu', 'Spiritual', 'Agnostic', 'Sikh', 'Jain']),
      smoke: getRandomItem(['Never', 'Socially', 'Never']),
      drink: getRandomItem(['Socially', 'Occasionally', 'Never']),
      workout: getRandomItem(['Active', 'Every day', 'Often', 'Sometimes']),
      onboardingCompleted: true,
      emailVerified: true,
      isVerified,
      faceVerified: isVerified,
      verificationStatus: isVerified ? 'VERIFIED' : 'UNVERIFIED',
      tier: assignedTier,
      isPremium: assignedTier !== 'Free',
      planSelected: assignedTier !== 'Free' ? `Aura ${assignedTier}` : 'Free'
    };

    userCounter++;
    return newUser;
  }

  // 1. Generate 630 Delhi Females
  console.log('✦ Generating 630 Delhi Females...');
  for (let i = 0; i < delhiFemales; i++) {
    userBatch.push(await generateUser('Woman', false));
    if (i % 150 === 0) process.stdout.write('.');
  }
  console.log('\n✓ Delhi Females generated.');

  // 2. Generate 70 Kanpur Females
  console.log('✦ Generating 70 Kanpur Females...');
  for (let i = 0; i < kanpurFemales; i++) {
    userBatch.push(await generateUser('Woman', true));
  }
  console.log('✓ Kanpur Females generated.');

  // 3. Generate 270 Delhi Males
  console.log('✦ Generating 270 Delhi Males...');
  for (let i = 0; i < delhiMales; i++) {
    userBatch.push(await generateUser('Man', false));
    if (i % 70 === 0) process.stdout.write('.');
  }
  console.log('\n✓ Delhi Males generated.');

  // 4. Generate 30 Kanpur Males
  console.log('✦ Generating 30 Kanpur Males...');
  for (let i = 0; i < kanpurMales; i++) {
    userBatch.push(await generateUser('Man', true));
  }
  console.log('✓ Kanpur Males generated.');

  // Pick 50 accounts for credentials export
  // Mix: 25 Delhi Females, 10 Kanpur Females, 10 Delhi Males, 5 Kanpur Males
  const femaleDelhiAccs = userBatch.filter(u => u.gender === 'Woman' && !u.location.includes('Kanpur')).slice(0, 25);
  const femaleKanpurAccs = userBatch.filter(u => u.gender === 'Woman' && u.location.includes('Kanpur')).slice(0, 10);
  const maleDelhiAccs = userBatch.filter(u => u.gender === 'Man' && !u.location.includes('Kanpur')).slice(0, 10);
  const maleKanpurAccs = userBatch.filter(u => u.gender === 'Man' && u.location.includes('Kanpur')).slice(0, 5);

  const selected50 = [...femaleDelhiAccs, ...femaleKanpurAccs, ...maleDelhiAccs, ...maleKanpurAccs];
  selected50.forEach(u => {
    sampleAccounts.push({
      name: u.name,
      gender: u.gender,
      location: u.location,
      email: u.email,
      password: DEFAULT_PASSWORD,
      zodiacSign: u.zodiacSign,
      profession: u.profession,
      tier: u.tier
    });
  });

  // Bulk Insert into MongoDB
  console.log(`✦ Inserting ${userBatch.length} users into MongoDB database...`);
  const chunkSize = 200;
  for (let i = 0; i < userBatch.length; i += chunkSize) {
    const chunk = userBatch.slice(i, i + chunkSize);
    await User.insertMany(chunk, { ordered: false });
    console.log(`  ✓ Inserted chunk ${i + 1} to ${Math.min(i + chunkSize, userBatch.length)}`);
  }

  // Save the 50 credentials to a JSON file and a markdown file
  const exportPath = path.join(__dirname, 'test_accounts_50.json');
  fs.writeFileSync(exportPath, JSON.stringify(sampleAccounts, null, 2));

  const mdExportPath = path.join(__dirname, 'test_accounts_50.md');
  let mdContent = `# 50 Sample Login Accounts (Delhi & Kanpur)\n\n`;
  mdContent += `**Universal Password for all accounts**: \`${DEFAULT_PASSWORD}\`\n\n`;
  mdContent += `| # | Name | Gender | City / Locality | Email / Username | Password | Zodiac | Tier |\n`;
  mdContent += `|---|------|--------|-----------------|------------------|----------|--------|------|\n`;
  sampleAccounts.forEach((acc, idx) => {
    mdContent += `| ${idx + 1} | ${acc.name} | ${acc.gender} | ${acc.location} | \`${acc.email}\` | \`${acc.password}\` | ${acc.zodiacSign} | ${acc.tier} |\n`;
  });
  fs.writeFileSync(mdExportPath, mdContent);

  console.log(`\n======================================================`);
  console.log(`🎉 SUCCESS! 1000 USERS SEEDED SUCCESSFULLY!`);
  console.log(`  - Total Users Seeded: ${userBatch.length}`);
  console.log(`  - Females: ${userBatch.filter(u => u.gender === 'Woman').length}`);
  console.log(`  - Males: ${userBatch.filter(u => u.gender === 'Man').length}`);
  console.log(`  - Kanpur: ${userBatch.filter(u => u.location.includes('Kanpur')).length}`);
  console.log(`  - Delhi NCR: ${userBatch.filter(u => !u.location.includes('Kanpur')).length}`);
  console.log(`  - 50 Credentials saved to: ${exportPath}`);
  console.log(`======================================================\n`);

  await mongoose.disconnect();
}

runSeeder().catch(err => {
  console.error('Seeding error:', err);
  process.exit(1);
});
