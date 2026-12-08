const { Op } = require('sequelize');
const { Payment, Booking } = require('../models');
const telegram = require('../services/telegramService');
const { verifyPayment, rejectPayment, ACTIVE_STATUSES } = require('../services/paymentService');
const {
  parseCallbackData,
  parseCommand,
  extractChatIds,
  isAllowedChat,
  maskSecret,
  maskToken,
  buildPaymentKeyboard,
  buildPaymentMessage,
  buildPendingMessage,
  buildStatusMessage,
  buildTelegramWebhookUrl,
} = require('../utils/telegram');
const {
  parseRawWebhookPayload,
  isIncomingPaymentNotification,
  extractAllRupiahAmountsFromNotification,
  parseRupiahAmount,
  isReasonableAmount,
  safeCompareSecret,
} = require('../utils/qrisWebhook');

const TOKEN_PATTERN = /^\d{5,}:[A-Za-z0-9_-]{20,}$/;

function sendError(res, error) {
  const statusCode = error.statusCode || 500;
  if (statusCode >= 500) console.error(error);
  return res.status(statusCode).json({ message: error.message || 'Server error' });
}

function httpError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function publicBaseUrl(req) {
  const configured = (process.env.PUBLIC_API_URL || '').trim();
  const base = configured || `${req.protocol}://${req.get('host')}`;
  return base.replace(/\/$/, '');
}

function webhookUrlFor(req) {
  return buildTelegramWebhookUrl(publicBaseUrl(req));
}

function resolveSecret(config) {
  return config.webhook_secret || process.env.TELEGRAM_WEBHOOK_SECRET || '';
}

function serializeConfig(config, req) {
  const chatIds = telegram.resolveChatIds(config);
  const token = telegram.resolveBotToken(config);
  const secret = resolveSecret(config);
  return {
    id: config.id,
    enabled: Boolean(config.enabled),
    bot_token_masked: maskToken(token),
    bot_token_set: Boolean(token),
    token_from_env: !config.bot_token && Boolean(process.env.TELEGRAM_BOT_TOKEN),
    admin_chat_id: config.admin_chat_id || '',
    chat_ids: chatIds,
    webhook_secret_masked: maskSecret(secret),
    webhook_secret_set: Boolean(secret),
    webhook_url: webhookUrlFor(req),
    webhook_header_name: 'X-Telegram-Bot-Api-Secret-Token',
    notify_on_new_invoice: Boolean(config.notify_on_new_invoice),
    notify_on_confirm: Boolean(config.notify_on_confirm),
    notify_on_verified: Boolean(config.notify_on_verified),
    notify_on_unmatched: Boolean(config.notify_on_unmatched),
    configured: telegram.isConfigured(config),
    updated_at: config.updatedAt,
  };
}

/* ── Admin configuration ─────────────────────────────────────────────── */

exports.getConfig = async (req, res) => {
  try {
    const config = await telegram.getOrCreateTelegramConfig();
    return res.json({ config: serializeConfig(config, req) });
  } catch (error) {
    return sendError(res, error);
  }
};

exports.updateConfig = async (req, res) => {
  try {
    const config = await telegram.getOrCreateTelegramConfig();
    const body = req.body || {};
    const updates = {};

    if (body.bot_token !== undefined && String(body.bot_token).trim() !== '') {
      const token = String(body.bot_token).trim();
      if (!TOKEN_PATTERN.test(token)) {
        return res.status(400).json({ message: 'Format bot token Telegram tidak valid (contoh: 123456789:AA...).' });
      }
      updates.bot_token = token;
    }

    if (body.clear_bot_token === true) updates.bot_token = null;

    if (body.admin_chat_id !== undefined) {
      const raw = String(body.admin_chat_id || '').trim();
      if (raw) {
        const ids = extractChatIds(raw);
        if (ids.length === 0) {
          return res.status(400).json({ message: 'Chat ID harus berupa angka (boleh dipisah koma).' });
        }
        updates.admin_chat_id = ids.join(',');
      } else {
        updates.admin_chat_id = '';
      }
    }

    if (body.webhook_secret !== undefined && body.webhook_secret !== null && String(body.webhook_secret).length > 0) {
      const secret = String(body.webhook_secret);
      if (secret.length < 16) {
        return res.status(400).json({ message: 'Webhook secret Telegram minimal 16 karakter.' });
      }
      updates.webhook_secret = secret;
    }

    for (const flag of ['enabled', 'notify_on_new_invoice', 'notify_on_confirm', 'notify_on_verified', 'notify_on_unmatched']) {
      if (body[flag] !== undefined) updates[flag] = Boolean(body[flag]);
    }

    await config.update(updates);
    return res.json({
      message: 'Konfigurasi Telegram berhasil disimpan.',
      config: serializeConfig(config, req),
    });
  } catch (error) {
    return sendError(res, error);
  }
};

