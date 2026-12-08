/**
 * QRIS EMVCo utilities (pure functions, no HTTP/UI coupling).
 *
 * TLV rules: 2-digit numeric tag + 2-digit zero-padded length + value.
 * CRC: CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF), uppercase 4 hex chars.
 */
const QRCode = require('qrcode');

const CRC_TAG = '63';
const COUNTRY_TAG = '58';
const AMOUNT_TAG = '54';
const POINT_OF_INITIATION_TAG = '01';
const MERCHANT_NAME_TAG = '59';
const NMID_PATTERN = /ID\d{10,18}/;
const NMID_TAG_RANGE = { start: 26, end: 51 };

function assertText(value, label = 'QRIS payload') {
  if (typeof value !== 'string') {
    throw new TypeError(`${label} harus berupa string.`);
  }
  return value.trim();
}

/**
 * Parse a QRIS payload into an ordered list of { tag, length, value }.
 * Throws when the payload is truncated or a tag length does not match.
 */
function parseEmvTlv(payload) {
  const text = assertText(payload);
  if (!text) throw new Error('QRIS payload kosong.');

  const tags = [];
  let offset = 0;

  while (offset < text.length) {
    if (offset + 4 > text.length) {
      throw new Error(`Payload QRIS terpotong: header tag pada offset ${offset} tidak lengkap.`);
    }

    const tag = text.slice(offset, offset + 2);
    const lengthText = text.slice(offset + 2, offset + 4);

    if (!/^\d{2}$/.test(tag)) {
      throw new Error(`Tag EMVCo tidak valid pada offset ${offset}: "${tag}".`);
    }
    if (!/^\d{2}$/.test(lengthText)) {
      throw new Error(`Panjang tag ${tag} tidak valid: "${lengthText}".`);
    }

    const length = Number(lengthText);
    const valueStart = offset + 4;
    const valueEnd = valueStart + length;

    if (valueEnd > text.length) {
      throw new Error(
        `Payload QRIS terpotong: tag ${tag} menyatakan panjang ${length}, tetapi sisa payload hanya ${text.length - valueStart} karakter.`
      );
    }

    tags.push({ tag, length, value: text.slice(valueStart, valueEnd) });
    offset = valueEnd;
  }

  return tags;
}

/**
 * Serialize ordered tags back to a QRIS TLV string.
 * Accepts [{ tag, value }] or { tag: value }.
 */
function serializeEmvTlv(tags) {
  const entries = Array.isArray(tags)
    ? tags.map((entry) => ({ tag: String(entry.tag ?? entry.id), value: entry.value }))
    : Object.entries(tags || {}).map(([tag, value]) => ({ tag, value }));

  return entries
    .map(({ tag, value }) => {
      if (!/^\d{2}$/.test(tag)) {
        throw new Error(`Tag EMVCo harus 2 digit numerik: "${tag}".`);
      }
      const text = value == null ? '' : String(value);
      const byteLength = Buffer.byteLength(text, 'utf8');
      if (byteLength > 99) {
        throw new Error(`Nilai tag ${tag} terlalu panjang (${byteLength} byte, maksimal 99).`);
      }
      return `${tag}${String(byteLength).padStart(2, '0')}${text}`;
    })
    .join('');
}

/** CRC-16/CCITT-FALSE over the given string/bytes. */
function calculateCrc16Ccitt(input) {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  let crc = 0xffff;

  for (const byte of buffer) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }

  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/** Verify the trailing 4-character CRC of a complete QRIS payload. */
function verifyQrisCrc(payload) {
  const text = typeof payload === 'string' ? payload.trim() : '';
  if (text.length < 4) return false;
  const expected = text.slice(-4).toUpperCase();
  if (!/^[0-9A-F]{4}$/.test(expected)) return false;
  return calculateCrc16Ccitt(text.slice(0, -4)) === expected;
}

function extractNmid(tags, rawPayload = '') {
  for (const { tag, value } of tags) {
    const tagNumber = Number(tag);
    if (tagNumber < NMID_TAG_RANGE.start || tagNumber > NMID_TAG_RANGE.end) continue;

    let subTags;
    try {
      subTags = parseEmvTlv(value);
    } catch {
      continue;
    }

    for (const subTag of subTags) {
      if (subTag.tag === '02') {
        const match = String(subTag.value).match(NMID_PATTERN);
        if (match) return match[0];
      }
    }
  }

  const fallback = String(rawPayload).match(NMID_PATTERN);
  return fallback ? fallback[0] : '';
}

function extractMerchantMetadata(staticPayload) {
  const tags = parseEmvTlv(staticPayload);
  return {
    nmid: extractNmid(tags, staticPayload),
    merchantName: tags.find((entry) => entry.tag === MERCHANT_NAME_TAG)?.value || '',
  };
}

