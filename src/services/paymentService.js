const crypto = require('crypto');
const Razorpay = require('razorpay');
const { validatePaymentVerification, validateWebhookSignature } = require('razorpay/dist/utils/razorpay-utils');
const { env, getIntegrationStatus } = require('../config/env');
const { withTransaction, queryOne, queryAll, runSql } = require('../db/connection');
const { emitEvent, emitToRooms } = require('./socketService');
const { createNotification } = require('./notificationService');
const logger = require('../config/logger');

let razorpayInstance = null;

function getRazorpayClient() {
  const status = getIntegrationStatus().razorpay;
  if (!status.configured) return null;
  if (!razorpayInstance) {
    razorpayInstance = new Razorpay({
      key_id: env.razorpay.keyId,
      key_secret: env.razorpay.keySecret,
    });
  }
  return razorpayInstance;
}

function generateCode(prefix) {
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

function calculateCouponDiscount(couponRow, subtotalPaise, itemTypes) {
  if (!couponRow || !couponRow.is_active) return 0;
  if (couponRow.expires_at && new Date(couponRow.expires_at).getTime() < Date.now()) return 0;
  if (couponRow.usage_limit && couponRow.used_count >= couponRow.usage_limit) return 0;
  if (subtotalPaise < couponRow.min_order_paise) return 0;
  if (couponRow.applies_to !== 'all' && !itemTypes.includes(couponRow.applies_to)) return 0;

  let discount = 0;
  if (couponRow.discount_type === 'flat_paise') {
    discount = couponRow.discount_value;
  } else if (couponRow.discount_type === 'percent') {
    discount = Math.round((subtotalPaise * couponRow.discount_value) / 100);
    if (couponRow.max_discount_paise) {
      discount = Math.min(discount, couponRow.max_discount_paise);
    }
  }
  return Math.min(subtotalPaise, Math.max(0, discount));
}

function finalizePaidOrderInTx(db, orderId, paymentId, gatewayPaymentId, signature) {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  if (!order) throw new Error('Order not found');
  if (order.status === 'paid') {
    return { alreadyPaid: true, order };
  }

  db.prepare(
    `UPDATE payments SET razorpay_payment_id = COALESCE(?, razorpay_payment_id), razorpay_signature = COALESCE(?, razorpay_signature),
     status = 'captured', verified_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`
  ).run(gatewayPaymentId || null, signature || null, paymentId);

  db.prepare(
    `UPDATE orders SET status = 'paid', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`
  ).run(orderId);

  const orderItems = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(orderId);
  const feeBpsSetting = db.prepare("SELECT setting_value FROM website_settings WHERE setting_key = 'platform_fee_bps'").get();
  const feeBps = Number(feeBpsSetting?.setting_value || 300);

  const touchedProperties = new Set();
  const touchedMesses = new Set();
  const touchedProviders = new Set();

  for (const item of orderItems) {
    if (item.item_type === 'property_booking') {
      const booking = db.prepare('SELECT * FROM property_bookings WHERE id = ?').get(item.item_id);
      if (!booking) continue;
      const bed = db.prepare('SELECT * FROM beds WHERE id = ?').get(booking.bed_id);
      if (!bed || (bed.status === 'occupied' && bed.current_booking_id !== booking.id)) {
        throw new Error(`Bed ${booking.bed_id} is no longer available for booking confirmation.`);
      }
      db.prepare(
        `UPDATE property_bookings SET status = 'confirmed', hold_expires_at = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`
      ).run(booking.id);
      db.prepare(
        `UPDATE beds SET status = 'occupied', held_by_user_id = NULL, hold_expires_at = NULL, current_booking_id = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`
      ).run(booking.id, booking.bed_id);

      // Recompute cached bed availability for this property
      const avail = db.prepare(
        `SELECT COUNT(*) as c FROM beds b JOIN rooms r ON r.id = b.room_id
         WHERE b.property_id = ? AND r.is_active = 1 AND b.status = 'available'`
      ).get(booking.property_id).c;
      db.prepare(
        `UPDATE properties SET available_beds_cached = ?, last_availability_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`
      ).run(avail, booking.property_id);

      const prop = db.prepare('SELECT provider_id FROM properties WHERE id = ?').get(booking.property_id);
      if (prop) {
        const fee = Math.round((item.total_paise * feeBps) / 10000);
        db.prepare(
          `INSERT INTO settlements (provider_id, order_id, gross_paise, platform_fee_paise, net_paise, status) VALUES (?, ?, ?, ?, ?, 'pending')`
        ).run(prop.provider_id, orderId, item.total_paise, fee, item.total_paise - fee);
        touchedProviders.add(prop.provider_id);
      }
      touchedProperties.add(booking.property_id);
    } else if (item.item_type === 'meal_subscription') {
      const sub = db.prepare('SELECT * FROM meal_subscriptions WHERE id = ?').get(item.item_id);
      if (!sub) continue;
      db.prepare(
        `UPDATE meal_subscriptions SET status = 'active', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`
      ).run(sub.id);
      const mess = db.prepare('SELECT provider_id FROM mess_providers WHERE id = ?').get(sub.mess_provider_id);
      if (mess) {
        const fee = Math.round((item.total_paise * feeBps) / 10000);
        db.prepare(
          `INSERT INTO settlements (provider_id, order_id, gross_paise, platform_fee_paise, net_paise, status) VALUES (?, ?, ?, ?, ?, 'pending')`
        ).run(mess.provider_id, orderId, item.total_paise, fee, item.total_paise - fee);
        touchedProviders.add(mess.provider_id);
      }
      touchedMesses.add(sub.mess_provider_id);
    } else if (item.item_type === 'food_order') {
      const fOrder = db.prepare('SELECT * FROM food_orders WHERE id = ?').get(item.item_id);
      if (!fOrder) continue;
      db.prepare(
        `UPDATE food_orders SET status = 'confirmed', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`
      ).run(fOrder.id);
      const mess = db.prepare('SELECT provider_id FROM mess_providers WHERE id = ?').get(fOrder.mess_provider_id);
      if (mess) {
        const fee = Math.round((item.total_paise * feeBps) / 10000);
        db.prepare(
          `INSERT INTO settlements (provider_id, order_id, gross_paise, platform_fee_paise, net_paise, status) VALUES (?, ?, ?, ?, ?, 'pending')`
        ).run(mess.provider_id, orderId, item.total_paise, fee, item.total_paise - fee);
        touchedProviders.add(mess.provider_id);
      }
      touchedMesses.add(fOrder.mess_provider_id);
    }
  }

  // Record ledger transaction + invoice
  db.prepare(
    `INSERT INTO transactions (user_id, order_id, payment_id, txn_type, amount_paise, direction, description)
     VALUES (?, ?, ?, 'payment', ?, 'debit', ?)`
  ).run(order.user_id, orderId, paymentId, order.total_paise, `Payment captured for order ${order.order_code}`);

  const invExists = db.prepare('SELECT id FROM invoices WHERE order_id = ?').get(orderId);
  if (!invExists) {
    db.prepare(
      `INSERT INTO invoices (invoice_number, order_id, user_id, subtotal_paise, discount_paise, tax_paise, total_paise, line_items_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      generateCode('INV'),
      orderId,
      order.user_id,
      order.subtotal_paise,
      order.discount_paise,
      order.tax_paise,
      order.total_paise,
      JSON.stringify(orderItems)
    );
  }

  if (order.coupon_code) {
    db.prepare('UPDATE coupons SET used_count = used_count + 1 WHERE code = ?').run(order.coupon_code);
  }

  return {
    alreadyPaid: false,
    order,
    touchedProperties: Array.from(touchedProperties),
    touchedMesses: Array.from(touchedMesses),
    touchedProviders: Array.from(touchedProviders),
  };
}

async function createCheckoutOrder(userId, { items, couponCode = null }) {
  if (!Array.isArray(items) || items.length === 0) {
    const err = new Error('No checkout items provided.');
    err.status = 400;
    throw err;
  }

  const rzStatus = getIntegrationStatus().razorpay;
  const rzClient = getRazorpayClient();

  const prepared = withTransaction((db) => {
    const resolvedItems = [];
    let subtotalPaise = 0;

    for (const entry of items) {
      const { itemType, itemId } = entry;
      if (itemType === 'property_booking') {
        const b = db.prepare(
          `SELECT pb.*, p.name as property_name FROM property_bookings pb
           JOIN properties p ON p.id = pb.property_id
           WHERE pb.id = ? AND pb.user_id = ?`
        ).get(itemId, userId);
        if (!b) throw Object.assign(new Error('Booking not found for checkout.'), { status: 404 });
        if (!['pending_payment', 'pending_provider'].includes(b.status)) {
          throw Object.assign(new Error(`Booking ${b.booking_code} cannot be paid in status "${b.status}".`), { status: 409 });
        }
        resolvedItems.push({
          itemType: 'property_booking',
          itemId: b.id,
          title: `Stay Booking: ${b.property_name} (${b.booking_code})`,
          quantity: 1,
          unitPaise: b.total_initial_paise,
          totalPaise: b.total_initial_paise,
          metadata: { propertyId: b.property_id, rentPaise: b.monthly_rent_paise, depositPaise: b.security_deposit_paise },
        });
        subtotalPaise += b.total_initial_paise;
      } else if (itemType === 'meal_subscription') {
        const s = db.prepare(
          `SELECT ms.*, mp.name as plan_name, m.name as mess_name
           FROM meal_subscriptions ms
           JOIN meal_plans mp ON mp.id = ms.meal_plan_id
           JOIN mess_providers m ON m.id = ms.mess_provider_id
           WHERE ms.id = ? AND ms.user_id = ?`
        ).get(itemId, userId);
        if (!s) throw Object.assign(new Error('Meal subscription not found.'), { status: 404 });
        const plan = db.prepare('SELECT price_paise FROM meal_plans WHERE id = ?').get(s.meal_plan_id);
        resolvedItems.push({
          itemType: 'meal_subscription',
          itemId: s.id,
          title: `Meal Plan: ${s.plan_name} (${s.mess_name})`,
          quantity: 1,
          unitPaise: plan.price_paise,
          totalPaise: plan.price_paise,
          metadata: { messProviderId: s.mess_provider_id, subscriptionCode: s.subscription_code },
        });
        subtotalPaise += plan.price_paise;
      } else if (itemType === 'food_order') {
        const fo = db.prepare(
          `SELECT fo.*, m.name as mess_name FROM food_orders fo
           JOIN mess_providers m ON m.id = fo.mess_provider_id
           WHERE fo.id = ? AND fo.user_id = ?`
        ).get(itemId, userId);
        if (!fo) throw Object.assign(new Error('Food order not found.'), { status: 404 });
        resolvedItems.push({
          itemType: 'food_order',
          itemId: fo.id,
          title: `Meal Order (${fo.mess_name} - ${fo.order_code})`,
          quantity: fo.quantity,
          unitPaise: Math.round(fo.total_paise / fo.quantity),
          totalPaise: fo.total_paise,
          metadata: { messProviderId: fo.mess_provider_id, orderCode: fo.order_code },
        });
        subtotalPaise += fo.total_paise;
      } else {
        throw Object.assign(new Error('Unsupported checkout item type.'), { status: 400 });
      }
    }

    let discountPaise = 0;
    let appliedCoupon = null;
    if (couponCode) {
      const coupon = db.prepare('SELECT * FROM coupons WHERE code = ?').get(couponCode.trim());
      if (!coupon) throw Object.assign(new Error('Invalid coupon code.'), { status: 400 });
      discountPaise = calculateCouponDiscount(coupon, subtotalPaise, resolvedItems.map((i) => i.itemType));
      if (discountPaise === 0) {
        throw Object.assign(new Error('Coupon does not apply to this order or minimum amount not met.'), { status: 400 });
      }
      appliedCoupon = coupon.code;
    }

    const totalPaise = Math.max(100, subtotalPaise - discountPaise);
    const orderType = resolvedItems.length === 1 ? resolvedItems[0].itemType : 'mixed';
    const orderCode = generateCode('ORD');

    const orderRes = db.prepare(
      `INSERT INTO orders (order_code, user_id, order_type, subtotal_paise, discount_paise, tax_paise, total_paise, coupon_code, status)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?, 'awaiting_payment')`
    ).run(orderCode, userId, orderType, subtotalPaise, discountPaise, totalPaise, appliedCoupon);
    const orderId = Number(orderRes.lastInsertRowid);

    const itemIns = db.prepare(
      `INSERT INTO order_items (order_id, item_type, item_id, title, quantity, unit_paise, total_paise, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const ri of resolvedItems) {
      itemIns.run(orderId, ri.itemType, ri.itemId, ri.title, ri.quantity, ri.unitPaise, ri.totalPaise, JSON.stringify(ri.metadata));
      if (ri.itemType === 'property_booking') {
        db.prepare('UPDATE property_bookings SET payment_order_id = ? WHERE id = ?').run(orderId, ri.itemId);
      } else if (ri.itemType === 'meal_subscription') {
        db.prepare('UPDATE meal_subscriptions SET payment_order_id = ? WHERE id = ?').run(orderId, ri.itemId);
      } else if (ri.itemType === 'food_order') {
        db.prepare('UPDATE food_orders SET payment_order_id = ? WHERE id = ?').run(orderId, ri.itemId);
      }
    }

    return { orderId, orderCode, subtotalPaise, discountPaise, totalPaise, resolvedItems };
  });

  if (!rzClient) {
    // Do NOT fabricate a dummy payment success; transparently inform client that Razorpay keys must be configured
    return {
      order: queryOne('SELECT * FROM orders WHERE id = ?', [prepared.orderId]),
      gatewayConfigured: false,
      gatewayMode: rzStatus.mode,
      message: 'Order calculated and saved. Configure RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET (rzp_test_*) to launch Razorpay checkout.',
    };
  }

  const rzOrder = await rzClient.orders.create({
    amount: prepared.totalPaise,
    currency: 'INR',
    receipt: prepared.orderCode,
    notes: {
      settlo_order_id: String(prepared.orderId),
      user_id: String(userId),
    },
  });

  runSql(
    `INSERT INTO payments (order_id, user_id, gateway, razorpay_order_id, amount_paise, currency, status)
     VALUES (?, ?, 'razorpay', ?, ?, 'created')`,
    [prepared.orderId, userId, rzOrder.id, prepared.totalPaise]
  );

  return {
    order: queryOne('SELECT * FROM orders WHERE id = ?', [prepared.orderId]),
    gatewayConfigured: true,
    gatewayMode: rzStatus.mode,
    razorpay: {
      keyId: env.razorpay.keyId,
      razorpayOrderId: rzOrder.id,
      amount: rzOrder.amount,
      currency: rzOrder.currency,
    },
  };
}

