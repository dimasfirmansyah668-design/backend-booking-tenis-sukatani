const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const PaymentWebhookLog = sequelize.define('PaymentWebhookLog', {
  id: {
    type: DataTypes.INTEGER,
    primaryKey: true,
    autoIncrement: true,
  },
  source_app: {
    type: DataTypes.STRING,
    defaultValue: '',
  },
  raw_title: {
    type: DataTypes.TEXT,
    defaultValue: '',
  },
  raw_body: {
    type: DataTypes.TEXT,
    defaultValue: '',
  },
  extracted_amount: {
    type: DataTypes.INTEGER,
    allowNull: true,
  },
  matched_payment_id: {
    type: DataTypes.INTEGER,
    allowNull: true,
  },
  matched_order_id: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  status: {
    type: DataTypes.ENUM('MATCHED', 'UNMATCHED', 'REJECTED'),
    allowNull: false,
  },
  raw_payload: {
    type: DataTypes.TEXT,
    allowNull: true,
  },
  received_at: {
    type: DataTypes.DATE,
    allowNull: false,
    defaultValue: DataTypes.NOW,
  },
}, {
  tableName: 'payment_webhook_logs',
  timestamps: true,
});

module.exports = PaymentWebhookLog;
