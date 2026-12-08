const router = require('express').Router();
const ctrl = require('../controllers/paymentController');
const telegramCtrl = require('../controllers/telegramController');
const auth = require('../middlewares/auth');
const isAdmin = require('../middlewares/isAdmin');

// Telegram bot configuration & testing (must precede parameterized routes).
router.get('/telegram/config', auth, isAdmin, telegramCtrl.getConfig);
router.put('/telegram/config', auth, isAdmin, telegramCtrl.updateConfig);
router.post('/telegram/test', auth, isAdmin, telegramCtrl.test);
router.post('/telegram/set-webhook', auth, isAdmin, telegramCtrl.setWebhook);
router.post('/telegram/delete-webhook', auth, isAdmin, telegramCtrl.deleteWebhook);
router.get('/telegram/webhook-info', auth, isAdmin, telegramCtrl.webhookInfo);

// Admin configuration & monitoring (must precede parameterized routes).
router.get('/config', auth, isAdmin, ctrl.getConfig);
router.put('/config', auth, isAdmin, ctrl.updateConfig);
router.get('/logs', auth, isAdmin, ctrl.listLogs);
router.get('/', auth, isAdmin, ctrl.listPayments);

// Customer payment page.
router.get('/booking/:bookingId', auth, ctrl.getForBooking);
router.post('/booking/:bookingId/confirm', auth, ctrl.confirmByCustomer);

// Admin manual verification.
router.patch('/:id/verify', auth, isAdmin, ctrl.verifyManual);
router.patch('/:id/reject', auth, isAdmin, ctrl.rejectManual);

module.exports = router;
