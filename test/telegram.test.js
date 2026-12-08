process.env.DB_DIALECT = 'sqlite';
process.env.DB_STORAGE = ':memory:';
process.env.JWT_SECRET = 'test-jwt-secret';
process.env.TELEGRAM_BOT_TOKEN = '';
process.env.TELEGRAM_WEBHOOK_SECRET = '';
process.env.PUBLIC_API_URL = 'https://example.test';

const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

const app = require('../app');
const {
  sequelize,
  User,
  Lapangan,
  Booking,
  TelegramConfig,
} = require('../models');
const { ensurePaymentForBooking, getOrCreateConfig } = require('../services/paymentService');
const { buildStaticQrisPayload } = require('../test-support/qrisFixtures');
const {
  buildPaymentMessage,
  buildPaymentKeyboard,
  parseCallbackData,
  parseCommand,
  extractChatIds,
  isAllowedChat,
  maskToken,
  maskSecret,
} = require('../utils/telegram');

const WEBHOOK_SECRET = 'telegram-webhook-secret-123';
const WEBHOOK_PATH = '/api/payments/telegram/webhook';

let server;
let baseUrl;
let admin;
let bookingA;
let bookingB;
let paymentA;
let paymentB;
let telegramConfig;

function postWebhook(update, secret = WEBHOOK_SECRET) {
  return fetch(`${baseUrl}${WEBHOOK_PATH}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(secret !== null ? { 'x-telegram-bot-api-secret-token': secret } : {}),
    },
    body: JSON.stringify(update),
  });
}

test.before(async () => {
  await sequelize.sync({ force: true });

  const qrisConfig = await getOrCreateConfig();
  await qrisConfig.update({
    static_qris_payload: buildStaticQrisPayload(),
    merchant_name: 'TENIS SUKATANI',
    merchant_nmid: 'ID1234567890123',
    webhook_secret: 'qris-secret-test-123456',
  });

  admin = await User.create({
    nama: 'Administrator',
    email: 'admin-telegram@test.local',
    no_hp: '081234567890',
    password: 'not-used',
    role: 'admin',
  });

  const user = await User.create({
    nama: 'Budi',
    email: 'budi-telegram@test.local',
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

  bookingA = await Booking.create({
    user_id: user.id,
    lapangan_id: lapangan.id,
    tanggal: '2030-12-31',
    jam_mulai: '10:00',
    jam_selesai: '12:00',
    durasi: 2,
    total_harga: 150000,
  });

  bookingB = await Booking.create({
    user_id: user.id,
    lapangan_id: lapangan.id,
    tanggal: '2030-12-30',
    jam_mulai: '08:00',
    jam_selesai: '10:00',
    durasi: 2,
    total_harga: 100000,
  });

  paymentA = await ensurePaymentForBooking(bookingA);
  paymentB = await ensurePaymentForBooking(bookingB);

  telegramConfig = await TelegramConfig.create({
    id: 'default',
    admin_chat_id: '999',
    webhook_secret: WEBHOOK_SECRET,
    enabled: false,
    bot_token: null,
  });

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

/* ── Pure helpers ───────────────────────────────────────────────────── */

test('payment message contains invoice, customer, and exact amount', () => {
  const text = buildPaymentMessage(
    { ...paymentA.toJSON(), booking: { tanggal: '2030-12-31', jam_mulai: '10:00', jam_selesai: '12:00', user: { nama: 'Budi' }, lapangan: { nama: 'Lapangan Utama' } } },
    { heading: 'Invoice Baru' }
  );
  assert.match(text, /Invoice Baru/);
  assert.match(text, new RegExp(paymentA.invoice));
  assert.match(text, /Budi/);
  assert.match(text, /Rp150\.001/);
});

test('callback and command parsing', () => {
  assert.deepEqual(parseCallbackData('pay:approve:12'), { action: 'approve', paymentId: 12 });
  assert.deepEqual(parseCallbackData('pay:reject:7'), { action: 'reject', paymentId: 7 });
  assert.equal(parseCallbackData('pay:delete:7'), null);
  assert.equal(parseCallbackData(''), null);

  assert.deepEqual(parseCommand('/pending@TenisBot 5'), { command: 'pending', args: ['5'] });
  assert.deepEqual(parseCommand('/verify INV-000123'), { command: 'verify', args: ['INV-000123'] });
  assert.equal(parseCommand('bukan command'), null);

  assert.deepEqual(extractChatIds('123, -100456; abc 789'), ['123', '-100456', '789']);
  assert.equal(isAllowedChat(123, '123,456'), true);
  assert.equal(isAllowedChat(999, '123,456'), false);

  assert.match(maskToken('123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw'), /^123456••••••••/);
  assert.equal(maskSecret('abcdefghijklmnop'), '••••••••mnop');
  assert.deepEqual(buildPaymentKeyboard(5), {
    inline_keyboard: [[
      { text: '✅ Verifikasi', callback_data: 'pay:approve:5' },
      { text: '❌ Tolak', callback_data: 'pay:reject:5' },
    ]],
  });
});

test('admin telegram config endpoint masks bot token and secret', async () => {
  await telegramConfig.update({ bot_token: '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw' });
  const token = jwt.sign({ id: admin.id, role: 'admin' }, process.env.JWT_SECRET);
  const response = await fetch(`${baseUrl}/api/payments/telegram/config`, {
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(response.status, 200);

  const { config } = await response.json();
  assert.equal(config.bot_token, undefined);
  assert.equal(config.bot_token_set, true);
  assert.match(config.bot_token_masked, /^123456••••••••/);
  assert.equal(config.webhook_secret, undefined);
  assert.equal(config.webhook_secret_set, true);
  assert.match(config.webhook_secret_masked, /^••••••••/);
  assert.match(config.webhook_url, /\/api\/payments\/telegram\/webhook$/);
  assert.equal(config.configured, true);

  // Keep later webhook tests offline: no real Telegram API calls.
  await telegramConfig.update({ bot_token: null });
});

test('telegram webhook rejects a wrong secret', async () => {
  const response = await postWebhook({ update_id: 1 }, 'wrong-secret');
  assert.equal(response.status, 401);
});

test('unauthorized chat cannot approve a payment', async () => {
  const response = await postWebhook({
    update_id: 2,
    callback_query: {
      id: 'cb-unauthorized',
      from: { id: 777, username: 'intruder' },
      data: `pay:approve:${paymentB.id}`,
      message: { message_id: 10, chat: { id: 777 }, text: 'x' },
    },
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).handled, 'unauthorized');

  const unchanged = await paymentB.reload();
  assert.equal(unchanged.status, 'Menunggu Bayar');
});

test('/pending lists active invoices for a registered admin', async () => {
  const response = await postWebhook({
    update_id: 3,
    message: { message_id: 11, chat: { id: 999 }, from: { id: 999 }, text: '/pending' },
  });
  assert.equal(response.status, 200);
  const json = await response.json();
  assert.equal(json.handled, 'pending');
  assert.ok(json.count >= 2);
});

test('forwarded payment text is matched to an invoice', async () => {
  const response = await postWebhook({
    update_id: 4,
    message: {
      message_id: 12,
      chat: { id: 999 },
      from: { id: 999, username: 'admin' },
      text: `Rp${paymentA.payable_amount.toLocaleString('id-ID')} diterima DANA Bisnis.`,
    },
  });
  assert.equal(response.status, 200);
  const json = await response.json();
  assert.equal(json.handled, 'matched');
  assert.ok(json.paymentIds.includes(paymentA.id));
});

test('approve callback verifies the payment and advances the booking', async () => {
  const response = await postWebhook({
    update_id: 5,
    callback_query: {
      id: 'cb-approve',
      from: { id: 999, username: 'admin' },
      data: `pay:approve:${paymentB.id}`,
      message: { message_id: 13, chat: { id: 999 }, text: 'invoice' },
    },
  });
  assert.equal(response.status, 200);
  const json = await response.json();
  assert.equal(json.handled, 'approved');

  const updatedPayment = await paymentB.reload();
  const updatedBooking = await Booking.findByPk(bookingB.id);
  assert.equal(updatedPayment.status, 'Terverifikasi');
  assert.match(updatedPayment.verified_by, /Telegram/);
  assert.equal(updatedBooking.status_pembayaran, 'sudah_bayar');
  assert.equal(updatedBooking.status, 'dikonfirmasi');
});

test('/verify command works with an invoice number', async () => {
  const bookingC = await Booking.create({
    user_id: bookingA.user_id,
    lapangan_id: bookingA.lapangan_id,
    tanggal: '2030-12-29',
    jam_mulai: '14:00',
    jam_selesai: '16:00',
    durasi: 2,
    total_harga: 90000,
  });
  const paymentC = await ensurePaymentForBooking(bookingC);

  const response = await postWebhook({
    update_id: 6,
    message: {
      message_id: 14,
      chat: { id: 999 },
      from: { id: 999, username: 'admin' },
      text: `/verify ${paymentC.invoice}`,
    },
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).handled, 'approved');
  assert.equal((await paymentC.reload()).status, 'Terverifikasi');
});
