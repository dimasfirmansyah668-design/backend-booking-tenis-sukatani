const express = require('express');
const router = express.Router();
const webhookController = require('../controllers/webhookController');
const telegramController = require('../controllers/telegramController');
const webhookRateLimit = require('../middlewares/webhookRateLimit');

// Some serverless platforms (Vercel) parse the body before the app runs. Keep a
// copy so the raw text parser never loses a valid MacroDroid payload.
function preservePreParsedBody(req, res, next) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    req.preParsedBody = req.body;
  }
  next();
}

// Public webhook target. Mounted before the global JSON parser so MacroDroid
// payloads (including invalid JSON with raw newlines) can be handled manually.
router.get('/webhook/qris-notification', webhookController.health);
router.post(
  '/webhook/qris-notification',
  webhookRateLimit,
  preservePreParsedBody,
  express.text({ type: () => true, limit: '64kb' }),
  webhookController.receive
);

// Telegram bot webhook. Telegram sends JSON, so parse it locally (this router is
// mounted before the global body parsers to keep the QRIS raw-text handling).
router.post(
  '/telegram/webhook',
  webhookRateLimit,
  preservePreParsedBody,
  express.json({ limit: '256kb' }),
  telegramController.receive
);

module.exports = router;
