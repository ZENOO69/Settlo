const fs = require('fs');
const path = require('path');
const { backup } = require('node:sqlite');
const { env } = require('../config/env');
const { getDb, closeDb } = require('./connection');
const logger = require('../config/logger');

async function createBackup(customPath = null) {
  const db = getDb();
  const dir = env.backupDir;
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const destination = customPath || path.join(dir, `settlo-backup-${stamp}.sqlite`);
  await backup(db, destination);
  logger.info('SQLite backup created', { destination });
  return destination;
}

if (require.main === module) {
  createBackup()
    .then((dest) => {
      console.log(`Backup written to ${dest}`);
      closeDb();
      process.exit(0);
    })
    .catch((err) => {
      console.error('Backup failed:', err);
      closeDb();
      process.exit(1);
    });
}

module.exports = { createBackup };
