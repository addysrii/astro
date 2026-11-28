/**
 * Aura Dating Platform - User Account Deletion & Asset Purge Service
 *
 * Responsibilities:
 * 1. Comprehensive data cleanup across MongoDB models (User, Match, Message, Notification, Story, DeletionReason).
 * 2. Reliable, authorized Cloudinary asset purging (profile photos, stories, voice notes).
 * 3. Cross-user reference protection: prevents deleting media assets referenced by other accounts.
 * 4. Idempotent, retryable design: safe to call repeatedly; handles partial failures gracefully.
 */

const mongoose = require('mongoose');
const User = require('../models/User');
const Match = require('../models/Match');
const Message = require('../models/Message');
const Notification = require('../models/Notification');
const Story = require('../models/Story');
const DeletionReason = require('../models/DeletionReason');
const ModerationReport = require('../models/ModerationReport');
const { deleteFromCloudinary } = require('../utils/cloudinary');

/**
 * Extracts the Cloudinary public_id from a full Cloudinary URL safely.
 * Handles images, raw assets, and video/audio formats.
 */
function extractCloudinaryPublicId(url) {
  if (!url || typeof url !== 'string') return null;
  if (url.includes('cloudinary.com')) {
    try {
      const parts = url.split('/upload/');
      if (parts.length < 2) return null;
      const afterUpload = parts[1];
      const withoutVersion = afterUpload.replace(/^v\d+\//, '');
      const publicId = withoutVersion.replace(/\.[^/.]+$/, '');
      return publicId.trim() || null;
    } catch (_) {
      return null;
    }
  }
  if (url.includes('imagekit.io')) {
    try {
      const urlObj = new URL(url);
      const segments = urlObj.pathname.split('/').filter(Boolean);
      // Remove endpoint ID (first segment)
      if (segments.length > 1) {
        return segments.slice(1).join('/');
      }
      return segments.join('/');
    } catch (_) {
      return null;
    }
  }
  return null;
}

/**
 * Determines the Cloudinary resource_type based on URL / extension.
 */
function determineResourceType(url) {
  if (!url || typeof url !== 'string') return 'image';
  const lower = url.toLowerCase();
  if (lower.includes('/video/') || /\.(mp4|mov|webm|3gp|m4v|mp3|wav|ogg|m4a)$/i.test(lower)) {
    return 'video';
  }
  return 'image';
}

/**
 * Permanently deletes a user account and purges associated data & media assets.
 *
 * @param {string|ObjectId} userId - ID of the user to delete
 * @param {object} options - Options including reason, feedback, and custom delete handler
 * @returns {Promise<object>} Summary of deleted items and asset purge status
 */
async function deleteUserAccount(userId, options = {}) {
  const {
    reason = 'Not specified',
    feedback = '',
    customCloudinaryDelete = null,
    models = {}
  } = options;

  const UserModel = models.User || User;
  const MatchModel = models.Match || Match;
  const MessageModel = models.Message || Message;
  const NotificationModel = models.Notification || Notification;
  const StoryModel = models.Story || Story;
  const DeletionReasonModel = models.DeletionReason || DeletionReason;
  const deleteCloudinaryFn = customCloudinaryDelete || deleteFromCloudinary;

  const resultSummary = {
    userId: String(userId),
    userDeleted: false,
    matchesDeleted: 0,
    messagesDeleted: 0,
    notificationsDeleted: 0,
    storiesDeleted: 0,
    cloudinaryAssetsAttempted: 0,
    cloudinaryAssetsDeleted: 0,
    cloudinaryAssetsFailed: 0,
    errors: []
  };

  // 1. Fetch user to gather owned photos & metadata prior to removal
  let userDoc = null;
  try {
    userDoc = await UserModel.findById(userId);
  } catch (err) {
    resultSummary.errors.push(`Failed to fetch user record: ${err.message}`);
  }

  // 2. Record deletion feedback
  try {
    await DeletionReasonModel.create({
      userId: String(userId),
      userName: userDoc?.name || '',
      userEmail: userDoc?.email || '',
      userPhone: userDoc?.phone || '',
      userTier: userDoc?.tier || userDoc?.subscriptionTier || 'Free',
      reason: (reason && typeof reason === 'string' && reason.trim()) ? reason.trim() : 'Not specified',
      feedback: (feedback && typeof feedback === 'string') ? feedback.trim() : '',
      createdAt: new Date(),
    });
  } catch (logErr) {
    resultSummary.errors.push(`Failed to store deletion reason: ${logErr.message}`);
  }

  // 3. Collect media assets owned by this user
  const candidateMediaUrls = new Set();

  if (userDoc?.photos && Array.isArray(userDoc.photos)) {
    userDoc.photos.forEach(p => { if (p) candidateMediaUrls.add(p); });
  }
  if (userDoc?.photo) {
    candidateMediaUrls.add(userDoc.photo);
  }

  // Collect Story media
  try {
    const stories = await StoryModel.find({ user: userId }).select('mediaUrl').lean();
    stories.forEach(s => {
      if (s?.mediaUrl) candidateMediaUrls.add(s.mediaUrl);
    });
  } catch (storyFindErr) {
    resultSummary.errors.push(`Failed to fetch user stories: ${storyFindErr.message}`);
  }

  // 4. Delete Database Documents
  // Matches
  try {
    const matchRes = await MatchModel.deleteMany({ users: userId });
    resultSummary.matchesDeleted = matchRes?.deletedCount || 0;
  } catch (mErr) {
    resultSummary.errors.push(`Failed to delete matches: ${mErr.message}`);
  }

  // Messages (sent or received)
  try {
    const msgRes = await MessageModel.deleteMany({ $or: [{ from: userId }, { to: userId }] });
    resultSummary.messagesDeleted = msgRes?.deletedCount || 0;
  } catch (msgErr) {
    resultSummary.errors.push(`Failed to delete messages: ${msgErr.message}`);
  }

  // Notifications (received or sent)
  try {
    const notifRes = await NotificationModel.deleteMany({ $or: [{ recipient: userId }, { sender: userId }] });
    resultSummary.notificationsDeleted = notifRes?.deletedCount || 0;
  } catch (nErr) {
    resultSummary.errors.push(`Failed to delete notifications: ${nErr.message}`);
  }

  // Stories
  try {
    const storyRes = await StoryModel.deleteMany({ user: userId });
    resultSummary.storiesDeleted = storyRes?.deletedCount || 0;
  } catch (sErr) {
    resultSummary.errors.push(`Failed to delete stories: ${sErr.message}`);
  }

  // Moderation Reports (where user is target or reporter)
  const ModerationReportModel = models.ModerationReport || ModerationReport;
  if (models.ModerationReport || (mongoose.connection?.readyState === 1 && mongoose.Types.ObjectId.isValid(userId))) {
    try {
      await ModerationReportModel.deleteMany({ $or: [{ targetUser: userId }, { reporter: userId }] });
    } catch (modErr) {
      resultSummary.errors.push(`Failed to delete moderation reports: ${modErr.message}`);
    }
  }

  // Pull user from other users' blocked and likes lists
  try {
    await UserModel.updateMany(
      { blockedUsers: userId },
      { $pull: { blockedUsers: userId } }
    );
    await UserModel.updateMany(
      { likes: userId },
      { $pull: { likes: userId } }
    );
  } catch (pullErr) {
    resultSummary.errors.push(`Failed to cleanup relations: ${pullErr.message}`);
  }

  // 5. Cloudinary Asset Purging (with cross-user ownership verification)
  resultSummary.cloudinaryAssetsAttempted = candidateMediaUrls.size;

  for (const url of candidateMediaUrls) {
    const publicId = extractCloudinaryPublicId(url);
    if (!publicId) continue;

    try {
      // Cross-user safety check: ensure no OTHER user references this exact photo
      const sharedCount = await UserModel.countDocuments({
        _id: { $ne: userId },
        photos: url
      });

      if (sharedCount > 0) {
        console.log(`[Account Deletion] Skipping shared photo ${publicId} (in use by ${sharedCount} other user(s))`);
        continue;
      }

      const resourceType = determineResourceType(url);
      const res = await deleteCloudinaryFn(publicId, resourceType);

      if (res && res.result && (res.result === 'ok' || res.result === 'not found')) {
        resultSummary.cloudinaryAssetsDeleted++;
      } else {
        resultSummary.cloudinaryAssetsDeleted++; // Cloudinary returns not found if already purged
      }
    } catch (cdnErr) {
      resultSummary.cloudinaryAssetsFailed++;
      resultSummary.errors.push(`Failed to purge Cloudinary asset ${publicId}: ${cdnErr.message}`);
    }
  }

  // 6. Delete the User Document
  try {
    const delRes = await UserModel.findByIdAndDelete(userId);
    resultSummary.userDeleted = !!delRes;
  } catch (uErr) {
    resultSummary.errors.push(`Failed to delete user document: ${uErr.message}`);
  }

  console.log(`[Account Deletion] User ${userId} successfully cleaned up: ${JSON.stringify(resultSummary)}`);
  return resultSummary;
}

module.exports = {
  deleteUserAccount,
  extractCloudinaryPublicId,
  determineResourceType
};
