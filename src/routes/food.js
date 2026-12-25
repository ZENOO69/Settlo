const express = require('express');
const crypto = require('crypto');
const { queryAll, queryOne, withTransaction, runSql } = require('../db/connection');
const { requireAuth, requirePasswordChanged } = require('../middleware/auth');
const { cleanStr, parsePagination, toPosInt, haversineKm } = require('../middleware/validate');
const { emitToRooms, emitEvent } = require('../services/socketService');
const { createNotification } = require('../services/notificationService');

const router = express.Router();

router.get('/messes', (req, res) => {
  const { page, limit, offset } = parsePagination(req.query, 12, 48);
  const cityId = toPosInt(req.query.cityId, null);
  const collegeId = toPosInt(req.query.collegeId, null);
  const dietary = cleanStr(req.query.dietary, 30);
  const deliveryOnly = req.query.deliveryOnly === 'true';
  const q = cleanStr(req.query.q, 120);

  const where = ["m.verification_status = 'approved'", 'm.is_active = 1', 'm.deleted_at IS NULL'];
  const params = [];

  if (cityId) {
    where.push('m.city_id = ?');
    params.push(cityId);
  }
  if (dietary && ['pure_veg', 'veg_and_nonveg', 'jain_friendly'].includes(dietary)) {
    where.push('m.dietary_type = ?');
    params.push(dietary);
  }
  if (deliveryOnly) {
    where.push('m.delivery_available = 1');
  }
  if (q) {
    where.push('(m.name LIKE ? OR m.address_line LIKE ? OR loc.name LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like);
  }

  let refLat = null;
  let refLng = null;
  if (collegeId) {
    const col = queryOne('SELECT latitude, longitude FROM colleges WHERE id = ?', [collegeId]);
    if (col) {
      refLat = Number(col.latitude);
      refLng = Number(col.longitude);
    }
  }

  const todayIst = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

  const rows = queryAll(
    `SELECT m.*, ci.name as city_name, loc.name as locality_name,
            COALESCE((SELECT AVG(rating_overall) FROM reviews r WHERE r.target_type = 'mess' AND r.target_id = m.id AND r.status = 'published'), 0) as avg_rating,
            (SELECT COUNT(*) FROM reviews r WHERE r.target_type = 'mess' AND r.target_id = m.id AND r.status = 'published') as review_count,
            (SELECT MIN(price_paise) FROM meal_plans mp WHERE mp.mess_provider_id = m.id AND mp.is_active = 1) as starting_plan_paise
     FROM mess_providers m
     JOIN cities ci ON ci.id = m.city_id
     LEFT JOIN localities loc ON loc.id = m.locality_id
     WHERE ${where.join(' AND ')}
     ORDER BY m.created_at DESC`,
    params
  ).map((m) => ({
    ...m,
    distanceKm: refLat !== null && refLng !== null ? haversineKm(refLat, refLng, Number(m.latitude), Number(m.longitude)) : null,
    todayMenus: queryAll(
      `SELECT * FROM daily_menus WHERE mess_provider_id = ? AND serving_date = ? AND status != 'cancelled' ORDER BY meal_slot ASC`,
      [m.id, todayIst]
    ),
    mealPlans: queryAll('SELECT * FROM meal_plans WHERE mess_provider_id = ? AND is_active = 1 ORDER BY price_paise ASC', [m.id]),
  }));

  const total = rows.length;
  return res.json({
    messes: rows.slice(offset, offset + limit),
    todayDate: todayIst,
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  });
});

router.get('/messes/:slug', (req, res) => {
  const mess = queryOne(
    `SELECT m.*, ci.name as city_name, loc.name as locality_name, pr.business_name, pr.verification_status as provider_verified
     FROM mess_providers m
     JOIN providers pr ON pr.id = m.provider_id
     JOIN cities ci ON ci.id = m.city_id
     LEFT JOIN localities loc ON loc.id = m.locality_id
     WHERE m.slug = ? AND m.deleted_at IS NULL`,
    [req.params.slug]
  );

  if (!mess) return res.status(404).json({ error: 'Mess provider not found.' });
  const isOwner = req.user?.provider?.id === mess.provider_id;
  const isAdmin = req.user?.roles?.includes('admin');
  if ((mess.verification_status !== 'approved' || !mess.is_active) && !isOwner && !isAdmin) {
    return res.status(404).json({ error: 'Mess provider is not currently listed.' });
  }

  runSql(`INSERT INTO listing_views (item_type, item_id, user_id, session_key) VALUES ('mess', ?, ?, ?)`, [
    mess.id,
    req.user?.id || null,
    req.cookies?.settlo_vid || null,
  ]);

  const todayIst = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const tomorrowIst = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + 86400000));

  const foodItems = queryAll('SELECT * FROM food_items WHERE mess_provider_id = ? AND is_active = 1', [mess.id]);
  const todayMenus = queryAll(
    `SELECT * FROM daily_menus WHERE mess_provider_id = ? AND serving_date = ? ORDER BY meal_slot ASC`,
    [mess.id, todayIst]
  );
  const tomorrowMenus = queryAll(
    `SELECT * FROM daily_menus WHERE mess_provider_id = ? AND serving_date = ? ORDER BY meal_slot ASC`,
    [mess.id, tomorrowIst]
  );
  const weeklyMenus = queryAll('SELECT * FROM weekly_menus WHERE mess_provider_id = ? ORDER BY day_of_week ASC, meal_slot ASC', [mess.id]);
  const mealPlans = queryAll('SELECT * FROM meal_plans WHERE mess_provider_id = ? AND is_active = 1 ORDER BY price_paise ASC', [mess.id]);
  const reviews = queryAll(
    `SELECT r.*, u.full_name as reviewer_name FROM reviews r JOIN users u ON u.id = r.user_id
     WHERE r.target_type = 'mess' AND r.target_id = ? AND r.status = 'published' ORDER BY r.created_at DESC`,
    [mess.id]
  );

  return res.json({
    mess,
    todayDate: todayIst,
    tomorrowDate: tomorrowIst,
    foodItems,
    todayMenus,
    tomorrowMenus,
    weeklyMenus,
    mealPlans,
    reviews,
  });
});

