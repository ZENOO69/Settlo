const crypto = require('crypto');
const { env } = require('../config/env');

const CSRF_COOKIE = 'settlo_csrf';
const EXEMPT_PREFIXES = ['/api/payments/webhook', '/healthz'];

function ensureCsrfCookie(req, res, next) {
  let token = req.cookies?.[CSRF_COOKIE];
  if (!token || typeof token !== 'string' || token.length < 32) {
    token = crypto.randomBytes(24).toString('hex');
    res.cookie(CSRF_COOKIE, token, {
      httpOnly: false, // Readable by same-origin client JS to echo in x-csrf-token header
      sameSite: 'lax',
      secure: env.cookieSecure,
      path: '/',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
  }
  req.csrfTokenValue = token;
  next();
}

function verifyCsrf(req, res, next) {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return next();
  }
  const fullPath = (req.originalUrl || req.url || req.path || '').split('?')[0];
  if (EXEMPT_PREFIXES.some((p) => fullPath.startsWith(p))) {
    return next();
  }

  const cookieToken = req.cookies?.[CSRF_COOKIE];
  const headerToken = req.headers['x-csrf-token'];

  if (!cookieToken || !headerToken || typeof headerToken !== 'string') {
    return res.status(403).json({
      error: 'Missing CSRF security token. Refresh the page and try again.',
      code: 'CSRF_MISSING',
    });
  }

  const a = Buffer.from(cookieToken);
  const b = Buffer.from(headerToken);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(403).json({
      error: 'Invalid CSRF security token.',
      code: 'CSRF_INVALID',
    });
  }

  if (req.session && req.session.csrf_secret) {
    const sessHeader = req.headers['x-session-csrf'];
    if (sessHeader && sessHeader !== req.session.csrf_secret) {
      return res.status(403).json({
        error: 'Session CSRF mismatch.',
        code: 'CSRF_SESSION_MISMATCH',
      });
    }
  }

  return next();
}

module.exports = { CSRF_COOKIE, ensureCsrfCookie, verifyCsrf };
