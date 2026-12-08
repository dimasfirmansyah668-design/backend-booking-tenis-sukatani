const sequelize = require('../config/database');
const User = require('./User');
const Lapangan = require('./Lapangan');
const Booking = require('./Booking');
const SlotBlokir = require('./SlotBlokir');
const Program = require('./Program');
const QrisConfig = require('./QrisConfig');
const Payment = require('./Payment');
const PaymentWebhookLog = require('./PaymentWebhookLog');
const TelegramConfig = require('./TelegramConfig');

// Associations
User.hasMany(Booking, { foreignKey: 'user_id', as: 'bookings' });
Booking.belongsTo(User, { foreignKey: 'user_id', as: 'user' });

Lapangan.hasMany(Booking, { foreignKey: 'lapangan_id', as: 'bookings' });
Booking.belongsTo(Lapangan, { foreignKey: 'lapangan_id', as: 'lapangan' });

Lapangan.hasMany(SlotBlokir, { foreignKey: 'lapangan_id', as: 'slotBlokir' });
SlotBlokir.belongsTo(Lapangan, { foreignKey: 'lapangan_id', as: 'lapangan' });

Booking.hasOne(Payment, { foreignKey: 'booking_id', as: 'payment' });
Payment.belongsTo(Booking, { foreignKey: 'booking_id', as: 'booking' });

Payment.hasMany(PaymentWebhookLog, { foreignKey: 'matched_payment_id', as: 'webhookLogs' });
PaymentWebhookLog.belongsTo(Payment, { foreignKey: 'matched_payment_id', as: 'matchedPayment' });

module.exports = {
  sequelize,
  User,
  Lapangan,
  Booking,
  SlotBlokir,
  Program,
  QrisConfig,
  Payment,
  PaymentWebhookLog,
  TelegramConfig,
};
