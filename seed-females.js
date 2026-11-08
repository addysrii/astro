require('dotenv').config();
const mongoose = require('mongoose');
const User = require('./models/User');

const MONGO_URI = process.env.MONGO_URI || process.env.MONGODB_URI || 'mongodb://localhost:27017/astro';

const FEMALE_SEED_USERS = [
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
    ascendantSign: 'Sagittarius',
    nakshatra: 'Krittika',
    mulank: 6,
    bhagyank: 9,
    height: "5'6\"",
    education: 'Lady Shri Ram College',
    profession: 'Brand Strategist & Stylist',
    workplace: 'CyberHub Gurugram',
    religion: 'Spiritual',
    smoke: 'Socially',
    drink: 'Cocktails & Wine',
    diet: 'Non-vegetarian',
    workout: 'Pilates & Yoga',
    isVerified: true,
    faceVerified: true,
    onboardingCompleted: true,
    prompts: [
      {
        q: 'The hallmark of a good relationship is...',
        a: 'Finding someone who truly matches your energy, sharing comfortable silences, and connecting with intention.',
        question: 'The hallmark of a good relationship is...',
        answer: 'Finding someone who truly matches your energy, sharing comfortable silences, and connecting with intention.'
      },
      {
        q: 'My sign explains...',
        a: 'Why I curate vinyl playlists for every mood and love deep conversations about our celestial charts over drinks.',
        question: 'My sign explains...',
        answer: 'Why I curate vinyl playlists for every mood and love deep conversations about our celestial charts over drinks.'
      },
      {
        q: 'Together, we could...',
        a: 'Hunt down hidden speakeasy bars in Gurugram, curate a vinyl collection, and see where the chemistry takes us.',
        question: 'Together, we could...',
        answer: 'Hunt down hidden speakeasy bars in Gurugram, curate a vinyl collection, and see where the chemistry takes us.'
      }
    ]
  },
  {
    name: 'Ananya Sharma',
    email: 'ananya.sharma@aura.app',
    phone: '+919820111221',
    dob: new Date('1999-03-14'),
    gender: 'Woman',
    interestedIn: 'Men',
    location: 'Mumbai, Maharashtra',
    birthCity: 'Mumbai, India',
    birthTime: '08:45 AM',
    bio: 'Art director & vinyl enthusiast. Passionate about indie music, pottery weekends, and late night discussions on synastry charts. 🌌🎨',
    photos: [
      'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=800&auto=format&fit=crop&q=80',
      'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=800&auto=format&fit=crop&q=80',
      'https://images.unsplash.com/photo-1524504388940-b1c1722653e1?w=800&auto=format&fit=crop&q=80',
      'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=800&auto=format&fit=crop&q=80'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Art', 'Music', 'Astrology', 'Coffee', 'Photography'],
    zodiacSign: 'Pisces',
    moonSign: 'Cancer',
    ascendantSign: 'Taurus',
    nakshatra: 'Revati',
    mulank: 5,
    bhagyank: 8,
    height: "5'5\"",
    education: "St. Xavier's College, Mumbai",
    profession: 'Senior Art Director',
    workplace: 'Ogilvy Studio',
    religion: 'Spiritual',
    smoke: 'Never',
    drink: 'Occasionally',
    diet: 'Vegetarian',
    isVerified: true,
    faceVerified: true,
    onboardingCompleted: true,
    prompts: [
      {
        q: 'The hallmark of a good relationship is...',
        a: 'Being able to share a comfortable silence over filter coffee and still feel connected.',
        question: 'The hallmark of a good relationship is...',
        answer: 'Being able to share a comfortable silence over filter coffee and still feel connected.'
      },
      {
        q: 'My sign explains...',
        a: 'Why I listen to playlists made for specific moods and over-analyze synastry charts.',
        question: 'My sign explains...',
        answer: 'Why I listen to playlists made for specific moods and over-analyze synastry charts.'
      },
      {
        q: 'Together, we could...',
        a: 'Hunt down the coziest book cafes in Bandra and plan impromptu trips to Himachal.',
        question: 'Together, we could...',
        answer: 'Hunt down the coziest book cafes in Bandra and plan impromptu trips to Himachal.'
      }
    ]
  },
  {
    name: 'Diya Kapoor',
    email: 'diya.kapoor@aura.app',
    phone: '+919820111222',
    dob: new Date('2000-07-22'),
    gender: 'Woman',
    interestedIn: 'Men',
    location: 'Bangalore, Karnataka',
    birthCity: 'Bengaluru, India',
    birthTime: '11:15 AM',
    bio: 'Product Designer at a fintech startup. Weekend trail runner, specialty coffee explorer, and plant mom to 14 succulents. 🌿☕',
    photos: [
      'https://images.unsplash.com/photo-1529626455594-4ff0802cfb7e?w=800&auto=format&fit=crop&q=80',
      'https://images.unsplash.com/photo-1488426862026-3ee34a7d66df?w=800&auto=format&fit=crop&q=80',
      'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=800&auto=format&fit=crop&q=80'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Tech', 'Design', 'Running', 'Coffee', 'Nature'],
    zodiacSign: 'Cancer',
    moonSign: 'Scorpio',
    ascendantSign: 'Virgo',
    nakshatra: 'Ashlesha',
    mulank: 4,
    bhagyank: 3,
    height: "5'6\"",
    education: 'NIFT Bengaluru',
    profession: 'Lead Product Designer',
    workplace: 'Razorpay Design',
    religion: 'Spiritual',
    smoke: 'Never',
    drink: 'Occasionally',
    diet: 'Flexitarian',
    isVerified: true,
    faceVerified: true,
    onboardingCompleted: true,
    prompts: [
      {
        q: 'A boundary of mine is...',
        a: 'Good coffee in the morning before tackling anything serious!',
        question: 'A boundary of mine is...',
        answer: 'Good coffee in the morning before tackling anything serious!'
      },
      {
        q: 'The secret to getting along with me is...',
        a: 'Send me Spotify song recommendations and memes with zero context.',
        question: 'The secret to getting along with me is...',
        answer: 'Send me Spotify song recommendations and memes with zero context.'
      }
    ]
  },
  {
    name: 'Suhani Mehta',
    email: 'suhani.mehta@aura.app',
    phone: '+919820111223',
    dob: new Date('1998-11-05'),
    gender: 'Woman',
    interestedIn: 'Men',
    location: 'Delhi, NCR',
    birthCity: 'New Delhi, India',
    birthTime: '06:30 PM',
    bio: 'Architect & urban heritage researcher. Love rooftop jazz, Old Delhi food walks, and stargazing from mountain peaks. 🏛️🎷',
    photos: [
      'https://images.unsplash.com/photo-1508214751196-bcfd4ca60f91?w=800&auto=format&fit=crop&q=80',
      'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=800&auto=format&fit=crop&q=80',
      'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=800&auto=format&fit=crop&q=80'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Architecture', 'Jazz', 'Travel', 'Astrology', 'History'],
    zodiacSign: 'Scorpio',
    moonSign: 'Taurus',
    ascendantSign: 'Capricorn',
    nakshatra: 'Anuradha',
    mulank: 5,
    bhagyank: 7,
    height: "5'7\"",
    education: 'School of Planning and Architecture, Delhi',
    profession: 'Conservation Architect',
    workplace: 'Studio Vistara',
    religion: 'Hindu',
    smoke: 'Never',
    drink: 'Occasionally',
    diet: 'Vegetarian',
    isVerified: true,
    faceVerified: true,
    onboardingCompleted: true,
    prompts: [
      {
        q: 'I get along best with people who...',
        a: 'Appreciate vintage architecture, deep conversations and spontaneous road trips.',
        question: 'I get along best with people who...',
        answer: 'Appreciate vintage architecture, deep conversations and spontaneous road trips.'
      },
      {
        q: 'Two truths and a lie...',
        a: 'I have designed a museum wing, I can read birth charts in 2 minutes, I dislike momos.',
        question: 'Two truths and a lie...',
        answer: 'I have designed a museum wing, I can read birth charts in 2 minutes, I dislike momos.'
      }
    ]
  },
  {
    name: 'Kavya Nair',
    email: 'kavya.nair@aura.app',
    phone: '+919820111224',
    dob: new Date('2001-05-18'),
    gender: 'Woman',
    interestedIn: 'Men',
    location: 'Goa',
    birthCity: 'Kochi, India',
    birthTime: '02:40 PM',
    bio: 'Scuba divemaster & underwater photographer. Currently living between Goa beaches & Kerala backwaters 🌊🐠',
    photos: [
      'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=800&auto=format&fit=crop&q=80',
      'https://images.unsplash.com/photo-1524504388940-b1c1722653e1?w=800&auto=format&fit=crop&q=80',
      'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=800&auto=format&fit=crop&q=80'
    ],
    relationshipIntent: 'Casual & Open',
    interests: ['Scuba Diving', 'Photography', 'Travel', 'Surfing', 'Music'],
    zodiacSign: 'Taurus',
    moonSign: 'Pisces',
    ascendantSign: 'Leo',
    nakshatra: 'Rohini',
    mulank: 9,
    bhagyank: 6,
    height: "5'4\"",
    education: 'St. Teresa’s College, Ernakulam',
    profession: 'Marine Biologist & Diver',
    workplace: 'Ocean Quest India',
    religion: 'Spiritual',
    smoke: 'Occasionally',
    drink: 'Yes',
    diet: 'Non-Vegetarian',
    isVerified: true,
    faceVerified: true,
    onboardingCompleted: true,
    prompts: [
      {
        q: 'My greatest travel story is...',
        a: 'Night diving with bioluminescent plankton off the coast of Havelock.',
        question: 'My greatest travel story is...',
        answer: 'Night diving with bioluminescent plankton off the coast of Havelock.'
      },
      {
        q: 'I am looking for someone who...',
        a: 'Is always down for watching the sunset with a cold drink and acoustic guitars.',
        question: 'I am looking for someone who...',
        answer: 'Is always down for watching the sunset with a cold drink and acoustic guitars.'
      }
    ]
  },
  {
    name: 'Pooja Singhania',
    email: 'pooja.singh@aura.app',
    phone: '+919820111225',
    dob: new Date('1997-09-30'),
    gender: 'Woman',
    interestedIn: 'Men',
    location: 'Mumbai, Maharashtra',
    birthCity: 'Kolkata, India',
    birthTime: '07:20 AM',
    bio: 'Brand strategist & amateur chef. Obsessed with authentic street food and weekend sourdough experiments 🥐🍜',
    photos: [
      'https://images.unsplash.com/photo-1529626455594-4ff0802cfb7e?w=800&auto=format&fit=crop&q=80',
      'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=800&auto=format&fit=crop&q=80',
      'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=800&auto=format&fit=crop&q=80'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Cooking', 'Food', 'Reading', 'Films', 'Astrology'],
    zodiacSign: 'Libra',
    moonSign: 'Aquarius',
    ascendantSign: 'Libra',
    nakshatra: 'Chitra',
    mulank: 3,
    bhagyank: 2,
    height: "5'5\"",
    education: 'St. Xavier’s College, Kolkata',
    profession: 'Senior Brand Strategist',
    workplace: 'Schbang Media',
    religion: 'Hindu',
    smoke: 'Never',
    drink: 'Occasionally',
    diet: 'Vegetarian',
    isVerified: true,
    faceVerified: true,
    onboardingCompleted: true,
    prompts: [
      {
        q: 'My signature dish is...',
        a: 'Authentic Bengali kosha mangsho or slow-fermented focaccia bread.',
        question: 'My signature dish is...',
        answer: 'Authentic Bengali kosha mangsho or slow-fermented focaccia bread.'
      },
      {
        q: 'The hallmark of a good relationship is...',
        a: 'Cheering for each other’s wins and splitting dessert without fighting.',
        question: 'The hallmark of a good relationship is...',
        answer: 'Cheering for each other’s wins and splitting dessert without fighting.'
      }
    ]
  },
  {
    name: 'Mira Sen',
    email: 'mira.sen@aura.app',
    phone: '+919820111226',
    dob: new Date('1999-01-26'),
    gender: 'Woman',
    interestedIn: 'Men',
    location: 'Pune, Maharashtra',
    birthCity: 'Pune, India',
    birthTime: '10:05 PM',
    bio: 'Data scientist by day, classical pianist by night. Trying to optimize dating algorithms and find real human vibes 🎹📊',
    photos: [
      'https://images.unsplash.com/photo-1488426862026-3ee34a7d66df?w=800&auto=format&fit=crop&q=80',
      'https://images.unsplash.com/photo-1508214751196-bcfd4ca60f91?w=800&auto=format&fit=crop&q=80',
      'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=800&auto=format&fit=crop&q=80'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Piano', 'Data Science', 'Books', 'Cats', 'Yoga'],
    zodiacSign: 'Aquarius',
    moonSign: 'Gemini',
    ascendantSign: 'Aries',
    nakshatra: 'Dhanishta',
    mulank: 8,
    bhagyank: 1,
    height: "5'6\"",
    education: 'IIT Bombay (M.Tech)',
    profession: 'Senior AI Researcher',
    workplace: 'Google AI Lab',
    religion: 'Spiritual',
    smoke: 'Never',
    drink: 'Occasionally',
    diet: 'Vegetarian',
    isVerified: true,
    faceVerified: true,
    onboardingCompleted: true,
    prompts: [
      {
        q: 'A geeky passion of mine is...',
        a: 'Mapping planetary transits against historical stock market cycles.',
        question: 'A geeky passion of mine is...',
        answer: 'Mapping planetary transits against historical stock market cycles.'
      },
      {
        q: 'Dating me is like...',
        a: 'Getting custom piano playlists, endless book debates, and genuine emotional support.',
        question: 'Dating me is like...',
        answer: 'Getting custom piano playlists, endless book debates, and genuine emotional support.'
      }
    ]
  },
  {
    name: 'Isha Reddy',
    email: 'isha.reddy@aura.app',
    phone: '+919820111227',
    dob: new Date('2000-10-12'),
    gender: 'Woman',
    interestedIn: 'Men',
    location: 'Hyderabad, Telangana',
    birthCity: 'Hyderabad, India',
    birthTime: '04:15 PM',
    bio: 'Founder of a sustainable fashion label. Big fan of handloom weaves, Hyderabadi biryani, and weekend road trips 🧵👗',
    photos: [
      'https://images.unsplash.com/photo-1524504388940-b1c1722653e1?w=800&auto=format&fit=crop&q=80',
      'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=800&auto=format&fit=crop&q=80',
      'https://images.unsplash.com/photo-1529626455594-4ff0802cfb7e?w=800&auto=format&fit=crop&q=80'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Fashion', 'Entrepreneurship', 'Travel', 'Art', 'Coffee'],
    zodiacSign: 'Libra',
    moonSign: 'Sagittarius',
    ascendantSign: 'Leo',
    nakshatra: 'Swati',
    mulank: 3,
    bhagyank: 6,
    height: "5'8\"",
    education: 'ISB Hyderabad',
    profession: 'Creative Director & Founder',
    workplace: 'Kala Weaves',
    religion: 'Hindu',
    smoke: 'Never',
    drink: 'Occasionally',
    diet: 'Non-Vegetarian',
    isVerified: true,
    faceVerified: true,
    onboardingCompleted: true,
    prompts: [
      {
        q: 'The most spontaneous thing I have done...',
        a: 'Booked a solo one-way flight to Varanasi during Dev Deepawali.',
        question: 'The most spontaneous thing I have done...',
        answer: 'Booked a solo one-way flight to Varanasi during Dev Deepawali.'
      },
      {
        q: 'Together, we could...',
        a: 'Build something creative, explore hidden art alleys and discover the best food spots.',
        question: 'Together, we could...',
        answer: 'Build something creative, explore hidden art alleys and discover the best food spots.'
      }
    ]
  },
  {
    name: 'Rhea Chakraborty',
    email: 'rhea.c@aura.app',
    phone: '+919820111228',
    dob: new Date('1998-06-08'),
    gender: 'Woman',
    interestedIn: 'Men',
    location: 'Kolkata, West Bengal',
    birthCity: 'Kolkata, India',
    birthTime: '01:50 PM',
    bio: 'Documentary filmmaker & theatre actor. Tell me about the story behind your favorite song or scar 🎬🎭',
    photos: [
      'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=800&auto=format&fit=crop&q=80',
      'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=800&auto=format&fit=crop&q=80',
      'https://images.unsplash.com/photo-1508214751196-bcfd4ca60f91?w=800&auto=format&fit=crop&q=80'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Theatre', 'Cinema', 'Writing', 'History', 'Coffee'],
    zodiacSign: 'Gemini',
    moonSign: 'Scorpio',
    ascendantSign: 'Virgo',
    nakshatra: 'Mrigashira',
    mulank: 8,
    bhagyank: 5,
    height: "5'5\"",
    education: 'Jadavpur University, Kolkata',
    profession: 'Independent Filmmaker',
    workplace: 'Kolkata Film Collective',
    religion: 'Spiritual',
    smoke: 'Occasionally',
    drink: 'Occasionally',
    diet: 'Non-Vegetarian',
    isVerified: true,
    faceVerified: true,
    onboardingCompleted: true,
    prompts: [
      {
        q: 'My favourite childhood memory is...',
        a: 'Sitting on the terrace in North Kolkata watching monsoon rain sweep over the Hooghly.',
        question: 'My favourite childhood memory is...',
        answer: 'Sitting on the terrace in North Kolkata watching monsoon rain sweep over the Hooghly.'
      },
      {
        q: 'The secret to my heart is...',
        a: 'Late night conversations about human philosophy and vintage cinema.',
        question: 'The secret to my heart is...',
        answer: 'Late night conversations about human philosophy and vintage cinema.'
      }
    ]
  },
  {
    name: 'Tanvi Deshmukh',
    email: 'tanvi.d@aura.app',
    phone: '+919820111229',
    dob: new Date('1999-12-04'),
    gender: 'Woman',
    interestedIn: 'Men',
    location: 'Mumbai, Maharashtra',
    birthCity: 'Nagpur, India',
    birthTime: '09:10 AM',
    bio: 'Wildlife biologist & nature trail guide. Always eager to spot nocturnal birds & share sunset tea in the hills 🦉⛰️',
    photos: [
      'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=800&auto=format&fit=crop&q=80',
      'https://images.unsplash.com/photo-1529626455594-4ff0802cfb7e?w=800&auto=format&fit=crop&q=80',
      'https://images.unsplash.com/photo-1524504388940-b1c1722653e1?w=800&auto=format&fit=crop&q=80'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Wildlife', 'Hiking', 'Photography', 'Astrology', 'Reading'],
    zodiacSign: 'Sagittarius',
    moonSign: 'Aries',
    ascendantSign: 'Leo',
    nakshatra: 'Moola',
    mulank: 4,
    bhagyank: 9,
    height: "5'7\"",
    education: 'Wildlife Institute of India, Dehradun',
    profession: 'Wildlife Conservationist',
    workplace: 'WWF India',
    religion: 'Spiritual',
    smoke: 'Never',
    drink: 'No',
    diet: 'Vegetarian',
    isVerified: true,
    faceVerified: true,
    onboardingCompleted: true,
    prompts: [
      {
        q: 'A life goal of mine is...',
        a: 'Tracking snow leopards in Spiti Valley with a good companion and a warm thermos.',
        question: 'A life goal of mine is...',
        answer: 'Tracking snow leopards in Spiti Valley with a good companion and a warm thermos.'
      }
    ]
  },
  {
    name: 'Avani Mathur',
    email: 'avani.m@aura.app',
    phone: '+919820111230',
    dob: new Date('2001-08-29'),
    gender: 'Woman',
    interestedIn: 'Men',
    location: 'Jaipur, Rajasthan',
    birthCity: 'Jaipur, India',
    birthTime: '05:45 AM',
    bio: 'Jewelry designer carrying forward Rajasthani heritage filigree art. Passionate about astronomy, desert camping, and indie podcasts ✨💍',
    photos: [
      'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=800&auto=format&fit=crop&q=80',
      'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=800&auto=format&fit=crop&q=80',
      'https://images.unsplash.com/photo-1488426862026-3ee34a7d66df?w=800&auto=format&fit=crop&q=80'
    ],
    relationshipIntent: 'Long-term relationship',
    interests: ['Jewelry', 'Art', 'Travel', 'Astrology', 'Music'],
    zodiacSign: 'Virgo',
    moonSign: 'Capricorn',
    ascendantSign: 'Gemini',
    nakshatra: 'Uttara Phalguni',
    mulank: 2,
    bhagyank: 1,
    height: "5'4\"",
    education: 'National Institute of Design (NID)',
    profession: 'Jewelry Designer',
    workplace: 'Atelier Avani',
    religion: 'Hindu',
    smoke: 'Never',
    drink: 'Occasionally',
    diet: 'Vegetarian',
    isVerified: true,
    faceVerified: true,
    onboardingCompleted: true,
    prompts: [
      {
        q: 'Together, we could...',
        a: 'Go stargazing at Sambhar Lake and eat fresh kachoris at sunrise.',
        question: 'Together, we could...',
        answer: 'Go stargazing at Sambhar Lake and eat fresh kachoris at sunrise.'
      }
    ]
  }
];

async function seedFemales() {
  try {
    console.log('[Seed Females] Connecting to MongoDB:', MONGO_URI.replace(/:([^:@]{4})[^:@]*@/, ':****@'));
    await mongoose.connect(MONGO_URI);
    console.log('[Seed Females] Connected to MongoDB database successfully.');

    let insertedCount = 0;
    let updatedCount = 0;

    for (const uData of FEMALE_SEED_USERS) {
      let existingUser = await User.findOne({
        $or: [{ email: uData.email }, { phone: uData.phone }]
      });

      if (!existingUser) {
        await User.create(uData);
        insertedCount++;
        console.log(`[Seed Females] + Created new female profile: ${uData.name} (${uData.location}, ${uData.zodiacSign})`);
      } else {
        Object.assign(existingUser, uData);
        await existingUser.save();
        updatedCount++;
        console.log(`[Seed Females] ✓ Updated female profile: ${uData.name} (${uData.location})`);
      }
    }

    console.log(`\n🎉 [Seed Females] Finished! Created: ${insertedCount}, Updated: ${updatedCount} female profiles.`);
    process.exit(0);
  } catch (err) {
    console.error('[Seed Females] Error running female seed:', err);
    process.exit(1);
  }
}

seedFemales();
