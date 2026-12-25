const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

function toBool(val, fallback = false) {
  if (val === undefined || val === null || val === '') return fallback;
  return String(val).toLowerCase() === 'true' || val === '1';
}

const nodeEnv = process.env.NODE_ENV || 'development';
const isProd = nodeEnv === 'production';

const rawAppUrl = (process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/+$/, '');
const sessionSecret = process.env.SESSION_SECRET || '';

if (isProd && (!sessionSecret || sessionSecret.length < 32 || sessionSecret.includes('replace-with-strong'))) {
  throw new Error('FATAL: SESSION_SECRET must be set to at least 32 random characters in production.');
}

const effectiveSessionSecret = sessionSecret && !sessionSecret.includes('replace-with-strong')
  ? sessionSecret
  : 'dev-only-settlo-insecure-session-secret-change-me';

const env = {
  nodeEnv,
  isProd,
  port: Number(process.env.PORT || 3000),
  appUrl: rawAppUrl,
  databasePath: path.resolve(process.cwd(), process.env.DATABASE_PATH || './data/settlo.sqlite'),
  backupDir: path.resolve(process.cwd(), process.env.BACKUP_DIR || './data/backups'),
  privateUploadDir: path.resolve(process.cwd(), process.env.PRIVATE_UPLOAD_DIR || './private_uploads'),
  publicUploadDir: path.resolve(process.cwd(), './public/uploads'),
  sessionSecret: effectiveSessionSecret,
  cookieSecure: toBool(process.env.COOKIE_SECURE, rawAppUrl.startsWith('https://') || isProd),
  corsAllowedOrigins: (process.env.CORS_ALLOWED_ORIGINS || rawAppUrl)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  adminEmail: (process.env.ADMIN_EMAIL || '').trim().toLowerCase(),
  adminPassword: process.env.ADMIN_PASSWORD || '',
  googleMapsBrowserKey: (process.env.GOOGLE_MAPS_BROWSER_KEY || '').trim(),
  googleMapsServerKey: (process.env.GOOGLE_MAPS_SERVER_KEY || '').trim(),
  cloudinary: {
    cloudName: (process.env.CLOUDINARY_CLOUD_NAME || '').trim(),
    apiKey: (process.env.CLOUDINARY_API_KEY || '').trim(),
    apiSecret: (process.env.CLOUDINARY_API_SECRET || '').trim(),
  },
  razorpay: {
    keyId: (process.env.RAZORPAY_KEY_ID || '').trim(),
    keySecret: (process.env.RAZORPAY_KEY_SECRET || '').trim(),
    webhookSecret: (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim(),
  },
  nvidia: {
    apiKey: (process.env.NVIDIA_API_KEY || '').trim(),
    model: (process.env.NVIDIA_MODEL || 'meta/llama-3.1-70b-instruct').trim(),
  },
  resend: {
    apiKey: (process.env.RESEND_API_KEY || '').trim(),
    emailFrom: (process.env.EMAIL_FROM || 'SETTLO <no-reply@settlo.in>').trim(),
  },
};

function getIntegrationStatus() {
  const razorpayConfigured = Boolean(env.razorpay.keyId && env.razorpay.keySecret);
  const razorpayIsTestMode = env.razorpay.keyId.startsWith('rzp_test_');
  const razorpayIsLiveBlocked = razorpayConfigured && !razorpayIsTestMode && !toBool(process.env.ALLOW_LIVE_RAZORPAY, false);

  return {
    googleMapsBrowser: {
      configured: Boolean(env.googleMapsBrowserKey),
      mode: env.googleMapsBrowserKey ? 'google_maps_js' : 'manual_and_haversine',
    },
    googleMapsServer: {
      configured: Boolean(env.googleMapsServerKey),
      mode: env.googleMapsServerKey ? 'places_and_routes_v2' : 'database_and_haversine',
    },
    cloudinary: {
      configured: Boolean(env.cloudinary.cloudName && env.cloudinary.apiKey && env.cloudinary.apiSecret),
      mode: env.cloudinary.cloudName && env.cloudinary.apiKey && env.cloudinary.apiSecret ? 'cloudinary' : 'validated_local_storage',
    },
    razorpay: {
      configured: razorpayConfigured && !razorpayIsLiveBlocked,
      mode: !razorpayConfigured ? 'unconfigured' : razorpayIsTestMode ? 'test_mode' : (razorpayIsLiveBlocked ? 'live_disabled_until_approved' : 'live_mode'),
      webhookConfigured: Boolean(env.razorpay.webhookSecret),
      keyId: razorpayConfigured && !razorpayIsLiveBlocked ? env.razorpay.keyId : null,
    },
    nvidiaNim: {
      configured: Boolean(env.nvidia.apiKey),
      model: env.nvidia.model,
    },
    email: {
      configured: Boolean(env.resend.apiKey),
      provider: env.resend.apiKey ? 'resend' : 'unconfigured',
    },
  };
}

module.exports = { env, getIntegrationStatus };
