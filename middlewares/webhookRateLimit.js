const WINDOW_MS = 60 * 1000;
const MAX_REQUESTS = 60;
const buckets = new Map();

/** Simple in-memory per-IP limiter for the public webhook (single instance). */
function webhookRateLimit(req, res, next) {
  const now = Date.now();
  const key = req.ip || req.socket?.remoteAddress || 'unknown';
  let bucket = buckets.get(key);

  if (!bucket || now - bucket.start >= WINDOW_MS) {
    bucket = { start: now, count: 0 };
    buckets.set(key, bucket);
  }

  bucket.count += 1;

  if (buckets.size > 5000) {
    for (const [bucketKey, value] of buckets.entries()) {
      if (now - value.start >= WINDOW_MS) buckets.delete(bucketKey);
    }
  }

  if (bucket.count > MAX_REQUESTS) {
    return res.status(429).json({
      ok: false,
      message: 'Terlalu banyak permintaan webhook. Coba lagi dalam satu menit.',
    });
  }

  return next();
}

module.exports = webhookRateLimit;
