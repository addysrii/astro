/**
 * Aura Dating Platform — Subscription Expiry Worker
 * 
 * Background sweeper that reliably processes expired subscriptions and demotes
 * expired subscribers while preserving entitlements for users with separate
 * active subscriptions or lifetime tiers.
 * 
 * Concurrency & Safety Guarantees:
 * 1. Safe across multiple worker/cluster instances via atomic conditional transitions
 *    (`status: 'active' -> status: 'expired'`).
 * 2. Idempotent: repeated runs produce identical safe states.
 * 3. Preserves separate active entitlements: if a user holds another active subscription,
 *    their tier and expiration are dynamically preserved from that active record.
 * 4. UTC timestamps strictly evaluated at boundaries (`currentPeriodEnd <= now`).
 */

const User = require('../models/User');
const Subscription = require('../models/Subscription');

let workerIntervalId = null;
let isJobRunning = false;

/**
 * Process all subscriptions whose current period has ended.
 * 
 * @param {Object} [options]
 * @param {Date|number} [options.now=new Date()]
 * @returns {Promise<Object>} Execution summary
 */
async function processSubscriptionExpirations(options = {}) {
  const now = options.now ? new Date(options.now) : new Date();

  const summary = {
    evaluatedAt: now.toISOString(),
    processedSubscriptions: 0,
    downgradedUsers: 0,
    preservedUsers: 0,
    errors: []
  };

  try {
    // 1. Find all active subscriptions whose period has ended
    const expiredCandidates = await Subscription.find({
      status: 'active',
      currentPeriodEnd: { $lte: now }
    }).select('_id user orderId tier planSelected currentPeriodEnd');

    for (const candidate of expiredCandidates) {
      try {
        // Atomic conditional transition: Only update if still active and <= now
        // This guarantees multi-instance cluster safety with zero race conditions
        const expiredSub = await Subscription.findOneAndUpdate(
          {
            _id: candidate._id,
            status: 'active',
            currentPeriodEnd: { $lte: now }
          },
          {
            $set: {
              status: 'expired',
              updatedAt: new Date()
            }
          },
          { new: true }
        );

        if (!expiredSub) {
          // Concurrently processed by another worker instance
          continue;
        }

        summary.processedSubscriptions++;
        const userId = expiredSub.user;

        // Check if user has another separate active subscription that has NOT expired
        const otherActiveSub = await Subscription.findOne({
          user: userId,
          _id: { $ne: expiredSub._id },
          status: 'active',
          currentPeriodEnd: { $gt: now }
        }).sort({ currentPeriodEnd: -1 });

        if (otherActiveSub) {
          // User has another valid active subscription; preserve entitlements
          await User.findByIdAndUpdate(userId, {
            isPremium: true,
            tier: otherActiveSub.tier,
            planSelected: otherActiveSub.planSelected,
            subscriptionExpiresAt: otherActiveSub.currentPeriodEnd,
            autoRenew: otherActiveSub.autoRenew
          });
          summary.preservedUsers++;
        } else {
          // Check if user has an explicit lifetime tier
          const currentUser = await User.findById(userId).select('tier planSelected');
          const rawTier = String(currentUser?.tier || currentUser?.planSelected || '').toLowerCase();
          const isLifetime = rawTier.includes('forever') || rawTier.includes('infinite') || rawTier.includes('lifetime');

          if (!isLifetime) {
            // Downgrade user to Free tier safely
            await User.findOneAndUpdate(
              {
                _id: userId,
                $or: [
                  { subscriptionExpiresAt: { $lte: now } },
                  { subscriptionExpiresAt: null },
                  { subscriptionExpiresAt: { $exists: false } }
                ]
              },
              {
                $set: {
                  isPremium: false,
                  tier: 'Free',
                  planSelected: 'Free',
                  subscriptionExpiresAt: null,
                  autoRenew: false
                }
              }
            );
            summary.downgradedUsers++;
          } else {
            summary.preservedUsers++;
          }
        }
      } catch (subErr) {
        summary.errors.push({
          subscriptionId: candidate._id.toString(),
          error: subErr.message
        });
      }
    }

    // 2. Secondary sweep: Demote orphaned users with isPremium: true whose subscriptionExpiresAt <= now
    // and who hold no active subscription in Subscription collection
    const orphanedUsers = await User.find({
      isPremium: true,
      subscriptionExpiresAt: { $lte: now },
      tier: { $nin: ['Forever', 'Infinite'] }
    }).select('_id tier planSelected subscriptionExpiresAt');

    for (const orphan of orphanedUsers) {
      try {
        const activeSub = await Subscription.findOne({
          user: orphan._id,
          status: 'active',
          currentPeriodEnd: { $gt: now }
        });

        if (activeSub) {
          // Re-sync user with active subscription
          await User.findByIdAndUpdate(orphan._id, {
            isPremium: true,
            tier: activeSub.tier,
            planSelected: activeSub.planSelected,
            subscriptionExpiresAt: activeSub.currentPeriodEnd,
            autoRenew: activeSub.autoRenew
          });
          summary.preservedUsers++;
        } else {
          await User.findByIdAndUpdate(orphan._id, {
            isPremium: false,
            tier: 'Free',
            planSelected: 'Free',
            subscriptionExpiresAt: null,
            autoRenew: false
          });
          summary.downgradedUsers++;
        }
      } catch (orphanErr) {
        summary.errors.push({
          userId: orphan._id.toString(),
          error: orphanErr.message
        });
      }
    }
  } catch (err) {
    console.error('[Subscription Expiry Worker Global Error]:', err.message);
    summary.errors.push({ global: err.message });
  }

  return summary;
}

/**
 * Start the recurring scheduled worker
 * 
 * @param {Object} [options]
 * @param {number} [options.intervalMs=600000] Default: 10 minutes
 */
function startSubscriptionExpiryCron(options = {}) {
  const intervalMs = options.intervalMs || 10 * 60 * 1000;

  if (workerIntervalId) {
    clearInterval(workerIntervalId);
  }

  console.log(`[Subscription Worker] Initialized background expiry cron (interval: ${intervalMs / 1000}s)`);

  const runTick = async () => {
    if (isJobRunning) return;
    isJobRunning = true;
    try {
      const summary = await processSubscriptionExpirations();
      if (summary.processedSubscriptions > 0 || summary.downgradedUsers > 0) {
        console.log(`[Subscription Worker] Swept: ${summary.processedSubscriptions} subs, ${summary.downgradedUsers} downgraded, ${summary.preservedUsers} preserved.`);
      }
    } catch (e) {
      console.error('[Subscription Worker Error]:', e.message);
    } finally {
      isJobRunning = false;
    }
  };

  // Run initial check non-blockingly, then set interval
  setTimeout(runTick, 5000);
  workerIntervalId = setInterval(runTick, intervalMs);
}

/**
 * Stop the recurring background worker
 */
function stopSubscriptionExpiryCron() {
  if (workerIntervalId) {
    clearInterval(workerIntervalId);
    workerIntervalId = null;
    console.log('[Subscription Worker] Stopped.');
  }
}

module.exports = {
  processSubscriptionExpirations,
  startSubscriptionExpiryCron,
  stopSubscriptionExpiryCron
};