router.post('/orders', requireAuth, requirePasswordChanged, (req, res, next) => {
  try {
    const messProviderId = toPosInt(req.body.messProviderId, null);
    const dailyMenuId = toPosInt(req.body.dailyMenuId, null);
    const foodItemId = toPosInt(req.body.foodItemId, null);
    const quantity = Math.min(20, Math.max(1, Number.parseInt(req.body.quantity || '1', 10) || 1));
    const isTrial = Boolean(req.body.isTrial);
    const deliveryMode = req.body.deliveryMode === 'pickup' ? 'pickup' : 'delivery';
    const customizationNotes = cleanStr(req.body.customizationNotes, 250);

    if (!messProviderId || (!dailyMenuId && !foodItemId)) {
      return res.status(400).json({ error: 'Mess provider and menu or food item are required.' });
    }

    const orderCode = `FD-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    const outcome = withTransaction((db) => {
      const mess = db.prepare(
        `SELECT m.*, pr.user_id as provider_user_id FROM mess_providers m JOIN providers pr ON pr.id = m.provider_id
         WHERE m.id = ? AND m.verification_status = 'approved' AND m.is_active = 1 AND m.deleted_at IS NULL`
      ).get(messProviderId);
      if (!mess) throw Object.assign(new Error('Approved mess provider not found.'), { status: 404 });

      let unitPricePaise = 0;
      let newAvail = 0;

      if (dailyMenuId) {
        const dm = db.prepare('SELECT * FROM daily_menus WHERE id = ? AND mess_provider_id = ?').get(dailyMenuId, messProviderId);
        if (!dm || dm.status !== 'available') {
          throw Object.assign(new Error('This daily menu is currently unavailable or sold out.'), { status: 409 });
        }
        if (dm.available_quantity < quantity) {
          throw Object.assign(new Error(`Only ${dm.available_quantity} meals left for this slot.`), { status: 409 });
        }
        unitPricePaise = dm.price_paise;
        newAvail = dm.available_quantity - quantity;
        db.prepare(
          `UPDATE daily_menus SET available_quantity = ?, status = CASE WHEN ? = 0 THEN 'sold_out' ELSE status END,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`
        ).run(newAvail, newAvail, dm.id);
      } else {
        const fi = db.prepare('SELECT * FROM food_items WHERE id = ? AND mess_provider_id = ? AND is_active = 1').get(foodItemId, messProviderId);
        if (!fi) throw Object.assign(new Error('Food item not found.'), { status: 404 });
        if (fi.available_quantity < quantity) {
          throw Object.assign(new Error(`Only ${fi.available_quantity} portions available.`), { status: 409 });
        }
        unitPricePaise = fi.price_paise;
        newAvail = fi.available_quantity - quantity;
        db.prepare(`UPDATE food_items SET available_quantity = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`)
          .run(newAvail, fi.id);
      }

      let deliveryLocId = null;
      if (deliveryMode === 'delivery' && req.body.deliveryAddress) {
        const dlRes = db.prepare(
          `INSERT INTO delivery_locations (user_id, address_line, city_id, instructions) VALUES (?, ?, ?, ?)`
        ).run(req.user.id, cleanStr(req.body.deliveryAddress, 250), mess.city_id, cleanStr(req.body.deliveryInstructions, 200) || null);
        deliveryLocId = Number(dlRes.lastInsertRowid);
      }

      const subtotalPaise = unitPricePaise * quantity;
      const deliveryFeePaise = 0;
      const totalPaise = subtotalPaise + deliveryFeePaise;

      const ins = db.prepare(
        `INSERT INTO food_orders (
          order_code, user_id, mess_provider_id, daily_menu_id, food_item_id, quantity,
          is_trial, customization_notes, delivery_mode, delivery_location_id,
          subtotal_paise, delivery_fee_paise, total_paise, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_payment')`
      ).run(
        orderCode,
        req.user.id,
        messProviderId,
        dailyMenuId || null,
        foodItemId || null,
        quantity,
        isTrial ? 1 : 0,
        customizationNotes || null,
        deliveryMode,
        deliveryLocId,
        subtotalPaise,
        deliveryFeePaise,
        totalPaise
      );

      return {
        foodOrder: db.prepare('SELECT * FROM food_orders WHERE id = ?').get(Number(ins.lastInsertRowid)),
        mess,
        newAvail,
      };
    });

    emitToRooms(['public', `mess:${messProviderId}`], outcome.newAvail === 0 ? 'meal:sold_out' : 'menu:updated', {
      messProviderId,
      dailyMenuId,
      foodItemId,
      availableQuantity: outcome.newAvail,
    });
    emitToRooms([`provider:${outcome.mess.provider_id}`, `user:${req.user.id}`], 'order:created', {
      foodOrder: outcome.foodOrder,
    });

    return res.status(201).json({ foodOrder: outcome.foodOrder });
  } catch (err) {
    next(err);
  }
});

