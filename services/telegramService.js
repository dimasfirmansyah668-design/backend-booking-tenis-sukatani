const { Op } = require('sequelize');
const { sequelize, TelegramConfig, Payment, Booking, User, Lapangan } = require('../models');
const {
  buildPaymentMessage,
  buildPaymentKeyboard,
  buildTelegramWebhookUrl,
  extractChatIds,
  maskToken,
} = require('../utils/telegram');

const API_BASE = 'https://api.telegram.org';

/**
 * Resolve the active bot token. Database value wins over environment so admins
 * can rotate credentials from the panel.
 */
function resolveBotToken(config) {
  return String(config?.bot_token || process.env.TELEGRAM_BOT_TOKEN || '').trim();
}

function resolveChatIds(config) {
  const value = config?.admin_chat_id || process.env.TELEGRAM_ADMIN_CHAT_ID || '';
  return extractChatIds(value);
}

function isConfigured(config) {
  return Boolean(resolveBotToken(config) && resolveChatIds(config).length > 0);
}

async function getOrCreateTelegramConfig() {
  const [config] = await TelegramConfig.findOrCreate({
    where: { id: 'default' },
    defaults: { id: 'default' },
  });
  return config;
}

/**
 * Low-level Telegram Bot API call. Never throws; returns Telegram's JSON body or
 * a `{ ok: false, description }` object so callers can stay resilient.
 */
