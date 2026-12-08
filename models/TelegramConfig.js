const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

/**
 * Single-row Telegram bot configuration (id = 'default').
 * The bot token never leaves the server unmasked through the admin API.
 */
const TelegramConfig = sequelize.define('TelegramConfig', {
  id: {
    type: DataTypes.STRING(32),
    primaryKey: true,
    defaultValue: 'default',
  },
  bot_token: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  admin_chat_id: {
    type: DataTypes.STRING,
    defaultValue: '',
  },
  webhook_secret: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  enabled: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: false,
  },
  notify_on_new_invoice: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: true,
  },
  notify_on_confirm: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: true,
  },
  notify_on_verified: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: true,
  },
  notify_on_unmatched: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: false,
  },
}, {
  tableName: 'telegram_configs',
  timestamps: true,
});

module.exports = TelegramConfig;
