const http = require('http');
const { env } = require('./config/env');
const logger = require('./config/logger');
const { runMigrations } = require('./db/migrate');
const { closeDb } = require('./db/connection');
const { createApp } = require('./app');
const { initSocketServer } = require('./services/socketService');
const { startScheduler, stopScheduler } = require('./services/schedulerService');

async function startServer() {
  await runMigrations();

  const app = createApp();
  const httpServer = http.createServer(app);
  initSocketServer(httpServer);
  startScheduler(30_000);

  await new Promise((resolve) => {
    httpServer.listen(env.port, () => {
      logger.info('SETTLO server listening', { port: env.port, env: env.nodeEnv, appUrl: env.appUrl });
      resolve();
    });
  });

  const shutdown = () => {
    logger.info('Shutting down SETTLO server gracefully');
    stopScheduler();
    httpServer.close(() => {
      closeDb();
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  return { app, httpServer };
}

if (require.main === module) {
  startServer().catch((err) => {
    logger.error('Fatal startup error', { error: err.message });
    process.exit(1);
  });
}

module.exports = { startServer };
