const express = require('express');
const { queryOne } = require('../db/connection');
const { getIntegrationStatus } = require('../config/env');

const router = express.Router();

router.get('/healthz', (_req, res) => {
  try {
    const dbCheck = queryOne('SELECT 1 as ok');
    return res.status(200).json({
      status: 'ok',
      service: 'settlo',
      database: dbCheck?.ok === 1 ? 'connected' : 'error',
      timestamp: new Date().toISOString(),
      integrations: getIntegrationStatus(),
    });
  } catch (err) {
    return res.status(503).json({
      status: 'degraded',
      database: 'unavailable',
      error: err.message,
    });
  }
});

module.exports = router;
