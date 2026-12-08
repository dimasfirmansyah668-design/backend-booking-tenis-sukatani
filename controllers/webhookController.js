const { Op } = require('sequelize');
const { Payment, Booking, PaymentWebhookLog } = require('../models');
const { getOrCreateConfig, verifyPayment, ACTIVE_STATUSES } = require('../services/paymentService');
const { notifyPayment, notifyUnmatchedPayment } = require('../services/telegramService');
const {
  parseRawWebhookPayload,
  isIncomingPaymentNotification,
  extractAllRupiahAmountsFromNotification,
  parseRupiahAmount,
  isReasonableAmount,
  safeCompareSecret,
} = require('../utils/qrisWebhook');

const SERVICE_NAME = 'qris-notification-webhook';

function getProvidedSecret(req) {
  const headerSecret = req.get('x-webhook-secret');
  if (headerSecret) return headerSecret;

  const authorization = req.get('authorization') || '';
  if (authorization.toLowerCase().startsWith('bearer ')) {
    return authorization.slice(7).trim();
  }
  return '';
}

function buildRawPayload(parsed, req) {
  return JSON.stringify({
    contentType: req.get('content-type') || '',
    query: req.query || {},
    parsed: {
      sourceApp: parsed.sourceApp,
      title: parsed.title,
      body: parsed.body,
      amount: parsed.amount ?? null,
    },
  });
}

async function writeLog({ parsed, req, amount = null, status, payment = null }) {
  try {
    await PaymentWebhookLog.create({
      source_app: parsed?.sourceApp || 'Unknown',
      raw_title: parsed?.title || '',
      raw_body: parsed?.body || '',
      extracted_amount: amount,
      matched_payment_id: payment?.id || null,
      matched_order_id: payment?.order_id || null,
      status,
      raw_payload: buildRawPayload(parsed || {}, req),
      received_at: new Date(),
    });
  } catch (error) {
    console.error('Gagal menyimpan log webhook QRIS:', error.message);
  }
}

/** GET /api/payments/webhook/qris-notification — connectivity probe. */
exports.health = (req, res) => {
  res.json({
    ok: true,
    service: SERVICE_NAME,
    methodRequired: 'POST',
    status: 'ready',
  });
};

/** POST /api/payments/webhook/qris-notification — MacroDroid target. */
exports.receive = async (req, res) => {
  const preParsed = req.preParsedBody;
  const rawText = preParsed
    ? JSON.stringify(preParsed)
    : typeof req.body === 'string'
      ? req.body
      : req.body == null
        ? ''
        : JSON.stringify(req.body);

  const contentType = preParsed ? 'application/json' : (req.get('content-type') || '');
  const parsed = parseRawWebhookPayload(rawText, contentType, req.query || {});
  const config = await getOrCreateConfig();
  const expectedSecret = config.webhook_secret || process.env.QRIS_WEBHOOK_SECRET || '';
  const providedSecret = getProvidedSecret(req);

  const text = `${parsed.title} ${parsed.body}`;
  const candidates = extractAllRupiahAmountsFromNotification(text);
  const explicitAmount = parseRupiahAmount(parsed.amount);
  if (isReasonableAmount(explicitAmount) && !candidates.includes(explicitAmount)) {
    candidates.unshift(explicitAmount);
  }

  if (!expectedSecret || !safeCompareSecret(providedSecret, expectedSecret)) {
    await writeLog({ parsed, req, amount: candidates[0] || null, status: 'REJECTED' });
    return res.status(401).json({
      ok: false,
      matched: false,
      message: 'Webhook secret tidak valid.',
    });
  }

  if (!isIncomingPaymentNotification(parsed.title, parsed.body) || candidates.length === 0) {
    await writeLog({ parsed, req, amount: candidates[0] || null, status: 'UNMATCHED' });
    return res.json({ ok: true, matched: false });
  }

  const activePayments = await Payment.findAll({
    where: { status: { [Op.in]: ACTIVE_STATUSES } },
    include: [{ model: Booking, as: 'booking' }],
    order: [['createdAt', 'ASC']],
  });

  for (const candidate of candidates) {
    const payment = activePayments.find((row) => {
      if (row.booking?.status === 'dibatalkan') return false;
      if (row.payable_amount === candidate) return true;
      return row.unique_code === 0 && row.base_amount === candidate;
    });

    if (!payment) continue;

    try {
      await verifyPayment(payment, {
        verifiedBy: 'Webhook',
        sourceApp: parsed.sourceApp || 'MacroDroid',
      });

      await writeLog({
        parsed,
        req,
        amount: candidate,
        status: 'MATCHED',
        payment,
      });

      notifyPayment(payment.id, {
        heading: `✅ Pembayaran Terverifikasi Otomatis (${parsed.sourceApp || 'MacroDroid'})`,
        kind: 'verified',
      }).catch(() => {});

      return res.json({
        ok: true,
        matched: true,
        paymentId: payment.id,
        orderId: payment.order_id,
        invoice: payment.invoice,
      });
    } catch (error) {
      console.error('Webhook payment verification failed:', error.message);
    }
  }

  await writeLog({ parsed, req, amount: candidates[0], status: 'UNMATCHED' });
  notifyUnmatchedPayment({
    amount: candidates[0],
    sourceApp: parsed.sourceApp,
    title: parsed.title,
    body: parsed.body,
  }).catch(() => {});
  return res.json({ ok: true, matched: false });
};
