const express = require('express');
const fs = require('fs');
const { requireAuth, requireApprovedProvider, requireRole } = require('../middleware/auth');
const { imageUpload, documentUpload, validateUploadedFiles } = require('../middleware/upload');
const { storePublicImage, storePrivateDocument, getSignedPrivateDocumentUrl, resolveLocalPrivatePath } = require('../services/storageService');
const { queryAll, queryOne, withTransaction, runSql } = require('../db/connection');
const { cleanStr, isValidEmail, isValidPhone, slugify, toPosInt, toNonNegInt } = require('../middleware/validate');
const { emitEvent, emitToRooms } = require('../services/socketService');
const { createNotification, notifyAdmins } = require('../services/notificationService');

const router = express.Router();

// ---------- PROVIDER REGISTRATION & VERIFICATION DOCS ----------
router.get('/me', requireAuth, (req, res) => {
  const provider = queryOne('SELECT * FROM providers WHERE user_id = ? AND deleted_at IS NULL', [req.user.id]);
  if (!provider) return res.json({ provider: null, documents: [], business: null });

  const documents = queryAll('SELECT * FROM provider_documents WHERE provider_id = ? ORDER BY created_at DESC', [provider.id]);
  const business = queryOne('SELECT * FROM provider_businesses WHERE provider_id = ?', [provider.id]);
  return res.json({ provider, documents, business });
});

router.post('/apply', requireAuth, (req, res, next) => {
  try {
    const category = ['pg_owner', 'hostel_owner', 'property_owner', 'mess_owner', 'tiffin_provider'].includes(req.body.category)
      ? req.body.category
      : null;
    const businessName = cleanStr(req.body.businessName, 140);
    const ownerName = cleanStr(req.body.ownerName, 120) || req.user.fullName;
    const phone = cleanStr(req.body.phone, 20);
    const email = cleanStr(req.body.email, 190).toLowerCase() || req.user.email;
    const cityId = toPosInt(req.body.cityId, null);
    const legalName = cleanStr(req.body.legalName, 150) || businessName;
    const businessAddress = cleanStr(req.body.businessAddress, 300);

    if (!category || businessName.length < 2 || !isValidPhone(phone) || !isValidEmail(email) || !cityId || !businessAddress) {
      return res.status(400).json({ error: 'Category, business name, valid phone, email, city, and business address are required.' });
    }

    const existing = queryOne('SELECT id, verification_status FROM providers WHERE user_id = ? AND deleted_at IS NULL', [req.user.id]);
    if (existing) {
      return res.status(409).json({ error: `Provider application already exists (status: ${existing.verification_status}).` });
    }

    const providerId = withTransaction((db) => {
      const pRes = db.prepare(
        `INSERT INTO providers (user_id, category, business_name, owner_name, phone, email, gst_or_pan_last4, city_id, verification_status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')`
      ).run(req.user.id, category, businessName, ownerName, phone, email, cleanStr(req.body.gstOrPanLast4, 16) || null, cityId);
      const id = Number(pRes.lastInsertRowid);

      db.prepare(
        `INSERT INTO provider_businesses (provider_id, legal_name, business_address, upi_id) VALUES (?, ?, ?, ?)`
      ).run(id, legalName, businessAddress, cleanStr(req.body.upiId, 100) || null);

      db.prepare(
        `INSERT INTO provider_verifications (provider_id, status, notes) VALUES (?, 'pending', 'Application submitted by user')`
      ).run(id);

      const providerRole = db.prepare('SELECT id FROM roles WHERE name = ?').get('provider');
      db.prepare('INSERT OR IGNORE INTO user_roles (user_id, role_id) VALUES (?, ?)').run(req.user.id, providerRole.id);
      return id;
    });

    const provider = queryOne('SELECT * FROM providers WHERE id = ?', [providerId]);
    emitEvent('admin', 'provider:registered', { provider });
    notifyAdmins('provider_registered', `New provider application: ${businessName}`, `${ownerName} (${category}) applied for verification.`, '/admin');

    return res.status(201).json({ provider });
  } catch (err) {
    next(err);
  }
});

router.post('/documents', requireAuth, documentUpload.single('document'), async (req, res, next) => {
  try {
    const provider = queryOne('SELECT * FROM providers WHERE user_id = ? AND deleted_at IS NULL', [req.user.id]);
    if (!provider) return res.status(404).json({ error: 'Submit your provider application first.' });
    if (!req.file) return res.status(400).json({ error: 'Document file is required.' });

    validateUploadedFiles(req.file);
    const docType = ['identity_proof', 'ownership_or_lease', 'fssai_license', 'trade_license', 'other'].includes(req.body.docType)
      ? req.body.docType
      : 'other';

    const stored = await storePrivateDocument(req.file, provider.id);

    const docRes = runSql(
      `INSERT INTO provider_documents (provider_id, doc_type, original_filename, storage_mode, storage_path_or_public_id, mime_type, size_bytes, verification_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')`,
      [provider.id, docType, cleanStr(req.file.originalname, 180), stored.storageMode, stored.storagePathOrPublicId, req.file.mimetype, req.file.size]
    );

    if (provider.verification_status === 'pending') {
      runSql(`UPDATE providers SET verification_status = 'under_review', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`, [provider.id]);
    }

    const doc = queryOne('SELECT * FROM provider_documents WHERE id = ?', [Number(docRes.lastInsertRowid)]);
    emitEvent('admin', 'verification:requested', { providerId: provider.id, docId: doc.id });
    notifyAdmins('verification_requested', `Document uploaded by ${provider.business_name}`, `Uploaded ${docType} for verification.`, '/admin');

    return res.status(201).json({ document: doc });
  } catch (err) {
    next(err);
  }
});

