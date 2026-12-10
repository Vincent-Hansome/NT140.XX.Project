const express = require('express');
const router = express.Router();

const orderController = require('../controllers/orderController');
const commerce = require('../controllers/orderCommerceController');
const {
  requireAuth,
  requireAdmin,
  requireOrderManager
} = require('../middlewares/authMiddleware');
const { validateIdParam } = require('../middlewares/idValidationMiddleware');

// Admin và quản lý đơn: xem và xử lý đơn hàng
router.get(
  '/admin/all',
  requireAuth,
  requireOrderManager,
  orderController.getAllOrdersAdmin
);

router.get('/admin/coupons', requireAuth, requireAdmin, commerce.coupons);
router.post('/admin/coupons', requireAuth, requireAdmin, commerce.createCoupon);
router.patch('/admin/coupons/:id', requireAuth, requireAdmin, validateIdParam, commerce.setCouponActive);
router.get('/admin/returns', requireAuth, requireAdmin, commerce.listReturns);
router.patch('/admin/returns/:id', requireAuth, requireAdmin, validateIdParam, commerce.decideReturn);
router.get('/admin/:id', requireAuth, requireOrderManager, validateIdParam, orderController.getStaffOrderDetail);
router.patch('/admin/:id/status', requireAuth, requireOrderManager, validateIdParam, commerce.advance);
router.post('/coupon-preview', requireAuth, commerce.preview);
router.get('/:id/activity', requireAuth, validateIdParam, commerce.activity);
router.post('/:id/returns', requireAuth, validateIdParam, commerce.requestReturn);

// Khách hàng: tạo và xem đơn của chính mình
router.post('/', requireAuth, orderController.createOrder);
router.get('/', requireAuth, orderController.getMyOrders);
router.get('/:id', requireAuth, validateIdParam, orderController.getOrderDetail);

module.exports = router;