function verifyRazorpayPayment(userId, { orderId, razorpayOrderId, razorpayPaymentId, razorpaySignature }) {
  const status = getIntegrationStatus().razorpay;
  if (!status.configured) {
    throw Object.assign(new Error('Razorpay payment verification unavailable because gateway keys are not configured.'), { status: 503 });
  }

  const payment = queryOne(
    'SELECT * FROM payments WHERE order_id = ? AND user_id = ? AND razorpay_order_id = ?',
    [orderId, userId, razorpayOrderId]
  );
  if (!payment) {
    throw Object.assign(new Error('Payment record not found.'), { status: 404 });
  }

  const isValid = validatePaymentVerification(
    { order_id: razorpayOrderId, payment_id: razorpayPaymentId },
    razorpaySignature,
    env.razorpay.keySecret
  );

  if (!isValid) {
    runSql(
      `UPDATE payments SET status = 'failed', failure_reason = 'Invalid signature', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`,
      [payment.id]
    );
    emitEvent(`user:${userId}`, 'payment:failed', { orderId, reason: 'Signature verification failed' });
    throw Object.assign(new Error('Payment signature verification failed.'), { status: 400 });
  }

  const outcome = withTransaction((db) =>
    finalizePaidOrderInTx(db, orderId, payment.id, razorpayPaymentId, razorpaySignature)
  );

  if (!outcome.alreadyPaid) {
    emitVerifiedOrderEvents(outcome, userId, razorpayPaymentId);
  }

  return {
    verified: true,
    alreadyProcessed: outcome.alreadyPaid,
    order: queryOne('SELECT * FROM orders WHERE id = ?', [orderId]),
    invoice: queryOne('SELECT * FROM invoices WHERE order_id = ?', [orderId]),
  };
}

