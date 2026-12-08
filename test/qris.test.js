const test = require('node:test');
const assert = require('node:assert/strict');

const {
  parseEmvTlv,
  serializeEmvTlv,
  calculateCrc16Ccitt,
  verifyQrisCrc,
  convertStaticToDynamicQris,
  extractMerchantMetadata,
  allocateUniqueCode,
  recalculateUnpaidInvoiceAmount,
  generateQrDataUrl,
  generateQrSvg,
} = require('../utils/qris');
const { buildStaticQrisPayload } = require('../test-support/qrisFixtures');

test('CRC-16/CCITT-FALSE matches the standard check vector', () => {
  assert.equal(calculateCrc16Ccitt('123456789'), '29B1');
});

test('parse/serialize EMV TLV round-trips and preserves order', () => {
  const payload = buildStaticQrisPayload();
  const tags = parseEmvTlv(payload);
  assert.equal(serializeEmvTlv(tags), payload);
  assert.equal(tags[0].tag, '00');
  assert.equal(tags.at(-1).tag, '63');
  assert.equal(verifyQrisCrc(payload), true);
});

test('parseEmvTlv rejects malformed/truncated payloads', () => {
  assert.throws(() => parseEmvTlv('000301'), /terpotong/i);
  assert.throws(() => parseEmvTlv('XX0101'), /Tag EMVCo tidak valid/i);
  assert.throws(() => parseEmvTlv('0002010'), /terpotong/i);
  assert.throws(() => parseEmvTlv(''), /kosong/i);
});

test('static QRIS converts to dynamic with tag 01=12, tag 54 before tag 58, and valid CRC', () => {
  const amount = 7502;
  const staticPayload = buildStaticQrisPayload();
  const result = convertStaticToDynamicQris(staticPayload, amount);
  const tags = parseEmvTlv(result.dynamicPayload);

  assert.equal(result.amount, amount);
  assert.equal(tags.find((tag) => tag.tag === '01').value, '12');
  assert.equal(tags.find((tag) => tag.tag === '54').value, String(amount));
  assert.ok(tags.findIndex((tag) => tag.tag === '54') < tags.findIndex((tag) => tag.tag === '58'));
  assert.equal(verifyQrisCrc(result.dynamicPayload), true);
  assert.equal(result.crc, result.dynamicPayload.slice(-4));
  assert.equal(result.nmid, 'ID1234567890123');
  assert.equal(result.merchantName, 'TENIS SUKATANI');
});

test('conversion inserts tag 01 at index 1 when missing and rejects invalid amounts', () => {
  const staticPayload = buildStaticQrisPayload();
  const tagsWithoutInitiation = parseEmvTlv(staticPayload).filter((tag) => tag.tag !== '01');
  const body = serializeEmvTlv(tagsWithoutInitiation.filter((tag) => tag.tag !== '63'));
  const crc = calculateCrc16Ccitt(`${body}6304`);
  const noTag01 = `${body}6304${crc}`;

  const result = convertStaticToDynamicQris(noTag01, 10000);
  const convertedTags = parseEmvTlv(result.dynamicPayload);
  assert.equal(convertedTags[1].tag, '01');
  assert.equal(convertedTags[1].value, '12');

  assert.throws(() => convertStaticToDynamicQris(staticPayload, 0), /positif/i);
  assert.throws(() => convertStaticToDynamicQris(staticPayload, -5), /positif/i);
  assert.throws(() => convertStaticToDynamicQris(staticPayload, Number.NaN), /positif/i);
});

test('merchant metadata extracts NMID and merchant name', () => {
  const metadata = extractMerchantMetadata(buildStaticQrisPayload());
  assert.deepEqual(metadata, { nmid: 'ID1234567890123', merchantName: 'TENIS SUKATANI' });
});

test('allocateUniqueCode never collides with active payable amounts', () => {
  assert.equal(allocateUniqueCode(100000, [100001, 100002]), 3);
  assert.equal(allocateUniqueCode(100000, [{ payableAmount: 100005 }]), 1);
  assert.equal(allocateUniqueCode(50000, []), 1);

  const allCodes = Array.from({ length: 999 }, (_, index) => 100000 + index + 1);
  assert.throws(() => allocateUniqueCode(100000, allCodes), /Tidak ada kode unik/i);
});

test('recalculateUnpaidInvoiceAmount regenerates amount, unique code, and QRIS payload', () => {
  const result = recalculateUnpaidInvoiceAmount({
    baseAmount: 150000,
    activePayableAmounts: [150001, 150002, 150003],
    staticPayload: buildStaticQrisPayload(),
  });

  assert.equal(result.baseAmount, 150000);
  assert.equal(result.uniqueCode, 4);
  assert.equal(result.payableAmount, 150004);
  assert.equal(verifyQrisCrc(result.dynamicQrisPayload), true);
  assert.equal(parseEmvTlv(result.dynamicQrisPayload).find((tag) => tag.tag === '54').value, '150004');
});

test('QR image generators return PNG data URL and SVG', async () => {
  const { dynamicPayload } = convertStaticToDynamicQris(buildStaticQrisPayload(), 7502);
  const png = await generateQrDataUrl(dynamicPayload);
  const svg = await generateQrSvg(dynamicPayload);
  assert.match(png, /^data:image\/png;base64,/);
  assert.match(svg, /^<svg[\s\S]*<\/svg>\s*$/);
  assert.equal(await generateQrDataUrl(null), null);
});
