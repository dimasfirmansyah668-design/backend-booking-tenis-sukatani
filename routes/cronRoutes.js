const router = require('express').Router();
const cronController = require('../controllers/cronController');

// Vercel Cron entry point. Auth is a constant-time CRON_SECRET comparison.
router.get('/reminder-h1', cronController.reminderH1);

module.exports = router;