function processRazorpayWebhook(rawBodyString, signature) {
  if (!env.razorpay.webhookSecret) {
    throw Object.assign(new Error('RAZORPAY_WEBHOOK_SECRET is not configured.'), { status: 503 });
  }

  const valid = validateWebhookSignature(rawBodyString, signature, env.razorpay.webhookSecret);
  if (!valid) {
    throw Object.assign(new Error('Invalid webhook signature.'), { status: 400 });
  }

  const payload = JSON.parse(rawBodyString);
  const eventType = payload.event;
  const paymentEntity = payload.payload?.payment?.entity;
  const orderEntity = payload.payload?.order?.entity;
  const rzOrderId = paymentEntity?.order_id || orderEntity?.id;
  const rzPaymentId = paymentEntity?.id || null;
  const eventKey = `${eventType}:${rzOrderId || ''}:${rzPaymentId || payload.created_at || ''}`;

  const existingEvt = queryOne('SELECT id FROM payment_events WHERE gateway_event_id = ?', [eventKey]);
  if (existingEvt) {
    return { duplicate: true, eventKey };
  }

  let outcome = null;
  let affectedUserId = null;

  withTransaction((db) => {
    db.prepare(
      `INSERT INTO payment_events (gateway_event_id, event_type, razorpay_order_id, razorpay_payment_id, payload_json)
       VALUES (?, ?, ?, ?, ?)`
    ).run(eventKey, eventType, rzOrderId || null, rzPaymentId, rawBodyString);

    if ((eventType === 'order.paid' || eventType === 'payment.captured') && rzOrderId) {
      const payment = db.prepare('SELECT * FROM payments WHERE razorpay_order_id = ?').get(rzOrderId);
      if (payment) {
        affectedUserId = payment.user_id;
        outcome = finalizePaidOrderInTx(db, payment.order_id, payment.id, rzPaymentId, null);
      }
    } else if (eventType === 'payment.failed' && rzOrderId) {
      const payment = db.prepare('SELECT * FROM payments WHERE razorpay_order_id = ?').get(rzOrderId);
      if (payment && payment.status !== 'captured') {
        affectedUserId = payment.user_id;
        db.prepare(
          `UPDATE payments SET status = 'failed', failure_reason = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`
        ).run(paymentEntity?.error_description || 'Payment failed', payment.id);
        db.prepare(`UPDATE orders SET status = 'failed', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND status != 'paid'`).run(payment.order_id);
      }
    }
  });

  if (outcome && !outcome.alreadyPaid && affectedUserId) {
    emitVerifiedOrderEvents(outcome, affectedUserId, rzPaymentId);
  } else if (eventType === 'payment.failed' && affectedUserId) {
    emitEvent(`user:${affectedUserId}`, 'payment:failed', { razorpayOrderId: rzOrderId });
  }

  return { duplicate: false, eventKey, eventType };
}

