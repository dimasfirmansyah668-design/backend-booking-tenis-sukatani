process.env.DB_DIALECT = 'sqlite';
process.env.DB_STORAGE = ':memory:';
process.env.JWT_SECRET = 'test-jwt-secret';
process.env.QRIS_WEBHOOK_SECRET = '';
process.env.PUBLIC_API_URL = 'http://localhost:5000';

const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

const app = require('../app');
const {
  sequelize,
  User,
  Lapangan,
  Booking,
  QrisConfig,
  Payment,
  PaymentWebhookLog,
} = require('../models');
const { ensurePaymentForBooking } = require('../services/paymentService');
const { buildStaticQrisPayload } = require('../test-support/qrisFixtures');

const WEBHOOK_SECRET = 'test-webhook-secret-123456';
const WEBHOOK_PATH = '/api/payments/webhook/qris-notification';

let server;
let baseUrl;
let admin;
let user;
let booking;
let payment;

async function postWebhook(body, secret = WEBHOOK_SECRET) {
  return fetch(`${baseUrl}${WEBHOOK_PATH}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      ...(secret !== null ? { 'x-webhook-secret': secret } : {}),
    },
    body,
  });
}

test.before(async () => {
  await sequelize.sync({ force: true });

  admin = await User.create({
    nama: 'Administrator',
    email: 'admin@test.local',
    no_hp: '081234567890',
    password: 'not-used',
    role: 'admin',
  });

  user = await User.create({
    nama: 'Budi',
    email: 'budi@test.local',
    no_hp: '081298765432',
    password: 'not-used',
    role: 'user',
  });

  const lapangan = await Lapangan.create({
    nama: 'Lapangan Utama',
    harga_per_jam: 75000,
    status: 'aktif',
    jam_buka: '06:00',
    jam_tutup: '18:00',
  });

  booking = await Booking.create({
    user_id: user.id,
    lapangan_id: lapangan.id,
    tanggal: '2030-12-31',
    jam_mulai: '10:00',
    jam_selesai: '12:00',
    durasi: 2,
    total_harga: 150000,
  });

  await QrisConfig.create({
    id: 'default',
    provider_mode: 'static-dynamic-webhook',
    static_qris_payload: buildStaticQrisPayload(),
    merchant_name: 'TENIS SUKATANI',
    merchant_nmid: 'ID1234567890123',
    webhook_secret: WEBHOOK_SECRET,
  });

  payment = await ensurePaymentForBooking(booking);
  assert.equal(payment.base_amount, 150000);
  assert.equal(payment.payable_amount, 150001);

  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
});

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await sequelize.close();
});

test('GET webhook health check returns ready JSON', async () => {
  const response = await fetch(`${baseUrl}${WEBHOOK_PATH}`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true,
    service: 'qris-notification-webhook',
    methodRequired: 'POST',
    status: 'ready',
  });
});

test('POST with wrong secret returns 401 and stores REJECTED log', async () => {
  const response = await postWebhook(
    'sourceApp=DANA&title=Pembayaran%20Masuk&body=Rp150.001%20diterima%20DANA%20Bisnis.',
    'wrong-secret'
  );
  assert.equal(response.status, 401);

  const log = await PaymentWebhookLog.findOne({ where: { status: 'REJECTED' }, order: [['id', 'DESC']] });
  assert.ok(log);
  assert.equal(log.status, 'REJECTED');
});

test('POST with promo/outgoing text returns 200 matched=false and UNMATCHED log', async () => {
  const response = await postWebhook('sourceApp=DANA&title=Promo&body=Cashback%2010%25%20untuk%20pembayaran%20QRIS');
  assert.equal(response.status, 200);
  assert.equal((await response.json()).matched, false);

  const log = await PaymentWebhookLog.findOne({ where: { status: 'UNMATCHED' }, order: [['id', 'DESC']] });
  assert.ok(log);
});

test('POST matching notification verifies payment, advances booking, and logs MATCHED', async () => {
  const body = `sourceApp=DANA%20Bisnis&title=Pembayaran%20Masuk&body=Rp${payment.payable_amount.toLocaleString('id-ID')}%20diterima%20DANA%20Bisnis.`;
  const response = await postWebhook(body);
  assert.equal(response.status, 200);

  const json = await response.json();
  assert.equal(json.matched, true);
  assert.equal(json.orderId, `BOOKING-${booking.id}`);

  const updatedPayment = await Payment.findByPk(payment.id);
  const updatedBooking = await Booking.findByPk(booking.id);
  assert.equal(updatedPayment.status, 'Terverifikasi');
  assert.equal(updatedPayment.verified_by, 'Webhook DANA Bisnis');
  assert.ok(updatedPayment.verified_at);
  assert.equal(updatedBooking.status_pembayaran, 'sudah_bayar');
  assert.equal(updatedBooking.status, 'dikonfirmasi');

  const log = await PaymentWebhookLog.findOne({ where: { status: 'MATCHED' }, order: [['id', 'DESC']] });
  assert.ok(log);
  assert.equal(log.matched_payment_id, payment.id);
  assert.equal(log.matched_order_id, `BOOKING-${booking.id}`);
  assert.equal(log.extracted_amount, payment.payable_amount);
});

test('duplicate webhook after verification does not double-apply', async () => {
  const body = `sourceApp=DANA&title=Pembayaran%20Masuk&body=Rp${payment.payable_amount}%20diterima`;
  const response = await postWebhook(body);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).matched, false);

  const updatedPayment = await Payment.findByPk(payment.id);
  assert.equal(updatedPayment.status, 'Terverifikasi');
});

test('admin rotates config, regenerates unpaid invoice, then manual reject/verify works', async () => {
  const token = jwt.sign({ id: admin.id, role: 'admin' }, process.env.JWT_SECRET);
  const headers = {
    authorization: `Bearer ${token}`,
    'content-type': 'application/json',
  };

  const secondBooking = await Booking.create({
    user_id: booking.user_id,
    lapangan_id: booking.lapangan_id,
    tanggal: '2030-12-30',
    jam_mulai: '08:00',
    jam_selesai: '10:00',
    durasi: 2,
    total_harga: 100000,
  });
  const secondPayment = await ensurePaymentForBooking(secondBooking);
  assert.equal(secondPayment.status, 'Menunggu Bayar');

  const shortSecret = await fetch(`${baseUrl}/api/payments/config`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ webhook_secret: 'too-short' }),
  });
  assert.equal(shortSecret.status, 400);

  const configResponse = await fetch(`${baseUrl}/api/payments/config`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      provider_mode: 'static-dynamic-webhook',
      static_qris_payload: buildStaticQrisPayload(),
      webhook_secret: 'rotated-webhook-secret-1234',
    }),
  });
  assert.equal(configResponse.status, 200);

  const configJson = await configResponse.json();
  assert.equal(configJson.config.webhook_secret, undefined);
  assert.match(configJson.config.webhook_secret_masked, /^••••••••1234$/);
  assert.ok(Array.isArray(configJson.regenerated_payments));

  const refreshed = await Payment.findByPk(secondPayment.id);
  assert.equal(refreshed.status, 'Menunggu Bayar');
  assert.equal(refreshed.payable_amount, 100001);

  const rejectResponse = await fetch(`${baseUrl}/api/payments/${refreshed.id}/reject`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ reason: 'Bukti tidak valid' }),
  });
  assert.equal(rejectResponse.status, 200);
  assert.equal((await Payment.findByPk(refreshed.id)).status, 'Ditolak');

  const verifyResponse = await fetch(`${baseUrl}/api/payments/${refreshed.id}/verify`, {
    method: 'PATCH',
    headers,
  });
  assert.equal(verifyResponse.status, 200);

  const finalPayment = await Payment.findByPk(refreshed.id);
  const finalBooking = await Booking.findByPk(secondBooking.id);
  assert.equal(finalPayment.status, 'Terverifikasi');
  assert.equal(finalBooking.status_pembayaran, 'sudah_bayar');
});

test('customer payment endpoint returns QR data URL and masked-safe merchant info', async () => {
  const token = jwt.sign({ id: user.id, role: 'user' }, process.env.JWT_SECRET);
  const response = await fetch(`${baseUrl}/api/payments/booking/${booking.id}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(response.status, 200);

  const json = await response.json();
  assert.equal(json.payment.order_id, `BOOKING-${booking.id}`);
  assert.match(json.payment.qr_data_url, /^data:image\/png;base64,/);
  assert.equal(json.payment.webhook_secret, undefined);
  assert.equal(json.qris_configured, true);
  assert.equal(json.merchant.name, 'TENIS SUKATANI');
});

test('admin config endpoint masks webhook secret', async () => {
  const token = jwt.sign({ id: admin.id, role: 'admin' }, process.env.JWT_SECRET);
  const response = await fetch(`${baseUrl}/api/payments/config`, {
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(response.status, 200);

  const { config } = await response.json();
  assert.equal(config.webhook_secret, undefined);
  assert.equal(config.webhook_secret_set, true);
  assert.match(config.webhook_secret_masked, /^••••••••/);
  assert.match(config.webhook_url, /\/api\/payments\/webhook\/qris-notification$/);
});