exports.test = async (req, res) => {
  try {
    const config = await telegram.getOrCreateTelegramConfig();
    if (!telegram.isConfigured(config)) {
      return res.status(400).json({ message: 'Isi bot token dan minimal satu chat ID sebelum mengirim tes.' });
    }
    const results = await telegram.sendTestMessage();
    const ok = results.some((result) => result.ok);
    return res.status(ok ? 200 : 502).json({
      message: ok ? 'Pesan tes terkirim.' : 'Telegram menolak pesan tes.',
      results,
    });
  } catch (error) {
    return sendError(res, error);
  }
};

exports.setWebhook = async (req, res) => {
  try {
    const config = await telegram.getOrCreateTelegramConfig();
    if (!telegram.resolveBotToken(config)) {
      return res.status(400).json({ message: 'Bot token Telegram belum diisi.' });
    }
    const secret = resolveSecret(config);
    if (!secret) {
      return res.status(400).json({ message: 'Simpan webhook secret minimal 16 karakter terlebih dahulu.' });
    }

    const url = webhookUrlFor(req);
    if (!/^https:\/\//i.test(url)) {
      return res.status(400).json({
        message: 'Telegram mewajibkan URL webhook HTTPS publik. Set PUBLIC_API_URL ke domain HTTPS (atau tunnel seperti ngrok/Cloudflare).',
        webhook_url: url,
      });
    }

    const result = await telegram.setWebhook({ url, secret });
    if (!result?.ok) {
      return res.status(502).json({
        message: `Gagal memasang webhook Telegram: ${result?.description || 'tidak diketahui'}`,
        webhook_url: url,
        result,
      });
    }
    return res.json({ message: 'Webhook Telegram berhasil dipasang.', webhook_url: url, result });
  } catch (error) {
    return sendError(res, error);
  }
};

exports.deleteWebhook = async (req, res) => {
  try {
    const result = await telegram.deleteWebhook();
    return res.status(result?.ok ? 200 : 502).json({
      message: result?.ok ? 'Webhook Telegram dihapus.' : 'Gagal menghapus webhook Telegram.',
      result,
    });
  } catch (error) {
    return sendError(res, error);
  }
};

exports.webhookInfo = async (req, res) => {
  try {
    const result = await telegram.getWebhookInfo();
    return res.status(result?.ok ? 200 : 502).json({ result });
  } catch (error) {
    return sendError(res, error);
  }
};

/* ── Payment matching helpers ────────────────────────────────────────── */

async function findMatchingPayments(amounts) {
  const payments = await Payment.findAll({
    where: { status: { [Op.in]: ACTIVE_STATUSES } },
    include: [{ model: Booking, as: 'booking' }],
    order: [['createdAt', 'ASC']],
  });
  const matched = [];
  const seen = new Set();
  for (const amount of amounts) {
    const payment = payments.find((row) => {
      if (row.booking?.status === 'dibatalkan') return false;
      if (row.payable_amount === amount) return true;
      return row.unique_code === 0 && row.base_amount === amount;
    });
    if (payment && !seen.has(payment.id)) {
      seen.add(payment.id);
      matched.push(payment);
    }
  }
  return matched;
}

async function resolvePayment(identifier) {
  const raw = String(identifier ?? '').trim();
  if (!raw) return null;
  if (/^\d+$/.test(raw)) return Payment.findByPk(Number(raw));
  if (/^INV-/i.test(raw)) return Payment.findOne({ where: { invoice: raw.toUpperCase() } });
  if (/^BOOKING-/i.test(raw)) return Payment.findOne({ where: { order_id: raw.toUpperCase() } });
  return null;
}

function actorLabel(from) {
  if (!from) return 'Telegram';
  if (from.username) return `Telegram @${from.username}`;
  return `Telegram ${from.first_name || from.id || ''}`.trim();
}

/* ── Update processing (exported for tests) ──────────────────────────── */

