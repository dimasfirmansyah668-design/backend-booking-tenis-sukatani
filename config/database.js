const { Sequelize } = require('sequelize');

const databaseUrl = process.env.DATABASE_URL || '';
const urlIsPostgres = /^postgres(ql)?:\/\//i.test(databaseUrl);

// A postgres:// URL always wins so a leftover DB_DIALECT=mysql cannot point
// Sequelize at a Neon database with the wrong driver.
const rawDialect = urlIsPostgres
  ? 'postgres'
  : (process.env.DB_DIALECT || (databaseUrl ? 'postgres' : 'mysql')).toLowerCase();
const dialect = rawDialect === 'postgresql' ? 'postgres' : rawDialect;

const useSsl = String(process.env.DB_SSL || '').toLowerCase() === 'true'
  || /sslmode=require/i.test(process.env.DATABASE_URL || '')
  || /\.neon\.tech/i.test(`${process.env.DB_HOST || ''} ${process.env.DATABASE_URL || ''}`);

// Require the active driver explicitly. Sequelize loads dialect modules through
// a dynamic require, which Vercel's file tracer can miss and then the function
// crashes with "Please install <driver> package manually".
if (dialect === 'postgres') {
  require('pg');
  require('pg-hstore');
} else if (dialect === 'mysql') {
  require('mysql2');
}

const poolMax = Number(process.env.DB_POOL_MAX || 5);

let sequelize;

if (dialect === 'sqlite') {
  // Used by the automated test suite (in-memory SQLite).
  sequelize = new Sequelize({
    dialect: 'sqlite',
    storage: process.env.DB_STORAGE || ':memory:',
    logging: false,
  });
} else {
  const commonOptions = {
    dialect,
    logging: false, // ubah ke console.log untuk melihat query SQL
    dialectOptions: useSsl
      ? { ssl: { require: true, rejectUnauthorized: false } }
      : undefined,
    pool: {
      max: Number.isFinite(poolMax) && poolMax > 0 ? poolMax : 5,
      min: 0,
      acquire: 30000,
      idle: 10000,
    },
  };

  if (databaseUrl) {
    // Neon / hosted PostgreSQL connection string:
    // postgresql://user:pass@host/db?sslmode=require
    sequelize = new Sequelize(databaseUrl, commonOptions);
  } else {
    sequelize = new Sequelize(
      process.env.DB_NAME || 'booking_tenis',
      process.env.DB_USER || 'root',
      process.env.DB_PASS || '',
      {
        ...commonOptions,
        host: process.env.DB_HOST || '127.0.0.1',
        port: Number(process.env.DB_PORT || 3306),
      }
    );
  }
}

module.exports = sequelize;
