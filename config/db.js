const mongoose = require('mongoose');

const connectDB = async () => {
  const uri = process.env.MONGO_URI;
  if (!uri) {
    console.error('MONGO_URI not set in environment');
    return;
  }
  try {
    console.log(`Connecting to MongoDB at: ${uri.split('@').pop()}...`);
  await mongoose.connect(uri, {
  maxPoolSize: 300,        
  minPoolSize: 20,         // Keeps connections warm
  socketTimeoutMS: 30000,
});

    console.log('MongoDB connected successfully');
  } catch (err) {
    console.error('MongoDB connection error:', err.message);
    process.exit(1);
  }
};

module.exports = connectDB;
