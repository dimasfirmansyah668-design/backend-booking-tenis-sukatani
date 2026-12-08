const {
  Booking,
  Payment,
  PaymentWebhookLog,
  User,
  Lapangan,
} = require('../models');
const {
  getOrCreateConfig,
  ensurePaymentForBooking,
  regenerateUnpaidPayments,
  confirmCustomerPayment,
  verifyPayment,
  rejectPayment,
  withQrDataUrl,
} = require('../services/paymentService');
const { SUPPORTED_PROVIDER_MODES } = require('../services/qris');
const { notifyPayment } = require('../services/telegramService');
const { verifyQrisCrc, extractMerchantMetadata } = require('../utils/qris');

const PROVIDER_MODES = ['static-dynamic-webhook', 'midtrans', 'xendit', 'tripay'];

function sendError(res, error) {
  const statusCode = error.statusCode || 500;
  if (statusCode >= 500) console.error(error);
  return res.status(statusCode).json({ message: error.message || 'Server error' });
}

function maskSecret(secret) {
  if (!secret) return '';
  const tail = secret.length > 4 ? secret.slice(-4) : '';
  return `••••••••${tail}`;
}

function buildWebhookUrl(req) {
  const base = (process.env.PUBLIC_API_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
  return `${base}/api/payments/webhook/qris-notification`;
}

function serializeConfig(config, req) {
  return {
    id: config.id,
    provider_mode: config.provider_mode,
    static_qris_payload: config.static_qris_payload || '',
    merchant_name: config.merchant_name || '',
    merchant_nmid: config.merchant_nmid || '',
    webhook_secret_masked: maskSecret(config.webhook_secret),
    webhook_secret_set: Boolean(config.webhook_secret),
    webhook_url: buildWebhookUrl(req),
    webhook_header_name: 'x-webhook-secret',
    qris_configured: Boolean(config.static_qris_payload),
    updated_at: config.updatedAt,
  };
}

/** GET /api/payments/booking/:bookingId — customer payment page data. */
exports.getForBooking = async (req, res) => {
  try {
    const booking = await Booking.findByPk(req.params.bookingId, {
      include: [
        { model: User, as: 'user', attributes: ['id', 'nama', 'email', 'no_hp'] },
        { model: Lapangan, as: 'lapangan' },
      ],
    });

    if (!booking) return res.status(404).json({ message: 'Booking tidak ditemukan.' });
    if (req.user.role !== 'admin' && req.user.id !== booking.user_id) {
      return res.status(403).json({ message: 'Akses ditolak.' });
    }

    const payment = await ensurePaymentForBooking(booking);
    const paymentView = await withQrDataUrl(payment);
    const config = await getOrCreateConfig();

    return res.json({
      booking,
      payment: paymentView,
      merchant: {
        name: config.merchant_name || '',
        nmid: config.merchant_nmid || payment.nmid || '',
      },
      qris_configured: Boolean(config.static_qris_payload && payment.dynamic_qris_payload),
    });
  } catch (error) {
    return sendError(res, error);
  }
};

/** POST /api/payments/booking/:bookingId/confirm — "Saya Sudah Bayar". */
exports.confirmByCustomer = async (req, res) => {
  try {
    const payment = await confirmCustomerPayment({
      bookingId: req.params.bookingId,
      userId: req.user.id,
    });

    if (payment.status === 'Menunggu Verifikasi') {
      notifyPayment(payment.id, {
        heading: '📩 Konfirmasi "Saya Sudah Bayar"',
        kind: 'confirm',
        includeButtons: true,
      }).catch(() => {});
    }

    return res.json({
      message: payment.status === 'Terverifikasi'
        ? 'Pembayaran sudah terverifikasi.'
        : 'Konfirmasi diterima. Admin akan memverifikasi pembayaran Anda.',
      payment,
    });
  } catch (error) {
    return sendError(res, error);
  }
};

/** GET /api/payments/config — admin (secret masked). */
exports.getConfig = async (req, res) => {
  try {
    const config = await getOrCreateConfig();
    return res.json({ config: serializeConfig(config, req) });
  } catch (error) {
    return sendError(res, error);
  }
};

/** PUT /api/payments/config — admin. */
exports.updateConfig = async (req, res) => {
  try {
    const config = await getOrCreateConfig();
    const {
      provider_mode,
      static_qris_payload,
      merchant_name,
      merchant_nmid,
      webhook_secret,
    } = req.body || {};

    const updates = {};

    if (provider_mode !== undefined) {
      if (!PROVIDER_MODES.includes(provider_mode)) {
        return res.status(400).json({ message: 'provider_mode tidak valid.' });
      }
      if (!SUPPORTED_PROVIDER_MODES.includes(provider_mode)) {
        return res.status(400).json({
          message: `Provider "${provider_mode}" belum diimplementasikan. Gunakan static-dynamic-webhook.`,
        });
      }
      updates.provider_mode = provider_mode;
    }

    if (static_qris_payload !== undefined) {
      const payload = String(static_qris_payload || '').trim();
      if (payload) {
        try {
          if (!verifyQrisCrc(payload)) {
            return res.status(400).json({ message: 'CRC QRIS statis tidak valid. Periksa kembali payload merchant.' });
          }
          const metadata = extractMerchantMetadata(payload);
          updates.static_qris_payload = payload;
          if (merchant_name !== undefined) updates.merchant_name = String(merchant_name || '');
          else if (metadata.merchantName) updates.merchant_name = metadata.merchantName;
          if (merchant_nmid !== undefined) updates.merchant_nmid = String(merchant_nmid || '');
          else if (metadata.nmid) updates.merchant_nmid = metadata.nmid;
        } catch (error) {
          return res.status(400).json({ message: `Payload QRIS tidak valid: ${error.message}` });
        }
      } else {
        updates.static_qris_payload = null;
      }
    }

    if (merchant_name !== undefined && updates.merchant_name === undefined) {
      updates.merchant_name = String(merchant_name || '');
    }
    if (merchant_nmid !== undefined && updates.merchant_nmid === undefined) {
      updates.merchant_nmid = String(merchant_nmid || '');
    }

    if (webhook_secret !== undefined && webhook_secret !== null && String(webhook_secret).length > 0) {
      const secret = String(webhook_secret);
      if (secret.length < 16) {
        return res.status(400).json({ message: 'Webhook secret minimal 16 karakter.' });
      }
      updates.webhook_secret = secret;
    }

    await config.update(updates);
    const regeneration = await regenerateUnpaidPayments();

    return res.json({
      message: 'Konfigurasi QRIS berhasil diperbarui.',
      config: serializeConfig(config, req),
      regenerated_payments: regeneration,
    });
  } catch (error) {
    return sendError(res, error);
  }
};

/** GET /api/payments — admin invoice list. */
exports.listPayments = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const where = {};
    if (req.query.status) where.status = req.query.status;

    const { count, rows } = await Payment.findAndCountAll({
      where,
      include: [{
        model: Booking,
        as: 'booking',
        include: [
          { model: User, as: 'user', attributes: ['id', 'nama', 'email', 'no_hp'] },
          { model: Lapangan, as: 'lapangan', attributes: ['id', 'nama'] },
        ],
      }],
      order: [['createdAt', 'DESC']],
      limit,
      offset: (page - 1) * limit,
    });

    return res.json({ total: count, page, payments: rows });
  } catch (error) {
    return sendError(res, error);
  }
};

