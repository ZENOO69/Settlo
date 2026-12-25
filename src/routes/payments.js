const express = require('express');
const { requireAuth, requirePasswordChanged } = require('../middleware/auth');
const { queryAll, queryOne } = require('../db/connection');
const { createCheckoutOrder, verifyRazorpayPayment, processRazorpayWebhook } = require('../services/paymentService');
const { cleanStr, toPosInt } = require('../middleware/validate');

const router = express.Router();

// Webhook uses raw body parsed strictly on this route in app.js
router.post('/webhook', (req, res) => {
  try {
    const signature = req.headers['x-razorpay-signature'];
    if (!signature) {
      return res.status(400).json({ error: 'Missing X-Razorpay-Signature header.' });
    }
    const rawBody = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : JSON.stringify(req.body);
    const result = processRazorpayWebhook(rawBody, signature);
    return res.status(200).json({ status: 'ok', ...result });
  } catch (err) {
    return res.status(err.status || 400).json({ error: err.message });
  }
});

router.post('/checkout', requireAuth, requirePasswordChanged, async (req, res, next) => {
  try {
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    const couponCode = cleanStr(req.body.couponCode, 40) || null;
    const result = await createCheckoutOrder(req.user.id, { items, couponCode });
    return res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/verify', requireAuth, (req, res, next) => {
  try {
    const orderId = toPosInt(req.body.orderId, null);
    const razorpayOrderId = cleanStr(req.body.razorpay_order_id, 120);
    const razorpayPaymentId = cleanStr(req.body.razorpay_payment_id, 120);
    const razorpaySignature = cleanStr(req.body.razorpay_signature, 256);

    if (!orderId || !razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
      return res.status(400).json({ error: 'Complete Razorpay verification fields are required.' });
    }

    const result = verifyRazorpayPayment(req.user.id, {
      orderId,
      razorpayOrderId,
      razorpayPaymentId,
      razorpaySignature,
    });
    return res.json(result);
  } catch (err) {
    next(err);
  }
});

router.get('/orders', requireAuth, (req, res) => {
  const orders = queryAll('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC', [req.user.id]).map((o) => ({
    ...o,
    items: queryAll('SELECT * FROM order_items WHERE order_id = ?', [o.id]),
    payment: queryOne('SELECT id, gateway, razorpay_order_id, razorpay_payment_id, status, verified_at FROM payments WHERE order_id = ? ORDER BY id DESC LIMIT 1', [o.id]),
    invoice: queryOne('SELECT id, invoice_number, issued_at FROM invoices WHERE order_id = ?', [o.id]),
  }));
  const transactions = queryAll('SELECT * FROM transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT 50', [req.user.id]);
  return res.json({ orders, transactions });
});

router.get('/invoices/:orderId', requireAuth, (req, res) => {
  const inv = queryOne(
    `SELECT i.*, o.order_code, o.status as order_status, u.full_name, u.email, u.address
     FROM invoices i
     JOIN orders o ON o.id = i.order_id
     JOIN users u ON u.id = i.user_id
     WHERE i.order_id = ? AND (i.user_id = ? OR ? = 1)`,
    [req.params.orderId, req.user.id, req.user.roles.includes('admin') ? 1 : 0]
  );
  if (!inv) return res.status(404).json({ error: 'Invoice not found.' });
  return res.json({ invoice: { ...inv, lineItems: JSON.parse(inv.line_items_json || '[]') } });
});

module.exports = router;
