/**
 * Webhook parsing/filtering for Android notification automation (MacroDroid).
 * This module is intentionally dependency-free and HTTP-agnostic.
 */
const crypto = require('crypto');

const STRONG_INCOMING_PATTERNS = [
  /kamu menerima/i,
  /anda menerima/i,
  /berhasil menerima/i,
  /dana masuk/i,
  /uang masuk/i,
  /pembayaran qris masuk/i,
  /pembayaran diterima/i,
  /berhasil diterima/i,
  /diterima di/i,
  /transaksi qris[\s\S]*berhasil/i,
  /pembayaran qris sebesar/i,
  /dana bisnis/i,
];

const OUTGOING_OR_PROMO_PATTERNS = [
  /pembayaran ke/i,
  /bayar ke/i,
  /berhasil bayar/i,
  /kirim uang/i,
  /transfer ke/i,
  /tarik saldo/i,
  /beli pulsa/i,
  /top[\s-]?up/i,
  /cashback/i,
  /voucher/i,
  /promo/i,
  /diskon/i,
  /tagihan listrik/i,
  /pembayaran tagihan/i,
  /proteksi/i,
  /asuransi/i,
];

const GENERAL_INCOMING_PATTERNS = [
  /menerima/i,
  /diterima/i,
  /masuk/i,
  /dibayar/i,
  /pembayaran qris/i,
  /qris/i,
  /merchant/i,
  /pelunasan/i,
];

function toText(value) {
  if (value == null) return '';
  if (typeof value === 'object') {
    if (value.text != null) return toText(value.text);
    if (value.message != null) return toText(value.message);
    if (value.body != null) return toText(value.body);
    return JSON.stringify(value);
  }
  return String(value);
}

function firstDefined(object, keys) {
  for (const key of keys) {
    if (object && object[key] != null && object[key] !== '') return object[key];
  }
  return undefined;
}

function normalizeParsedPayload(data, rawText, contentType) {
  const source = typeof data === 'string' ? { body: data } : data || {};
  return {
    sourceApp: toText(
      firstDefined(source, ['sourceApp', 'source_app', 'app', 'appName', 'app_name', 'packageName', 'package_name'])
    ) || 'MacroDroid',
    title: toText(firstDefined(source, ['title', 'not_title', 'subject'])),
    body: toText(firstDefined(source, ['body', 'text', 'message', 'notification', 'content', 'notifikasi'])),
    amount: firstDefined(source, ['amount', 'nominal', 'total', 'value']),
    contentType,
    rawText,
  };
}

function parseJsonCandidate(rawText) {
  const attempts = [
    rawText,
    rawText.replace(/^\uFEFF/, ''),
    rawText.replace(/\r?\n/g, ' '),
    rawText.replace(/\r?\n/g, ' ').replace(/^\uFEFF/, ''),
  ];

  for (const attempt of attempts) {
    try {
      return JSON.parse(attempt);
    } catch {
      // try next normalization
    }
  }
  return undefined;
}

function parseFormBody(rawText) {
  const params = new URLSearchParams(rawText);
  const result = {};
  for (const [key, value] of params.entries()) result[key] = value;
  return result;
}

/**
 * Normalize a webhook body from URL-encoded, JSON, query string, or plain text.
 * Returns { sourceApp, title, body, amount, contentType, rawText }.
 */
