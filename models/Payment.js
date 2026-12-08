const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const ACTIVE_PAYMENT_STATUSES = ['Menunggu Bayar', 'Menunggu Verifikasi'];
const PAYMENT_STATUSES = [...ACTIVE_PAYMENT_STATUSES, 'Terverifikasi', 'Ditolak'];

const Payment = sequelize.define('Payment', {
  id: {
    type: DataTypes.INTEGER,
    primaryKey: true,
    autoIncrement: true,
  },
  booking_id: {
    type: DataTypes.INTEGER,
    allowNull: false,
    unique: true,
  },
  invoice: {
    type: DataTypes.STRING,
    allowNull: false,
    unique: true,
  },
  order_id: {
    type: DataTypes.STRING,
    allowNull: false,
    unique: true,
  },
  base_amount: {
    type: DataTypes.INTEGER,
    allowNull: false,
  },
  unique_code: {
    type: DataTypes.INTEGER,
    allowNull: false,
    defaultValue: 0,
  },
  payable_amount: {
    type: DataTypes.INTEGER,
    allowNull: false,
  },
  nmid: {
    type: DataTypes.STRING,
    defaultValue: '',
  },
  dynamic_qris_payload: {
    type: DataTypes.TEXT,
    allowNull: true,
  },
  status: {
    type: DataTypes.ENUM(...PAYMENT_STATUSES),
    allowNull: false,
    defaultValue: 'Menunggu Bayar',
  },
  customer_confirmed_at: {
    type: DataTypes.DATE,
    allowNull: true,
  },
  verified_at: {
    type: DataTypes.DATE,
    allowNull: true,
  },
  verified_by: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  rejection_reason: {
    type: DataTypes.TEXT,
    allowNull: true,
  },
  expires_at: {
    type: DataTypes.DATE,
    allowNull: true,
  },
}, {
  tableName: 'payments',
  timestamps: true,
});

Payment.ACTIVE_STATUSES = ACTIVE_PAYMENT_STATUSES;
Payment.STATUSES = PAYMENT_STATUSES;

module.exports = Payment;