// Strict authorized download for private KYC documents (owner or admin ONLY)
router.get('/documents/:docId/download', requireAuth, (req, res) => {
  const doc = queryOne('SELECT * FROM provider_documents WHERE id = ?', [req.params.docId]);
  if (!doc) return res.status(404).json({ error: 'Document not found.' });

  const isAdmin = req.user.roles.includes('admin');
  const isOwner = req.user.provider && req.user.provider.id === doc.provider_id;
  if (!isAdmin && !isOwner) {
    return res.status(403).json({ error: 'Private verification documents require authorization.' });
  }

  if (doc.storage_mode === 'cloudinary_authenticated') {
    const signedUrl = getSignedPrivateDocumentUrl(doc.storage_path_or_public_id);
    if (!signedUrl) return res.status(503).json({ error: 'Cloudinary credentials missing for signed URL.' });
    return res.redirect(signedUrl);
  }

  const filePath = resolveLocalPrivatePath(doc.storage_path_or_public_id);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Document file missing on storage.' });
  res.setHeader('Content-Type', doc.mime_type);
  res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(doc.original_filename)}"`);
  return fs.createReadStream(filePath).pipe(res);
});

// ---------- APPROVED PROVIDER DASHBOARD & OPERATIONS ----------
router.get('/dashboard', requireAuth, requireRole('provider', 'admin'), (req, res) => {
  const provider = req.user.provider;
  if (!provider) return res.status(404).json({ error: 'Provider profile not found.' });

  const properties = queryAll(
    `SELECT p.*, ci.name as city_name,
            (SELECT url FROM property_images pi WHERE pi.property_id = p.id ORDER BY pi.is_primary DESC LIMIT 1) as primary_image
     FROM properties p JOIN cities ci ON ci.id = p.city_id
     WHERE p.provider_id = ? AND p.deleted_at IS NULL ORDER BY p.created_at DESC`,
    [provider.id]
  ).map((p) => ({
    ...p,
    roomTypes: queryAll('SELECT * FROM room_types WHERE property_id = ?', [p.id]),
    rooms: queryAll('SELECT * FROM rooms WHERE property_id = ? AND is_active = 1', [p.id]),
    beds: queryAll('SELECT * FROM beds WHERE property_id = ?', [p.id]),
  }));

  const messes = queryAll(
    `SELECT m.*, ci.name as city_name FROM mess_providers m JOIN cities ci ON ci.id = m.city_id
     WHERE m.provider_id = ? AND m.deleted_at IS NULL ORDER BY m.created_at DESC`,
    [provider.id]
  ).map((m) => ({
    ...m,
    foodItems: queryAll('SELECT * FROM food_items WHERE mess_provider_id = ? AND is_active = 1', [m.id]),
    dailyMenus: queryAll('SELECT * FROM daily_menus WHERE mess_provider_id = ? ORDER BY serving_date DESC LIMIT 21', [m.id]),
    weeklyMenus: queryAll('SELECT * FROM weekly_menus WHERE mess_provider_id = ? ORDER BY day_of_week ASC', [m.id]),
    mealPlans: queryAll('SELECT * FROM meal_plans WHERE mess_provider_id = ?', [m.id]),
  }));

  const bookings = queryAll(
    `SELECT pb.*, p.name as property_name, u.full_name as customer_name, b.bed_code, r.room_number
     FROM property_bookings pb
     JOIN properties p ON p.id = pb.property_id
     JOIN users u ON u.id = pb.user_id
     JOIN beds b ON b.id = pb.bed_id
     JOIN rooms r ON r.id = b.room_id
     WHERE p.provider_id = ? ORDER BY pb.created_at DESC LIMIT 50`,
    [provider.id]
  );

  const visits = queryAll(
    `SELECT pv.*, p.name as property_name, u.full_name as visitor_name, u.phone as visitor_phone
     FROM property_visits pv
     JOIN properties p ON p.id = pv.property_id
     JOIN users u ON u.id = pv.user_id
     WHERE p.provider_id = ? ORDER BY pv.scheduled_at DESC LIMIT 50`,
    [provider.id]
  );

  const foodOrders = queryAll(
    `SELECT fo.*, m.name as mess_name, u.full_name as customer_name
     FROM food_orders fo
     JOIN mess_providers m ON m.id = fo.mess_provider_id
     JOIN users u ON u.id = fo.user_id
     WHERE m.provider_id = ? ORDER BY fo.created_at DESC LIMIT 50`,
    [provider.id]
  );

  const subscriptions = queryAll(
    `SELECT ms.*, mp.name as plan_name, m.name as mess_name, u.full_name as subscriber_name
     FROM meal_subscriptions ms
     JOIN meal_plans mp ON mp.id = ms.meal_plan_id
     JOIN mess_providers m ON m.id = ms.mess_provider_id
     JOIN users u ON u.id = ms.user_id
     WHERE m.provider_id = ? ORDER BY ms.created_at DESC LIMIT 50`,
    [provider.id]
  );

  const settlements = queryAll('SELECT * FROM settlements WHERE provider_id = ? ORDER BY created_at DESC LIMIT 50', [provider.id]);
  const earningsSummary = queryOne(
    `SELECT COALESCE(SUM(gross_paise), 0) as gross_paise,
            COALESCE(SUM(platform_fee_paise), 0) as fee_paise,
            COALESCE(SUM(net_paise), 0) as net_paise
     FROM settlements WHERE provider_id = ?`,
    [provider.id]
  );

  return res.json({
    provider,
    properties,
    messes,
    bookings,
    visits,
    foodOrders,
    subscriptions,
    settlements,
    earningsSummary,
  });
});

