const { Op } = require('sequelize');
const { Payment, Booking, QrisConfig } = require('../models');
const { createQrisProviderAdapter } = require('./qris');
const { convertStaticToDynamicQris, generateQrDataUrl } = require('../utils/qris');

const ACTIVE_STATUSES = Payment.ACTIVE_STATUSES;

function httpError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

async function getOrCreateConfig() {
  const [config] = await QrisConfig.findOrCreate({
    where: { id: 'default' },
    defaults: { id: 'default', provider_mode: 'static-dynamic-webhook' },
  });
  return config;
}

async function getActivePayableAmounts({ excludePaymentId } = {}) {
  const where = { status: { [Op.in]: ACTIVE_STATUSES } };
  if (excludePaymentId) where.id = { [Op.ne]: excludePaymentId };
  const rows = await Payment.findAll({ where, attributes: ['payable_amount'] });
  return rows.map((row) => row.payable_amount);
}

function addHours(date, hours) {
  return new Date(new Date(date).getTime() + hours * 60 * 60 * 1000);
}

function invoiceForBooking(bookingId) {
  return `INV-${String(bookingId).padStart(6, '0')}`;
}

function orderIdForBooking(bookingId) {
  return `BOOKING-${bookingId}`;
}

async function regeneratePayloadForVerifiedAmount(payment, config) {
  if (!config.static_qris_payload) {
    return payment.update({ dynamic_qris_payload: null });
  }

  const converted = convertStaticToDynamicQris(config.static_qris_payload, payment.payable_amount);
  return payment.update({
    dynamic_qris_payload: converted.dynamicPayload,
    nmid: converted.nmid || config.merchant_nmid || payment.nmid,
  });
}

/**
 * Create or refresh the payment invoice for a booking. Paid invoices are never
 * re-created or re-priced; invoices already waiting for verification keep their
 * payable amount so an incoming transfer still matches.
 */
async function ensurePaymentForBooking(booking, { forceRecalculate = false } = {}) {
  const config = await getOrCreateConfig();
  const provider = createQrisProviderAdapter(config);
  const baseAmount = Math.round(Number(booking.total_harga));

  if (!Number.isFinite(baseAmount) || baseAmount <= 0) {
    throw httpError('Total harga booking tidak valid untuk pembayaran QRIS.');
  }

  let payment = await Payment.findOne({ where: { booking_id: booking.id } });

  if (payment && payment.status === 'Terverifikasi' && !forceRecalculate) return payment;
  if (payment && payment.status === 'Ditolak' && !forceRecalculate) return payment;

  if (payment && payment.status === 'Menunggu Verifikasi') {
    await regeneratePayloadForVerifiedAmount(payment, config);
    return payment;
  }

  const now = new Date();
  const isExpired = payment?.expires_at ? new Date(payment.expires_at) <= now : false;
  const needsRecalculation = !payment
    || forceRecalculate
    || isExpired
    || payment.base_amount !== baseAmount
    || !payment.dynamic_qris_payload;

  if (payment && !needsRecalculation) return payment;

  const activePayableAmounts = await getActivePayableAmounts({ excludePaymentId: payment?.id });
  const result = await provider.buildPayment({ baseAmount, activePayableAmounts });

  if (!payment) {
    payment = await Payment.create({
      booking_id: booking.id,
      invoice: invoiceForBooking(booking.id),
      order_id: orderIdForBooking(booking.id),
      base_amount: result.baseAmount,
      unique_code: result.uniqueCode,
      payable_amount: result.payableAmount,
      nmid: result.nmid || config.merchant_nmid || '',
      dynamic_qris_payload: result.dynamicQrisPayload,
      status: 'Menunggu Bayar',
      expires_at: addHours(now, 24),
    });
    return payment;
  }

  return payment.update({
    base_amount: result.baseAmount,
    unique_code: result.uniqueCode,
    payable_amount: result.payableAmount,
    nmid: result.nmid || config.merchant_nmid || payment.nmid,
    dynamic_qris_payload: result.dynamicQrisPayload,
    status: 'Menunggu Bayar',
    expires_at: isExpired || forceRecalculate ? addHours(now, 24) : payment.expires_at,
  });
}

async function regenerateUnpaidPayments() {
  const config = await getOrCreateConfig();
  const payments = await Payment.findAll({ where: { status: { [Op.in]: ACTIVE_STATUSES } } });
  const results = [];

  for (const payment of payments) {
    try {
      if (payment.status === 'Menunggu Verifikasi') {
        await regeneratePayloadForVerifiedAmount(payment, config);
        results.push({ id: payment.id, updated: true, amountLocked: true });
        continue;
      }

      const booking = await Booking.findByPk(payment.booking_id);
      if (!booking) continue;

      const provider = createQrisProviderAdapter(config);
      const activePayableAmounts = await getActivePayableAmounts({ excludePaymentId: payment.id });
      const result = await provider.buildPayment({
        baseAmount: booking.total_harga,
        activePayableAmounts,
      });

      const now = new Date();
      const isExpired = payment.expires_at ? new Date(payment.expires_at) <= now : false;
      await payment.update({
        base_amount: result.baseAmount,
        unique_code: result.uniqueCode,
        payable_amount: result.payableAmount,
        nmid: result.nmid || config.merchant_nmid || payment.nmid,
        dynamic_qris_payload: result.dynamicQrisPayload,
        expires_at: isExpired ? addHours(now, 24) : payment.expires_at,
      });
      results.push({ id: payment.id, updated: true, amountLocked: false });
    } catch (error) {
      results.push({ id: payment.id, updated: false, error: error.message });
    }
  }

  return results;
}

