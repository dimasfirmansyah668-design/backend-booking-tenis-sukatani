const QrisProviderAdapter = require('./QrisProviderAdapter');
const {
  recalculateUnpaidInvoiceAmount,
  generateQrDataUrl,
} = require('../../utils/qris');

class StaticDynamicWebhookAdapter extends QrisProviderAdapter {
  get mode() {
    return 'static-dynamic-webhook';
  }

  async buildPayment({ baseAmount, activePayableAmounts = [] }) {
    const result = recalculateUnpaidInvoiceAmount({
      baseAmount,
      activePayableAmounts,
      staticPayload: this.config.static_qris_payload || '',
    });

    return {
      ...result,
      merchantName: result.merchantName || this.config.merchant_name || '',
      nmid: result.nmid || this.config.merchant_nmid || '',
    };
  }

  async qrDataUrl(payload) {
    return generateQrDataUrl(payload);
  }

  async verifyNotification(parsed) {
    return { supported: true, provider: this.mode, parsed };
  }
}

module.exports = StaticDynamicWebhookAdapter;
