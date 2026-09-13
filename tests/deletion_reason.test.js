const mongoose = require('mongoose');
require('dotenv').config({ path: __dirname + '/../.env' });

const User = require('../models/User');
const DeletionReason = require('../models/DeletionReason');

async function testDeletionReason() {
  console.log('--- Testing Deletion Reason Storage ---');
  const mongoUri = process.env.MONGO_URI || 'mongodb://localhost:27017/astrodating';
  await mongoose.connect(mongoUri);

  const testEmail = 'delete_test_user_' + Date.now() + '@aura.app';
  const testPhone = '+919999' + Math.floor(100000 + Math.random() * 900000);
  await User.deleteMany({ $or: [{ email: testEmail }, { phone: testPhone }] });
  await DeletionReason.deleteMany({ userEmail: testEmail });

  const testUser = await User.create({
    name: 'Delete Test User',
    email: testEmail,
    phone: testPhone,
    password: 'Password@123',
    tier: 'Gold',
  });

  const testReason = 'I found someone / Met my match';
  const testFeedback = 'Met an amazing astrological match through Aura! Thank you!';

  // Emulate logic from DELETE /api/users/me
  const userId = testUser._id;
  const createdRecord = await DeletionReason.create({
    userId: userId.toString(),
    userName: testUser.name || '',
    userEmail: testUser.email || '',
    userPhone: testUser.phone || '',
    userTier: testUser.tier || 'free',
    reason: testReason,
    feedback: testFeedback,
    createdAt: new Date(),
  });

  await User.findByIdAndDelete(userId);

  // Verification 1: User document deleted
  const checkUser = await User.findById(userId);
  if (checkUser !== null) {
    throw new Error('User document was not deleted');
  }
  console.log('✓ User document deleted successfully');

  // Verification 2: DeletionReason record preserved in DB with all metadata
  const savedReason = await DeletionReason.findById(createdRecord._id);
  if (!savedReason) {
    throw new Error('DeletionReason was not found in database');
  }

  if (savedReason.reason !== testReason) {
    throw new Error(`Expected reason ${testReason}, got ${savedReason.reason}`);
  }

  if (savedReason.feedback !== testFeedback) {
    throw new Error(`Expected feedback ${testFeedback}, got ${savedReason.feedback}`);
  }

  if (savedReason.userId !== userId.toString()) {
    throw new Error(`Expected userId ${userId.toString()}, got ${savedReason.userId}`);
  }

  if (savedReason.userTier !== 'Gold') {
    throw new Error(`Expected userTier Gold, got ${savedReason.userTier}`);
  }

  console.log('✓ Deletion reason and user feedback stored accurately in MongoDB:');
  console.log('  Reason:', savedReason.reason);
  console.log('  Feedback:', savedReason.feedback);
  console.log('  User Tier:', savedReason.userTier);
  console.log('  User Email:', savedReason.userEmail);

  // Clean up
  await DeletionReason.findByIdAndDelete(createdRecord._id);
  await mongoose.disconnect();
  console.log('All tests passed!\n');
}

testDeletionReason().catch((err) => {
  console.error('Test failed:', err);
  process.exit(1);
});
