const express = require('express');
const { queryAll, queryOne, withTransaction, runSql } = require('../db/connection');
const { requireAuth } = require('../middleware/auth');
const { cleanStr, toPosInt, toNonNegInt } = require('../middleware/validate');
const { generateLivingRecommendations, saveLivingPackage } = require('../services/budgetService');
const { findRoommateMatches, calculateCompatibility } = require('../services/roommateService');
const { emitEvent, emitToRooms } = require('../services/socketService');
const { createNotification } = require('../services/notificationService');

const router = express.Router();

// ---------- WISHLIST ----------
router.get('/wishlist', requireAuth, (req, res) => {
  const items = queryAll('SELECT * FROM wishlist_items WHERE user_id = ? ORDER BY created_at DESC', [req.user.id]);
  const properties = items.filter((i) => i.item_type === 'property').map((i) =>
    queryOne(
      `SELECT p.*, ci.name as city_name,
              (SELECT url FROM property_images pi WHERE pi.property_id = p.id ORDER BY pi.is_primary DESC LIMIT 1) as primary_image
       FROM properties p JOIN cities ci ON ci.id = p.city_id WHERE p.id = ? AND p.deleted_at IS NULL`,
      [i.item_id]
    )
  ).filter(Boolean);

  const messes = items.filter((i) => i.item_type === 'mess').map((i) =>
    queryOne(
      `SELECT m.*, ci.name as city_name FROM mess_providers m JOIN cities ci ON ci.id = m.city_id WHERE m.id = ? AND m.deleted_at IS NULL`,
      [i.item_id]
    )
  ).filter(Boolean);

  return res.json({ items, properties, messes });
});

router.post('/wishlist/toggle', requireAuth, (req, res) => {
  const itemType = ['property', 'mess', 'meal_plan'].includes(req.body.itemType) ? req.body.itemType : null;
  const itemId = toPosInt(req.body.itemId, null);
  if (!itemType || !itemId) return res.status(400).json({ error: 'Valid itemType and itemId are required.' });

  const wl = queryOne('SELECT id FROM wishlists WHERE user_id = ?', [req.user.id]);
  const wishlistId = wl ? wl.id : Number(runSql('INSERT INTO wishlists (user_id) VALUES (?)', [req.user.id]).lastInsertRowid);

  const existing = queryOne(
    'SELECT id FROM wishlist_items WHERE user_id = ? AND item_type = ? AND item_id = ?',
    [req.user.id, itemType, itemId]
  );
  if (existing) {
    runSql('DELETE FROM wishlist_items WHERE id = ?', [existing.id]);
    return res.json({ saved: false });
  }
  runSql('INSERT INTO wishlist_items (wishlist_id, user_id, item_type, item_id) VALUES (?, ?, ?, ?)', [wishlistId, req.user.id, itemType, itemId]);
  return res.json({ saved: true });
});

// ---------- CART ----------
router.get('/cart', requireAuth, (req, res) => {
  const items = queryAll('SELECT * FROM cart_items WHERE user_id = ? ORDER BY created_at DESC', [req.user.id]).map((c) => ({
    ...c,
    config: JSON.parse(c.config_json || '{}'),
  }));
  return res.json({ cartItems: items });
});

router.post('/cart', requireAuth, (req, res) => {
  const itemType = ['property_booking', 'meal_subscription', 'food_order'].includes(req.body.itemType) ? req.body.itemType : null;
  const itemId = toPosInt(req.body.itemId, null);
  if (!itemType || !itemId) return res.status(400).json({ error: 'Valid itemType and itemId are required.' });

  const resIns = runSql(
    'INSERT INTO cart_items (user_id, item_type, item_id, config_json, quantity) VALUES (?, ?, ?, ?, ?)',
    [req.user.id, itemType, itemId, JSON.stringify(req.body.config || {}), toPosInt(req.body.quantity, 1)]
  );
  return res.status(201).json({ cartItem: queryOne('SELECT * FROM cart_items WHERE id = ?', [Number(resIns.lastInsertRowid)]) });
});