function emitVerifiedOrderEvents(outcome, userId, razorpayPaymentId) {
  emitEvent(`user:${userId}`, 'payment:verified', {
    orderId: outcome.order.id,
    orderCode: outcome.order.order_code,
    paymentId: razorpayPaymentId,
  });
  for (const pid of outcome.touchedProperties) {
    emitToRooms(['public', `property:${pid}`], 'bed:availability_changed', { propertyId: pid });
    emitToRooms([`user:${userId}`], 'booking:confirmed', { propertyId: pid, orderId: outcome.order.id });
  }
  for (const mid of outcome.touchedMesses) {
    emitToRooms(['public', `mess:${mid}`], 'subscription:updated', { messProviderId: mid });
  }
  for (const provId of outcome.touchedProviders) {
    emitEvent(`provider:${provId}`, 'booking:created', { orderId: outcome.order.id });
  }
  emitEvent('admin', 'analytics:updated', { reason: 'order_paid', orderId: outcome.order.id });
  createNotification({
    userId,
    type: 'payment_confirmed',
    title: 'Payment confirmed',
    body: `Your payment for order ${outcome.order.order_code} has been verified.`,
    link: '/account',
    sendEmailToo: true,
  });
}

async function initiateRefund({ paymentId, amountPaise, reason, adminUserId }) {
  const payment = queryOne('SELECT * FROM payments WHERE id = ?', [paymentId]);
  if (!payment || payment.status !== 'captured') {
    throw Object.assign(new Error('Only captured payments can be refunded.'), { status: 400 });
  }
  const refundAmount = amountPaise || payment.amount_paise;
  if (refundAmount <= 0 || refundAmount > payment.amount_paise) {
    throw Object.assign(new Error('Invalid refund amount.'), { status: 400 });
  }

  const rzClient = getRazorpayClient();
  let gatewayRefundId = null;
  let refundStatus = 'requested';

  if (rzClient && payment.razorpay_payment_id) {
    const rzRefund = await rzClient.payments.refund(payment.razorpay_payment_id, {
      amount: refundAmount,
      notes: { reason },
    });
    gatewayRefundId = rzRefund.id;
    refundStatus = rzRefund.status === 'processed' ? 'processed' : 'processing';
  }

  const refundId = withTransaction((db) => {
    const res = db.prepare(
      `INSERT INTO refunds (payment_id, order_id, user_id, gateway_refund_id, amount_paise, reason, status, initiated_by, processed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, CASE WHEN ? = 'processed' THEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now') ELSE NULL END)`
    ).run(payment.id, payment.order_id, payment.user_id, gatewayRefundId, refundAmount, reason, refundStatus, adminUserId, refundStatus);
    const id = Number(res.lastInsertRowid);

    db.prepare(
      `UPDATE orders SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`
    ).run(refundAmount === payment.amount_paise ? 'refunded' : 'partially_refunded', payment.order_id);

    if (refundAmount === payment.amount_paise) {
      db.prepare(`UPDATE payments SET status = 'refunded', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`).run(payment.id);
    }

    db.prepare(
      `INSERT INTO transactions (user_id, order_id, payment_id, refund_id, txn_type, amount_paise, direction, description)
       VALUES (?, ?, ?, ?, 'refund', ?, 'credit', ?)`
    ).run(payment.user_id, payment.order_id, payment.id, id, refundAmount, `Refund (${refundStatus}): ${reason}`);

    return id;
  });

  emitEvent(`user:${payment.user_id}`, 'refund:processed', { refundId, orderId: payment.order_id, status: refundStatus, amountPaise: refundAmount });
  createNotification({
    userId: payment.user_id,
    type: 'refund_update',
    title: 'Refund initiated',
    body: `A refund of ₹${Math.round(refundAmount / 100)} is ${refundStatus}.`,
    link: '/account',
    sendEmailToo: true,
  });

  return queryOne('SELECT * FROM refunds WHERE id = ?', [refundId]);
}

module.exports = {
  calculateCouponDiscount,
  createCheckoutOrder,
  verifyRazorpayPayment,
  processRazorpayWebhook,
  initiateRefund,
};
