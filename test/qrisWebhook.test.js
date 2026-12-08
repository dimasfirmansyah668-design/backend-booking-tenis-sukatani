const test = require('node:test');
const assert = require('node:assert/strict');

const {
  parseRawWebhookPayload,
  isIncomingPaymentNotification,
  extractAllRupiahAmountsFromNotification,
  parseRupiahAmount,
  safeCompareSecret,
} = require('../utils/qrisWebhook');

test('parses urlencoded MacroDroid payload', () => {
  const parsed = parseRawWebhookPayload(
    'sourceApp=DANA%20Bisnis&title=Pembayaran%20Masuk&body=Rp7.502%20diterima%20DANA%20Bisnis.',
    'application/x-www-form-urlencoded'
  );

  assert.equal(parsed.sourceApp, 'DANA Bisnis');
  assert.equal(parsed.title, 'Pembayaran Masuk');
  assert.equal(parsed.body, 'Rp7.502 diterima DANA Bisnis.');
});

test('parses valid JSON and JSON with raw newlines inside a string', () => {
  const valid = parseRawWebhookPayload(
    JSON.stringify({ sourceApp: 'MacroDroid', title: 'Dana Masuk', body: 'Rp 25.000 diterima' }),
    'application/json'
  );
  assert.equal(valid.title, 'Dana Masuk');
  assert.equal(valid.body, 'Rp 25.000 diterima');

  const rawNewline = '{\n"sourceApp":"DANA",\n"title":"Pembayaran Masuk",\n"body":"Rp7.502 diterima\nDANA Bisnis."\n}';
  const parsed = parseRawWebhookPayload(rawNewline, 'application/json');
  assert.equal(parsed.sourceApp, 'DANA');
  assert.match(parsed.body, /Rp7\.502 diterima/);
});

test('falls back to query string and text/plain', () => {
  const fromQuery = parseRawWebhookPayload('', '', {
    sourceApp: 'BCA',
    title: 'Pembayaran Diterima',
    body: 'Rp 10.000 masuk',
  });
  assert.equal(fromQuery.sourceApp, 'BCA');
  assert.equal(fromQuery.body, 'Rp 10.000 masuk');

  const plain = parseRawWebhookPayload('Dana masuk Rp 12.345', 'text/plain');
  assert.equal(plain.body, 'Dana masuk Rp 12.345');
  assert.equal(plain.sourceApp, 'MacroDroid');
});

test('incoming notification filter accepts strong payment signals', () => {
  assert.equal(isIncomingPaymentNotification('Pembayaran Masuk', 'Rp7.502 diterima DANA Bisnis.'), true);
  assert.equal(isIncomingPaymentNotification('Dana Masuk', 'Anda menerima pembayaran QRIS sebesar Rp 75.000'), true);
  assert.equal(isIncomingPaymentNotification('QRIS', 'Pembayaran QRIS berhasil diterima merchant'), true);
  assert.equal(isIncomingPaymentNotification('Pelunasan', 'Pelunasan Rp10.000 sudah dibayar'), true);
});

test('incoming notification filter rejects outgoing and promo messages', () => {
  assert.equal(isIncomingPaymentNotification('Transfer', 'Kirim Uang Rp50.000'), false);
  assert.equal(isIncomingPaymentNotification('Promo', 'Cashback 10% untuk pembayaran QRIS'), false);
  assert.equal(isIncomingPaymentNotification('Promo', 'Voucher belanja tersedia'), false);
  assert.equal(isIncomingPaymentNotification('Asuransi', 'Proteksi transaksi Anda telah dibayar'), false);
  assert.equal(isIncomingPaymentNotification('Tagihan', 'Pembayaran tagihan listrik berhasil'), false);
  assert.equal(isIncomingPaymentNotification('Transfer', 'Berhasil bayar ke merchant'), false);
});

test('extracts all unique rupiah amounts in appearance order', () => {
  assert.deepEqual(extractAllRupiahAmountsFromNotification('Rp7.502 diterima DANA Bisnis.'), [7502]);
  assert.deepEqual(
    extractAllRupiahAmountsFromNotification('Pembayaran masuk Rp 50.000,00 lalu saldo Rp1.000'),
    [50000, 1000]
  );
  assert.deepEqual(
    extractAllRupiahAmountsFromNotification('Total sebesar 150.000 dan nominal 25.000 serta 150.000'),
    [150000, 25000]
  );
  assert.deepEqual(extractAllRupiahAmountsFromNotification('Tidak ada nominal di sini'), []);
  assert.deepEqual(extractAllRupiahAmountsFromNotification('Rp 500 di luar batas'), []);
});

test('parseRupiahAmount handles Indonesian separators', () => {
  assert.equal(parseRupiahAmount('Rp7.502'), 7502);
  assert.equal(parseRupiahAmount('50.000,00'), 50000);
  assert.equal(parseRupiahAmount('1.000.000'), 1000000);
  assert.equal(parseRupiahAmount('7,502'), 7502);
  assert.equal(parseRupiahAmount(7502), 7502);
});

test('constant-time secret comparison', () => {
  assert.equal(safeCompareSecret('abcdefghijklmnop', 'abcdefghijklmnop'), true);
  assert.equal(safeCompareSecret('abcdefghijklmnop', 'abcdefghijklmnoX'), false);
  assert.equal(safeCompareSecret('', 'abcdefghijklmnop'), false);
  assert.equal(safeCompareSecret('short', 'a-much-longer-secret'), false);
});
