const { getClientIp } = require('./validate');

function createRateLimiter({ windowMs = 60_000, max = 60, keyPrefix = 'global' } = {}) {
  const hits = new Map();

  // Periodic cleanup to avoid unbounded memory growth
  const interval = setInterval(() => {
    const now = Date.now();
    for (const [k, entry] of hits.entries()) {
      if (now - entry.start >= windowMs) {
        hits.delete(k);
      }
    }
  }, Math.max(30_000, windowMs));
  interval.unref();

  return (req, res, next) => {
    if (process.env.NODE_ENV === 'test' && process.env.DISABLE_TEST_RATE_LIMIT === 'true') {
      return next();
    }
    const key = `${keyPrefix}:${getClientIp(req)}:${req.user?.id || 'anon'}`;
    const now = Date.now();
    let entry = hits.get(key);
    if (!entry || now - entry.start >= windowMs) {
      entry = { count: 0, start: now };
      hits.set(key, entry);
    }
    entry.count += 1;
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - entry.count)));

    if (entry.count > max) {
      const retryAfter = Math.ceil((entry.start + windowMs - now) / 1000);
      res.setHeader('Retry-After', String(Math.max(1, retryAfter)));
      return res.status(429).json({
        error: 'Too many requests. Please slow down and try again shortly.',
        code: 'RATE_LIMITED',
        retryAfterSeconds: Math.max(1, retryAfter),
      });
    }
    return next();
  };
}

module.exports = { createRateLimiter };
