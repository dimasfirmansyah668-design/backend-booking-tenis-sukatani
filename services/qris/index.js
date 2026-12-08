const StaticDynamicWebhookAdapter = require('./StaticDynamicWebhookAdapter');

const SUPPORTED_PROVIDER_MODES = ['static-dynamic-webhook'];

/**
 * Adapter factory. Midtrans/Xendit/Tripay are intentionally reserved but not
 * implemented; switching providers should not require order/UI changes.
 */
function createQrisProviderAdapter(config) {
  const mode = config?.provider_mode || 'static-dynamic-webhook';

  if (mode === 'static-dynamic-webhook') {
    return new StaticDynamicWebhookAdapter(config);
  }

  throw new Error(
    `Provider "${mode}" belum diimplementasikan. Saat ini hanya "static-dynamic-webhook" yang tersedia.`
  );
}

module.exports = {
  SUPPORTED_PROVIDER_MODES,
  createQrisProviderAdapter,
};
