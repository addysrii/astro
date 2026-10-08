const cluster = require('cluster');
const os = require('os');

if (cluster.isPrimary || cluster.isMaster) {
  const numCPUs = Math.min(os.cpus().length, 8); // Up to 8 workers
  console.log(`[Cluster] Primary ${process.pid} is running. Starting ${numCPUs} worker processes...`);

  for (let i = 0; i < numCPUs; i++) {
    cluster.fork();
  }

  cluster.on('exit', (worker, code, signal) => {
    console.warn(`[Cluster] Worker ${worker.process.pid} exited (${signal || code}). Spawning replacement...`);
    cluster.fork();
  });
} else {
  require('./index.js');
}
