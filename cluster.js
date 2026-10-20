const cluster = require('cluster');
const os = require('os');

if (cluster.isPrimary || cluster.isMaster) {
  const numCPUs = Math.min(os.cpus().length, 8); // Up to 8 workers
  console.log(`[Cluster] Primary ${process.pid} is running. Starting ${numCPUs} worker processes...`);

  if (!process.env.REDIS_URL) {
    console.warn('[Cluster Warning] REDIS_URL is not configured. Socket.IO real-time events cannot cross cluster worker processes without a Redis adapter.');
  }

  let isShuttingDown = false;

  for (let i = 0; i < numCPUs; i++) {
    cluster.fork();
  }

  cluster.on('exit', (worker, code, signal) => {
    if (isShuttingDown) {
      console.log(`[Cluster Primary] Worker ${worker.process.pid} exited (${signal || code}) during shutdown.`);
      const remainingWorkers = Object.values(cluster.workers || {}).filter(w => w && !w.isDead());
      if (remainingWorkers.length === 0) {
        console.log('[Cluster Primary] All workers exited. Primary terminating cleanly.');
        process.exit(0);
      }
      return;
    }
    console.warn(`[Cluster] Worker ${worker.process.pid} exited (${signal || code}). Spawning replacement...`);
    cluster.fork();
  });

  const shutdownPrimary = (signal) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`[Cluster Primary ${process.pid}] Received ${signal}. Relaying ${signal} to workers...`);

    // Bounded safety timeout for worker termination
    const forceTimeout = setTimeout(() => {
      console.error('[Cluster Primary] Force terminating remaining workers after 15s timeout.');
      process.exit(1);
    }, 15000);
    if (forceTimeout.unref) forceTimeout.unref();

    for (const id in cluster.workers) {
      const worker = cluster.workers[id];
      if (worker && !worker.isDead()) {
        try {
          worker.process.kill(signal);
        } catch (_) {}
      }
    }
  };

  process.on('SIGTERM', () => shutdownPrimary('SIGTERM'));
  process.on('SIGINT', () => shutdownPrimary('SIGINT'));
} else {
  require('./index.js');
}