async function handleCallbackQuery(callbackQuery, config) {
  const chatId = callbackQuery.message?.chat?.id;
  const allowed = isAllowedChat(chatId, telegram.resolveChatIds(config));

  await telegram.answerCallbackQuery(callbackQuery.id, allowed ? 'Memproses…' : 'Tidak diizinkan.');

  if (!allowed) return { handled: 'unauthorized' };

  const parsed = parseCallbackData(callbackQuery.data);
  if (!parsed) return { handled: 'invalid_callback' };

  const payment = await Payment.findByPk(parsed.paymentId);
  if (!payment) return { handled: 'not_found' };

  const actor = actorLabel(callbackQuery.from);
  const messageId = callbackQuery.message?.message_id;

  try {
    if (parsed.action === 'approve') {
      const result = await verifyPayment(payment, { verifiedBy: actor });
      const heading = result.alreadyVerified ? 'ℹ️ Sudah Terverifikasi' : '✅ Pembayaran Terverifikasi (Telegram)';
      if (messageId) {
        await telegram.editMessageText(chatId, messageId, buildPaymentMessage(result.payment, { heading }));
      }
      return { handled: 'approved', paymentId: payment.id, alreadyVerified: result.alreadyVerified };
    }

    const updated = await rejectPayment(payment, { reason: 'Ditolak via Telegram', rejectedBy: actor });
    if (messageId) {
      await telegram.editMessageText(chatId, messageId, buildPaymentMessage(updated, { heading: '⛔ Pembayaran Ditolak (Telegram)' }));
    }
    return { handled: 'rejected', paymentId: payment.id };
  } catch (error) {
    if (messageId) {
      await telegram.editMessageText(chatId, messageId, `⚠️ ${error.message}`);
    }
    return { handled: 'error', message: error.message };
  }
}

function buildHelpText(chatId, allowed) {
  return [
    '<b>🎾 Bot Pembayaran QRIS Sukatani</b>',
    `Chat ID Anda: <code>${chatId}</code>`,
    allowed
      ? 'Anda terdaftar sebagai admin. Perintah tersedia:'
      : 'Chat ID ini belum terdaftar. Simpan ID di atas pada konfigurasi Telegram di panel admin.',
    '',
    '<b>Perintah:</b>',
    '/pending — daftar invoice aktif',
    '/status — ringkasan status pembayaran',
    '/verify &lt;id|INV-xxx|BOOKING-xxx&gt; — verifikasi manual',
    '/reject &lt;id&gt; &lt;alasan&gt; — tolak pembayaran',
    '',
    'Kirim teks notifikasi dana masuk (mis. <i>Rp150.001 diterima DANA Bisnis</i>) untuk mencocokkan invoice dan menampilkan tombol Verifikasi/Tolak.',
  ].join('\n');
}

async function handleForwardedNotification(text, chatId) {
  const parsed = parseRawWebhookPayload(text, 'text/plain', {});
  const combined = `${parsed.title} ${parsed.body}`;
  const amounts = extractAllRupiahAmountsFromNotification(combined);
  const explicit = parseRupiahAmount(parsed.amount);
  if (isReasonableAmount(explicit) && !amounts.includes(explicit)) amounts.unshift(explicit);

  if (!isIncomingPaymentNotification(parsed.title, parsed.body) || amounts.length === 0) {
    await telegram.sendMessage(
      'Teks tidak dikenali sebagai notifikasi dana masuk. Sertakan nominal, mis. <i>Rp150.001 diterima DANA Bisnis</i>.',
      { chatId }
    );
    return { handled: 'ignored' };
  }

  const matched = await findMatchingPayments(amounts);
  if (matched.length === 0) {
    await telegram.sendMessage(
      `Tidak ada invoice aktif dengan nominal ${amounts.map((a) => `Rp${a.toLocaleString('id-ID')}`).join(', ')}.\nGunakan /pending untuk melihat invoice aktif.`,
      { chatId }
    );
    return { handled: 'no_match', amounts };
  }

  for (const payment of matched.slice(0, 5)) {
    await telegram.sendMessage(
      buildPaymentMessage(payment, { heading: '🔎 Notifikasi Dicocokkan Manual' }),
      { chatId, replyMarkup: buildPaymentKeyboard(payment.id) }
    );
  }
  return { handled: 'matched', paymentIds: matched.map((p) => p.id), amounts };
}

