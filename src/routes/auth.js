const express = require('express');
const {
  registerCustomer,
  authenticateUser,
  createSessionForUser,
  setSessionCookie,
  revokeSession,
  createPasswordReset,
  resetPasswordWithToken,
  changeUserPassword,
} = require('../services/authService');
const { requireAuth, SESSION_COOKIE, hashToken } = require('../middleware/auth');
const { createRateLimiter } = require('../middleware/rateLimit');
const { cleanStr, isValidEmail, isValidPhone, getClientIp, toPosInt } = require('../middleware/validate');
const { queryOne, queryAll, runSql } = require('../db/connection');
const { env } = require('../config/env');

const router = express.Router();
const authLimiter = createRateLimiter({ windowMs: 60_000, max: 20, keyPrefix: 'auth' });

router.post('/register', authLimiter, async (req, res, next) => {
  try {
    const fullName = cleanStr(req.body.fullName, 120);
    const email = cleanStr(req.body.email, 190).toLowerCase();
    const phone = cleanStr(req.body.phone, 20);
    const address = cleanStr(req.body.address, 300);
    const password = String(req.body.password || '');

    if (fullName.length < 2) {
      return res.status(400).json({ error: 'Please enter your full name (minimum 2 characters).' });
    }
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Please provide a valid email address.' });
    }
    if (phone && !isValidPhone(phone)) {
      return res.status(400).json({ error: 'Please provide a valid 10-digit Indian mobile number.' });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters long.' });
    }

    const created = await registerCustomer({ fullName, email, phone, address, password });
    const session = createSessionForUser(created.id, {
      ipAddress: getClientIp(req),
      userAgent: req.headers['user-agent'],
    });
    setSessionCookie(res, session.rawToken);

    return res.status(201).json({
      message: 'Account created successfully.',
      user: {
        id: created.id,
        fullName: created.full_name,
        email: created.email,
        phone: created.phone,
        address: created.address,
        roles: ['customer'],
        mustChangePassword: false,
        onboardingCompleted: false,
      },
      sessionCsrf: session.csrfSecret,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/login', authLimiter, async (req, res, next) => {
  try {
    const email = cleanStr(req.body.email, 190).toLowerCase();
    const password = String(req.body.password || '');
    if (!isValidEmail(email) || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const authUser = await authenticateUser({ email, password });
    const session = createSessionForUser(authUser.id, {
      ipAddress: getClientIp(req),
      userAgent: req.headers['user-agent'],
    });
    setSessionCookie(res, session.rawToken);

    return res.json({
      user: authUser,
      sessionCsrf: session.csrfSecret,
      requiresPasswordChange: authUser.mustChangePassword,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/logout', (req, res) => {
  const rawSid = req.cookies?.[SESSION_COOKIE];
  if (rawSid) revokeSession(rawSid);
  res.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.cookieSecure,
    path: '/',
  });
  return res.json({ loggedOut: true });
});

router.get('/me', (req, res) => {
  if (!req.user) {
    return res.json({ authenticated: false, user: null, csrfToken: req.csrfTokenValue });
  }
  const preferences = queryOne('SELECT * FROM user_preferences WHERE user_id = ?', [req.user.id]);
  const unreadNotifications = queryOne(
    'SELECT COUNT(*) as c FROM notifications WHERE user_id = ? AND is_read = 0',
    [req.user.id]
  ).c;

  return res.json({
    authenticated: true,
    user: req.user,
    preferences,
    unreadNotifications,
    sessionCsrf: req.session.csrf_secret,
    csrfToken: req.csrfTokenValue,
  });
});

router.post('/change-password', requireAuth, authLimiter, async (req, res, next) => {
  try {
    const currentPassword = String(req.body.currentPassword || '');
    const newPassword = String(req.body.newPassword || '');
    if (newPassword.length < 8) {
      return res.status(400).json({ error: 'New password must be at least 8 characters long.' });
    }
    if (currentPassword === newPassword) {
      return res.status(400).json({ error: 'New password must differ from your current password.' });
    }
    await changeUserPassword(req.user.id, currentPassword, newPassword);
    return res.json({ changed: true, message: 'Password updated successfully.' });
  } catch (err) {
    next(err);
  }
});

router.post('/forgot-password', authLimiter, async (req, res, next) => {
  try {
    const email = cleanStr(req.body.email, 190).toLowerCase();
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Please provide a valid email address.' });
    }
    const result = await createPasswordReset(email);
    return res.json({
      message: result.emailSent
        ? 'If an account matches this email, a password reset link has been sent.'
        : 'Password reset token recorded. Email delivery requires RESEND_API_KEY configuration.',
      emailSent: result.emailSent,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/reset-password', authLimiter, async (req, res, next) => {
  try {
    const token = cleanStr(req.body.token, 128);
    const newPassword = String(req.body.newPassword || '');
    if (!token || newPassword.length < 8) {
      return res.status(400).json({ error: 'Valid reset token and password (8+ chars) are required.' });
    }
    await resetPasswordWithToken(token, newPassword);
    return res.json({ reset: true, message: 'Password reset complete. You can now sign in.' });
  } catch (err) {
    next(err);
  }
});

router.post('/verify-email', (req, res) => {
  const token = cleanStr(req.body.token, 128);
  if (!token) return res.status(400).json({ error: 'Verification token is required.' });
  const record = queryOne(
    `SELECT id, user_id, expires_at, verified_at FROM email_verifications WHERE token_hash = ?`,
    [hashToken(token)]
  );
  if (!record || record.verified_at || new Date(record.expires_at).getTime() < Date.now()) {
    return res.status(400).json({ error: 'Verification link is invalid or expired.' });
  }
  runSql(`UPDATE email_verifications SET verified_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`, [record.id]);
  runSql(`UPDATE users SET email_verified_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`, [record.user_id]);
  return res.json({ verified: true });
});

router.put('/onboarding', requireAuth, (req, res) => {
  const cityId = toPosInt(req.body.preferredCityId, null);
  const collegeId = toPosInt(req.body.preferredCollegeId, null);
  const monthlyBudgetPaise = toPosInt(req.body.monthlyBudgetPaise, null);
  const foodPreference = ['any', 'veg', 'non_veg', 'jain', 'eggetarian'].includes(req.body.foodPreference)
    ? req.body.foodPreference
    : 'any';
  const roomSharingPref = ['any', 'single', 'double', 'triple', 'quad'].includes(req.body.roomSharingPref)
    ? req.body.roomSharingPref
    : 'any';

  runSql(
    `UPDATE users SET preferred_city_id = ?, preferred_college_id = ?, onboarding_completed = 1,
     updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`,
    [cityId, collegeId, req.user.id]
  );

  runSql(
    `INSERT INTO user_preferences (user_id, preferred_city_id, preferred_college_id, monthly_budget_paise, food_preference, room_sharing_pref)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       preferred_city_id = excluded.preferred_city_id,
       preferred_college_id = excluded.preferred_college_id,
       monthly_budget_paise = excluded.monthly_budget_paise,
       food_preference = excluded.food_preference,
       room_sharing_pref = excluded.room_sharing_pref,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
    [req.user.id, cityId, collegeId, monthlyBudgetPaise, foodPreference, roomSharingPref]
  );

  return res.json({ saved: true });
});

router.put('/profile', requireAuth, (req, res) => {
  const fullName = cleanStr(req.body.fullName, 120);
  const phone = cleanStr(req.body.phone, 20);
  const address = cleanStr(req.body.address, 300);

  if (fullName.length < 2) return res.status(400).json({ error: 'Name must be at least 2 characters.' });
  if (phone && !isValidPhone(phone)) return res.status(400).json({ error: 'Invalid mobile number.' });

  runSql(
    `UPDATE users SET full_name = ?, phone = ?, address = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`,
    [fullName, phone || null, address || null, req.user.id]
  );
  return res.json({ updated: true });
});

router.get('/addresses', requireAuth, (req, res) => {
  const rows = queryAll(
    `SELECT ua.*, ci.name as city_name FROM user_addresses ua LEFT JOIN cities ci ON ci.id = ua.city_id WHERE ua.user_id = ? ORDER BY ua.is_default DESC, ua.id DESC`,
    [req.user.id]
  );
  return res.json({ addresses: rows });
});

router.post('/addresses', requireAuth, (req, res) => {
  const label = cleanStr(req.body.label, 40) || 'Home';
  const addressLine = cleanStr(req.body.addressLine, 260);
  const locality = cleanStr(req.body.locality, 100);
  const cityId = toPosInt(req.body.cityId, null);
  const pincode = cleanStr(req.body.pincode, 10);
  const isDefault = Boolean(req.body.isDefault);

  if (!addressLine) return res.status(400).json({ error: 'Address line is required.' });
  if (isDefault) runSql('UPDATE user_addresses SET is_default = 0 WHERE user_id = ?', [req.user.id]);

  const result = runSql(
    `INSERT INTO user_addresses (user_id, label, address_line, locality, city_id, pincode, latitude, longitude, is_default)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [req.user.id, label, addressLine, locality || null, cityId, pincode || null, req.body.latitude || null, req.body.longitude || null, isDefault ? 1 : 0]
  );
  return res.status(201).json({ address: queryOne('SELECT * FROM user_addresses WHERE id = ?', [Number(result.lastInsertRowid)]) });
});

router.post('/saved-locations', requireAuth, (req, res) => {
  const label = cleanStr(req.body.label, 60);
  const address = cleanStr(req.body.address, 260);
  const latitude = Number(req.body.latitude);
  const longitude = Number(req.body.longitude);
  if (!label || !address || Number.isNaN(latitude) || Number.isNaN(longitude)) {
    return res.status(400).json({ error: 'Label, address, and valid coordinates are required.' });
  }
  const result = runSql(
    `INSERT INTO saved_locations (user_id, label, place_id, address, latitude, longitude, city_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [req.user.id, label, cleanStr(req.body.placeId, 120) || null, address, latitude, longitude, toPosInt(req.body.cityId, null)]
  );
  return res.status(201).json({ location: queryOne('SELECT * FROM saved_locations WHERE id = ?', [Number(result.lastInsertRowid)]) });
});

module.exports = router;
