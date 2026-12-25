const crypto = require('crypto');

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function cleanStr(val, maxLen = 500) {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function isValidEmail(email) {
  return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) && email.trim().length <= 190;
}

function isValidPhone(phone) {
  if (!phone) return false;
  const digits = String(phone).replace(/[\s\-+]/g, '');
  return /^(91)?[6-9]\d{9}$/.test(digits);
}

function toPosInt(val, fallback = null) {
  const n = Number(val);
  if (!Number.isInteger(n) || n <= 0) return fallback;
  return n;
}

function toNonNegInt(val, fallback = null) {
  const n = Number(val);
  if (!Number.isInteger(n) || n < 0) return fallback;
  return n;
}

function parsePagination(query, defaultLimit = 12, maxLimit = 50) {
  const page = Math.max(1, Number.parseInt(query.page || '1', 10) || 1);
  const limit = Math.min(maxLimit, Math.max(1, Number.parseInt(query.limit || String(defaultLimit), 10) || defaultLimit));
  return { page, limit, offset: (page - 1) * limit };
}

function slugify(text) {
  const base = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || 'item';
  return `${base}-${crypto.randomBytes(3).toString('hex')}`;
}

function formatIST(isoString) {
  if (!isoString) return '';
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(isoString));
  } catch {
    return isoString;
  }
}

function formatINR(paise) {
  const rupees = Math.round(Number(paise || 0) / 100);
  return '₹' + rupees.toLocaleString('en-IN');
}

function getClientIp(req) {
  const xf = req.headers['x-forwarded-for'];
  if (typeof xf === 'string' && xf.length > 0) {
    return xf.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || req.ip || 'unknown';
}

function haversineKm(lat1, lon1, lat2, lon2) {
  if ([lat1, lon1, lat2, lon2].some((v) => typeof v !== 'number' || Number.isNaN(v))) return null;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

module.exports = {
  escapeHtml,
  cleanStr,
  isValidEmail,
  isValidPhone,
  toPosInt,
  toNonNegInt,
  parsePagination,
  slugify,
  formatIST,
  formatINR,
  getClientIp,
  haversineKm,
};
