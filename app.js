require('dotenv').config();

const express = require('express');
const cors = require('cors');
const path = require('path');

const app = express();

if (process.env.TRUST_PROXY) {
  const value = Number(process.env.TRUST_PROXY);
  app.set('trust proxy', Number.isFinite(value) ? value : process.env.TRUST_PROXY);
}

// Middleware
app.use(cors({
  origin: true, // Izinkan dari port manapun (5173, 5174, dll)
  credentials: true,
}));

// Public webhook must mount before body parsers: it reads the raw text itself.
app.use('/api/payments', require('./routes/paymentWebhookRoutes'));

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Static files (uploaded images)
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Routes
app.use('/api/auth', require('./routes/authRoutes'));
app.use('/api/lapangan', require('./routes/lapanganRoutes'));
app.use('/api/booking', require('./routes/bookingRoutes'));
app.use('/api/payments', require('./routes/paymentRoutes'));
app.use('/api/users', require('./routes/userRoutes'));
app.use('/api/report', require('./routes/reportRoutes'));
app.use('/api/jadwal', require('./routes/jadwalRoutes'));
app.use('/api/cron', require('./routes/cronRoutes'));

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'OK', message: 'Server berjalan dengan baik 🎾', timestamp: new Date() });
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({ message: 'Endpoint tidak ditemukan.' });
});

// Error handler
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ message: 'Internal server error.', error: err.message });
});

module.exports = app;
