const mongoose = require('mongoose');

const verificationSessionSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true
  },
  sessionId: {
    type: String,
    required: true,
    unique: true,
    index: true
  },
  awsSessionId: {
    type: String,
    default: null
  },
  challengeType: {
    type: String,
    enum: ['aws_face_liveness', 'active_pose_challenge'],
    default: 'active_pose_challenge'
  },
  challengeNonce: {
    type: String,
    required: true
  },
  requiredPose: {
    type: String,
    enum: ['TURN_LEFT', 'TURN_RIGHT', 'TILT_UP', 'LOOK_STRAIGHT'],
    default: 'TURN_RIGHT'
  },
  status: {
    type: String,
    enum: ['CREATED', 'IN_PROGRESS', 'SUCCEEDED', 'FAILED', 'EXPIRED'],
    default: 'CREATED'
  },
  used: {
    type: Boolean,
    default: false,
    index: true
  },
  attempts: {
    type: Number,
    default: 0
  },
  livenessPassed: {
    type: Boolean,
    default: false
  },
  faceMatchPassed: {
    type: Boolean,
    default: false
  },
  similarityScore: {
    type: Number,
    default: null
  },
  failureReason: {
    type: String,
    default: null
  },
  expiresAt: {
    type: Date,
    required: true,
    index: { expires: '15m' } // MongoDB TTL index to automatically prune expired sessions
  }
}, {
  timestamps: true
});

module.exports = mongoose.model('VerificationSession', verificationSessionSchema);
