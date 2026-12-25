const express = require('express');
const crypto = require('crypto');
const { queryAll, queryOne, withTransaction, runSql } = require('../db/connection');
const { requireAuth, requirePasswordChanged } = require('../middleware/auth');
const { cleanStr, parsePagination, toPosInt, haversineKm } = require('../middleware/validate');
const { getNearbyFacilities } = require('../services/mapsService');
const { emitEvent, emitToRooms } = require('../services/socketService');
const { createNotification } = require('../services/notificationService');

const router = express.Router();

router.get('/', (req, res) => {
  const { page, limit, offset } = parsePagination(req.query, 12, 48);
  const cityId = toPosInt(req.query.cityId, null);
  const collegeId = toPosInt(req.query.collegeId, null);
  const q = cleanStr(req.query.q, 120);
  const category = cleanStr(req.query.category, 30);
  const occupancy = cleanStr(req.query.occupancy, 30);
  const minRentPaise = toPosInt(req.query.minRentPaise, null);
  const maxRentPaise = toPosInt(req.query.maxRentPaise, null);
  const foodIncluded = req.query.foodIncluded === 'true';
  const sharing = toPosInt(req.query.sharing, null);
  const amenity = cleanStr(req.query.amenity, 40);
  const maxDistKm = req.query.maxDistanceKm ? Number(req.query.maxDistanceKm) : null;
  const availableOnly = req.query.availableOnly !== 'false';
  const sort = req.query.sort || 'recommended';

  // Map bounding box filter for "Search this map area"
  const minLat = req.query.minLat !== undefined ? Number(req.query.minLat) : null;
  const maxLat = req.query.maxLat !== undefined ? Number(req.query.maxLat) : null;
  const minLng = req.query.minLng !== undefined ? Number(req.query.minLng) : null;
  const maxLng = req.query.maxLng !== undefined ? Number(req.query.maxLng) : null;

  const where = ["p.verification_status = 'approved'", 'p.is_active = 1', 'p.deleted_at IS NULL'];
  const params = [];

  if (cityId) {
    where.push('p.city_id = ?');
    params.push(cityId);
  }
  if (q) {
    where.push('(p.name LIKE ? OR p.address_line LIKE ? OR loc.name LIKE ? OR ci.name LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }
  if (category && ['pg', 'hostel', 'flat', 'studio', 'coliving'].includes(category)) {
    where.push('p.category = ?');
    params.push(category);
  }
  if (occupancy && ['boys', 'girls', 'coed', 'family'].includes(occupancy)) {
    where.push('p.allowed_occupancy = ?');
    params.push(occupancy);
  }
  if (minRentPaise) {
    where.push('p.monthly_rent_paise >= ?');
    params.push(minRentPaise);
  }
  if (maxRentPaise) {
    where.push('p.monthly_rent_paise <= ?');
    params.push(maxRentPaise);
  }
  if (foodIncluded) {
    where.push('p.food_included = 1');
  }
  if (availableOnly) {
    where.push('p.available_beds_cached > 0');
  }
  if (sharing) {
    where.push('EXISTS (SELECT 1 FROM room_types rt WHERE rt.property_id = p.id AND rt.sharing_capacity = ?)');
    params.push(sharing);
  }
  if (amenity) {
    where.push('EXISTS (SELECT 1 FROM property_amenities pa WHERE pa.property_id = p.id AND pa.amenity_code = ?)');
    params.push(amenity);
  }
  if ([minLat, maxLat, minLng, maxLng].every((v) => v !== null && !Number.isNaN(v))) {
    where.push('p.latitude BETWEEN ? AND ? AND p.longitude BETWEEN ? AND ?');
    params.push(minLat, maxLat, minLng, maxLng);
  }

  let refLat = req.query.lat ? Number(req.query.lat) : null;
  let refLng = req.query.lng ? Number(req.query.lng) : null;
  let referenceCollege = null;
  if (collegeId) {
    referenceCollege = queryOne('SELECT * FROM colleges WHERE id = ?', [collegeId]);
    if (referenceCollege) {
      refLat = Number(referenceCollege.latitude);
      refLng = Number(referenceCollege.longitude);
    }
  }

  // Record search history asynchronously
  if (q || cityId || collegeId) {
    runSql(
      'INSERT INTO search_history (user_id, query_text, filters_json, result_count) VALUES (?, ?, ?, 0)',
      [req.user?.id || null, q || null, JSON.stringify({ cityId, collegeId, category, maxRentPaise })]
    );
  }

  let rows = queryAll(
    `SELECT p.*, ci.name as city_name, ci.slug as city_slug, loc.name as locality_name,
            pr.business_name as provider_business_name, pr.verification_status as provider_verified,
            (SELECT url FROM property_images pi WHERE pi.property_id = p.id ORDER BY pi.is_primary DESC, pi.sort_order ASC LIMIT 1) as primary_image,
            COALESCE((SELECT AVG(rating_overall) FROM reviews r WHERE r.target_type = 'property' AND r.target_id = p.id AND r.status = 'published'), 0) as avg_rating,
            (SELECT COUNT(*) FROM reviews r WHERE r.target_type = 'property' AND r.target_id = p.id AND r.status = 'published') as review_count
     FROM properties p
     JOIN providers pr ON pr.id = p.provider_id
     JOIN cities ci ON ci.id = p.city_id
     LEFT JOIN localities loc ON loc.id = p.locality_id
     WHERE ${where.join(' AND ')}`,
    params
  );

  rows = rows.map((p) => {
    const distanceKm = refLat !== null && refLng !== null && !Number.isNaN(refLat) && !Number.isNaN(refLng)
      ? haversineKm(refLat, refLng, Number(p.latitude), Number(p.longitude))
      : null;
    const roomTypes = queryAll(
      `SELECT rt.*, COALESCE(ra.available_beds, 0) as available_beds
       FROM room_types rt LEFT JOIN room_availability ra ON ra.room_type_id = rt.id
       WHERE rt.property_id = ?`,
      [p.id]
    );
    const amenities = queryAll('SELECT amenity_code, amenity_label FROM property_amenities WHERE property_id = ?', [p.id]);
    const estimatedMonthlyTotalPaise = p.monthly_rent_paise + p.maintenance_paise +
      (p.electricity_charge_type === 'fixed' ? (p.electricity_rate_paise || 0) : 0) +
      (p.water_charge_paise || 0);

    return {
      ...p,
      distanceKm,
      estimatedMonthlyTotalPaise,
      hasVariableUtilities: p.electricity_charge_type === 'metered' || p.electricity_charge_type === 'unknown',
      roomTypes,
      amenities,
    };
  });

  if (maxDistKm && !Number.isNaN(maxDistKm)) {
    rows = rows.filter((r) => r.distanceKm === null || r.distanceKm <= maxDistKm);
  }

  if (sort === 'rent_asc') rows.sort((a, b) => a.monthly_rent_paise - b.monthly_rent_paise);
  else if (sort === 'rent_desc') rows.sort((a, b) => b.monthly_rent_paise - a.monthly_rent_paise);
  else if (sort === 'rating_desc') rows.sort((a, b) => b.avg_rating - a.avg_rating);
  else if (sort === 'distance_asc') rows.sort((a, b) => (a.distanceKm ?? 999) - (b.distanceKm ?? 999));
  else rows.sort((a, b) => (b.available_beds_cached - a.available_beds_cached) || (a.monthly_rent_paise - b.monthly_rent_paise));

  const total = rows.length;
  const paged = rows.slice(offset, offset + limit);

  return res.json({
    properties: paged,
    referenceCollege,
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  });
});

router.get('/compare/list', requireAuth, (req, res) => {
  const rows = queryAll(
    `SELECT ci.id as compare_id, p.*, c.name as city_name, loc.name as locality_name,
            (SELECT url FROM property_images pi WHERE pi.property_id = p.id ORDER BY pi.is_primary DESC LIMIT 1) as primary_image,
            COALESCE((SELECT AVG(rating_overall) FROM reviews r WHERE r.target_type = 'property' AND r.target_id = p.id AND r.status = 'published'), 0) as avg_rating
     FROM comparison_items ci
     JOIN properties p ON p.id = ci.property_id
     JOIN cities c ON c.id = p.city_id
     LEFT JOIN localities loc ON loc.id = p.locality_id
     WHERE ci.user_id = ? AND p.verification_status = 'approved' AND p.deleted_at IS NULL
     ORDER BY ci.created_at DESC`,
    [req.user.id]
  ).map((p) => ({
    ...p,
    amenities: queryAll('SELECT amenity_code, amenity_label FROM property_amenities WHERE property_id = ?', [p.id]),
    roomTypes: queryAll('SELECT * FROM room_types WHERE property_id = ?', [p.id]),
  }));
  return res.json({ properties: rows });
});

router.post('/compare/:propertyId', requireAuth, (req, res) => {
  const propertyId = toPosInt(req.params.propertyId, null);
  if (!propertyId) return res.status(400).json({ error: 'Invalid property ID.' });
  const existing = queryAll('SELECT id FROM comparison_items WHERE user_id = ?', [req.user.id]);
  if (existing.length >= 4) {
    return res.status(400).json({ error: 'You can compare up to 4 properties at once.' });
  }
  runSql('INSERT OR IGNORE INTO comparison_items (user_id, property_id) VALUES (?, ?)', [req.user.id, propertyId]);
  return res.json({ added: true });
});

router.delete('/compare/:propertyId', requireAuth, (req, res) => {
  runSql('DELETE FROM comparison_items WHERE user_id = ? AND property_id = ?', [req.user.id, req.params.propertyId]);
  return res.json({ removed: true });
});

router.get('/:slug', (req, res) => {
  const prop = queryOne(
    `SELECT p.*, ci.name as city_name, ci.slug as city_slug, loc.name as locality_name,
            pr.business_name, pr.owner_name, pr.verification_status as provider_verification_status
     FROM properties p
     JOIN providers pr ON pr.id = p.provider_id
     JOIN cities ci ON ci.id = p.city_id
     LEFT JOIN localities loc ON loc.id = p.locality_id
     WHERE p.slug = ? AND p.deleted_at IS NULL`,
    [req.params.slug]
  );

  if (!prop) return res.status(404).json({ error: 'Property not found.' });

  // Non-admins/non-owners cannot see unapproved properties
  const isOwner = req.user?.provider?.id === prop.provider_id;
  const isAdmin = req.user?.roles?.includes('admin');
  if ((prop.verification_status !== 'approved' || !prop.is_active) && !isOwner && !isAdmin) {
    return res.status(404).json({ error: 'Property is not currently listed.' });
  }

  // Record authentic view
  runSql(
    `INSERT INTO listing_views (item_type, item_id, user_id, session_key) VALUES ('property', ?, ?, ?)`,
    [prop.id, req.user?.id || null, req.cookies?.settlo_vid || null]
  );

  const images = queryAll('SELECT * FROM property_images WHERE property_id = ? ORDER BY is_primary DESC, sort_order ASC', [prop.id]);
  const videos = queryAll('SELECT * FROM property_videos WHERE property_id = ?', [prop.id]);
  const amenities = queryAll('SELECT amenity_code, amenity_label FROM property_amenities WHERE property_id = ?', [prop.id]);
  const rules = queryAll('SELECT rule_text, is_strict FROM property_rules WHERE property_id = ?', [prop.id]);
  const roomTypes = queryAll(
    `SELECT rt.*, COALESCE(ra.available_beds, 0) as available_beds, COALESCE(ra.total_beds, 0) as total_beds
     FROM room_types rt LEFT JOIN room_availability ra ON ra.room_type_id = rt.id
     WHERE rt.property_id = ? ORDER BY rt.monthly_rent_paise ASC`,
    [prop.id]
  );
  const rooms = queryAll('SELECT * FROM rooms WHERE property_id = ? AND is_active = 1', [prop.id]);
  const beds = queryAll(
    `SELECT b.id, b.room_id, b.bed_code, b.status, r.room_number, r.room_type_id
     FROM beds b JOIN rooms r ON r.id = b.room_id
     WHERE b.property_id = ? AND r.is_active = 1 ORDER BY r.room_number ASC, b.bed_code ASC`,
    [prop.id]
  );
  const reviews = queryAll(
    `SELECT r.*, u.full_name as reviewer_name, pr_resp.response_text, pr_resp.created_at as response_at
     FROM reviews r
     JOIN users u ON u.id = r.user_id
     LEFT JOIN provider_responses pr_resp ON pr_resp.review_id = r.id
     WHERE r.target_type = 'property' AND r.target_id = ? AND r.status = 'published'
     ORDER BY r.is_verified_stay DESC, r.created_at DESC`,
    [prop.id]
  );
  const ratingBreakdown = queryOne(
    `SELECT COUNT(*) as total_reviews,
            ROUND(AVG(rating_overall), 2) as overall,
            ROUND(AVG(rating_cleanliness), 2) as cleanliness,
            ROUND(AVG(rating_water), 2) as water,
            ROUND(AVG(rating_wifi), 2) as wifi,
            ROUND(AVG(rating_food), 2) as food,
            ROUND(AVG(rating_management), 2) as management,
            ROUND(AVG(rating_deposit_return), 2) as deposit_return
     FROM reviews WHERE target_type = 'property' AND target_id = ? AND status = 'published'`,
    [prop.id]
  );

  const nearby = getNearbyFacilities(prop.latitude, prop.longitude, prop.city_id);

  return res.json({
    property: prop,
    images,
    videos,
    amenities,
    rules,
    roomTypes,
    rooms,
    beds,
    reviews,
    ratingBreakdown,
    nearby,
  });
});

router.post('/:id/visits', requireAuth, (req, res) => {
  const propertyId = toPosInt(req.params.id, null);
  const scheduledAt = cleanStr(req.body.scheduledAt, 64);
  const visitorNotes = cleanStr(req.body.notes, 400);

  if (!propertyId || !scheduledAt || Number.isNaN(Date.parse(scheduledAt))) {
    return res.status(400).json({ error: 'Valid property and scheduled date/time are required.' });
  }
  if (new Date(scheduledAt).getTime() <= Date.now()) {
    return res.status(400).json({ error: 'Visit time must be in the future.' });
  }

  const prop = queryOne(
    `SELECT p.*, pr.user_id as provider_user_id FROM properties p JOIN providers pr ON pr.id = p.provider_id
     WHERE p.id = ? AND p.verification_status = 'approved' AND p.is_active = 1 AND p.deleted_at IS NULL`,
    [propertyId]
  );
  if (!prop) return res.status(404).json({ error: 'Approved property not found.' });

  const result = runSql(
    `INSERT INTO property_visits (property_id, user_id, scheduled_at, status, visitor_notes)
     VALUES (?, ?, ?, 'requested', ?)`,
    [propertyId, req.user.id, new Date(scheduledAt).toISOString(), visitorNotes || null]
  );
  const visit = queryOne('SELECT * FROM property_visits WHERE id = ?', [Number(result.lastInsertRowid)]);

  emitToRooms([`provider:${prop.provider_id}`, `user:${req.user.id}`], 'visit:scheduled', { visit, propertyName: prop.name });
  createNotification({
    userId: prop.provider_user_id,
    type: 'visit_requested',
    title: `New visit request for ${prop.name}`,
    body: `${req.user.fullName} requested a property visit on ${visit.scheduled_at}.`,
    link: '/provider',
    sendEmailToo: true,
  });

  return res.status(201).json({ visit });
});

/**
 * Atomic transactional bed reservation / booking creation.
 * Uses BEGIN IMMEDIATE to guarantee only one user can lock/book a bed under concurrent requests.
 */
router.post('/:id/book', requireAuth, requirePasswordChanged, (req, res, next) => {
  try {
    const propertyId = toPosInt(req.params.id, null);
    const roomTypeId = toPosInt(req.body.roomTypeId, null);
    const requestedBedId = toPosInt(req.body.bedId, null);
    const moveInDate = cleanStr(req.body.moveInDate, 20);
    const monthsPlanned = Math.min(24, Math.max(1, Number.parseInt(req.body.monthsPlanned || '1', 10) || 1));
    const isTrialStay = Boolean(req.body.isTrialStay);

    if (!propertyId || !moveInDate || Number.isNaN(Date.parse(moveInDate))) {
      return res.status(400).json({ error: 'Valid property and move-in date are required.' });
    }

    const holdSetting = queryOne("SELECT setting_value FROM website_settings WHERE setting_key = 'bed_hold_minutes'");
    const holdMinutes = Number(holdSetting?.setting_value || 15);
    const holdExpiresAt = new Date(Date.now() + holdMinutes * 60 * 1000).toISOString();
    const bookingCode = `BK-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    const outcome = withTransaction((db) => {
      const prop = db.prepare(
        `SELECT p.*, pr.user_id as provider_user_id FROM properties p JOIN providers pr ON pr.id = p.provider_id
         WHERE p.id = ? AND p.verification_status = 'approved' AND p.is_active = 1 AND p.deleted_at IS NULL`
      ).get(propertyId);
      if (!prop) {
        throw Object.assign(new Error('Property is unavailable for booking.'), { status: 404 });
      }

      // First release any expired holds inside this same atomic transaction
      db.prepare(
        `UPDATE beds SET status = 'available', held_by_user_id = NULL, hold_expires_at = NULL, current_booking_id = NULL
         WHERE property_id = ? AND status = 'held' AND hold_expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`
      ).run(propertyId);

      let bedRow = null;
      if (requestedBedId) {
        bedRow = db.prepare(
          `SELECT b.*, r.room_type_id FROM beds b JOIN rooms r ON r.id = b.room_id
           WHERE b.id = ? AND b.property_id = ? AND r.is_active = 1`
        ).get(requestedBedId, propertyId);
        if (!bedRow || bedRow.status !== 'available') {
          throw Object.assign(new Error('Selected bed is already reserved or occupied.'), { status: 409 });
        }
      } else {
        const sql = roomTypeId
          ? `SELECT b.*, r.room_type_id FROM beds b JOIN rooms r ON r.id = b.room_id
             WHERE b.property_id = ? AND r.room_type_id = ? AND r.is_active = 1 AND b.status = 'available' LIMIT 1`
          : `SELECT b.*, r.room_type_id FROM beds b JOIN rooms r ON r.id = b.room_id
             WHERE b.property_id = ? AND r.is_active = 1 AND b.status = 'available' LIMIT 1`;
        bedRow = roomTypeId ? db.prepare(sql).get(propertyId, roomTypeId) : db.prepare(sql).get(propertyId);
        if (!bedRow) {
          throw Object.assign(new Error('No available beds remaining for the selected room type.'), { status: 409 });
        }
      }

      const rt = db.prepare('SELECT * FROM room_types WHERE id = ?').get(bedRow.room_type_id);
      const monthlyRentPaise = rt ? rt.monthly_rent_paise : prop.monthly_rent_paise;
      const securityDepositPaise = isTrialStay ? 0 : (rt ? rt.security_deposit_paise : prop.security_deposit_paise);
      const maintenancePaise = isTrialStay ? 0 : prop.maintenance_paise;
      const firstStayChargePaise = isTrialStay ? Math.max(10000, Math.round(monthlyRentPaise / 10)) : monthlyRentPaise;
      const totalInitialPaise = firstStayChargePaise + securityDepositPaise + maintenancePaise;

      const bkRes = db.prepare(
        `INSERT INTO property_bookings (
          booking_code, property_id, room_type_id, bed_id, user_id, move_in_date, months_planned, is_trial_stay,
          monthly_rent_paise, security_deposit_paise, maintenance_paise, total_initial_paise, status, hold_expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_payment', ?)`
      ).run(
        bookingCode,
        propertyId,
        bedRow.room_type_id,
        bedRow.id,
        req.user.id,
        moveInDate,
        monthsPlanned,
        isTrialStay ? 1 : 0,
        monthlyRentPaise,
        securityDepositPaise,
        maintenancePaise,
        totalInitialPaise,
        holdExpiresAt
      );
      const bookingId = Number(bkRes.lastInsertRowid);

      // Conditionally lock bed ONLY IF still available
      const lockRes = db.prepare(
        `UPDATE beds SET status = 'held', held_by_user_id = ?, hold_expires_at = ?, current_booking_id = ?,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ? AND status = 'available'`
      ).run(req.user.id, holdExpiresAt, bookingId, bedRow.id);

      if (lockRes.changes !== 1) {
        throw Object.assign(new Error('Bed was just reserved by another student.'), { status: 409 });
      }

      // Sync room_availability & property cache
      const availRt = db.prepare(
        `SELECT COUNT(*) as c FROM beds b JOIN rooms r ON r.id = b.room_id
         WHERE r.room_type_id = ? AND r.is_active = 1 AND b.status = 'available'`
      ).get(bedRow.room_type_id).c;
      db.prepare('UPDATE room_availability SET available_beds = ?, updated_at = strftime(\'%Y-%m-%dT%H:%M:%fZ\', \'now\') WHERE room_type_id = ?')
        .run(availRt, bedRow.room_type_id);

      const availProp = db.prepare(
        `SELECT COUNT(*) as c FROM beds b JOIN rooms r ON r.id = b.room_id
         WHERE b.property_id = ? AND r.is_active = 1 AND b.status = 'available'`
      ).get(propertyId).c;
      db.prepare('UPDATE properties SET available_beds_cached = ?, last_availability_at = strftime(\'%Y-%m-%dT%H:%M:%fZ\', \'now\') WHERE id = ?')
        .run(availProp, propertyId);

      return {
        booking: db.prepare('SELECT * FROM property_bookings WHERE id = ?').get(bookingId),
        property: prop,
        availableBedsCached: availProp,
      };
    });

    emitToRooms(['public', `property:${propertyId}`], 'bed:availability_changed', {
      propertyId,
      bedId: outcome.booking.bed_id,
      availableBeds: outcome.availableBedsCached,
    });
    emitToRooms([`provider:${outcome.property.provider_id}`, `user:${req.user.id}`], 'booking:created', {
      booking: outcome.booking,
    });

    return res.status(201).json({
      booking: outcome.booking,
      holdExpiresAt,
      message: `Bed held for ${holdMinutes} minutes. Complete checkout to confirm your stay.`,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/bookings/:bookingId/cancel', requireAuth, (req, res, next) => {
  try {
    const bookingId = toPosInt(req.params.bookingId, null);
    const reason = cleanStr(req.body.reason, 300) || 'Cancelled by customer';

    const outcome = withTransaction((db) => {
      const booking = db.prepare(
        `SELECT pb.*, p.provider_id, p.name as property_name FROM property_bookings pb
         JOIN properties p ON p.id = pb.property_id
         WHERE pb.id = ? AND pb.user_id = ?`
      ).get(bookingId, req.user.id);
      if (!booking) throw Object.assign(new Error('Booking not found.'), { status: 404 });
      if (['cancelled', 'completed', 'expired'].includes(booking.status)) {
        throw Object.assign(new Error(`Booking is already ${booking.status}.`), { status: 400 });
      }

      db.prepare(
        `UPDATE property_bookings SET status = 'cancelled', cancellation_reason = ?, cancelled_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`
      ).run(reason, bookingId);

      db.prepare(
        `UPDATE beds SET status = 'available', held_by_user_id = NULL, hold_expires_at = NULL, current_booking_id = NULL,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`
      ).run(booking.bed_id);

      const availProp = db.prepare(
        `SELECT COUNT(*) as c FROM beds b JOIN rooms r ON r.id = b.room_id
         WHERE b.property_id = ? AND r.is_active = 1 AND b.status = 'available'`
      ).get(booking.property_id).c;
      db.prepare('UPDATE properties SET available_beds_cached = ?, last_availability_at = strftime(\'%Y-%m-%dT%H:%M:%fZ\', \'now\') WHERE id = ?')
        .run(availProp, booking.property_id);

      return { booking, availableBedsCached: availProp };
    });

    emitToRooms(['public', `property:${outcome.booking.property_id}`], 'bed:availability_changed', {
      propertyId: outcome.booking.property_id,
      availableBeds: outcome.availableBedsCached,
    });
    emitToRooms([`user:${req.user.id}`, `provider:${outcome.booking.provider_id}`], 'booking:cancelled', {
      bookingId,
      reason,
    });

    return res.json({ cancelled: true });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/reviews', requireAuth, (req, res) => {
  const propertyId = toPosInt(req.params.id, null);
  const title = cleanStr(req.body.title, 120);
  const comment = cleanStr(req.body.comment, 1200);
  const ratingOverall = Number(req.body.ratingOverall);

  if (!propertyId || !title || !comment || Number.isNaN(ratingOverall) || ratingOverall < 1 || ratingOverall > 5) {
    return res.status(400).json({ error: 'Valid rating (1-5), title, and comment are required.' });
  }

  // Only users with a confirmed or completed booking receive is_verified_stay = 1
  const verifiedBooking = queryOne(
    `SELECT id FROM property_bookings WHERE property_id = ? AND user_id = ? AND status IN ('confirmed', 'completed') LIMIT 1`,
    [propertyId, req.user.id]
  );

  const clampOpt = (v) => (v !== undefined && v !== null && !Number.isNaN(Number(v)) ? Math.min(5, Math.max(1, Number(v))) : null);

  const resIns = runSql(
    `INSERT INTO reviews (
      user_id, target_type, target_id, booking_or_order_id, rating_overall,
      rating_cleanliness, rating_water, rating_wifi, rating_food, rating_management, rating_deposit_return,
      title, comment, is_verified_stay
    ) VALUES (?, 'property', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      req.user.id,
      propertyId,
      verifiedBooking ? verifiedBooking.id : null,
      ratingOverall,
      clampOpt(req.body.ratingCleanliness),
      clampOpt(req.body.ratingWater),
      clampOpt(req.body.ratingWifi),
      clampOpt(req.body.ratingFood),
      clampOpt(req.body.ratingManagement),
      clampOpt(req.body.ratingDepositReturn),
      title,
      comment,
      verifiedBooking ? 1 : 0,
    ]
  );

  return res.status(201).json({ review: queryOne('SELECT * FROM reviews WHERE id = ?', [Number(resIns.lastInsertRowid)]) });
});

router.post('/reviews/:reviewId/report', requireAuth, (req, res) => {
  const reviewId = toPosInt(req.params.reviewId, null);
  const reason = cleanStr(req.body.reason, 400);
  if (!reviewId || !reason) return res.status(400).json({ error: 'Reason is required.' });
  runSql('INSERT INTO review_reports (review_id, reporter_id, reason) VALUES (?, ?, ?)', [reviewId, req.user.id, reason]);
  return res.status(201).json({ reported: true });
});

module.exports = router;
