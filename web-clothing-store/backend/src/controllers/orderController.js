const { sendDatabaseError } = require('../utils/databaseAvailability');
const db = require('../config/db');
const { logControllerError } = require('../utils/controllerLogger');
const { BusinessError, withTransaction, lockCart, sendTransactionError } = require('../utils/transaction');
const { MAX_TOTAL_CENTS, toCents, toDecimal } = require('../utils/money');
const { alternatives, selection } = require('../utils/variants');
const { priceWithCoupon, recordRedemption } = require('../utils/orderCommerce');

exports.createOrder = async (req, res) => {
  const suppliedKey = req.get('Idempotency-Key');
  if (!suppliedKey) return res.status(428).json({ message: 'Please reload checkout before placing your order.' });
  if (typeof suppliedKey !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(suppliedKey)) {
    return res.status(400).json({ message: 'Checkout request is invalid. Please reload checkout.' });
  }
  const checkoutKey = suppliedKey.toLowerCase();
  try {
    const result = await withTransaction(async connection => {
      await lockCart(connection, req.user.id);
      const [previous] = await connection.query(
        'SELECT id, total FROM orders WHERE user_id = ? AND checkout_key = ?',
        [req.user.id, checkoutKey]
      );
      if (previous.length) return { orderId: previous[0].id, total: String(previous[0].total) };
      const [cartItems] = await connection.query(
        'SELECT id, product_id, quantity, variant_id FROM cart_items WHERE user_id = ? ORDER BY product_id, variant_id FOR UPDATE',
        [req.user.id]
      );
      if (!cartItems.length) throw new BusinessError(400, 'Cart is empty');

      let totalCents = 0n;
      for (const item of cartItems) {
        const [products] = await connection.query(
          'SELECT id, price, stock, size, color FROM products WHERE id = ? FOR UPDATE', [item.product_id]
        );
        if (!products.length || products[0].stock < item.quantity) {
          throw new BusinessError(409, 'Insufficient stock for product ' + item.product_id);
        }
        item.price = products[0].price;
        item.variant = selection(products[0], await alternatives(connection, item.product_id, true), item.variant_id);
        if (item.variant.stock < item.quantity) throw new BusinessError(409, 'Biến thể đã chọn không còn đủ hàng.');
        totalCents += toCents(item.price) * BigInt(item.quantity);
      }
      if (totalCents > MAX_TOTAL_CENTS) {
        throw new BusinessError(422, 'Order total exceeds the maximum of 99999999.99. Please reduce your cart.');
      }
      const offer = req.body?.coupon === undefined ? null
        : await priceWithCoupon(connection, req.body.coupon, totalCents, true);
      if (offer && req.body.expected_total !== undefined && req.body.expected_total !== offer.total) {
        throw new BusinessError(409, 'Giá trị đơn hàng đã thay đổi. Hãy kiểm tra lại mã giảm giá.');
      }
      const total = offer ? offer.total : toDecimal(totalCents);
      const [order] = await connection.query(
        'INSERT INTO orders (user_id, total, status, checkout_key) VALUES (?, ?, ?, ?)',
        [req.user.id, total, 'pending', checkoutKey]
      );
      if (offer) await recordRedemption(connection, order.insertId, offer);
      for (const item of cartItems) {
        await connection.query(
          'INSERT INTO order_items (order_id, product_id, quantity, price, variant_id, variant_size, variant_color) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [order.insertId, item.product_id, item.quantity, item.price, item.variant.id || null, item.variant.size, item.variant.color]
        );
        if (item.variant.id) {
          const [deduction] = await connection.query('UPDATE product_variants SET stock=stock-? WHERE id=? AND product_id=? AND stock>=?',
            [item.quantity,item.variant.id,item.product_id,item.quantity]);
          if (deduction.affectedRows !== 1) throw new BusinessError(409,'Biến thể đã chọn không còn đủ hàng.');
        }
        const [updated] = await connection.query(
          'UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?',
          [item.quantity, item.product_id, item.quantity]
        );
        if (updated.affectedRows !== 1) {
          throw new BusinessError(409, 'Insufficient stock for product ' + item.product_id);
        }
      }
      await connection.query('DELETE FROM cart_items WHERE user_id = ?', [req.user.id]);
      return { orderId: order.insertId, total };
    });
    return res.status(201).json({ message: 'Order created', ...result });
  } catch (error) {
    if (sendTransactionError(res, error)) return;
    logControllerError('orderController', 'createOrder', error);
    return sendDatabaseError(res, error);
  }
};

exports.getMyOrders = async (req, res) => {
  try {
    const [orders] = await db.query('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC', [req.user.id]);
    res.json(orders);
  } catch (err) {
    logControllerError('orderController', 'getMyOrders', err);
    sendDatabaseError(res, err);
  }
};

exports.getOrderDetail = async (req, res) => {
  try {
    const [orders] = await db.query('SELECT * FROM orders WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
    if (orders.length === 0) return res.status(404).json({ message: 'Order not found' });

    const itemsQuery = 'SELECT oi.*, p.name, p.image_url ' +
                        'FROM order_items oi ' +
                        'JOIN products p ON oi.product_id = p.id ' +
                        'WHERE oi.order_id = ?';
    const [items] = await db.query(itemsQuery, [req.params.id]);

    res.json({ order: orders[0], items });
  } catch (err) {
    logControllerError('orderController', 'getOrderDetail', err);
    sendDatabaseError(res, err);
  }
};

function formatVnd(value) {
  return new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
    minimumFractionDigits: 0,
    maximumFractionDigits: 2
  }).format(Number(value) || 0);
}

