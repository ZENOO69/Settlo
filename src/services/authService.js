const crypto = require('crypto');
const argon2 = require('argon2');
const { withTransaction, queryOne, queryAll, runSql } = require('../db/connection');
const { hashToken, SESSION_COOKIE } = require('../middleware/auth');
const { env } = require('../config/env');
const { sendEmail } = require('./emailService');
const { escapeHtml } = require('../middleware/validate');

const ARGON_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
};

async function hashPassword(plain) {
  return argon2.hash(plain, ARGON_OPTIONS);
}

async function verifyPassword(hash, plain) {
  try {
    return await argon2.verify(hash, plain);
  } catch {
    return false;
  }
}

function createSessionForUser(userId, { ipAddress, userAgent } = {}) {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const csrfSecret = crypto.randomBytes(24).toString('hex');
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

  runSql(
    `INSERT INTO sessions (token_hash, user_id, csrf_secret, ip_address, user_agent, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [tokenHash, userId, csrfSecret, ipAddress || null, userAgent || null, expiresAt]
  );

  return { rawToken, csrfSecret, expiresAt };
}

function setSessionCookie(res, rawToken) {
  res.cookie(SESSION_COOKIE, rawToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.cookieSecure,
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

function revokeSession(rawToken) {
  if (!rawToken) return;
  runSql(
    `UPDATE sessions SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE token_hash = ?`,
    [hashToken(rawToken)]
  );
}

async function registerCustomer({ fullName, email, phone, address, password }) {
  const normalizedEmail = email.trim().toLowerCase();
  const existing = queryOne('SELECT id FROM users WHERE email = ?', [normalizedEmail]);
  if (existing) {
    const err = new Error('An account with this email already exists.');
    err.status = 409;
    throw err;
  }

  const passwordHash = await hashPassword(password);
  const rawVerifyToken = crypto.randomBytes(24).toString('hex');
  const verifyHash = hashToken(rawVerifyToken);
  const verifyExpires = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

  const userId = withTransaction((db) => {
    const res = db.prepare(
      `INSERT INTO users (full_name, email, phone, address, password_hash, must_change_password, status)
       VALUES (?, ?, ?, ?, ?, 0, 'active')`
    ).run(fullName, normalizedEmail, phone || null, address || null, passwordHash);

    const newId = Number(res.lastInsertRowid);
    const customerRole = db.prepare('SELECT id FROM roles WHERE name = ?').get('customer');
    db.prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)').run(newId, customerRole.id);
    db.prepare('INSERT INTO user_preferences (user_id) VALUES (?)').run(newId);
    db.prepare('INSERT INTO wishlists (user_id) VALUES (?)').run(newId);
    db.prepare(
      'INSERT INTO email_verifications (user_id, token_hash, expires_at) VALUES (?, ?, ?)'
    ).run(newId, verifyHash, verifyExpires);

    return newId;
  });

  const verifyUrl = `${env.appUrl}/verify-email?token=${rawVerifyToken}`;
  await sendEmail({
    to: normalizedEmail,
    subject: 'Welcome to SETTLO — Verify your email',
    html: `<p>Hi ${escapeHtml(fullName)},</p><p>Welcome to SETTLO! Confirm your email address by opening <a href="${verifyUrl}">Verify SETTLO Account</a>.</p>`,
    text: `Welcome to SETTLO! Verify your account: ${verifyUrl}`,
  });

  return queryOne('SELECT id, full_name, email, phone, address FROM users WHERE id = ?', [userId]);
}

async function authenticateUser({ email, password }) {
  const normalizedEmail = email.trim().toLowerCase();
  const user = queryOne(
    `SELECT id, full_name, email, password_hash, must_change_password, status, deleted_at
     FROM users WHERE email = ?`,
    [normalizedEmail]
  );
  if (!user || user.deleted_at) {
    const err = new Error('Invalid email or password.');
    err.status = 401;
    throw err;
  }
  if (user.status !== 'active') {
    const err = new Error('Your account has been suspended. Please contact support.');
    err.status = 403;
    throw err;
  }

  const ok = await verifyPassword(user.password_hash, password);
  if (!ok) {
    const err = new Error('Invalid email or password.');
    err.status = 401;
    throw err;
  }

  const roles = queryAll(
    'SELECT r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ?',
    [user.id]
  ).map((r) => r.name);

  return {
    id: user.id,
    fullName: user.full_name,
    email: user.email,
    mustChangePassword: Boolean(user.must_change_password),
    roles,
  };
}

async function createPasswordReset(email) {
  const normalizedEmail = email.trim().toLowerCase();
  const user = queryOne('SELECT id, full_name, email, status, deleted_at FROM users WHERE email = ?', [normalizedEmail]);
  if (!user || user.deleted_at || user.status !== 'active') {
    return { requested: true, emailSent: false };
  }

  const rawToken = crypto.randomBytes(24).toString('hex');
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();

  runSql(
    'INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES (?, ?, ?)',
    [user.id, tokenHash, expiresAt]
  );

  const resetUrl = `${env.appUrl}/reset-password?token=${rawToken}`;
  const mailResult = await sendEmail({
    to: user.email,
    subject: 'SETTLO Password Reset Request',
    html: `<p>Hi ${escapeHtml(user.full_name)},</p><p>Use this link within 30 minutes to reset your SETTLO password: <a href="${resetUrl}">${resetUrl}</a></p>`,
    text: `Reset your SETTLO password within 30 minutes: ${resetUrl}`,
  });

  return {
    requested: true,
    emailSent: mailResult.sent,
    emailConfigured: mailResult.configured,
  };
}

async function resetPasswordWithToken(rawToken, newPassword) {
  const tokenHash = hashToken(rawToken);
  const record = queryOne(
    `SELECT id, user_id, expires_at, used_at FROM password_reset_tokens WHERE token_hash = ?`,
    [tokenHash]
  );
  if (!record || record.used_at || new Date(record.expires_at).getTime() < Date.now()) {
    const err = new Error('This password reset link is invalid or has expired.');
    err.status = 400;
    throw err;
  }

  const passwordHash = await hashPassword(newPassword);
  withTransaction((db) => {
    db.prepare(
      `UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`
    ).run(passwordHash, record.user_id);
    db.prepare(
      `UPDATE password_reset_tokens SET used_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`
    ).run(record.id);
    db.prepare(
      `UPDATE sessions SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE user_id = ? AND revoked_at IS NULL`
    ).run(record.user_id);
  });
}

async function changeUserPassword(userId, currentPassword, newPassword) {
  const user = queryOne('SELECT id, password_hash FROM users WHERE id = ?', [userId]);
  if (!user) {
    const err = new Error('User not found.');
    err.status = 404;
    throw err;
  }
  const ok = await verifyPassword(user.password_hash, currentPassword);
  if (!ok) {
    const err = new Error('Current password is incorrect.');
    err.status = 400;
    throw err;
  }
  const newHash = await hashPassword(newPassword);
  runSql(
    `UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`,
    [newHash, userId]
  );
}

module.exports = {
  hashPassword,
  verifyPassword,
  createSessionForUser,
  setSessionCookie,
  revokeSession,
  registerCustomer,
  authenticateUser,
  createPasswordReset,
  resetPasswordWithToken,
  changeUserPassword,
};