router.delete('/cart/:id', requireAuth, (req, res) => {
  runSql('DELETE FROM cart_items WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  return res.json({ removed: true });
});

// ---------- BUILD MY LIFE ----------
router.post('/budget/recommend', (req, res, next) => {
  try {
    const cityId = toPosInt(req.body.cityId, null);
    const monthlyBudgetPaise = toPosInt(req.body.monthlyBudgetPaise, null);
    if (!cityId || !monthlyBudgetPaise) {
      return res.status(400).json({ error: 'City and monthly budget are required.' });
    }
    const result = generateLivingRecommendations({
      cityId,
      collegeId: toPosInt(req.body.collegeId, null),
      monthlyBudgetPaise,
      maxDistanceKm: req.body.maxDistanceKm ? Number(req.body.maxDistanceKm) : null,
      roomSharingPref: req.body.roomSharingPref || 'any',
      foodPref: req.body.foodPref || 'any',
      requiredAmenities: Array.isArray(req.body.requiredAmenities) ? req.body.requiredAmenities : [],
      transportPaise: toNonNegInt(req.body.transportPaise, null),
      laundryPaise: toNonNegInt(req.body.laundryPaise, null),
      utilitiesOverridePaise: toNonNegInt(req.body.utilitiesOverridePaise, null),
      otherPaise: toNonNegInt(req.body.otherPaise, null),
    });
    return res.json(result);
  } catch (err) {
    next(err);
  }
});

router.get('/budget/packages', requireAuth, (req, res) => {
  const rows = queryAll(
    `SELECT lp.*, ci.name as city_name, col.short_name as college_name
     FROM living_packages lp
     JOIN cities ci ON ci.id = lp.city_id
     LEFT JOIN colleges col ON col.id = lp.college_id
     WHERE lp.user_id = ? ORDER BY lp.created_at DESC`,
    [req.user.id]
  ).map((lp) => ({
    ...lp,
    items: queryAll('SELECT * FROM package_items WHERE package_id = ?', [lp.id]),
  }));
  return res.json({ packages: rows });
});

router.post('/budget/packages', (req, res, next) => {
  try {
    const cityId = toPosInt(req.body.cityId, null);
    const monthlyBudgetPaise = toPosInt(req.body.monthlyBudgetPaise, null);
    const totalMonthlyPaise = toNonNegInt(req.body.totalMonthlyPaise, null);
    const initialMoveInPaise = toNonNegInt(req.body.initialMoveInPaise, null);
    const title = cleanStr(req.body.title, 120) || 'My Living Plan';
    if (!cityId || !monthlyBudgetPaise || totalMonthlyPaise === null || initialMoveInPaise === null) {
      return res.status(400).json({ error: 'Complete budget package totals are required.' });
    }
    const pkg = saveLivingPackage(req.user?.id || null, {
      ...req.body,
      title,
      cityId,
      monthlyBudgetPaise,
      totalMonthlyPaise,
      initialMoveInPaise,
      isShared: true,
    });
    return res.status(201).json({ package: pkg, sharePath: `/share/${pkg.share_token}` });
  } catch (err) {
    next(err);
  }
});

router.get('/budget/share/:token', (req, res) => {
  const pkg = queryOne(
    `SELECT lp.*, ci.name as city_name, col.name as college_name,
            p.name as property_name, p.slug as property_slug, p.address_line as property_address,
            m.name as mess_name, m.slug as mess_slug
     FROM living_packages lp
     JOIN cities ci ON ci.id = lp.city_id
     LEFT JOIN colleges col ON col.id = lp.college_id
     LEFT JOIN properties p ON p.id = lp.property_id
     LEFT JOIN mess_providers m ON m.id = lp.mess_provider_id
     WHERE lp.share_token = ?`,
    [req.params.token]
  );
  if (!pkg) return res.status(404).json({ error: 'Shared living package not found.' });
  const items = queryAll('SELECT * FROM package_items WHERE package_id = ?', [pkg.id]);
  return res.json({ package: pkg, items });
});

// ---------- REVERSE MARKETPLACE ----------
router.get('/requests', (req, res) => {
  const cityId = toPosInt(req.query.cityId, null);
  const mineOnly = req.query.mine === 'true' && req.user;
  const where = ["ar.status = 'open'"];
  const params = [];
  if (cityId) {
    where.push('ar.city_id = ?');
    params.push(cityId);
  }
  if (mineOnly) {
    where[0] = 'ar.user_id = ?';
    params.unshift(req.user.id);
  }

  // Never expose personal customer email/phone/address in public or provider listing feeds
  const requests = queryAll(
    `SELECT ar.id, ar.user_id, ar.city_id, ar.locality_id, ar.college_id, ar.max_budget_paise,
            ar.room_sharing_pref, ar.food_pref, ar.required_amenities_json, ar.move_in_date, ar.notes, ar.status, ar.created_at,
            ci.name as city_name, loc.name as locality_name, col.short_name as college_name,
            substr(u.full_name, 1, instr(u.full_name || ' ', ' ') - 1) as student_first_name,
            (SELECT COUNT(*) FROM provider_offers po WHERE po.request_id = ar.id AND po.status = 'pending') as offer_count
     FROM accommodation_requests ar
     JOIN users u ON u.id = ar.user_id
     JOIN cities ci ON ci.id = ar.city_id
     LEFT JOIN localities loc ON loc.id = ar.locality_id
     LEFT JOIN colleges col ON col.id = ar.college_id
     WHERE ${where.join(' AND ')}
     ORDER BY ar.created_at DESC
     LIMIT 50`,
    params
  ).map((r) => ({
    ...r,
    isOwner: req.user?.id === r.user_id,
    offers: req.user?.id === r.user_id
      ? queryAll(
          `SELECT po.*, pr.business_name, p.name as property_name, p.slug as property_slug
           FROM provider_offers po
           JOIN providers pr ON pr.id = po.provider_id
           JOIN properties p ON p.id = po.property_id
           WHERE po.request_id = ? ORDER BY po.offered_rent_paise ASC`,
          [r.id]
        )
      : [],
  }));

  return res.json({ requests });
});

router.post('/requests', requireAuth, (req, res) => {
  const cityId = toPosInt(req.body.cityId, null);
  const maxBudgetPaise = toPosInt(req.body.maxBudgetPaise, null);
  const moveInDate = cleanStr(req.body.moveInDate, 20);
  if (!cityId || !maxBudgetPaise || !moveInDate) {
    return res.status(400).json({ error: 'City, maximum budget, and move-in date are required.' });
  }

  const resIns = runSql(
    `INSERT INTO accommodation_requests (
      user_id, city_id, locality_id, college_id, max_budget_paise, room_sharing_pref, food_pref, required_amenities_json, move_in_date, notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      req.user.id,
      cityId,
      toPosInt(req.body.localityId, null),
      toPosInt(req.body.collegeId, null),
      maxBudgetPaise,
      ['any', 'single', 'double', 'triple', 'quad'].includes(req.body.roomSharingPref) ? req.body.roomSharingPref : 'any',
      ['any', 'veg', 'non_veg', 'jain'].includes(req.body.foodPref) ? req.body.foodPref : 'any',
      JSON.stringify(Array.isArray(req.body.requiredAmenities) ? req.body.requiredAmenities : []),
      moveInDate,
      cleanStr(req.body.notes, 500) || null,
    ]
  );

  const created = queryOne('SELECT * FROM accommodation_requests WHERE id = ?', [Number(resIns.lastInsertRowid)]);
  emitEvent('public', 'request:created', { request: created });
  return res.status(201).json({ request: created });
});

router.post('/offers/:offerId/respond', requireAuth, (req, res) => {
  const offerId = toPosInt(req.params.offerId, null);
  const action = ['accept', 'reject'].includes(req.body.action) ? req.body.action : null;
  if (!offerId || !action) return res.status(400).json({ error: 'Valid offer and action required.' });

  const offer = queryOne(
    `SELECT po.*, ar.user_id as student_id, pr.user_id as provider_user_id
     FROM provider_offers po
     JOIN accommodation_requests ar ON ar.id = po.request_id
     JOIN providers pr ON pr.id = po.provider_id
     WHERE po.id = ? AND ar.user_id = ?`,
    [offerId, req.user.id]
  );
  if (!offer) return res.status(404).json({ error: 'Offer not found.' });

  const newStatus = action === 'accept' ? 'accepted' : 'rejected';
  withTransaction((db) => {
    db.prepare(`UPDATE provider_offers SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`).run(newStatus, offerId);
    if (action === 'accept') {
      db.prepare(`UPDATE accommodation_requests SET status = 'accepted', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`).run(offer.request_id);
    }
  });

  createNotification({
    userId: offer.provider_user_id,
    type: 'offer_response',
    title: `Offer ${newStatus}`,
    body: `Student ${newStatus} your offer for request #${offer.request_id}.`,
    link: '/provider',
  });

  return res.json({ status: newStatus });
});