/**
 * Convert a static merchant QRIS payload into a dynamic QRIS payload with a
 * fixed payable amount. Tag 54 is inserted immediately before Tag 58.
 */
function convertStaticToDynamicQris(staticPayload, amount) {
  const amountNumber = Math.round(Number(amount));
  if (!Number.isFinite(amountNumber) || amountNumber <= 0) {
    throw new Error('Nominal QRIS harus bilangan bulat positif.');
  }

  const originalTags = parseEmvTlv(staticPayload);
  const tags = originalTags
    .filter((entry) => entry.tag !== AMOUNT_TAG && entry.tag !== CRC_TAG)
    .map((entry) => ({ tag: entry.tag, value: entry.value }));

  const pointOfInitiationIndex = tags.findIndex((entry) => entry.tag === POINT_OF_INITIATION_TAG);
  if (pointOfInitiationIndex >= 0) {
    tags[pointOfInitiationIndex] = { tag: POINT_OF_INITIATION_TAG, value: '12' };
  } else {
    tags.splice(1, 0, { tag: POINT_OF_INITIATION_TAG, value: '12' });
  }

  const countryIndex = tags.findIndex((entry) => entry.tag === COUNTRY_TAG);
  if (countryIndex < 0) {
    throw new Error('Payload QRIS tidak memiliki Tag 58 (Country Code).');
  }
  tags.splice(countryIndex, 0, { tag: AMOUNT_TAG, value: String(amountNumber) });

  const body = serializeEmvTlv(tags);
  const crc = calculateCrc16Ccitt(`${body}${CRC_TAG}04`);
  const dynamicPayload = `${body}${CRC_TAG}04${crc}`;

  return {
    dynamicPayload,
    crc,
    nmid: extractNmid(originalTags, staticPayload),
    merchantName: originalTags.find((entry) => entry.tag === MERCHANT_NAME_TAG)?.value || '',
    amount: amountNumber,
  };
}

function normalizeAmountList(activePayableAmounts) {
  return new Set(
    (activePayableAmounts || [])
      .map((item) => Math.round(Number(typeof item === 'object' && item !== null ? item.payableAmount ?? item.payable_amount : item)))
      .filter((value) => Number.isFinite(value) && value > 0)
  );
}

/**
 * Pick a unique code 1..999 such that baseAmount + code does not collide with
 * any active invoice payable amount.
 */
function allocateUniqueCode(baseAmount, activePayableAmounts = []) {
  const base = Math.round(Number(baseAmount));
  if (!Number.isFinite(base) || base <= 0) {
    throw new Error('Nominal dasar harus bilangan bulat positif.');
  }

  const used = normalizeAmountList(activePayableAmounts);
  for (let code = 1; code <= 999; code += 1) {
    if (!used.has(base + code)) return code;
  }

  throw new Error('Tidak ada kode unik tersedia untuk nominal ini. Selesaikan invoice aktif terlebih dahulu.');
}

/**
 * Recalculate an unpaid invoice: unique code, payable amount, and dynamic QR.
 * `activePayableAmounts` must not include the invoice being recalculated.
 */
function recalculateUnpaidInvoiceAmount({
  baseAmount,
  activePayableAmounts = [],
  staticPayload = '',
}) {
  const uniqueCode = allocateUniqueCode(baseAmount, activePayableAmounts);
  const payableAmount = Math.round(Number(baseAmount)) + uniqueCode;

  if (!staticPayload) {
    return {
      baseAmount: Math.round(Number(baseAmount)),
      uniqueCode,
      payableAmount,
      dynamicQrisPayload: null,
      crc: null,
      nmid: '',
      merchantName: '',
    };
  }

  const converted = convertStaticToDynamicQris(staticPayload, payableAmount);
  return {
    baseAmount: Math.round(Number(baseAmount)),
    uniqueCode,
    payableAmount,
    dynamicQrisPayload: converted.dynamicPayload,
    crc: converted.crc,
    nmid: converted.nmid,
    merchantName: converted.merchantName,
  };
}

async function generateQrDataUrl(payload, options = {}) {
  if (!payload) return null;
  return QRCode.toDataURL(payload, {
    errorCorrectionLevel: 'M',
    margin: 1,
    width: 360,
    ...options,
  });
}

async function generateQrSvg(payload, options = {}) {
  if (!payload) return null;
  return QRCode.toString(payload, {
    type: 'svg',
    errorCorrectionLevel: 'M',
    margin: 1,
    ...options,
  });
}

module.exports = {
  CRC_TAG,
  parseEmvTlv,
  serializeEmvTlv,
  calculateCrc16Ccitt,
  verifyQrisCrc,
  extractNmid,
  extractMerchantMetadata,
  convertStaticToDynamicQris,
  allocateUniqueCode,
  recalculateUnpaidInvoiceAmount,
  generateQrDataUrl,
  generateQrSvg,
};
