const { env } = require('../config/env');

const REDACT_KEYS = ['password', 'secret', 'token', 'authorization', 'cookie', 'apikey', 'api_key', 'signature'];

function sanitizeMeta(meta) {
  if (!meta || typeof meta !== 'object') return meta;
  const out = Array.isArray(meta) ? [] : {};
  for (const [k, v] of Object.entries(meta)) {
    const lower = k.toLowerCase();
    if (REDACT_KEYS.some((rk) => lower.includes(rk))) {
      out[k] = '[REDACTED]';
    } else if (v && typeof v === 'object') {
      out[k] = sanitizeMeta(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function writeLog(level, message, meta = undefined) {
  const payload = {
    ts: new Date().toISOString(),
    level,
    msg: message,
    ...(meta !== undefined ? { meta: sanitizeMeta(meta) } : {}),
  };
  if (env.isProd) {
    process.stdout.write(JSON.stringify(payload) + '\n');
  } else {
    const fn = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
    if (meta !== undefined) fn(`[${payload.ts}] ${level.toUpperCase()} ${message}`, sanitizeMeta(meta));
    else fn(`[${payload.ts}] ${level.toUpperCase()} ${message}`);
  }
}

module.exports = {
  info: (msg, meta) => writeLog('info', msg, meta),
  warn: (msg, meta) => writeLog('warn', msg, meta),
  error: (msg, meta) => writeLog('error', msg, meta),
};
