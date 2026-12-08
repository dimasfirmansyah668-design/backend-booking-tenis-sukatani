const {
  serializeEmvTlv,
  calculateCrc16Ccitt,
} = require('../utils/qris');

function buildStaticQrisPayload(overrides = {}) {
  const merchantAccount = serializeEmvTlv([
    { tag: '00', value: 'ID.CO.QRIS.WWW' },
    { tag: '02', value: overrides.nmid || 'ID1234567890123' },
    { tag: '03', value: 'UMI' },
  ]);

  const tags = [
    { tag: '00', value: '01' },
    { tag: '01', value: '11' },
    { tag: '26', value: merchantAccount },
    { tag: '52', value: '5812' },
    { tag: '53', value: '360' },
    { tag: '58', value: 'ID' },
    { tag: '59', value: overrides.merchantName || 'TENIS SUKATANI' },
    { tag: '60', value: 'SUKATANI' },
    { tag: '61', value: '40575' },
  ];

  const body = serializeEmvTlv(tags);
  const crc = calculateCrc16Ccitt(`${body}6304`);
  return `${body}6304${crc}`;
}

module.exports = { buildStaticQrisPayload };