async function getPaymentForBooking(bookingId) {
  return Payment.findOne({ where: { booking_id: bookingId } });
}

async function confirmCustomerPayment({ bookingId, userId }) {
  const booking = await Booking.findByPk(bookingId);
  if (!booking) throw httpError('Booking tidak ditemukan.', 404);
  if (booking.user_id !== userId) throw httpError('Akses ditolak.', 403);

  const payment = await ensurePaymentForBooking(booking);
  if (payment.status === 'Terverifikasi') return payment;
  if (payment.status === 'Ditolak') {
    throw httpError('Pembayaran ini sudah ditolak. Hubungi admin untuk membuat invoice baru.');
  }

  await payment.update({
    status: 'Menunggu Verifikasi',
    customer_confirmed_at: new Date(),
  });
  return payment;
}

/**
 * Idempotently verify a payment and advance the related booking. Used by both
 * the webhook and manual admin verification.
 */
async function verifyPayment(payment, { verifiedBy = 'Admin', sourceApp = '', allowRejected = false } = {}) {
  if (!payment) throw httpError('Pembayaran tidak ditemukan.', 404);

  const booking = await Booking.findByPk(payment.booking_id);
  if (!booking) throw httpError('Booking terkait pembayaran tidak ditemukan.', 404);
  if (booking.status === 'dibatalkan') {
    throw httpError('Booking sudah dibatalkan; pembayaran tidak dapat diverifikasi.');
  }

  if (payment.status === 'Terverifikasi') {
    return { payment, booking, alreadyVerified: true };
  }
  if (payment.status === 'Ditolak' && !allowRejected) {
    throw httpError('Pembayaran sudah ditolak dan tidak bisa diverifikasi.');
  }

  const now = new Date();
  await payment.update({
    status: 'Terverifikasi',
    verified_at: now,
    verified_by: sourceApp ? `Webhook ${sourceApp}` : verifiedBy,
  });

  const bookingUpdate = { status_pembayaran: 'sudah_bayar' };
  if (booking.status === 'pending') bookingUpdate.status = 'dikonfirmasi';
  await booking.update(bookingUpdate);

  return { payment, booking, alreadyVerified: false };
}

async function verifyPaymentForBooking(bookingId, verifiedBy = 'Admin', options = {}) {
  const booking = await Booking.findByPk(bookingId);
  if (!booking) throw httpError('Booking tidak ditemukan.', 404);
  const payment = await ensurePaymentForBooking(booking);
  return verifyPayment(payment, { verifiedBy, allowRejected: true, ...options });
}

async function rejectPayment(payment, { reason = '', rejectedBy = 'Admin' } = {}) {
  if (!payment) throw httpError('Pembayaran tidak ditemukan.', 404);
  if (payment.status === 'Terverifikasi') {
    throw httpError('Pembayaran yang sudah terverifikasi tidak bisa ditolak.');
  }
  if (payment.status === 'Ditolak') return payment;

  return payment.update({
    status: 'Ditolak',
    rejection_reason: reason || null,
    verified_at: new Date(),
    verified_by: rejectedBy,
  });
}

async function rejectPaymentForBooking(bookingId, reason = 'Booking dibatalkan') {
  const payment = await Payment.findOne({ where: { booking_id: bookingId } });
  if (!payment || payment.status === 'Terverifikasi' || payment.status === 'Ditolak') return payment;
  return rejectPayment(payment, { reason, rejectedBy: 'System' });
}

async function isPaymentLocked(bookingId) {
  const count = await Payment.count({
    where: { booking_id: bookingId, status: 'Terverifikasi' },
  });
  return count > 0;
}

async function withQrDataUrl(payment) {
  const qrDataUrl = await generateQrDataUrl(payment.dynamic_qris_payload);
  return {
    ...payment.toJSON(),
    qr_data_url: qrDataUrl,
  };
}

module.exports = {
  ACTIVE_STATUSES,
  getOrCreateConfig,
  ensurePaymentForBooking,
  regenerateUnpaidPayments,
  getPaymentForBooking,
  confirmCustomerPayment,
  verifyPayment,
  verifyPaymentForBooking,
  rejectPayment,
  rejectPaymentForBooking,
  isPaymentLocked,
  withQrDataUrl,
};
