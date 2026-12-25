const crypto = require('crypto');
const { queryOne, queryAll } = require('../db/connection');
const { env } = require('../config/env');

const SESSION_COOKIE = 'settlo_sid';

function hashToken(rawToken) {
  return crypto.createHmac('sha256', env.sessionSecret).update(String(rawToken)).digest('hex');
}

function loadSessionUser(req) {
  const rawSid = req.cookies?.[SESSION_COOKIE];
  if (!rawSid || typeof rawSid !== 'string') return null;

  const tokenHash = hashToken(rawSid);
  const session = queryOne(
    `SELECT s.id, s.user_id, s.csrf_secret, s.expires_at,
            u.full_name, u.email, u.phone, u.address, u.must_change_password,
            u.email_verified_at, u.status, u.preferred_city_id, u.preferred_college_id,
            u.onboarding_completed, u.deleted_at
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
    [tokenHash]
  );

  if (!session || session.deleted_at || session.status !== 'active') {
    return null;
  }

  const roles = queryAll(
    `SELECT r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ?`,
    [session.user_id]
  ).map((r) => r.name);

  const provider = queryOne(
    `SELECT id, category, business_name, verification_status, is_active FROM providers WHERE user_id = ? AND deleted_at IS NULL`,
    [session.user_id]
  );

  return {
    session: {
      id: session.id,
      csrf_secret: session.csrf_secret,
      expires_at: session.expires_at,
    },
    user: {
      id: session.user_id,
      fullName: session.full_name,
      email: session.email,
      phone: session.phone,
      address: session.address,
      mustChangePassword: Boolean(session.must_change_password),
      emailVerified: Boolean(session.email_verified_at),
      status: session.status,
      preferredCityId: session.preferred_city_id,
      preferredCollegeId: session.preferred_college_id,
      onboardingCompleted: Boolean(session.onboarding_completed),
      roles,
      provider: provider || null,
    },
  };
}

function attachUser(req, _res, next) {
  try {
    const loaded = loadSessionUser(req);
    if (loaded) {
      req.session = loaded.session;
      req.user = loaded.user;
    } else {
      req.session = null;
      req.user = null;
    }
  } catch {
    req.session = null;
    req.user = null;
  }
  next();
}

function requireAuth(req, res, next) {
  if (!req.user) {
    return res.status(401).json({
      error: 'Authentication required. Please log in to continue.',
      code: 'AUTH_REQUIRED',
    });
  }
  return next();
}

function requirePasswordChanged(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required.', code: 'AUTH_REQUIRED' });
  }
  if (req.user.mustChangePassword) {
    return res.status(403).json({
      error: 'Initial password change required before performing this action.',
      code: 'PASSWORD_CHANGE_REQUIRED',
    });
  }
  return next();
}

function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.', code: 'AUTH_REQUIRED' });
    }
    const hasRole = allowedRoles.some((r) => req.user.roles.includes(r));
    if (!hasRole) {
      return res.status(403).json({
        error: 'You do not have permission to perform this action.',
        code: 'FORBIDDEN',
      });
    }
    return next();
  };
}

function requireApprovedProvider(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required.', code: 'AUTH_REQUIRED' });
  }
  if (!req.user.provider || req.user.provider.verification_status !== 'approved' || !req.user.provider.is_active) {
    return res.status(403).json({
      error: 'An approved service provider account is required.',
      code: 'PROVIDER_APPROVAL_REQUIRED',
    });
  }
  return next();
}

module.exports = {
  SESSION_COOKIE,
  hashToken,
  loadSessionUser,
  attachUser,
  requireAuth,
  requirePasswordChanged,
  requireRole,
  requireApprovedProvider,
};
