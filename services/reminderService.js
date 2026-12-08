const { Booking, User, Lapangan } = require('../models');
const { sendWhatsApp, notifReminderH1 } = require('./whatsappService');

/**
 * Send H-1 WhatsApp reminders for tomorrow's confirmed bookings.
 * Shared by the local node-cron scheduler and the Vercel Cron endpoint.
 * Never throws for individual bookings; returns a summary.
 */
async function sendH1Reminders() {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tomorrowStr = tomorrow.toISOString().split('T')[0];

  const bookings = await Booking.findAll({
    where: { tanggal: tomorrowStr, status: 'dikonfirmasi' },
    include: [
      { model: User, as: 'user' },
      { model: Lapangan, as: 'lapangan' },
    ],
  });

  let sent = 0;
  let failed = 0;

  for (const booking of bookings) {
    try {
      const msg = notifReminderH1(booking.user, booking.lapangan, booking);
      await sendWhatsApp(booking.user.no_hp, msg);
      sent += 1;
    } catch (error) {
      failed += 1;
      console.error(`[reminder] Gagal ke booking #${booking.id}:`, error.message);
    }
  }

  return { date: tomorrowStr, total: bookings.length, sent, failed };
}

/**
 * Convenience helper used by tests/tools.
 */
async function countTomorrowConfirmedBookings() {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tomorrowStr = tomorrow.toISOString().split('T')[0];
  return Booking.count({
    where: { tanggal: tomorrowStr, status: 'dikonfirmasi' },
  });
}

module.exports = { sendH1Reminders, countTomorrowConfirmedBookings };