// ---------- PROPERTY MANAGEMENT ----------
router.post('/properties', requireAuth, requireApprovedProvider, (req, res, next) => {
  try {
    const providerId = req.user.provider.id;
    const name = cleanStr(req.body.name, 150);
    const category = ['pg', 'hostel', 'flat', 'studio', 'coliving'].includes(req.body.category) ? req.body.category : 'pg';
    const allowedOccupancy = ['boys', 'girls', 'coed', 'family'].includes(req.body.allowedOccupancy) ? req.body.allowedOccupancy : 'coed';
    const description = cleanStr(req.body.description, 2500);
    const addressLine = cleanStr(req.body.addressLine, 300);
    const cityId = toPosInt(req.body.cityId, null);
    const localityId = toPosInt(req.body.localityId, null);
    const pincode = cleanStr(req.body.pincode, 12);
    const latitude = Number(req.body.latitude);
    const longitude = Number(req.body.longitude);
    const monthlyRentPaise = toPosInt(req.body.monthlyRentPaise, null);
    const securityDepositPaise = toNonNegInt(req.body.securityDepositPaise, 0);
    const maintenancePaise = toNonNegInt(req.body.maintenancePaise, 0);
    const electricityChargeType = ['included', 'metered', 'fixed', 'unknown'].includes(req.body.electricityChargeType)
      ? req.body.electricityChargeType
      : 'metered';
    const cancellationPolicy = cleanStr(req.body.cancellationPolicy, 600) || '100% refundable if cancelled 7 days before move-in.';

    if (!name || !description || !addressLine || !cityId || !pincode || Number.isNaN(latitude) || Number.isNaN(longitude) || !monthlyRentPaise) {
      return res.status(400).json({ error: 'All property location, pricing, and description fields are required.' });
    }

    const slug = slugify(name);
    const propertyId = withTransaction((db) => {
      const pRes = db.prepare(
        `INSERT INTO properties (
          provider_id, name, slug, category, allowed_occupancy, description, address_line, city_id, locality_id, pincode,
          latitude, longitude, monthly_rent_paise, security_deposit_paise, maintenance_paise, electricity_charge_type,
          electricity_rate_paise, water_charge_paise, food_included, curfew_time, cancellation_policy, verification_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`
      ).run(
        providerId,
        name,
        slug,
        category,
        allowedOccupancy,
        description,
        addressLine,
        cityId,
        localityId,
        pincode,
        latitude,
        longitude,
        monthlyRentPaise,
        securityDepositPaise,
        maintenancePaise,
        electricityChargeType,
        toNonNegInt(req.body.electricityRatePaise, null),
        toNonNegInt(req.body.waterChargePaise, null),
        req.body.foodIncluded ? 1 : 0,
        cleanStr(req.body.curfewTime, 80) || null,
        cancellationPolicy
      );
      const id = Number(pRes.lastInsertRowid);

      const amenities = Array.isArray(req.body.amenities) ? req.body.amenities : [];
      const amIns = db.prepare('INSERT OR IGNORE INTO property_amenities (property_id, amenity_code, amenity_label) VALUES (?, ?, ?)');
      for (const a of amenities) {
        if (a && a.code && a.label) amIns.run(id, cleanStr(a.code, 40), cleanStr(a.label, 80));
      }

      const rules = Array.isArray(req.body.rules) ? req.body.rules : [];
      const ruleIns = db.prepare('INSERT INTO property_rules (property_id, rule_text, is_strict) VALUES (?, ?, ?)');
      for (const r of rules) {
        if (typeof r === 'string' && r.trim()) ruleIns.run(id, cleanStr(r, 200), 0);
        else if (r && r.text) ruleIns.run(id, cleanStr(r.text, 200), r.isStrict ? 1 : 0);
      }

      return id;
    });

    const prop = queryOne('SELECT * FROM properties WHERE id = ?', [propertyId]);
    emitEvent('admin', 'listing:pending', { type: 'property', property: prop });
    notifyAdmins('listing_pending', `New property awaiting approval: ${name}`, 'Review property details and rooms.', '/admin');

    return res.status(201).json({ property: prop });
  } catch (err) {
    next(err);
  }
});