async function handleMessage(message, config) {
  const chatId = message.chat?.id;
  const text = String(message.text || '');
  const allowed = isAllowedChat(chatId, telegram.resolveChatIds(config));
  const command = parseCommand(text);

  if (command && (command.command === 'start' || command.command === 'help')) {
    await telegram.sendMessage(buildHelpText(chatId, allowed), { chatId });
    return { handled: 'help' };
  }

  if (!allowed) {
    await telegram.sendMessage(
      `Chat ID <code>${chatId}</code> belum terdaftar sebagai admin. Simpan ID ini di panel admin → Pembayaran QRIS → Telegram.`,
      { chatId }
    );
    return { handled: 'unauthorized' };
  }

  if (command) {
    if (command.command === 'status') {
      const stats = await telegram.countByStatus();
      await telegram.sendMessage(buildStatusMessage(stats), { chatId });
      return { handled: 'status' };
    }

    if (command.command === 'pending') {
      const payments = await telegram.listActivePayments(10);
      if (payments.length === 0) {
        await telegram.sendMessage('Tidak ada invoice aktif saat ini.', { chatId });
      } else {
        for (const payment of payments) {
          await telegram.sendMessage(buildPendingMessage(payment), {
            chatId,
            replyMarkup: buildPaymentKeyboard(payment.id),
          });
        }
      }
      return { handled: 'pending', count: payments.length };
    }

    if (command.command === 'verify') {
      const payment = await resolvePayment(command.args[0]);
      if (!payment) {
        await telegram.sendMessage('Invoice tidak ditemukan. Gunakan /pending.', { chatId });
        return { handled: 'not_found' };
      }
      try {
        const result = await verifyPayment(payment, { verifiedBy: actorLabel(message.from) });
        await telegram.sendMessage(
          buildPaymentMessage(result.payment, { heading: '✅ Pembayaran Terverifikasi (Telegram)' }),
          { chatId }
        );
        return { handled: 'approved', paymentId: payment.id };
      } catch (error) {
        await telegram.sendMessage(`⚠️ ${error.message}`, { chatId });
        return { handled: 'error', message: error.message };
      }
    }

    if (command.command === 'reject') {
      const payment = await resolvePayment(command.args[0]);
      if (!payment) {
        await telegram.sendMessage('Invoice tidak ditemukan. Gunakan /pending.', { chatId });
        return { handled: 'not_found' };
      }
      const reason = command.args.slice(1).join(' ') || 'Ditolak via Telegram';
      try {
        const updated = await rejectPayment(payment, { reason, rejectedBy: actorLabel(message.from) });
        await telegram.sendMessage(
          buildPaymentMessage(updated, { heading: '⛔ Pembayaran Ditolak (Telegram)' }),
          { chatId }
        );
        return { handled: 'rejected', paymentId: payment.id };
      } catch (error) {
        await telegram.sendMessage(`⚠️ ${error.message}`, { chatId });
        return { handled: 'error', message: error.message };
      }
    }

    await telegram.sendMessage('Perintah tidak dikenal. Gunakan /help.', { chatId });
    return { handled: 'unknown_command' };
  }

  return handleForwardedNotification(text, chatId);
}

async function processUpdate(update, config) {
  const activeConfig = config || await telegram.getOrCreateTelegramConfig();
  if (update?.callback_query) return handleCallbackQuery(update.callback_query, activeConfig);
  if (update?.message) return handleMessage(update.message, activeConfig);
  return { handled: 'ignored' };
}

exports.processUpdate = processUpdate;

/* ── Public Telegram webhook ─────────────────────────────────────────── */

exports.receive = async (req, res) => {
  try {
    const config = await telegram.getOrCreateTelegramConfig();
    const expected = resolveSecret(config);
    const provided = req.get('x-telegram-bot-api-secret-token')
      || req.get('x-telegram-secret')
      || req.query.secret
      || '';

    if (!expected || !safeCompareSecret(provided, expected)) {
      return res.status(401).json({ ok: false, message: 'Secret webhook Telegram tidak valid.' });
    }

    const result = await processUpdate(req.preParsedBody || req.body || {}, config);
    return res.json({ ok: true, ...result });
  } catch (error) {
    console.error('Telegram webhook error:', error);
    // Always acknowledge to prevent Telegram from retrying the same update.
    return res.json({ ok: false, message: error.message });
  }
};
