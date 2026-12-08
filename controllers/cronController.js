const { safeCompareSecret } = require('../utils/qrisWebhook');
const { sendH1Reminders } = require('../services/reminderService');

function getProvidedSecret(req) {
  const header = req.get('authorization') || '';
  if (header.toLowerCase().startsWith('bearer ')) return header.slice(7).trim();

  const direct = req.get('x-cron-secret');
  if (direct) return direct;

  return String(req.query?.secret || '');
}

/**
 * GET /api/cron/reminder-h1
 * Triggered by Vercel Cron (Authorization: Bearer <CRON_SECRET>) or manually.
 * Vercel automatically sends the CRON_SECRET env value as a Bearer token.
 */
exports.reminderH1 = async (req, res) => {
  try {
    const expected = process.env.CRON_SECRET || '';
    if (!expected) {
      return res.status(503).json({ ok: false, message: 'CRON_SECRET belum diatur di environment.' });
    }
    if (!safeCompareSecret(getProvidedSecret(req), expected)) {
      return res.status(401).json({ ok: false, message: 'Secret cron tidak valid.' });
    }

    const result = await sendH1Reminders();
    return res.json({ ok: true, ...result });
  } catch (error) {
    console.error('Cron reminder error:', error);
    return res.status(500).json({ ok: false, message: error.message });
  }
};