function parseRawWebhookPayload(rawText, contentType = '', queryParams = {}) {
  const raw = rawText == null ? '' : String(rawText);
  const type = String(contentType || '').toLowerCase();
  const query = queryParams && typeof queryParams === 'object' ? queryParams : {};
  let data;

  if (raw.trim()) {
    if (type.includes('application/x-www-form-urlencoded')) {
      try {
        data = parseFormBody(raw);
      } catch {
        data = { body: raw };
      }
    } else if (type.includes('json') || /^\s*[{[]/.test(raw)) {
      const parsed = parseJsonCandidate(raw);
      data = parsed === undefined ? { body: raw } : parsed;
    } else if (/^[^=\s&]+=[^&]*(?:&[^=\s&]+=[^&]*)*$/.test(raw.trim())) {
      // Some Android HTTP clients send form bodies without a content-type.
      data = parseFormBody(raw);
    } else {
      data = { body: raw };
    }
  }

  if (!data || typeof data !== 'object') data = { body: raw };
  if (raw.trim() === '') data = {};

  const merged = { ...query, ...data };
  return normalizeParsedPayload(merged, raw, type);
}

/**
 * Positive/negative notification filter. Outgoing/promo signals always win.
 */
function isIncomingPaymentNotification(title = '', body = '') {
  const text = `${toText(title)} ${toText(body)}`.toLowerCase().replace(/\s+/g, ' ').trim();
  if (!text) return false;

  if (OUTGOING_OR_PROMO_PATTERNS.some((pattern) => pattern.test(text))) return false;
  if (STRONG_INCOMING_PATTERNS.some((pattern) => pattern.test(text))) return true;
  return GENERAL_INCOMING_PATTERNS.some((pattern) => pattern.test(text));
}

/**
 * Parse an Indonesian-formatted rupiah number. Handles thousand separators
 * ('.' or ','), decimal tails (',00'), and plain integers.
 */
function parseRupiahAmount(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    return Math.round(value);
  }

  let text = String(value ?? '').trim();
  if (!text) return null;
  text = text.replace(/[^\d.,]/g, '').replace(/[.,]$/, '');
  if (!text) return null;

  const hasComma = text.includes(',');
  const hasDot = text.includes('.');

  if (hasComma && hasDot) {
    const lastComma = text.lastIndexOf(',');
    const lastDot = text.lastIndexOf('.');
    if (lastComma > lastDot) {
      // 1.234,56 -> 1234.56
      text = text.replace(/\./g, '').replace(',', '.');
    } else {
      // 1,234.56 -> 1234.56
      text = text.replace(/,/g, '');
    }
  } else if (hasComma) {
    const parts = text.split(',');
    if (parts.length === 2 && parts[1].length <= 2) {
      text = `${parts[0]}.${parts[1]}`;
    } else {
      text = text.replace(/,/g, '');
    }
  } else if (hasDot) {
    const parts = text.split('.');
    if (parts.length > 2) {
      text = text.replace(/\./g, '');
    } else if (parts[1].length === 3) {
      text = `${parts[0]}${parts[1]}`;
    } else if (parts[1].length === 0) {
      text = parts[0];
    }
    // else keep a 1-2 digit decimal tail
  }

  const number = Number(text);
  if (!Number.isFinite(number)) return null;
  return Math.round(number);
}

function isReasonableAmount(amount) {
  return Number.isFinite(amount) && amount >= 1000 && amount <= 100000000;
}

/**
 * Extract unique rupiah candidates in order of appearance.
 * Only values prefixed by Rp/IDR or preceded by payment keywords are considered.
 */
function extractAllRupiahAmountsFromNotification(text) {
  const source = String(text ?? '');
  if (!source.trim()) return [];

  const matches = [];
  const currencyPattern = /\b(?:rp|idr)\.?\s*([0-9][0-9.,]*)/gi;
  const keywordPattern = /\b(?:sebesar|nominal|total|pembayaran|masuk|diterima|dibayar)\b[^\d\n]{0,30}([0-9][0-9.,]*)/gi;

  for (const pattern of [currencyPattern, keywordPattern]) {
    let match;
    while ((match = pattern.exec(source)) !== null) {
      matches.push({ index: match.index, raw: match[1] });
    }
  }

  matches.sort((a, b) => a.index - b.index);

  const seen = new Set();
  const amounts = [];
  for (const match of matches) {
    const amount = parseRupiahAmount(match.raw);
    if (!isReasonableAmount(amount) || seen.has(amount)) continue;
    seen.add(amount);
    amounts.push(amount);
  }

  return amounts;
}

/** Constant-time secret comparison; hashes first so length never leaks. */
function safeCompareSecret(provided, expected) {
  if (!provided || !expected) return false;
  const left = crypto.createHash('sha256').update(String(provided)).digest();
  const right = crypto.createHash('sha256').update(String(expected)).digest();
  return crypto.timingSafeEqual(left, right);
}

module.exports = {
  parseRawWebhookPayload,
  isIncomingPaymentNotification,
  extractAllRupiahAmountsFromNotification,
  parseRupiahAmount,
  isReasonableAmount,
  safeCompareSecret,
};
