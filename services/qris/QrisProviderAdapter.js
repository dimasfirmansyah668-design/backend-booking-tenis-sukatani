/**
 * Provider adapter interface. Concrete adapters own QR generation/payment
 * creation details so the order/UI flow never depends on the provider.
 */
class QrisProviderAdapter {
  constructor(config) {
    this.config = config || {};
  }

  get mode() {
    throw new Error('Adapter belum mengimplementasikan `mode`.');
  }

  async buildPayment() {
    throw new Error(`Provider ${this.mode} belum diimplementasikan.`);
  }

  async qrDataUrl() {
    throw new Error(`Provider ${this.mode} belum diimplementasikan.`);
  }

  async verifyNotification() {
    throw new Error(`Provider ${this.mode} belum mendukung verifikasi notifikasi.`);
  }
}

module.exports = QrisProviderAdapter;
