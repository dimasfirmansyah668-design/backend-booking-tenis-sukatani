/**
 * Pure helpers for the Telegram payment bot: message formatting, inline
 * keyboards, callback parsing, and command parsing. HTTP-agnostic so the
 * behaviour is easy to unit test.
 */

const CALLBACK_PATTERN = /^pay:(approve|reject):(\d+)$/;

function formatRupiahId(amount) {
  const value = Number(amount);
  if (!Number.isFinite(value)) return 'Rp0';
  return `Rp${Math.round(value).toLocaleString('id-ID')}`;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** Telegram inline keyboard for a single payment (approve / reject). */
function buildPaymentKeyboard(paymentId) {
  return {
    inline_keyboard: [[
      { text: '✅ Verifikasi', callback_data: `pay:approve:${paymentId}` },
      { text: '❌ Tolak', callback_data: `pay:reject:${paymentId}` },
    ]],
  };
}

/** Parse "pay:approve:12" into { action: 'approve', paymentId: 12 }. */
function parseCallbackData(data) {
  const match = String(data ?? '').trim().match(CALLBACK_PATTERN);
  if (!match) return null;
  return { action: match[1], paymentId: Number(match[2]) };
}

/** Parse "/pending@MyBot 5" into { command: 'pending', args: ['5'] }. */
function parseCommand(text) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed.startsWith('/')) return null;
  const [rawCommand, ...args] = trimmed.split(/\s+/);
  const command = rawCommand.slice(1).split('@')[0].toLowerCase();
  return { command, args };
}

/** Split "123, 456;-100" into normalized chat id strings. */
function extractChatIds(value) {
  if (value == null) return [];
  const items = Array.isArray(value) ? value : String(value).split(/[\s,;]+/);
  const seen = new Set();
  const ids = [];
  for (const item of items) {
    const id = String(item).trim();
    if (!/^-?\d+$/.test(id) || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

function isAllowedChat(chatId, allowedIds) {
  if (chatId == null) return false;
  return extractChatIds(allowedIds).includes(String(chatId));
}

function maskSecret(secret) {
  if (!secret) return '';
  const text = String(secret);
  const tail = text.length > 4 ? text.slice(-4) : '';
  return `••••••••${tail}`;
}

function maskToken(token) {
  if (!token) return '';
  const text = String(token);
  const colon = text.indexOf(':');
  if (colon > 0) {
    const head = text.slice(0, Math.min(colon, 6));
    const tail = text.slice(-4);
    return `${head}••••••••${tail}`;
  }
  return `••••••••${text.slice(-4)}`;
}

function formatDateId(date) {
  if (!date) return '—';
  try {
    return new Date(date).toLocaleDateString('id-ID', {
      day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Jakarta',
    });
  } catch {
    return String(date);
  }
}

/**
 * Build the HTML message shown to admins for an invoice. `payment` must be a
 * Payment instance/JSON with booking/user/lapangan available (or passed in).
 */
function buildPaymentMessage(payment, { heading = '💳 Pembayaran QRIS', booking, user, lapangan } = {}) {
  const bookingRow = booking || payment.booking || {};
  const userRow = user || bookingRow.user || {};
  const court = lapangan || bookingRow.lapangan || {};

  const lines = [
    `<b>${escapeHtml(heading)}</b>`,
    `Invoice: <code>${escapeHtml(payment.invoice)}</code>`,
    `Order ID: <code>${escapeHtml(payment.order_id)}</code>`,
    `Pelanggan: ${escapeHtml(userRow.nama || '—')}`,
    `Lapangan: ${escapeHtml(court.nama || '—')}`,
    `Jadwal: ${escapeHtml(formatDateId(bookingRow.tanggal))} ${escapeHtml(bookingRow.jam_mulai || '')}–${escapeHtml(bookingRow.jam_selesai || '')}`,
    `Nominal dasar: ${formatRupiahId(payment.base_amount)}`,
    `Kode unik: +${Number(payment.unique_code) || 0}`,
    `<b>Total tagihan: ${formatRupiahId(payment.payable_amount)}</b>`,
    `Status: ${escapeHtml(payment.status)}`,
  ];

  if (payment.verified_by) lines.push(`Diverifikasi oleh: ${escapeHtml(payment.verified_by)}`);
  if (payment.rejection_reason) lines.push(`Alasan: ${escapeHtml(payment.rejection_reason)}`);

  return lines.join('\n');
}

function buildPendingMessage(payment) {
  return buildPaymentMessage(payment, { heading: '⏳ Invoice Menunggu Pembayaran' });
}

function buildStatusMessage(stats = {}) {
  return [
    '<b>📊 Status Pembayaran QRIS</b>',
    `Menunggu Bayar: ${Number(stats.menungguBayar) || 0}`,
    `Menunggu Verifikasi: ${Number(stats.menungguVerifikasi) || 0}`,
    `Terverifikasi: ${Number(stats.terverifikasi) || 0}`,
    `Ditolak: ${Number(stats.ditolak) || 0}`,
  ].join('\n');
}

function buildTelegramWebhookUrl(baseUrl) {
  const base = String(baseUrl || '').replace(/\/$/, '');
  return `${base}/api/payments/telegram/webhook`;
}

module.exports = {
  formatRupiahId,
  escapeHtml,
  buildPaymentKeyboard,
  parseCallbackData,
  parseCommand,
  extractChatIds,
  isAllowedChat,
  maskSecret,
  maskToken,
  formatDateId,
  buildPaymentMessage,
  buildPendingMessage,
  buildStatusMessage,
  buildTelegramWebhookUrl,
};