/** GET /api/payments/logs — admin webhook logs. */
exports.listLogs = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 30));
    const where = {};
    if (req.query.status) where.status = req.query.status;

    const { count, rows } = await PaymentWebhookLog.findAndCountAll({
      where,
      order: [['received_at', 'DESC']],
      limit,
      offset: (page - 1) * limit,
    });

    return res.json({ total: count, page, logs: rows });
  } catch (error) {
    return sendError(res, error);
  }
};

/** PATCH /api/payments/:id/verify — admin manual verification. */
exports.verifyManual = async (req, res) => {
  try {
    const payment = await Payment.findByPk(req.params.id);
    if (!payment) return res.status(404).json({ message: 'Pembayaran tidak ditemukan.' });

    const result = await verifyPayment(payment, {
      verifiedBy: `Admin ${req.user.nama || req.user.id}`,
      allowRejected: true,
    });

    if (!result.alreadyVerified) {
      notifyPayment(result.payment.id, {
        heading: '✅ Pembayaran Terverifikasi (Panel Admin)',
        kind: 'verified',
      }).catch(() => {});
    }

    return res.json({
      message: result.alreadyVerified
        ? 'Pembayaran sudah terverifikasi sebelumnya.'
        : 'Pembayaran berhasil diverifikasi.',
      payment: result.payment,
      booking: result.booking,
    });
  } catch (error) {
    return sendError(res, error);
  }
};

/** PATCH /api/payments/:id/reject — admin manual rejection. */
exports.rejectManual = async (req, res) => {
  try {
    const payment = await Payment.findByPk(req.params.id);
    if (!payment) return res.status(404).json({ message: 'Pembayaran tidak ditemukan.' });

    const updated = await rejectPayment(payment, {
      reason: req.body?.reason,
      rejectedBy: `Admin ${req.user.nama || req.user.id}`,
    });

    notifyPayment(updated.id, {
      heading: '⛔ Pembayaran Ditolak (Panel Admin)',
      kind: 'always',
    }).catch(() => {});

    return res.json({ message: 'Pembayaran ditolak.', payment: updated });
  } catch (error) {
    return sendError(res, error);
  }
};
