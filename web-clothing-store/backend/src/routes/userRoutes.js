const express = require('express');
const router = express.Router();
const userController = require('../controllers/userController');
const { requireAuth, requireAdmin } = require('../middlewares/authMiddleware');
const { validateIdParam } = require('../middlewares/idValidationMiddleware');

router.get('/me', requireAuth, userController.getProfile);
router.put('/me', requireAuth, userController.updateProfile);
router.post('/logout', requireAuth, userController.logout);
router.get('/staff', requireAuth, requireAdmin, userController.listStaffAccounts);
router.patch('/staff/:id/role', requireAuth, requireAdmin, validateIdParam, userController.setStaffRole);

module.exports = router;
