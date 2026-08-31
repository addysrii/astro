const mongoose = require('mongoose');
const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.join(__dirname, '.env') });

const User = require('./models/User');

const targetId = '6a86aaf712fb801f53df3f48';

async function run() {
  try {
    const mongoUri = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/astro?directConnection=true';
    console.log('Connecting to MongoDB...');
    await mongoose.connect(mongoUri);
    console.log('Connected.');

    let user = null;
    if (mongoose.Types.ObjectId.isValid(targetId)) {
      user = await User.findById(targetId);
    }

    if (!user) {
      // Try searching by string representation or regex
      user = await User.findOne({
        $or: [
          { _id: targetId },
          { email: new RegExp(targetId, 'i') },
          { phone: new RegExp(targetId, 'i') }
        ]
      });
    }

    if (!user) {
      console.log(`User with ID ${targetId} not found directly. Listing all users in database:`);
      const users = await User.find({}).select('_id name phone email isPremium tier').limit(20);
      console.log(users);
      process.exit(1);
    }

    console.log(`Found user: ${user.name} (${user._id})`);
    console.log(`Current status: isPremium=${user.isPremium}, tier=${user.tier}, expires=${user.subscriptionExpiresAt}`);

    const now = new Date();
    const threeMonthsLater = new Date(now);
    threeMonthsLater.setMonth(threeMonthsLater.getMonth() + 3);

    user.isPremium = true;
    user.tier = 'Premium';
    user.planSelected = 'Aura Premium · 3 Months (Granted)';
    user.planActivatedAt = now;
    user.subscriptionExpiresAt = threeMonthsLater;
    user.nextBillingDate = threeMonthsLater;
    user.autoRenew = false;

    await user.save();

    const Notification = require('./models/Notification');
    await Notification.create({
      recipient: user._id,
      type: 'PAYMENT',
      title: '✦ Premium Unlocked (3 Months)',
      body: 'Welcome to Aura Premium! Your 3-month complimentary subscription is active until December 1, 2026. Enjoy unlimited matches & celestial insights.',
      data: { planSelected: user.planSelected, expiresAt: user.subscriptionExpiresAt }
    });

    console.log('SUCCESS! Updated user:');
    console.log({
      id: user._id,
      name: user.name,
      phone: user.phone,
      email: user.email,
      isPremium: user.isPremium,
      tier: user.tier,
      planSelected: user.planSelected,
      planActivatedAt: user.planActivatedAt,
      subscriptionExpiresAt: user.subscriptionExpiresAt
    });

    process.exit(0);
  } catch (err) {
    console.error('Error granting premium:', err);
    process.exit(1);
  }
}

run();