router.patch('/properties/:id', requireAuth, requireApprovedProvider, (req, res, next) => {
  try {
    const propertyId = toPosInt(req.params.id, null);
    const prop = queryOne('SELECT * FROM properties WHERE id = ? AND provider_id = ? AND deleted_at IS NULL', [propertyId, req.user.provider.id]);
    if (!prop) return res.status(404).json({ error: 'Property not found.' });

    const newRent = toPosInt(req.body.monthlyRentPaise, prop.monthly_rent_paise);
    const newDeposit = toNonNegInt(req.body.securityDepositPaise, prop.security_deposit_paise);
    const newMaint = toNonNegInt(req.body.maintenancePaise, prop.maintenance_paise);
    const rentChanged = newRent !== prop.monthly_rent_paise || newDeposit !== prop.security_deposit_paise;

    withTransaction((db) => {
      db.prepare(
        `UPDATE properties SET
          name = COALESCE(?, name),
          description = COALESCE(?, description),
          monthly_rent_paise = ?,
          security_deposit_paise = ?,
          maintenance_paise = ?,
          curfew_time = COALESCE(?, curfew_time),
          is_active = COALESCE(?, is_active),
          updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?`
      ).run(
        req.body.name ? cleanStr(req.body.name, 150) : null,
        req.body.description ? cleanStr(req.body.description, 2500) : null,
        newRent,
        newDeposit,
        newMaint,
        req.body.curfewTime !== undefined ? cleanStr(req.body.curfewTime, 80) : null,
        req.body.isActive !== undefined ? (req.body.isActive ? 1 : 0) : null,
        propertyId
      );

      if (rentChanged) {
        db.prepare(
          `INSERT INTO rental_prices (property_id, monthly_rent_paise, security_deposit_paise, maintenance_paise, changed_by)
           VALUES (?, ?, ?, ?, ?)`
        ).run(propertyId, newRent, newDeposit, newMaint, req.user.id);
      }
    });

    const updated = queryOne('SELECT * FROM properties WHERE id = ?', [propertyId]);
    if (updated.verification_status === 'approved') {
      emitToRooms(['public', `property:${propertyId}`], 'property:updated', { property: updated });
      if (rentChanged) {
        emitToRooms(['public', `property:${propertyId}`], 'property:price_changed', {
          propertyId,
          monthlyRentPaise: updated.monthly_rent_paise,
          securityDepositPaise: updated.security_deposit_paise,
          maintenancePaise: updated.maintenance_paise,
        });
      }
    }

    return res.json({ property: updated });
  } catch (err) {
    next(err);
  }
});

router.post('/properties/:id/images', requireAuth, requireApprovedProvider, imageUpload.array('images', 8), async (req, res, next) => {
  try {
    const propertyId = toPosInt(req.params.id, null);
    const prop = queryOne('SELECT * FROM properties WHERE id = ? AND provider_id = ? AND deleted_at IS NULL', [propertyId, req.user.provider.id]);
    if (!prop) return res.status(404).json({ error: 'Property not found.' });
    if (!req.files || req.files.length === 0) return res.status(400).json({ error: 'At least one image is required.' });

    validateUploadedFiles(req.files);
    const hasPrimary = Boolean(queryOne('SELECT id FROM property_images WHERE property_id = ? AND is_primary = 1', [propertyId]));
    const uploaded = [];

    for (let i = 0; i < req.files.length; i += 1) {
      const f = req.files[i];
      const stored = await storePublicImage(f, `properties/${propertyId}`);
      const isPrimary = !hasPrimary && i === 0 ? 1 : 0;
      const ins = runSql(
        `INSERT INTO property_images (property_id, url, public_id, alt_text, is_primary, sort_order) VALUES (?, ?, ?, ?, ?, ?)`,
        [propertyId, stored.url, stored.publicId, cleanStr(req.body.altText, 140) || `${prop.name} photo`, isPrimary, i]
      );
      uploaded.push(queryOne('SELECT * FROM property_images WHERE id = ?', [Number(ins.lastInsertRowid)]));
    }

    if (prop.verification_status === 'approved') {
      emitToRooms(['public', `property:${propertyId}`], 'property:updated', { propertyId, imagesAdded: uploaded.length });
    }
    return res.status(201).json({ images: uploaded });
  } catch (err) {
    next(err);
  }
});

