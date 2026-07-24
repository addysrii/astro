const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const mongoose = require('mongoose');
const User = require('../models/User');
const Match = require('../models/Match');
const Message = require('../models/Message');

const cleanDatabase = async () => {
  const uri = process.env.MONGO_URI;
  if (!uri) {
    console.error('MONGO_URI not set in environment');
    process.exit(1);
  }
  try {
    console.log(`Connecting to MongoDB at: ${uri.split('@').pop()}...`);
    await mongoose.connect(uri);
    console.log('MongoDB connected successfully');

    console.log('Cleaning User collection...');
    const userRes = await User.deleteMany({});
    console.log(`Deleted ${userRes.deletedCount} users.`);

    console.log('Cleaning Match collection...');
    const matchRes = await Match.deleteMany({});
    console.log(`Deleted ${matchRes.deletedCount} matches.`);

    console.log('Cleaning Message collection...');
    const msgRes = await Message.deleteMany({});
    console.log(`Deleted ${msgRes.deletedCount} messages.`);

    console.log('Database cleaned successfully!');
    process.exit(0);
  } catch (err) {
    console.error('MongoDB operation error:', err.message);
    process.exit(1);
  }
};

cleanDatabase();
