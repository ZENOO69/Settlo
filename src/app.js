const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');
const helmet = require('helmet');
const { env } = require('./config/env');
const logger = require('./config/logger');
const { attachUser } = require('./middleware/auth');
const { ensureCsrfCookie, verifyCsrf } = require('./middleware/csrf');
const { createRateLimiter } = require('./middleware/rateLimit');

const healthRoutes = require('./routes/health');
const authRoutes = require('./routes/auth');
const publicRoutes = require('./routes/public');
const propertyRoutes = require('./routes/properties');
const foodRoutes = require('./routes/food');
const marketplaceRoutes = require('./routes/marketplace');
const paymentRoutes = require('./routes/payments');
const notificationRoutes = require('./routes/notifications');
const providerRoutes = require('./routes/provider');
const adminRoutes = require('./routes/admin');
const aiRoutes = require('./routes/ai');
const seoRoutes = require('./routes/seo');

function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  // Security headers compatible with Google Fonts, Socket.IO, Razorpay, Google Maps, Cloudinary
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", 'https://checkout.razorpay.com', 'https://maps.googleapis.com'],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
          imgSrc: ["'self'", 'data:', 'blob:', 'https://res.cloudinary.com', 'https://maps.gstatic.com', 'https://maps.googleapis.com'],
          connectSrc: ["'self'", 'ws:', 'wss:', 'https://maps.googleapis.com', 'https://api.razorpay.com', 'https://lumberjack.razorpay.com'],
          frameSrc: ["'self'", 'https://api.razorpay.com', 'https://checkout.razorpay.com'],
          objectSrc: ["'none'"],
        },
      },
      crossOriginEmbedderPolicy: false,
    })
  );

  // Strict CORS check
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && env.corsAllowedOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type,X-CSRF-Token,X-Session-CSRF');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    return next();
  });

  // Razorpay Webhook MUST receive raw Buffer body before express.json() parses anything
  app.use('/api/payments/webhook', express.raw({ type: 'application/json', limit: '1mb' }));

  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));
  app.use(cookieParser());

  // Static public assets & logo directory (never expose private_uploads!)
  app.use('/assets', express.static(path.resolve(process.cwd(), 'assets'), { maxAge: env.isProd ? '7d' : 0 }));
  app.use(express.static(path.resolve(process.cwd(), 'public'), { maxAge: env.isProd ? '1d' : 0 }));

  app.use(attachUser);
  app.use(ensureCsrfCookie);

  // Healthcheck
  app.use(healthRoutes);

  // API rate limit + CSRF check
  const apiLimiter = createRateLimiter({ windowMs: 60_000, max: 180, keyPrefix: 'api' });
  app.use('/api', apiLimiter, verifyCsrf);

  app.use('/api/auth', authRoutes);
  app.use('/api/public', publicRoutes);
  app.use('/api/properties', propertyRoutes);
  app.use('/api/food', foodRoutes);
  app.use('/api/marketplace', marketplaceRoutes);
  app.use('/api/payments', paymentRoutes);
  app.use('/api/comms', notificationRoutes);
  app.use('/api/providers', providerRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/ai', aiRoutes);

  // Public SEO pages & SSR shell
  app.use('/', seoRoutes);

  // Centralized error handler (never expose internal stack traces to clients)
  app.use((err, req, res, _next) => {
    const status = err.status || (err.name === 'MulterError' ? 400 : 500);
    logger.error('Request error', { path: req.originalUrl, method: req.method, status, error: err.message });
    if (req.originalUrl.startsWith('/api')) {
      return res.status(status).json({
        error: status >= 500 && env.isProd ? 'An unexpected server error occurred.' : err.message,
      });
    }
    return res.status(status).send('<h1>Something went wrong</h1><p><a href="/">Return to SETTLO</a></p>');
  });

  return app;
}

module.exports = { createApp };