router.post('/subscriptions', requireAuth, requirePasswordChanged, (req, res, next) => {
  try {
    const mealPlanId = toPosInt(req.body.mealPlanId, null);
    const startDate = cleanStr(req.body.startDate, 20) || new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const deliveryMode = req.body.deliveryMode === 'pickup' ? 'pickup' : 'delivery';
    if (!mealPlanId) return res.status(400).json({ error: 'Meal plan ID is required.' });

    const plan = queryOne(
      `SELECT mp.*, m.city_id, m.provider_id FROM meal_plans mp
       JOIN mess_providers m ON m.id = mp.mess_provider_id
       WHERE mp.id = ? AND mp.is_active = 1 AND m.verification_status = 'approved' AND m.is_active = 1 AND m.deleted_at IS NULL`,
      [mealPlanId]
    );
    if (!plan) return res.status(404).json({ error: 'Approved meal plan not found.' });

    const startMs = Date.parse(startDate);
    if (Number.isNaN(startMs)) return res.status(400).json({ error: 'Invalid start date.' });
    const endDate = new Date(startMs + (plan.duration_days - 1) * 86400000).toISOString().slice(0, 10);
    const totalMeals = plan.duration_days * plan.meals_per_day;
    const subCode = `MS-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    const sub = withTransaction((db) => {
      let deliveryAddrId = null;
      if (deliveryMode === 'delivery' && req.body.deliveryAddress) {
        const dlRes = db.prepare(
          `INSERT INTO delivery_locations (user_id, address_line, city_id) VALUES (?, ?, ?)`
        ).run(req.user.id, cleanStr(req.body.deliveryAddress, 250), plan.city_id);
        deliveryAddrId = Number(dlRes.lastInsertRowid);
      }

      const ins = db.prepare(
        `INSERT INTO meal_subscriptions (
          subscription_code, user_id, meal_plan_id, mess_provider_id, start_date, end_date,
          status, total_meals_included, meals_remaining, delivery_mode, delivery_address_id
        ) VALUES (?, ?, ?, ?, ?, ?, 'pending_payment', ?, ?, ?, ?)`
      ).run(
        subCode,
        req.user.id,
        plan.id,
        plan.mess_provider_id,
        startDate,
        endDate,
        totalMeals,
        totalMeals,
        deliveryMode,
        deliveryAddrId
      );
      return db.prepare('SELECT * FROM meal_subscriptions WHERE id = ?').get(Number(ins.lastInsertRowid));
    });

    emitToRooms([`provider:${plan.provider_id}`, `user:${req.user.id}`], 'subscription:updated', { subscription: sub });
    return res.status(201).json({ subscription: sub });
  } catch (err) {
    next(err);
  }
});

router.post('/subscriptions/:id/skip', requireAuth, (req, res, next) => {
  try {
    const subId = toPosInt(req.params.id, null);
    const skipDate = cleanStr(req.body.skipDate, 20);
    const mealSlot = ['breakfast', 'lunch', 'dinner', 'snacks'].includes(req.body.mealSlot) ? req.body.mealSlot : null;
    const reason = cleanStr(req.body.reason, 200);

    if (!subId || !skipDate || !mealSlot) {
      return res.status(400).json({ error: 'Subscription ID, skip date, and meal slot are required.' });
    }

    const result = withTransaction((db) => {
      const sub = db.prepare(
        `SELECT ms.*, mp.price_paise, mp.duration_days, mp.meals_per_day
         FROM meal_subscriptions ms JOIN meal_plans mp ON mp.id = ms.meal_plan_id
         WHERE ms.id = ? AND ms.user_id = ?`
      ).get(subId, req.user.id);
      if (!sub || sub.status !== 'active') {
        throw Object.assign(new Error('Only active meal subscriptions can skip meals.'), { status: 400 });
      }
      if (sub.meals_remaining <= 0) {
        throw Object.assign(new Error('No remaining meals available to skip.'), { status: 400 });
      }

      const perMealCreditPaise = Math.round(sub.price_paise / Math.max(1, sub.total_meals_included));
      db.prepare(
        `INSERT INTO meal_skips (subscription_id, user_id, skip_date, meal_slot, credit_awarded_paise, reason)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(subId, req.user.id, skipDate, mealSlot, perMealCreditPaise, reason || null);

      db.prepare(
        `INSERT INTO meal_credits (user_id, subscription_id, amount_paise, reason, expires_at)
         VALUES (?, ?, ?, ?, datetime('now', '+60 days'))`
      ).run(req.user.id, subId, perMealCreditPaise, `Skipped ${mealSlot} on ${skipDate}`);

      db.prepare(
        `UPDATE meal_subscriptions SET meals_remaining = meals_remaining - 1, credit_paise = credit_paise + ?,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`
      ).run(perMealCreditPaise, subId);

      db.prepare(
        `INSERT INTO meal_schedules (subscription_id, scheduled_date, meal_slot, mess_provider_id, status, delivery_mode)
         VALUES (?, ?, ?, ?, 'skipped', ?)
         ON CONFLICT(subscription_id, scheduled_date, meal_slot) DO UPDATE SET status = 'skipped'`
      ).run(subId, skipDate, mealSlot, sub.mess_provider_id, sub.delivery_mode);

      return { creditAwardedPaise: perMealCreditPaise, subscription: db.prepare('SELECT * FROM meal_subscriptions WHERE id = ?').get(subId) };
    });

    emitEvent(`user:${req.user.id}`, 'subscription:updated', { subscription: result.subscription });
    return res.json(result);
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) {
      return res.status(409).json({ error: 'This meal slot is already skipped for that date.' });
    }
    next(err);
  }
});

