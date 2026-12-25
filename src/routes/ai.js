const express = require('express');
const { askSettloAssistant } = require('../services/aiService');
const { createRateLimiter } = require('../middleware/rateLimit');
const { cleanStr } = require('../middleware/validate');

const router = express.Router();
const aiLimiter = createRateLimiter({ windowMs: 60_000, max: 15, keyPrefix: 'ai' });

router.post('/chat', aiLimiter, async (req, res, next) => {
  try {
    const message = cleanStr(req.body.message, 1500);
    if (!message) {
      return res.status(400).json({ error: 'Please type a question for SETTLO Assistant.' });
    }
    const history = Array.isArray(req.body.history) ? req.body.history : [];
    const result = await askSettloAssistant({ message, history });
    return res.json(result);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
