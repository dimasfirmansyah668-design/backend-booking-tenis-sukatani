const { put } = require('@vercel/blob');

const ALLOWED_TYPES = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
]);

const MAX_BYTES = 4 * 1024 * 1024;

function sanitizeBaseName(name) {
  const base = String(name || 'foto')
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return base || 'foto';
}

// POST /api/lapangan/upload-foto (admin, multipart field "foto")
exports.uploadFotoLapangan = async (req, res) => {
  try {
    if (!process.env.BLOB_READ_WRITE_TOKEN) {
      return res.status(503).json({
        message: 'Blob storage belum dikonfigurasi. Set BLOB_READ_WRITE_TOKEN di environment.',
      });
    }

    if (!req.file) {
      return res.status(400).json({ message: 'File foto wajib diunggah (field "foto").' });
    }

    const extension = ALLOWED_TYPES.get(req.file.mimetype);
    if (!extension) {
      return res.status(400).json({ message: 'Format foto harus JPG, PNG, atau WEBP.' });
    }

    if (req.file.size > MAX_BYTES) {
      return res.status(400).json({ message: 'Ukuran foto maksimal 4 MB.' });
    }

    const pathname = `lapangan/${Date.now()}-${sanitizeBaseName(req.file.originalname)}.${extension}`;
    const blob = await put(pathname, req.file.buffer, {
      access: 'public',
      contentType: req.file.mimetype,
      token: process.env.BLOB_READ_WRITE_TOKEN,
      addRandomSuffix: true,
    });

    return res.status(201).json({ url: blob.url, pathname: blob.pathname });
  } catch (err) {
    console.error('Upload foto lapangan gagal:', err);
    return res.status(500).json({ message: 'Gagal mengunggah foto.', error: err.message });
  }
};
