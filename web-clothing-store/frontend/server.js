const { createProxyMiddleware } = require('http-proxy-middleware');
const express = require('express');
const path = require('path');
const ejs = require('ejs');
const app = express();
const PORT = process.env.FRONTEND_PORT || 3000;
const VIEWS = path.join(__dirname, 'views');
app.set('view engine', 'ejs');
app.set('views', VIEWS);

// Proxy API và ảnh sang Backend
app.use(
  createProxyMiddleware({
    target: process.env.API_PROXY_TARGET || 'http://localhost:3001',
    changeOrigin: true,
    pathFilter: ['/api', '/uploads']
  })
);

app.use(express.static(path.join(__dirname, 'public')));
app.use((req, res, next) => { res.locals.currentPath = req.path; next(); });
function page(view, locals = {}) {
  return (req, res, next) => ejs.renderFile(path.join(VIEWS, `${view}.ejs`), locals, (err, body) => {
    if (err) return next(err);
    res.render('layouts/main', { ...locals, body, pageTitle: locals.pageTitle || 'MỘC', apiUrl: process.env.API_URL || '/api' });
  });
}

function businessPage(roles, view, locals) {
  const render = page(view, locals);
  return async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    try {
      const backend = process.env.API_PROXY_TARGET || 'http://localhost:3001';
      const response = await fetch(new URL('/api/users/me', backend), {
        headers: { cookie: req.headers.cookie || '' },
        redirect: 'error',
        signal: AbortSignal.timeout(5000)
      });
      if (response.status === 401) return res.redirect('/login');
      if (!response.ok) return res.status(503).send('Không thể kiểm tra quyền truy cập. Vui lòng thử lại.');
      const { role } = await response.json();
      if (!roles.includes(role)) return res.status(403).send('Bạn không có quyền mở trang này. <a href="/profile">Về tài khoản</a>');
      return render(req, res, next);
    } catch {
      return res.status(503).send('Không thể kiểm tra quyền truy cập. Vui lòng thử lại.');
    }
  };
}
app.get('/', page('products/list', { pageTitle: 'Mặc điều thật', page: 'home' }));
app.get('/products', page('products/list', { pageTitle: 'Bộ sưu tập', page: 'products' }));
app.get('/products/:id', (req, res, next) => page('products/detail', { pageTitle: 'Chi tiết sản phẩm', productId: req.params.id })(req, res, next));
app.get('/cart', page('cart/cart', { pageTitle: 'Giỏ hàng' }));
app.get('/checkout', page('checkout/checkout', { pageTitle: 'Thanh toán' }));
app.get('/login', page('auth/login', { pageTitle: 'Đăng nhập' }));
app.get('/register', page('auth/register', { pageTitle: 'Đăng ký' }));
app.get('/profile', page('profile/profile', { pageTitle: 'Tài khoản' }));
app.get('/wishlist', page('profile/wishlist', { pageTitle: 'Sản phẩm yêu thích' }));
app.get('/notifications', page('profile/notifications', { pageTitle: 'Thông báo' }));
app.get('/admin/reports', businessPage(['admin'], 'admin/reports', { pageTitle: 'Báo cáo bán hàng' }));
app.get('/support', page('support/tickets', { pageTitle: 'Hỗ trợ khách hàng' }));
app.get('/admin/support', page('admin/support', { pageTitle: 'Yêu cầu hỗ trợ' }));
app.get('/orders', page('admin/orders', { pageTitle: 'Đơn hàng' }));
app.get('/admin', businessPage(['admin'], 'admin/dashboard', { pageTitle: 'Quản trị' }));
app.get('/admin/staff', businessPage(['admin'], 'staff/workspace', { pageTitle: 'Phân quyền nhân viên', workspace: 'accounts' }));
app.get('/staff/warehouse', businessPage(['admin', 'warehouse_manager'], 'staff/workspace', { pageTitle: 'Quản lý kho', workspace: 'warehouse' }));
app.get('/staff/orders', businessPage(['admin', 'order_manager'], 'admin/manage-orders', {
  pageTitle: 'Quản lý đơn hàng', operationsOnly: true
}));
app.get(
  '/admin/orders',
  businessPage(['admin'], 'admin/manage-orders', {
    pageTitle: 'Đơn hàng khách hàng', operationsOnly: false
  })
);
app.get('/admin/products', businessPage(['admin'], 'admin/products', { pageTitle: 'Quản lý sản phẩm' }));
app.use((req, res) => res.status(404).send('Không tìm thấy trang — <a href="/">Trở về MỘC</a>'));
app.use((err, req, res, next) => { console.error(err); res.status(500).send('Không thể tải trang này.'); });
if (require.main === module) {
  app.listen(PORT, () => console.log(`MỘC storefront: http://localhost:${PORT}`));
}

module.exports = app;