async function buildOrderInvoice(orderId, userId) {
  const [orders] = await db.query(
    `SELECT o.*, u.name AS customer_name, u.email AS customer_email
     FROM orders o
     JOIN users u ON u.id = o.user_id
     WHERE o.id = ? AND o.user_id = ?`,
    [orderId, userId]
  );
  if (orders.length === 0) return null;

  const order = orders[0];
  const [items] = await db.query(
    `SELECT oi.*, p.name
     FROM order_items oi
     JOIN products p ON oi.product_id = p.id
     WHERE oi.order_id = ?`,
    [order.id]
  );
  const [discounts] = await db.query(
    `SELECT c.code, d.subtotal, d.discount
     FROM order_discounts d
     JOIN coupons c ON c.id = d.coupon_id
     WHERE d.order_id = ?`,
    [order.id]
  );

  const orderCode = 'MC-' + String(order.id).padStart(5, '0');
  const lines = [
    '# Hóa đơn bán hàng',
    '',
    `Mã đơn hàng: ${orderCode}`,
    'Ngày lập: {{DATE}}',
    `Khách hàng: ${order.customer_name} (${order.customer_email})`,
    '',
    '| Mặt hàng | Số lượng | Đơn giá | Thành tiền |',
    '| --- | ---: | ---: | ---: |',
    ...items.map(item => {
      const variant = [item.variant_color, item.variant_size].filter(Boolean).join(' · ');
      const name = variant ? `${item.name} (${variant})` : item.name;
      return `| ${name} | ${item.quantity} | ${formatVnd(item.price)} | ${formatVnd(Number(item.price) * Number(item.quantity))} |`;
    }),
    ''
  ];
  if (discounts[0]) {
    lines.push(`Tạm tính: ${formatVnd(discounts[0].subtotal)}`);
    lines.push(`Giảm giá (${discounts[0].code}): −${formatVnd(discounts[0].discount)}`);
    lines.push('');
  }
  lines.push(`**Tổng cộng: ${formatVnd(order.total)}**`);
  return { orderCode, markdown: lines.join('\n') };
}

async function callBillExporter(endpoint, body) {
  const billExporterUrl = (process.env.BILL_EXPORTER_URL || 'http://bill-exporter:3999').replace(/\/$/, '');
  const payload = { markdown: body?.markdown };
  if (body?.sys !== undefined) payload.sys = body.sys;
  return fetch(`${billExporterUrl}/${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(30000)
  });
}

exports.getInvoiceTemplate = async (req, res) => {
  try {
    const invoice = await buildOrderInvoice(req.params.id, req.user.id);
    if (!invoice) return res.status(404).json({ message: 'Order not found' });
    return res.json(invoice);
  } catch (err) {
    logControllerError('orderController', 'getInvoiceTemplate', err);
    return sendDatabaseError(res, err);
  }
};

exports.previewInvoice = async (req, res) => {
  try {
    const [orders] = await db.query('SELECT id FROM orders WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
    if (orders.length === 0) return res.status(404).json({ message: 'Order not found' });

    let response;
    try {
      response = await callBillExporter('preview', req.body);
    } catch (fetchErr) {
      logControllerError('orderController', 'previewInvoice', fetchErr);
      return res.status(502).json({ message: 'Không thể kết nối dịch vụ xuất hóa đơn.' });
    }

    const html = await response.text().catch(() => '');
    if (!response.ok) {
      return res.status(response.status).json({ message: html || 'Không thể xem trước hóa đơn.' });
    }
    res.set('Content-Type', 'text/html; charset=utf-8');
    return res.send(html);
  } catch (err) {
    logControllerError('orderController', 'previewInvoice', err);
    return sendDatabaseError(res, err);
  }
};

exports.exportInvoice = async (req, res) => {
  try {
    const [orders] = await db.query('SELECT id FROM orders WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
    if (orders.length === 0) return res.status(404).json({ message: 'Order not found' });

    let response;
    try {
      response = await callBillExporter('export', req.body);
    } catch (fetchErr) {
      logControllerError('orderController', 'exportInvoice', fetchErr);
      return res.status(502).json({ message: 'Không thể kết nối dịch vụ xuất hóa đơn.' });
    }

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      return res.status(response.status).json({ message: text || 'Không thể xuất hóa đơn PDF.' });
    }

    const orderCode = 'MC-' + String(orders[0].id).padStart(5, '0');
    const pdf = Buffer.from(await response.arrayBuffer());
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="hoa-don-${orderCode}.pdf"`
    });
    return res.send(pdf);
  } catch (err) {
    logControllerError('orderController', 'exportInvoice', err);
    return sendDatabaseError(res, err);
  }
};

exports.getAllOrdersAdmin = async (req, res) => {
  try {
    const before = req.query.before;
    if (before !== undefined && !require('../middlewares/idValidationMiddleware').isValidId(before)) {
      return res.status(400).json({message: 'Vị trí trong danh sách không hợp lệ.'});
    }
    const [orders] = await db.query(`
      SELECT
        o.id,
        o.user_id,
        u.name AS customer_name,
        u.email AS customer_email,
        o.total,
        o.status,
        o.created_at
      FROM orders o
      JOIN users u ON u.id = o.user_id
      WHERE o.id < ?
      ORDER BY o.id DESC
      LIMIT 500
    `, [before || 2147483648]);

    res.json(orders);
  } catch (err) {
    logControllerError('orderController', 'getAllOrdersAdmin', err);
    sendDatabaseError(res, err);
  }
};
