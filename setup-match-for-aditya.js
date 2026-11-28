const mongoose = require('mongoose');
const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.join(__dirname, '.env') });

const User = require('./models/User');
const Match = require('./models/Match');
const Message = require('./models/Message');
const Notification = require('./models/Notification');

async function setupMatchForAditya() {
  try {
    const mongoUri = process.env.MONGO_URI;
    console.log('Connecting to MongoDB Atlas...');
    await mongoose.connect(mongoUri);
    console.log('Connected to DB.');

    // 1. Locate Aditya's account
    const aditya = await User.findOne({ email: /adityasrivastavatv@gmail.com/i });
    if (!aditya) {
      console.error('Error: Could not find user adityasrivastavatv@gmail.com');
      process.exit(1);
    }
    console.log(`Found user Aditya: ${aditya.name} (${aditya._id})`);

    // 2. Setup Arushi Singh for LIVE DISCOVER SWIPE CELEBRATION
    const arushiId = new mongoose.Types.ObjectId('6aa0221a9b6f786a0325d81b');
    let arushi = await User.findById(arushiId);
    if (!arushi) {
      console.log('Arushi not found by ID, finding by name...');
      arushi = await User.findOne({ name: /Arushi/i });
    }

    if (arushi) {
      console.log(`Found candidate Arushi Singh (${arushi._id})`);

      // Ensure no previous match between Aditya and Arushi exists so isNewMatch will be TRUE
      await Match.deleteMany({ users: { $all: [aditya._id, arushi._id] } });

      // Remove Arushi from Aditya's likes and passes so she appears fresh in Aditya's deck
      await User.updateOne(
        { _id: aditya._id },
        {
          $pull: {
            likes: arushi._id,
            passes: arushi._id,
            blockedUsers: arushi._id
          }
        }
      );

      // Add Aditya to Arushi's likes (so when Aditya swipes on her, it is an INSTANT MUTUAL MATCH!)
      await User.updateOne(
        { _id: arushi._id },
        {
          $addToSet: { likes: aditya._id },
          $pull: { passes: aditya._id },
          $set: {
            bio: 'Architect & design enthusiast ✨ Looking for genuine cosmic synergy, good coffee, and great banter.',
            tier: 'Black', // High visibility rank so she is #1 in the card deck
            isVerified: true,
            prompts: [
              {
                question: "I'll pick the place if you…",
                answer: "bring the good conversation and playlist."
              },
              {
                question: 'My ideal Sunday looks like…',
                answer: 'Filter coffee, indie bookstore browsing, and a slow sunset.'
              }
            ]
          }
        }
      );

      // Create a "Someone Liked You" notification for Aditya
      await Notification.create({
        recipient: aditya._id,
        sender: arushi._id,
        type: 'like',
        title: 'Someone Liked Your Profile!',
        body: 'Arushi Singh just liked your aura! Swipe right to see your cosmic match.',
        data: { likerId: arushi._id.toString() }
      });

      console.log('✅ Arushi Singh configured: She has liked Aditya and will trigger the live Match Celebration animation on swipe right!');
    }

    // 3. Setup Anushka as an EXISTING ACTIVE MATCH (for Chat & Synastry exploration)
    const anushkaId = new mongoose.Types.ObjectId('6aa9734be453b4c551374005');
    let anushka = await User.findById(anushkaId);
    if (!anushka) {
      anushka = await User.findOne({ name: /Anushka/i });
    }

    if (anushka) {
      console.log(`Found candidate Anushka (${anushka._id})`);

      // Mutually link likes
      await User.updateOne({ _id: aditya._id }, { $addToSet: { likes: anushka._id } });
      await User.updateOne({ _id: anushka._id }, { $addToSet: { likes: aditya._id } });

      // Ensure Match record exists
      let match = await Match.findOne({ users: { $all: [aditya._id, anushka._id] } });
      if (!match) {
        match = await Match.create({
          users: [aditya._id, anushka._id],
          score: 88,
          createdAt: new Date()
        });
        console.log(`Created mutual Match with Anushka: ${match._id}`);
      }

      // Check for welcome message
      const existingMsg = await Message.findOne({
        $or: [
          { from: anushka._id, to: aditya._id },
          { from: aditya._id, to: anushka._id }
        ]
      });

      if (!existingMsg) {
        await Message.create({
          from: anushka._id,
          to: aditya._id,
          text: 'Hey Aditya! ✨ Our Vedic charts show an 88% alignment. I love your vibe!',
          isRead: false,
          createdAt: new Date()
        });
        console.log('Sent opening message from Anushka to Aditya.');
      }

      // Notification for Aditya
      await Notification.create({
        recipient: aditya._id,
        sender: anushka._id,
        type: 'match',
        title: "It's a Cosmic Match!",
        body: 'The stars aligned between you and Anushka (88% compatibility). Connect now!',
        data: { matchId: match._id.toString() }
      });

      console.log('✅ Anushka configured: Ready in Matches, Chat & Synastry tabs.');
    }

    console.log('\n======================================================');
    console.log('🎉 MATCH SETUP COMPLETE FOR adityasrivastavatv@gmail.com');
    console.log('======================================================');
    process.exit(0);
  } catch (err) {
    console.error('Setup error:', err);
    process.exit(1);
  }
}

setupMatchForAditya();

