/**
 * Aura Dating Platform - Account Deletion & Asset Purge Test Suite
 *
 * Verifies:
 * 1. extractCloudinaryPublicId correctly extracts public_id across multiple URL formats.
 * 2. Full account deletion purges User, Match, Message, Notification, Story documents and calls asset purge.
 * 3. Cross-user shared photo protection: if another active user references a photo, Cloudinary delete is skipped.
 * 4. Partial failure resilience: Cloudinary API failure is recorded in summary without aborting database deletions.
 * 5. Idempotent retry behavior: Repeating account deletion on an already-deleted user is safe and does not crash.
 */

const assert = require('assert');
const {
  deleteUserAccount,
  extractCloudinaryPublicId,
  determineResourceType
} = require('../services/accountDeletionService');

console.log('======================================================');
console.log('   P6: ACCOUNT DELETION & ASSET PURGE TEST SUITE      ');
console.log('======================================================\n');

let passCount = 0;
let failCount = 0;

async function runTest(testId, name, fn) {
  try {
    await fn();
    console.log(` ✅ [PASS] ${testId}: ${name}`);
    passCount++;
  } catch (err) {
    console.error(` ❌ [FAIL] ${testId}: ${name}`);
    console.error(`    Details: ${err.message}`);
    failCount++;
  }
}