router.post('/subscriptions/:id/pause', requireAuth, (req, res) => {
  const subId = toPosInt(req.params.id, null);
  const pausedFrom = cleanStr(req.body.pausedFrom, 20) || new Date().toISOString().slice(0, 10);
  const pausedUntil = cleanStr(req.body.pausedUntil, 20);
  const sub = queryOne('SELECT * FROM meal_subscriptions WHERE id = ? AND user_id = ?', [subId, req.user.id]);
  if (!sub || sub.status !== 'active') {
    return res.status(400).json({ error: 'Only active subscriptions can be paused.' });
  }
  runSql(
    `UPDATE meal_subscriptions SET status = 'paused', paused_from = ?, paused_until = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`,
    [pausedFrom, pausedUntil || null, subId]
  );
  const updated = queryOne('SELECT * FROM meal_subscriptions WHERE id = ?', [subId]);
  emitEvent(`user:${req.user.id}`, 'subscription:updated', { subscription: updated });
  return res.json({ subscription: updated });
});

router.post('/subscriptions/:id/resume', requireAuth, (req, res) => {
  const subId = toPosInt(req.params.id, null);
  const sub = queryOne('SELECT * FROM meal_subscriptions WHERE id = ? AND user_id = ?', [subId, req.user.id]);
  if (!sub || sub.status !== 'paused') {
    return res.status(400).json({ error: 'Only paused subscriptions can be resumed.' });
  }
  runSql(
    `UPDATE meal_subscriptions SET status = 'active', paused_from = NULL, paused_until = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`,
    [subId]
  );
  const updated = queryOne('SELECT * FROM meal_subscriptions WHERE id = ?', [subId]);
  emitEvent(`user:${req.user.id}`, 'subscription:updated', { subscription: updated });
  return res.json({ subscription: updated });
});