router.post('/requests/:id/close', requireAuth, (req, res) => {
  runSql(
    `UPDATE accommodation_requests SET status = 'closed', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND user_id = ?`,
    [req.params.id, req.user.id]
  );
  return res.json({ closed: true });
});

// ---------- ROOMMATE MATCHING ----------
router.get('/roommates', requireAuth, (req, res) => {
  const cityId = toPosInt(req.query.cityId, null);
  const result = findRoommateMatches(req.user.id, cityId);
  return res.json(result);
});

router.put('/roommates/profile', requireAuth, (req, res) => {
  const cityId = toPosInt(req.body.cityId, null);
  const budgetPaise = toPosInt(req.body.budgetPaise, null);
  const bio = cleanStr(req.body.bio, 500);
  if (!cityId || !budgetPaise || !bio) {
    return res.status(400).json({ error: 'City, monthly budget, and short bio are required.' });
  }

  runSql(
    `INSERT INTO roommate_profiles (
      user_id, city_id, college_id, locality_id, budget_paise, sleep_schedule, cleanliness_level,
      study_habit, food_preference, smoking_alcohol, guest_policy, bio, is_discoverable
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      city_id = excluded.city_id,
      college_id = excluded.college_id,
      locality_id = excluded.locality_id,
      budget_paise = excluded.budget_paise,
      sleep_schedule = excluded.sleep_schedule,
      cleanliness_level = excluded.cleanliness_level,
      study_habit = excluded.study_habit,
      food_preference = excluded.food_preference,
      smoking_alcohol = excluded.smoking_alcohol,
      guest_policy = excluded.guest_policy,
      bio = excluded.bio,
      is_discoverable = excluded.is_discoverable,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
    [
      req.user.id,
      cityId,
      toPosInt(req.body.collegeId, null),
      toPosInt(req.body.localityId, null),
      budgetPaise,
      ['early_bird', 'flexible', 'night_owl'].includes(req.body.sleepSchedule) ? req.body.sleepSchedule : 'flexible',
      Math.min(5, Math.max(1, Number.parseInt(req.body.cleanlinessLevel || '3', 10) || 3)),
      ['quiet_focus', 'moderate', 'group_study'].includes(req.body.studyHabit) ? req.body.studyHabit : 'moderate',
      ['veg', 'non_veg', 'eggetarian', 'jain', 'any'].includes(req.body.foodPreference) ? req.body.foodPreference : 'any',
      ['strictly_no', 'outside_only', 'okay'].includes(req.body.smokingAlcohol) ? req.body.smokingAlcohol : 'strictly_no',
      ['no_guests', 'daytime_only', 'occasional_overnight'].includes(req.body.guestPolicy) ? req.body.guestPolicy : 'daytime_only',
      bio,
      req.body.isDiscoverable === false ? 0 : 1,
    ]
  );

  return res.json({ profile: queryOne('SELECT * FROM roommate_profiles WHERE user_id = ?', [req.user.id]) });
});

router.post('/roommates/connect', requireAuth, (req, res) => {
  const targetUserId = toPosInt(req.body.targetUserId, null);
  if (!targetUserId || targetUserId === req.user.id) {
    return res.status(400).json({ error: 'Valid target user required.' });
  }
  const me = queryOne('SELECT * FROM roommate_profiles WHERE user_id = ?', [req.user.id]);
  const them = queryOne('SELECT * FROM roommate_profiles WHERE user_id = ? AND is_discoverable = 1', [targetUserId]);
  if (!me || !them) return res.status(404).json({ error: 'Both users must have active roommate profiles.' });

  const calc = calculateCompatibility(me, them);
  runSql(
    `INSERT INTO roommate_matches (requester_id, target_user_id, compatibility_score, breakdown_json, status)
     VALUES (?, ?, ?, ?, 'pending')
     ON CONFLICT(requester_id, target_user_id) DO NOTHING`,
    [req.user.id, targetUserId, calc.score, JSON.stringify(calc.breakdown)]
  );

  createNotification({
    userId: targetUserId,
    type: 'roommate_request',
    title: 'New roommate connection request',
    body: `${req.user.fullName} (${calc.score}% match) wants to connect on SETTLO.`,
    link: '/roommates',
  });

  return res.status(201).json({ requested: true, compatibilityScore: calc.score });
});

router.post('/roommates/matches/:matchId/respond', requireAuth, (req, res) => {
  const matchId = toPosInt(req.params.matchId, null);
  const action = ['accepted', 'rejected', 'blocked'].includes(req.body.action) ? req.body.action : null;
  if (!matchId || !action) return res.status(400).json({ error: 'Valid match ID and action required.' });

  const match = queryOne(
    `SELECT * FROM roommate_matches WHERE id = ? AND (target_user_id = ? OR requester_id = ?)`,
    [matchId, req.user.id, req.user.id]
  );
  if (!match) return res.status(404).json({ error: 'Match record not found.' });

  let conversationId = null;
  withTransaction((db) => {
    db.prepare(`UPDATE roommate_matches SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`).run(action, matchId);
    if (action === 'accepted') {
      const convRes = db.prepare(`INSERT INTO conversations (context_type, context_id) VALUES ('roommate', ?)`).run(matchId);
      conversationId = Number(convRes.lastInsertRowid);
      db.prepare('INSERT INTO conversation_members (conversation_id, user_id) VALUES (?, ?)').run(conversationId, match.requester_id);
      db.prepare('INSERT INTO conversation_members (conversation_id, user_id) VALUES (?, ?)').run(conversationId, match.target_user_id);
    }
  });

  return res.json({ status: action, conversationId });
});

// ---------- USER DASHBOARD OVERVIEW ----------
router.get('/dashboard', requireAuth, (req, res) => {
  const bookings = queryAll(
    `SELECT pb.*, p.name as property_name, p.slug as property_slug, b.bed_code, r.room_number
     FROM property_bookings pb
     JOIN properties p ON p.id = pb.property_id
     JOIN beds b ON b.id = pb.bed_id
     JOIN rooms r ON r.id = b.room_id
     WHERE pb.user_id = ? ORDER BY pb.created_at DESC`,
    [req.user.id]
  );

  const visits = queryAll(
    `SELECT pv.*, p.name as property_name, p.slug as property_slug
     FROM property_visits pv JOIN properties p ON p.id = pv.property_id
     WHERE pv.user_id = ? ORDER BY pv.scheduled_at DESC`,
    [req.user.id]
  );

  const subscriptions = queryAll(
    `SELECT ms.*, mp.name as plan_name, mp.meals_per_day, mp.dietary_type, m.name as mess_name, m.slug as mess_slug
     FROM meal_subscriptions ms
     JOIN meal_plans mp ON mp.id = ms.meal_plan_id
     JOIN mess_providers m ON m.id = ms.mess_provider_id
     WHERE ms.user_id = ? ORDER BY ms.created_at DESC`,
    [req.user.id]
  );

  const foodOrders = queryAll(
    `SELECT fo.*, m.name as mess_name, m.slug as mess_slug
     FROM food_orders fo JOIN mess_providers m ON m.id = fo.mess_provider_id
     WHERE fo.user_id = ? ORDER BY fo.created_at DESC`,
    [req.user.id]
  );

  const orders = queryAll('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC', [req.user.id]);
  const packages = queryAll('SELECT * FROM living_packages WHERE user_id = ? ORDER BY created_at DESC', [req.user.id]);
  const credits = queryOne('SELECT COALESCE(SUM(amount_paise), 0) as total FROM meal_credits WHERE user_id = ? AND redeemed_order_id IS NULL', [req.user.id]).total;

  return res.json({
    bookings,
    visits,
    subscriptions,
    foodOrders,
    orders,
    packages,
    mealCreditsPaise: credits,
  });
});

module.exports = router;
