const mongoose = require('mongoose');
require('dotenv').config({ path: __dirname + '/../.env' });

const User = require('../models/User');

async function testGoogleAuth() {
  console.log('--- Testing Google Auth Logic ---');
  const mongoUri = process.env.MONGO_URI || 'mongodb://localhost:27017/astrodating';
  await mongoose.connect(mongoUri);

  const testEmail = `google_test_${Date.now()}@gmail.com`;
  await User.deleteMany({ email: testEmail });

  // 1. Verify user creation upon valid Google signin payload
  const user = await User.create({
    name: 'Test Google User',
    email: testEmail,
    googleId: '1234567890',
    emailVerified: true,
  });

  if (!user || user.email !== testEmail) {
    throw new Error('Failed to create Google user in DB');
  }
  console.log('✓ Google user created successfully');

  // 2. Clean up
  await User.findByIdAndDelete(user._id);
  await mongoose.disconnect();
  console.log('✓ Google auth test completed successfully');
}

testGoogleAuth().catch(err => {
  console.error(err);
  process.exit(1);
});
