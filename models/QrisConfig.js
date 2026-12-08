const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const QrisConfig = sequelize.define('QrisConfig', {
  id: {
    type: DataTypes.STRING(32),
    primaryKey: true,
    defaultValue: 'default',
  },
  provider_mode: {
    type: DataTypes.ENUM('static-dynamic-webhook', 'midtrans', 'xendit', 'tripay'),
    allowNull: false,
    defaultValue: 'static-dynamic-webhook',
  },
  static_qris_payload: {
    type: DataTypes.TEXT,
    allowNull: true,
  },
  merchant_name: {
    type: DataTypes.STRING,
    defaultValue: '',
  },
  merchant_nmid: {
    type: DataTypes.STRING,
    defaultValue: '',
  },
  webhook_secret: {
    type: DataTypes.STRING,
    allowNull: true,
  },
}, {
  tableName: 'qris_configs',
  timestamps: true,
});

module.exports = QrisConfig;