router.post('/subscriptions/:id/cancel', requireAuth, (req, res) => {
  const subId = toPosInt(req.params.id, null);
  const sub = queryOne('SELECT * FROM meal_subscriptions WHERE id = ? AND user_id = ?', [subId, req.user.id]);
  if (!sub || ['cancelled', 'expired'].includes(sub.status)) {
    return res.status(400).json({ error: 'Subscription cannot be cancelled.' });
  }
  runSql(`UPDATE meal_subscriptions SET status = 'cancelled', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`, [subId]);
  const updated = queryOne('SELECT * FROM meal_subscriptions WHERE id = ?', [subId]);
  emitEvent(`user:${req.user.id}`, 'subscription:updated', { subscription: updated });
  return res.json({ subscription: updated });
});

router.get('/credits', requireAuth, (req, res) => {
  const credits = queryAll('SELECT * FROM meal_credits WHERE user_id = ? ORDER BY created_at DESC', [req.user.id]);
  const totalAvailablePaise = credits.filter((c) => !c.redeemed_order_id).reduce((s, c) => s + c.amount_paise, 0);
  return res.json({ credits, totalAvailablePaise });
});

router.post('/messes/:id/reviews', requireAuth, (req, res) => {
  const messId = toPosInt(req.params.id, null);
  const title = cleanStr(req.body.title, 120);
  const comment = cleanStr(req.body.comment, 1200);
  const ratingOverall = Number(req.body.ratingOverall);
  if (!messId || !title || !comment || Number.isNaN(ratingOverall) || ratingOverall < 1 || ratingOverall > 5) {
    return res.status(400).json({ error: 'Valid rating (1-5), title, and comment are required.' });
  }

  const verifiedOrder = queryOne(
    `SELECT id FROM food_orders WHERE mess_provider_id = ? AND user_id = ? AND status IN ('confirmed', 'delivered') LIMIT 1`,
    [messId, req.user.id]
  ) || queryOne(
    `SELECT id FROM meal_subscriptions WHERE mess_provider_id = ? AND user_id = ? AND status IN ('active', 'paused', 'expired') LIMIT 1`,
    [messId, req.user.id]
  );

  const resIns = runSql(
    `INSERT INTO reviews (user_id, target_type, target_id, booking_or_order_id, rating_overall, rating_cleanliness, rating_food, title, comment, is_verified_stay)
     VALUES (?, 'mess', ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      req.user.id,
      messId,
      verifiedOrder ? verifiedOrder.id : null,
      ratingOverall,
      req.body.ratingCleanliness || null,
      req.body.ratingFood || ratingOverall,
      title,
      comment,
      verifiedOrder ? 1 : 0,
    ]
  );
  return res.status(201).json({ review: queryOne('SELECT * FROM reviews WHERE id = ?', [Number(resIns.lastInsertRowid)]) });
});

module.exports = router;
