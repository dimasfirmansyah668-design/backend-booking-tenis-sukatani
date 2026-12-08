/**
 * Create missing tables without deleting data. Safe to run against a hosted
 * MySQL (Vercel/TiDB/Aiven/Railway) before the first deployment.
 *
 *   npm run db:sync
 */
require('dotenv').config();

const { sequelize } = require('../models');

(async () => {
  try {
    await sequelize.authenticate();
    console.log(`Terhubung ke database ${sequelize.config.database} @ ${sequelize.config.host}`);
    await sequelize.sync({ alter: false });
    console.log('Sinkronisasi skema selesai (tidak ada data yang dihapus).');
  } catch (error) {
    console.error('Gagal sinkronisasi skema:', error.message);
    process.exitCode = 1;
  } finally {
    await sequelize.close();
  }
})();