router.post('/properties/:id/rooms', requireAuth, requireApprovedProvider, (req, res, next) => {
  try {
    const propertyId = toPosInt(req.params.id, null);
    const prop = queryOne('SELECT * FROM properties WHERE id = ? AND provider_id = ? AND deleted_at IS NULL', [propertyId, req.user.provider.id]);
    if (!prop) return res.status(404).json({ error: 'Property not found.' });

    const roomTypeName = cleanStr(req.body.roomTypeName, 80) || 'Standard Sharing';
    const sharingCapacity = Math.min(8, Math.max(1, Number.parseInt(req.body.sharingCapacity || '2', 10) || 2));
    const monthlyRentPaise = toPosInt(req.body.monthlyRentPaise, prop.monthly_rent_paise);
    const securityDepositPaise = toNonNegInt(req.body.securityDepositPaise, prop.security_deposit_paise);
    const roomNumber = cleanStr(req.body.roomNumber, 30);
    const totalBeds = Math.min(8, Math.max(1, Number.parseInt(req.body.totalBeds || String(sharingCapacity), 10) || sharingCapacity));

    if (!roomNumber) return res.status(400).json({ error: 'Room number is required.' });

    const outcome = withTransaction((db) => {
      let rt = db.prepare(
        'SELECT * FROM room_types WHERE property_id = ? AND sharing_capacity = ? AND name = ?'
      ).get(propertyId, sharingCapacity, roomTypeName);
      if (!rt) {
        const rtRes = db.prepare(
          `INSERT INTO room_types (property_id, name, sharing_capacity, monthly_rent_paise, security_deposit_paise, ac_available, attached_bath)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(propertyId, roomTypeName, sharingCapacity, monthlyRentPaise, securityDepositPaise, req.body.acAvailable ? 1 : 0, req.body.attachedBath ? 1 : 0);
        rt = db.prepare('SELECT * FROM room_types WHERE id = ?').get(Number(rtRes.lastInsertRowid));
      }

      const rmRes = db.prepare(
        `INSERT INTO rooms (property_id, room_type_id, room_number, floor_label, total_beds) VALUES (?, ?, ?, ?, ?)`
      ).run(propertyId, rt.id, roomNumber, cleanStr(req.body.floorLabel, 40) || '1st Floor', totalBeds);
      const roomId = Number(rmRes.lastInsertRowid);

      const bedIns = db.prepare('INSERT INTO beds (room_id, property_id, bed_code, status) VALUES (?, ?, ?, \'available\')');
      for (let i = 1; i <= totalBeds; i += 1) {
        bedIns.run(roomId, propertyId, `${roomNumber}-B${i}`);
      }

      const rtCounts = db.prepare(
        `SELECT COUNT(*) as total_b, SUM(CASE WHEN b.status = 'available' THEN 1 ELSE 0 END) as avail_b
         FROM beds b JOIN rooms r ON r.id = b.room_id WHERE r.room_type_id = ? AND r.is_active = 1`
      ).get(rt.id);
      db.prepare(
        `INSERT INTO room_availability (property_id, room_type_id, available_beds, total_beds)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(property_id, room_type_id) DO UPDATE SET available_beds = excluded.available_beds, total_beds = excluded.total_beds, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`
      ).run(propertyId, rt.id, rtCounts.avail_b || 0, rtCounts.total_b || 0);

      const propCounts = db.prepare(
        `SELECT (SELECT COUNT(*) FROM rooms WHERE property_id = ? AND is_active = 1) as total_rooms,
                (SELECT COUNT(*) FROM beds b JOIN rooms r ON r.id = b.room_id WHERE b.property_id = ? AND r.is_active = 1 AND b.status = 'available') as avail_beds`
      ).get(propertyId, propertyId);

      db.prepare(
        `UPDATE properties SET total_rooms_cached = ?, available_beds_cached = ?, last_availability_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`
      ).run(propCounts.total_rooms, propCounts.avail_beds, propertyId);

      return { roomType: rt, roomId, availableBeds: propCounts.avail_beds };
    });

    if (prop.verification_status === 'approved') {
      emitToRooms(['public', `property:${propertyId}`], 'room:availability_changed', {
        propertyId,
        availableBeds: outcome.availableBeds,
      });
    }

    return res.status(201).json(outcome);
  } catch (err) {
    next(err);
  }
});

router.patch('/beds/:bedId', requireAuth, requireApprovedProvider, (req, res) => {
  const bedId = toPosInt(req.params.bedId, null);
  const status = ['available', 'occupied', 'maintenance'].includes(req.body.status) ? req.body.status : null;
  if (!bedId || !status) return res.status(400).json({ error: 'Valid bed ID and status required.' });

  const bed = queryOne(
    `SELECT b.*, p.provider_id, p.verification_status, r.room_type_id FROM beds b
     JOIN properties p ON p.id = b.property_id
     JOIN rooms r ON r.id = b.room_id
     WHERE b.id = ? AND p.provider_id = ?`,
    [bedId, req.user.provider.id]
  );
  if (!bed) return res.status(404).json({ error: 'Bed not found.' });

  const avail = withTransaction((db) => {
    db.prepare(`UPDATE beds SET status = ?, held_by_user_id = NULL, hold_expires_at = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`)
      .run(status, bedId);
    const rtAvail = db.prepare(
      `SELECT COUNT(*) as c FROM beds b JOIN rooms r ON r.id = b.room_id WHERE r.room_type_id = ? AND r.is_active = 1 AND b.status = 'available'`
    ).get(bed.room_type_id).c;
    db.prepare(`UPDATE room_availability SET available_beds = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE room_type_id = ?`)
      .run(rtAvail, bed.room_type_id);
    const propAvail = db.prepare(
      `SELECT COUNT(*) as c FROM beds b JOIN rooms r ON r.id = b.room_id WHERE b.property_id = ? AND r.is_active = 1 AND b.status = 'available'`
    ).get(bed.property_id).c;
    db.prepare(`UPDATE properties SET available_beds_cached = ?, last_availability_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`)
      .run(propAvail, bed.property_id);
    return propAvail;
  });

  if (bed.verification_status === 'approved') {
    emitToRooms(['public', `property:${bed.property_id}`], 'bed:availability_changed', {
      propertyId: bed.property_id,
      bedId,
      status,
      availableBeds: avail,
    });
  }
  return res.json({ updated: true, availableBeds: avail });
});

router.patch('/visits/:visitId', requireAuth, requireApprovedProvider, (req, res) => {
  const visit = queryOne(
    `SELECT pv.*, p.provider_id, p.name as property_name FROM property_visits pv
     JOIN properties p ON p.id = pv.property_id
     WHERE pv.id = ? AND p.provider_id = ?`,
    [req.params.visitId, req.user.provider.id]
  );
  if (!visit) return res.status(404).json({ error: 'Visit not found.' });

  const status = ['confirmed', 'completed', 'cancelled', 'rescheduled'].includes(req.body.status) ? req.body.status : null;
  if (!status) return res.status(400).json({ error: 'Valid visit status required.' });

  runSql(
    `UPDATE property_visits SET status = ?, provider_notes = COALESCE(?, provider_notes), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`,
    [status, req.body.notes ? cleanStr(req.body.notes, 300) : null, visit.id]
  );
  emitToRooms([`user:${visit.user_id}`, `provider:${visit.provider_id}`], 'visit:updated', { visitId: visit.id, status });
  createNotification({
    userId: visit.user_id,
    type: 'visit_updated',
    title: `Visit ${status}: ${visit.property_name}`,
    body: `The property owner marked your visit request as ${status}.`,
    link: '/account',
  });
  return res.json({ updated: true, status });
});

router.post('/offers', requireAuth, requireApprovedProvider, (req, res) => {
  const requestId = toPosInt(req.body.requestId, null);
  const propertyId = toPosInt(req.body.propertyId, null);
  const offeredRentPaise = toPosInt(req.body.offeredRentPaise, null);
  const depositPaise = toNonNegInt(req.body.depositPaise, 0);
  if (!requestId || !propertyId || !offeredRentPaise) {
    return res.status(400).json({ error: 'Request, property, and offered rent are required.' });
  }

  const reqRow = queryOne("SELECT * FROM accommodation_requests WHERE id = ? AND status = 'open'", [requestId]);
  const prop = queryOne("SELECT * FROM properties WHERE id = ? AND provider_id = ? AND verification_status = 'approved'", [propertyId, req.user.provider.id]);
  if (!reqRow || !prop) return res.status(404).json({ error: 'Open request or approved property not found.' });

  const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();
  const resIns = runSql(
    `INSERT INTO provider_offers (request_id, provider_id, property_id, offered_rent_paise, deposit_paise, conditions, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [requestId, req.user.provider.id, propertyId, offeredRentPaise, depositPaise, cleanStr(req.body.conditions, 400) || null, expiresAt]
  );

  const offer = queryOne('SELECT * FROM provider_offers WHERE id = ?', [Number(resIns.lastInsertRowid)]);
  emitEvent(`user:${reqRow.user_id}`, 'offer:received', { offer, propertyName: prop.name });
  createNotification({
    userId: reqRow.user_id,
    type: 'offer_received',
    title: `New stay offer from ${prop.name}`,
    body: `Offered at ₹${Math.round(offeredRentPaise / 100)}/mo with ₹${Math.round(depositPaise / 100)} deposit.`,
    link: '/requests',
    sendEmailToo: true,
  });

  return res.status(201).json({ offer });
});

// ---------- MESS & FOOD SERVICE MANAGEMENT ----------
router.post('/messes', requireAuth, requireApprovedProvider, (req, res) => {
  const name = cleanStr(req.body.name, 140);
  const description = cleanStr(req.body.description, 2000);
  const addressLine = cleanStr(req.body.addressLine, 260);
  const cityId = toPosInt(req.body.cityId, null);
  const latitude = Number(req.body.latitude);
  const longitude = Number(req.body.longitude);
  const dietaryType = ['pure_veg', 'veg_and_nonveg', 'jain_friendly'].includes(req.body.dietaryType) ? req.body.dietaryType : 'pure_veg';
  if (!name || !description || !addressLine || !cityId || Number.isNaN(latitude) || Number.isNaN(longitude)) {
    return res.status(400).json({ error: 'Complete mess kitchen details and coordinates are required.' });
  }

  const resIns = runSql(
    `INSERT INTO mess_providers (
      provider_id, name, slug, description, address_line, city_id, locality_id, latitude, longitude,
      dietary_type, delivery_available, pickup_available, delivery_radius_km, verification_status, cancellation_policy
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
    [
      req.user.provider.id,
      name,
      slugify(name),
      description,
      addressLine,
      cityId,
      toPosInt(req.body.localityId, null),
      latitude,
      longitude,
      dietaryType,
      req.body.deliveryAvailable === false ? 0 : 1,
      req.body.pickupAvailable === false ? 0 : 1,
      Number(req.body.deliveryRadiusKm || 5),
      cleanStr(req.body.cancellationPolicy, 400) || 'Pause or skip individual meals before kitchen cutoff.',
    ]
  );

  const mess = queryOne('SELECT * FROM mess_providers WHERE id = ?', [Number(resIns.lastInsertRowid)]);
  emitEvent('admin', 'listing:pending', { type: 'mess', mess });
  notifyAdmins('listing_pending', `New mess kitchen awaiting approval: ${name}`, 'Review FSSAI & kitchen details.', '/admin');
  return res.status(201).json({ mess });
});

router.post('/messes/:messId/image', requireAuth, requireApprovedProvider, imageUpload.single('image'), async (req, res, next) => {
  try {
    const mess = queryOne('SELECT * FROM mess_providers WHERE id = ? AND provider_id = ?', [req.params.messId, req.user.provider.id]);
    if (!mess) return res.status(404).json({ error: 'Mess not found.' });
    if (!req.file) return res.status(400).json({ error: 'Image is required.' });
    validateUploadedFiles(req.file);
    const stored = await storePublicImage(req.file, `mess/${mess.id}`);
    runSql(`UPDATE mess_providers SET cover_image_url = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`, [stored.url, mess.id]);
    return res.json({ coverImageUrl: stored.url });
  } catch (err) {
    next(err);
  }
});

router.post('/messes/:messId/daily-menu', requireAuth, requireApprovedProvider, (req, res) => {
  const messId = toPosInt(req.params.messId, null);
  const mess = queryOne('SELECT * FROM mess_providers WHERE id = ? AND provider_id = ?', [messId, req.user.provider.id]);
  if (!mess) return res.status(404).json({ error: 'Mess provider not found.' });

  const servingDate = cleanStr(req.body.servingDate, 20) || new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const mealSlot = ['breakfast', 'lunch', 'dinner', 'snacks'].includes(req.body.mealSlot) ? req.body.mealSlot : 'lunch';
  const title = cleanStr(req.body.title, 120);
  const itemsSummary = cleanStr(req.body.itemsSummary, 500);
  const pricePaise = toPosInt(req.body.pricePaise, null);
  const totalQty = toNonNegInt(req.body.totalQuantity, 0);
  const availableQty = toNonNegInt(req.body.availableQuantity, totalQty);
  const servingTime = cleanStr(req.body.servingTime, 40) || '12:30 PM - 2:30 PM';
  const orderingDeadline = cleanStr(req.body.orderingDeadline, 40) || '11:00 AM';

  if (!title || !itemsSummary || !pricePaise) {
    return res.status(400).json({ error: 'Title, items summary, and price are required.' });
  }

  const status = availableQty === 0 ? 'sold_out' : 'available';
  runSql(
    `INSERT INTO daily_menus (
      mess_provider_id, serving_date, meal_slot, title, items_summary, dietary_type,
      price_paise, total_quantity, available_quantity, ordering_deadline, serving_time, allergens, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(mess_provider_id, serving_date, meal_slot, title) DO UPDATE SET
      items_summary = excluded.items_summary,
      price_paise = excluded.price_paise,
      total_quantity = excluded.total_quantity,
      available_quantity = excluded.available_quantity,
      ordering_deadline = excluded.ordering_deadline,
      serving_time = excluded.serving_time,
      status = excluded.status,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
    [
      messId,
      servingDate,
      mealSlot,
      title,
      itemsSummary,
      ['veg', 'non_veg', 'eggetarian', 'jain'].includes(req.body.dietaryType) ? req.body.dietaryType : 'veg',
      pricePaise,
      totalQty,
      availableQty,
      orderingDeadline,
      servingTime,
      cleanStr(req.body.allergens, 140) || null,
      status,
    ]
  );

  const menu = queryOne(
    `SELECT * FROM daily_menus WHERE mess_provider_id = ? AND serving_date = ? AND meal_slot = ? AND title = ?`,
    [messId, servingDate, mealSlot, title]
  );

  if (mess.verification_status === 'approved') {
    emitToRooms(['public', `mess:${messId}`], 'menu:updated', { messProviderId: messId, menu });
  }
  return res.status(201).json({ menu });
});

router.post('/messes/:messId/weekly-menu', requireAuth, requireApprovedProvider, (req, res) => {
  const messId = toPosInt(req.params.messId, null);
  const mess = queryOne('SELECT * FROM mess_providers WHERE id = ? AND provider_id = ?', [messId, req.user.provider.id]);
  if (!mess) return res.status(404).json({ error: 'Mess not found.' });

  const dayOfWeek = Number.parseInt(req.body.dayOfWeek, 10);
  const mealSlot = ['breakfast', 'lunch', 'dinner', 'snacks'].includes(req.body.mealSlot) ? req.body.mealSlot : 'lunch';
  const title = cleanStr(req.body.title, 120);
  const itemsSummary = cleanStr(req.body.itemsSummary, 500);
  if (Number.isNaN(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6 || !title || !itemsSummary) {
    return res.status(400).json({ error: 'Valid dayOfWeek (0-6), title, and itemsSummary are required.' });
  }

  runSql(
    `INSERT INTO weekly_menus (mess_provider_id, day_of_week, meal_slot, title, items_summary, dietary_type)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(mess_provider_id, day_of_week, meal_slot) DO UPDATE SET
       title = excluded.title, items_summary = excluded.items_summary, dietary_type = excluded.dietary_type, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
    [messId, dayOfWeek, mealSlot, title, itemsSummary, req.body.dietaryType || 'veg']
  );

  if (mess.verification_status === 'approved') {
    emitToRooms(['public', `mess:${messId}`], 'menu:updated', { messProviderId: messId, weeklyUpdated: true });
  }
  return res.status(201).json({ saved: true });
});

router.post('/messes/:messId/meal-plans', requireAuth, requireApprovedProvider, (req, res) => {
  const messId = toPosInt(req.params.messId, null);
  const mess = queryOne('SELECT * FROM mess_providers WHERE id = ? AND provider_id = ?', [messId, req.user.provider.id]);
  if (!mess) return res.status(404).json({ error: 'Mess not found.' });

  const name = cleanStr(req.body.name, 120);
  const description = cleanStr(req.body.description, 500);
  const mealsPerDay = Math.min(3, Math.max(1, Number.parseInt(req.body.mealsPerDay || '2', 10) || 2));
  const durationDays = Math.min(90, Math.max(1, Number.parseInt(req.body.durationDays || '30', 10) || 30));
  const pricePaise = toPosInt(req.body.pricePaise, null);
  const dietaryType = ['veg', 'non_veg', 'jain'].includes(req.body.dietaryType) ? req.body.dietaryType : 'veg';

  if (!name || !description || !pricePaise) {
    return res.status(400).json({ error: 'Plan name, description, and price are required.' });
  }

  const resIns = runSql(
    `INSERT INTO meal_plans (
      mess_provider_id, name, slug, description, meals_per_day, includes_breakfast, includes_lunch, includes_dinner,
      dietary_type, duration_days, price_paise, trial_price_paise, multi_mess_eligible
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      messId,
      name,
      slugify(name),
      description,
      mealsPerDay,
      req.body.includesBreakfast ? 1 : 0,
      req.body.includesLunch !== false ? 1 : 0,
      req.body.includesDinner !== false ? 1 : 0,
      dietaryType,
      durationDays,
      pricePaise,
      toPosInt(req.body.trialPricePaise, null),
      req.body.multiMessEligible ? 1 : 0,
    ]
  );

  const plan = queryOne('SELECT * FROM meal_plans WHERE id = ?', [Number(resIns.lastInsertRowid)]);
  return res.status(201).json({ mealPlan: plan });
});

router.patch('/food-orders/:orderId/status', requireAuth, requireApprovedProvider, (req, res) => {
  const status = ['confirmed', 'preparing', 'dispatched', 'delivered', 'cancelled'].includes(req.body.status) ? req.body.status : null;
  if (!status) return res.status(400).json({ error: 'Invalid order status.' });

  const order = queryOne(
    `SELECT fo.*, m.provider_id FROM food_orders fo JOIN mess_providers m ON m.id = fo.mess_provider_id
     WHERE fo.id = ? AND m.provider_id = ?`,
    [req.params.orderId, req.user.provider.id]
  );
  if (!order) return res.status(404).json({ error: 'Order not found.' });

  runSql(`UPDATE food_orders SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`, [status, order.id]);
  emitToRooms([`user:${order.user_id}`, `provider:${order.provider_id}`], `order:${status}`, { foodOrderId: order.id, status });
  createNotification({
    userId: order.user_id,
    type: 'food_order_status',
    title: `Meal order ${order.order_code}: ${status}`,
    body: `Your meal order status is now "${status}".`,
    link: '/account',
  });
  return res.json({ updated: true, status });
});

module.exports = router;
