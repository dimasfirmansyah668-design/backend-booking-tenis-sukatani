const router = require('express').Router();
const multer = require('multer');
const ctrl = require('../controllers/lapanganController');
const uploadCtrl = require('../controllers/uploadController');
const auth = require('../middlewares/auth');
const isAdmin = require('../middlewares/isAdmin');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 4 * 1024 * 1024 },
});

const uploadFoto = (req, res, next) =>
  upload.single('foto')(req, res, (err) => {
    if (err) {
      const message = err.code === 'LIMIT_FILE_SIZE'
        ? 'Ukuran foto maksimal 4 MB.'
        : 'Gagal membaca file foto.';
      return res.status(400).json({ message });
    }
    return next();
  });

router.get('/', ctrl.getAll);
router.get('/:id', ctrl.getOne);
router.get('/:id/slots', ctrl.getSlots);

router.post('/upload-foto', auth, isAdmin, uploadFoto, uploadCtrl.uploadFotoLapangan);
router.post('/', auth, isAdmin, ctrl.create);
router.put('/:id', auth, isAdmin, ctrl.update);
router.delete('/:id', auth, isAdmin, ctrl.remove);

module.exports = router;
