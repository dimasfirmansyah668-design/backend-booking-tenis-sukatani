/**
 * Local/traditional server bootstrap.
 *
 * Vercel does NOT run this file: it detects `app.js`/`server.js`, which export
 * the Express app, and wraps it as a single serverless function. Schema setup
 * and the H-1 cron therefore live only here (local) — in production use the
 * `db:sync` script once and Vercel Cron (`/api/cron/reminder-h1`).
 */
require('dotenv').config();

const cron = require('node-cron');

const app = require('./app');
const { sequelize } = require('./models');
const { sendH1Reminders } = require('./services/reminderService');

function scheduleH1Reminder() {
  // Runs daily at 08:00 WIB (server local time).
  cron.schedule('0 8 * * *', async () => {
    try {
      const result = await sendH1Reminders();
      console.log(`[cron] Reminder H-1 selesai: ${result.sent} pesan, ${result.failed} gagal.`);
    } catch (error) {
      console.error('[cron] Reminder H-1 error:', error.message);
    }
  });
}

async function start() {
  await sequelize.sync({ alter: false });
  console.log('Database connected');

  const PORT = process.env.PORT || 5000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`API Health: http://localhost:${PORT}/api/health`);
  });

  scheduleH1Reminder();
}

start().catch((error) => {
  console.error('Database connection error:', error);
  process.exitCode = 1;
});