async function runAll() {
  // ── TEST 1: URL Parsing and Public ID Extraction ────────────────────────────
  await runTest('DEL-01', 'extractCloudinaryPublicId parses standard, versioned, and subfolder URLs', async () => {
    const url1 = 'https://res.cloudinary.com/aura/image/upload/v1699999999/aura-app/profile-photos/user_123.jpg';
    assert.strictEqual(extractCloudinaryPublicId(url1), 'aura-app/profile-photos/user_123');

    const url2 = 'https://res.cloudinary.com/aura/image/upload/aura-app/stories/story_456.webp';
    assert.strictEqual(extractCloudinaryPublicId(url2), 'aura-app/stories/story_456');

    const url3 = 'https://res.cloudinary.com/aura/video/upload/v1700000000/aura-app/media/voice_789.mp4';
    assert.strictEqual(extractCloudinaryPublicId(url3), 'aura-app/media/voice_789');

    // Invalid / Non-Cloudinary URLs
    assert.strictEqual(extractCloudinaryPublicId('https://images.unsplash.com/photo-123'), null);
    assert.strictEqual(extractCloudinaryPublicId(''), null);
    assert.strictEqual(extractCloudinaryPublicId(null), null);
  });

  // ── TEST 2: Resource Type Detection ─────────────────────────────────────────
  await runTest('DEL-02', 'determineResourceType identifies audio/video vs images correctly', async () => {
    assert.strictEqual(determineResourceType('https://res.cloudinary.com/aura/image/upload/p1.jpg'), 'image');
    assert.strictEqual(determineResourceType('https://res.cloudinary.com/aura/image/upload/p1.webp'), 'image');
    assert.strictEqual(determineResourceType('https://res.cloudinary.com/aura/video/upload/v1.mp4'), 'video');
    assert.strictEqual(determineResourceType('https://res.cloudinary.com/aura/video/upload/voice.mp3'), 'video');
    assert.strictEqual(determineResourceType('https://res.cloudinary.com/aura/video/upload/voice.m4a'), 'video');
  });

  // ── TEST 3: Successful Full Account & Asset Deletion ────────────────────────
  await runTest('DEL-03', 'deleteUserAccount purges all database records and owned Cloudinary assets', async () => {
    const deletedCloudinaryAssets = [];

    // Mock models
    const mockUser = {
      _id: 'user_target_123',
      name: 'Alice',
      email: 'alice@aura.app',
      photos: [
        'https://res.cloudinary.com/aura/image/upload/v1/aura-app/profile-photos/alice_1.jpg',
        'https://res.cloudinary.com/aura/image/upload/v1/aura-app/profile-photos/alice_2.jpg'
      ]
    };

    let userDeleted = false;
    let matchesDeleted = 0;
    let messagesDeleted = 0;
    let notifsDeleted = 0;
    let storiesDeleted = 0;
    let feedbackCreated = false;

    const mockModels = {
      User: {
        findById: async (id) => (id === 'user_target_123' && !userDeleted ? mockUser : null),
        findByIdAndDelete: async (id) => { if (id === 'user_target_123') userDeleted = true; return mockUser; },
        countDocuments: async () => 0, // No other users share these photos
        updateMany: async () => ({ modifiedCount: 2 })
      },
      Match: {
        deleteMany: async () => { matchesDeleted = 4; return { deletedCount: 4 }; }
      },
      Message: {
        deleteMany: async () => { messagesDeleted = 18; return { deletedCount: 18 }; }
      },
      Notification: {
        deleteMany: async () => { notifsDeleted = 7; return { deletedCount: 7 }; }
      },
      Story: {
        find: () => ({
          select: () => ({
            lean: async () => [{ mediaUrl: 'https://res.cloudinary.com/aura/image/upload/v1/aura-app/stories/alice_story.jpg' }]
          })
        }),
        deleteMany: async () => { storiesDeleted = 1; return { deletedCount: 1 }; }
      },
      DeletionReason: {
        create: async () => { feedbackCreated = true; return {}; }
      }
    };

    const mockCloudinaryDelete = async (publicId, resourceType) => {
      deletedCloudinaryAssets.push({ publicId, resourceType });
      return { result: 'ok' };
    };

    const summary = await deleteUserAccount('user_target_123', {
      reason: 'Found my soulmate',
      feedback: 'Great app!',
      models: mockModels,
      customCloudinaryDelete: mockCloudinaryDelete
    });

    assert.strictEqual(summary.userDeleted, true);
    assert.strictEqual(summary.matchesDeleted, 4);
    assert.strictEqual(summary.messagesDeleted, 18);
    assert.strictEqual(summary.notificationsDeleted, 7);
    assert.strictEqual(summary.storiesDeleted, 1);
    assert.strictEqual(summary.cloudinaryAssetsAttempted, 3);
    assert.strictEqual(summary.cloudinaryAssetsDeleted, 3);
    assert.strictEqual(summary.cloudinaryAssetsFailed, 0);
    assert.strictEqual(summary.errors.length, 0);
    assert.strictEqual(feedbackCreated, true);

    // Verify all 3 unique assets were deleted from Cloudinary
    assert.deepStrictEqual(
      deletedCloudinaryAssets.map(a => a.publicId).sort(),
      ['aura-app/profile-photos/alice_1', 'aura-app/profile-photos/alice_2', 'aura-app/stories/alice_story'].sort()
    );
  });

  // ── TEST 4: Cross-User Shared Photo Protection ──────────────────────────────
  await runTest('DEL-04', 'deleteUserAccount does not delete assets that are referenced by another user', async () => {
    const deletedCloudinaryAssets = [];

    const mockUser = {
      _id: 'user_bob_456',
      name: 'Bob',
      photos: [
        'https://res.cloudinary.com/aura/image/upload/v1/aura-app/profile-photos/bob_solo.jpg',
        'https://res.cloudinary.com/aura/image/upload/v1/aura-app/profile-photos/shared_group_photo.jpg'
      ]
    };

    const mockModels = {
      User: {
        findById: async () => mockUser,
        findByIdAndDelete: async () => mockUser,
        countDocuments: async (query) => {
          // If query checks shared_group_photo, simulate that 1 other user has it
          if (query.photos && query.photos.includes('shared_group_photo')) {
            return 1;
          }
          return 0;
        },
        updateMany: async () => ({})
      },
      Match: { deleteMany: async () => ({ deletedCount: 0 }) },
      Message: { deleteMany: async () => ({ deletedCount: 0 }) },
      Notification: { deleteMany: async () => ({ deletedCount: 0 }) },
      Story: {
        find: () => ({ select: () => ({ lean: async () => [] }) }),
        deleteMany: async () => ({ deletedCount: 0 })
      },
      DeletionReason: { create: async () => ({}) }
    };

    const mockCloudinaryDelete = async (publicId, resourceType) => {
      deletedCloudinaryAssets.push({ publicId, resourceType });
      return { result: 'ok' };
    };

    const summary = await deleteUserAccount('user_bob_456', {
      models: mockModels,
      customCloudinaryDelete: mockCloudinaryDelete
    });

    assert.strictEqual(summary.cloudinaryAssetsAttempted, 2);
    assert.strictEqual(summary.cloudinaryAssetsDeleted, 1);
    assert.strictEqual(deletedCloudinaryAssets.length, 1);
    assert.strictEqual(deletedCloudinaryAssets[0].publicId, 'aura-app/profile-photos/bob_solo');
    // Ensure shared photo was NOT passed to Cloudinary delete
    assert.ok(!deletedCloudinaryAssets.some(a => a.publicId.includes('shared_group_photo')));
  });

  // ── TEST 5: Partial Failure Resilience ──────────────────────────────────────
  await runTest('DEL-05', 'Cloudinary API failure records error in summary and does not abort DB deletions', async () => {
    const mockUser = {
      _id: 'user_charlie_789',
      name: 'Charlie',
      photos: ['https://res.cloudinary.com/aura/image/upload/v1/aura-app/profile-photos/fail_asset.jpg']
    };

    let userDeleted = false;

    const mockModels = {
      User: {
        findById: async () => mockUser,
        findByIdAndDelete: async () => { userDeleted = true; return mockUser; },
        countDocuments: async () => 0,
        updateMany: async () => ({})
      },
      Match: { deleteMany: async () => ({ deletedCount: 2 }) },
      Message: { deleteMany: async () => ({ deletedCount: 5 }) },
      Notification: { deleteMany: async () => ({ deletedCount: 3 }) },
      Story: {
        find: () => ({ select: () => ({ lean: async () => [] }) }),
        deleteMany: async () => ({ deletedCount: 0 })
      },
      DeletionReason: { create: async () => ({}) }
    };

    // Cloudinary throws network timeout error
    const failingCloudinaryDelete = async () => {
      throw new Error('Cloudinary 504 Gateway Timeout');
    };

    const summary = await deleteUserAccount('user_charlie_789', {
      models: mockModels,
      customCloudinaryDelete: failingCloudinaryDelete
    });

    assert.strictEqual(summary.userDeleted, true, 'User document must still be deleted despite CDN failure');
    assert.strictEqual(summary.cloudinaryAssetsFailed, 1);
    assert.strictEqual(summary.errors.length, 1);
    assert.match(summary.errors[0], /Cloudinary 504 Gateway Timeout/);
    assert.strictEqual(userDeleted, true);
  });

  // ── TEST 6: Idempotent Safe Retry Behavior ──────────────────────────────────
  await runTest('DEL-06', 'Retrying deleteUserAccount on already deleted user succeeds safely without throwing', async () => {
    const mockModels = {
      User: {
        findById: async () => null, // Already deleted
        findByIdAndDelete: async () => null,
        countDocuments: async () => 0,
        updateMany: async () => ({})
      },
      Match: { deleteMany: async () => ({ deletedCount: 0 }) },
      Message: { deleteMany: async () => ({ deletedCount: 0 }) },
      Notification: { deleteMany: async () => ({ deletedCount: 0 }) },
      Story: {
        find: () => ({ select: () => ({ lean: async () => [] }) }),
        deleteMany: async () => ({ deletedCount: 0 })
      },
      DeletionReason: { create: async () => ({}) }
    };

    const summary = await deleteUserAccount('already_deleted_user_000', {
      models: mockModels,
      customCloudinaryDelete: async () => ({ result: 'not found' })
    });

    assert.strictEqual(summary.userDeleted, false);
    assert.strictEqual(summary.matchesDeleted, 0);
    assert.strictEqual(summary.messagesDeleted, 0);
    assert.strictEqual(summary.notificationsDeleted, 0);
    assert.strictEqual(summary.storiesDeleted, 0);
    assert.strictEqual(summary.cloudinaryAssetsAttempted, 0);
  });

  console.log('------------------------------------------------------');
  console.log(` Summary: ${passCount}/${passCount + failCount} Tests Passed (${Math.round((passCount / (passCount + failCount)) * 100)}% Success Rate)`);
  console.log('======================================================\n');

  if (failCount > 0) {
    process.exit(1);
  } else {
    process.exit(0);
  }
}

runAll().catch(e => {
  console.error(e);
  process.exit(1);
});