async function callTelegram(method, payload = {}, { token } = {}) {
  let botToken = token;
  if (!botToken) {
    const config = await getOrCreateTelegramConfig();
    botToken = resolveBotToken(config);
  }
  if (!botToken) {
    return { ok: false, description: 'Bot token Telegram belum dikonfigurasi.' };
  }

  try {
    const response = await fetch(`${API_BASE}/bot${botToken}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
    });
    const json = await response.json().catch(() => null);
    return json || { ok: false, description: `Respons Telegram tidak valid (HTTP ${response.status}).` };
  } catch (error) {
    return { ok: false, description: error.message };
  }
}

async function sendMessage(text, { chatId, replyMarkup, disablePreview = true } = {}) {
  const payload = {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: disablePreview,
  };
  if (replyMarkup) payload.reply_markup = replyMarkup;
  return callTelegram('sendMessage', payload);
}

/**
 * Send one message per configured admin chat. Returns per-chat results (useful
 * for the "Kirim Tes" button) and never throws.
 */
async function notifyAdmins(text, { replyMarkup } = {}) {
  const config = await getOrCreateTelegramConfig();
  if (!config.enabled) return [];
  const chatIds = resolveChatIds(config);
  const results = [];
  for (const chatId of chatIds) {
    const result = await sendMessage(text, { chatId, replyMarkup });
    results.push({ chatId, ok: Boolean(result?.ok), description: result?.description });
  }
  return results;
}

/**
 * Format and push a payment update to admins. `kind` maps to the per-event
 * notification toggles; unknown kinds always send.
 */
async function notifyPayment(paymentOrId, { heading, kind = 'always', includeButtons = false, booking, user, lapangan } = {}) {
  try {
    const config = await getOrCreateTelegramConfig();
    if (!config.enabled || !isConfigured(config)) return [];

    if (kind === 'new_invoice' && !config.notify_on_new_invoice) return [];
    if (kind === 'confirm' && !config.notify_on_confirm) return [];
    if (kind === 'verified' && !config.notify_on_verified) return [];
    if (kind === 'unmatched' && !config.notify_on_unmatched) return [];

    let payment = paymentOrId;
    if (typeof paymentOrId === 'number' || typeof paymentOrId === 'string') {
      payment = await Payment.findByPk(paymentOrId, {
        include: [{
          model: Booking,
          as: 'booking',
          include: [
            { model: User, as: 'user', attributes: ['id', 'nama'] },
            { model: Lapangan, as: 'lapangan', attributes: ['id', 'nama'] },
          ],
        }],
      });
    }
    if (!payment) return [];

    const text = buildPaymentMessage(payment, {
      heading: heading || '💳 Pembayaran QRIS',
      booking: booking || payment.booking,
      user: user || payment.booking?.user,
      lapangan: lapangan || payment.booking?.lapangan,
    });
    const replyMarkup = includeButtons ? buildPaymentKeyboard(payment.id) : undefined;
    return await notifyAdmins(text, { replyMarkup });
  } catch (error) {
    console.error('Gagal mengirim notifikasi Telegram:', error.message);
    return [];
  }
}

async function notifyUnmatchedPayment({ amount, sourceApp, title, body }) {
  try {
    const config = await getOrCreateTelegramConfig();
    if (!config.enabled || !config.notify_on_unmatched) return [];
    const lines = [
      '<b>⚠️ Dana Masuk Tidak Cocok</b>',
      `Nominal terdeteksi: ${amount ? `Rp${Number(amount).toLocaleString('id-ID')}` : '—'}`,
      `Sumber: ${sourceApp || 'Tidak diketahui'}`,
      title ? `Judul: ${title}` : null,
      body ? `Isi: ${String(body).slice(0, 300)}` : null,
      '',
      'Tidak ada invoice aktif dengan nominal tersebut. Cek manual di panel admin.',
    ].filter(Boolean);
    return await notifyAdmins(lines.join('\n'));
  } catch (error) {
    console.error('Gagal mengirim notifikasi unmatched Telegram:', error.message);
    return [];
  }
}

async function sendTestMessage() {
  const config = await getOrCreateTelegramConfig();
  const chatIds = resolveChatIds(config);
  const results = [];
  for (const chatId of chatIds) {
    const result = await sendMessage(
      '<b>🔔 Tes notifikasi Telegram</b>\nBot pembayaran QRIS berhasil terhubung.',
      { chatId }
    );
    results.push({ chatId, ok: Boolean(result?.ok), description: result?.description });
  }
  return results;
}

function buildWebhookUrl(baseUrl) {
  return buildTelegramWebhookUrl(baseUrl);
}

async function setWebhook({ url, secret }) {
  const payload = {
    url,
    allowed_updates: ['message', 'callback_query'],
    drop_pending_updates: false,
  };
  if (secret) payload.secret_token = secret;
  return callTelegram('setWebhook', payload);
}

async function deleteWebhook() {
  return callTelegram('deleteWebhook', { drop_pending_updates: false });
}

async function getWebhookInfo() {
  return callTelegram('getWebhookInfo', {});
}

async function answerCallbackQuery(callbackQueryId, text) {
  return callTelegram('answerCallbackQuery', { callback_query_id: callbackQueryId, text, show_alert: false });
}

async function editMessageText(chatId, messageId, text, replyMarkup) {
  const payload = { chat_id: chatId, message_id: messageId, text, parse_mode: 'HTML' };
  if (replyMarkup) payload.reply_markup = replyMarkup;
  return callTelegram('editMessageText', payload);
}

async function countByStatus() {
  const rows = await Payment.findAll({
    attributes: ['status', [sequelize.fn('COUNT', sequelize.col('id')), 'total']],
    group: ['status'],
    raw: true,
  });
  const stats = { menungguBayar: 0, menungguVerifikasi: 0, terverifikasi: 0, ditolak: 0 };
  for (const row of rows) {
    if (row.status === 'Menunggu Bayar') stats.menungguBayar = Number(row.total);
    if (row.status === 'Menunggu Verifikasi') stats.menungguVerifikasi = Number(row.total);
    if (row.status === 'Terverifikasi') stats.terverifikasi = Number(row.total);
    if (row.status === 'Ditolak') stats.ditolak = Number(row.total);
  }
  return stats;
}

async function listActivePayments(limit = 10) {
  return Payment.findAll({
    where: { status: { [Op.in]: Payment.ACTIVE_STATUSES } },
    include: [{
      model: Booking,
      as: 'booking',
      include: [
        { model: User, as: 'user', attributes: ['id', 'nama'] },
        { model: Lapangan, as: 'lapangan', attributes: ['id', 'nama'] },
      ],
    }],
    order: [['createdAt', 'ASC']],
    limit,
  });
}

module.exports = {
  getOrCreateTelegramConfig,
  resolveBotToken,
  resolveChatIds,
  isConfigured,
  maskToken,
  sendMessage,
  notifyAdmins,
  notifyPayment,
  notifyUnmatchedPayment,
  sendTestMessage,
  buildWebhookUrl,
  setWebhook,
  deleteWebhook,
  getWebhookInfo,
  answerCallbackQuery,
  editMessageText,
  countByStatus,
  listActivePayments,
};
