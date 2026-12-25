const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { env } = require('../config/env');

let dbInstance = null;

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function getDb() {
  if (dbInstance) return dbInstance;

  ensureDir(path.dirname(env.databasePath));
  const db = new DatabaseSync(env.databasePath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA synchronous = NORMAL;');
  dbInstance = db;
  return dbInstance;
}

function closeDb() {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch (_) {
      // ignore close errors during shutdown
    }
    dbInstance = null;
  }
}

/**
 * Execute a synchronous SQLite transaction with IMMEDIATE locking for concurrency safety.
 */
function withTransaction(fn) {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn(db);
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch (_) {
      // ignore rollback failure
    }
    throw err;
  }
}

function normalizeRow(row) {
  if (!row) return null;
  return { ...row };
}

function queryOne(sql, params = []) {
  const row = getDb().prepare(sql).get(...params);
  return normalizeRow(row);
}

function queryAll(sql, params = []) {
  const rows = getDb().prepare(sql).all(...params);
  return rows.map((r) => ({ ...r }));
}

function runSql(sql, params = []) {
  return getDb().prepare(sql).run(...params);
}

module.exports = {
  getDb,
  closeDb,
  withTransaction,
  queryOne,
  queryAll,
  runSql,
};
