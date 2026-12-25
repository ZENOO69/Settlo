const express = require('express');
const { requireAuth, requireRole, requirePasswordChanged } = require('../middleware/auth');
const { queryAll, queryOne, withTransaction, runSql } = require('../db/connection');
const { cleanStr, slugify, toPosInt, toNonNegInt, getClientIp } = require('../middleware/validate');
const { emitEvent, emitToRooms } = require('../services/socketService');
const { createNotification } = require('../services/notificationService');
const { initiateRefund } = require('../services/paymentService');
const { getAdminOverviewMetrics, getAnalyticsReport, buildReportCsv, logAdminAudit } = require('../services/analyticsService');
const { createBackup } = require('../db/backup');

const router = express.Router();

router.use(requireAuth, requireRole('admin'), requirePasswordChanged);

// ---------- OVERVIEW & ANALYTICS ----------
router.get('/overview', (_req, res) => {
  return res.json({ metrics: getAdminOverviewMetrics() });
});

router.get('/analytics', (req, res) => {
  const granularity = ['daily', 'weekly', 'monthly'].includes(req.query.granularity) ? req.query.granularity : 'daily';
  const fromDate = req.query.from ? cleanStr(req.query.from, 20) : null;
  const toDate = req.query.to ? cleanStr(req.query.to, 20) : null;
  const report = getAnalyticsReport({ granularity, fromDate, toDate });
  if (req.query.format === 'csv') {
    const csv = buildReportCsv(report);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="settlo-report-${granularity}.csv"`);
    return res.send(csv);
  }
  return res.json(report);
});

router.get('/audit-logs', (_req, res) => {
  const logs = queryAll(
    `SELECT a.*, u.email as admin_email FROM admin_audit_logs a JOIN users u ON u.id = a.admin_user_id ORDER BY a.created_at DESC LIMIT 100`
  );
  return res.json({ logs });
});

router.post('/backup', async (req, res, next) => {
  try {
    const dest = await createBackup();
    logAdminAudit({ adminUserId: req.user.id, action: 'database_backup', targetType: 'system', details: { dest }, ipAddress: getClientIp(req) });
    return res.json({ backedUp: true, file: dest });
  } catch (err) {
    next(err);
  }
});

// ---------- USER MANAGEMENT ----------
router.get('/users', (_req, res) => {
  const users = queryAll(
    `SELECT u.id, u.full_name, u.email, u.phone, u.status, u.email_verified_at, u.created_at,
            GROUP_CONCAT(r.name) as roles
     FROM users u
     LEFT JOIN user_roles ur ON ur.user_id = u.id
     LEFT JOIN roles r ON r.id = ur.role_id
     WHERE u.deleted_at IS NULL
     GROUP BY u.id
     ORDER BY u.created_at DESC LIMIT 100`
  );
  return res.json({ users });
});

router.patch('/users/:id/status', (req, res) => {
  const userId = toPosInt(req.params.id, null);
  const status = ['active', 'suspended'].includes(req.body.status) ? req.body.status : null;
  if (!userId || !status) return res.status(400).json({ error: 'Valid user and status required.' });
  if (userId === req.user.id) return res.status(400).json({ error: 'Cannot suspend yourself.' });
  runSql(`UPDATE users SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`, [status, userId]);
  logAdminAudit({ adminUserId: req.user.id, action: `user_${status}`, targetType: 'user', targetId: userId, ipAddress: getClientIp(req) });
  return res.json({ updated: true, status });
});

// ---------- PROVIDER & DOCUMENT VERIFICATION ----------
router.get('/providers', (_req, res) => {
  const providers = queryAll(
    `SELECT p.*, ci.name as city_name FROM providers p JOIN cities ci ON ci.id = p.city_id WHERE p.deleted_at IS NULL ORDER BY p.created_at DESC`
  ).map((p) => ({
    ...p,
    documents: queryAll('SELECT * FROM provider_documents WHERE provider_id = ?', [p.id]),
  }));
  return res.json({ providers });
});

router.post('/providers/:id/review', (req, res) => {
  const providerId = toPosInt(req.params.id, null);
  const status = ['approved', 'rejected', 'suspended'].includes(req.body.status) ? req.body.status : null;
  const notes = cleanStr(req.body.notes, 400);
  if (!providerId || !status) return res.status(400).json({ error: 'Valid provider and status required.' });

  const prov = queryOne('SELECT * FROM providers WHERE id = ?', [providerId]);
  if (!prov) return res.status(404).json({ error: 'Provider not found.' });

  withTransaction((db) => {
    db.prepare(
      `UPDATE providers SET verification_status = ?, verified_at = CASE WHEN ? = 'approved' THEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now') ELSE verified_at END,
       verified_by = ?, rejection_reason = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`
    ).run(status, status, req.user.id, status === 'rejected' ? notes : null, providerId);

    db.prepare(
      `INSERT INTO provider_verifications (provider_id, status, notes, reviewed_by) VALUES (?, ?, ?, ?)`
    ).run(providerId, status, notes || null, req.user.id);

    if (status === 'approved') {
      db.prepare(`UPDATE provider_documents SET verification_status = 'approved', reviewed_by = ?, reviewed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE provider_id = ? AND verification_status = 'pending'`)
        .run(req.user.id, providerId);
    }
  });

  logAdminAudit({ adminUserId: req.user.id, action: `provider_${status}`, targetType: 'provider', targetId: providerId, details: { notes }, ipAddress: getClientIp(req) });
  createNotification({
    userId: prov.user_id,
    type: 'provider_verification',
    title: `Provider verification ${status}`,
    body: notes || `Your SETTLO provider account status is now ${status}.`,
    link: '/provider',
    sendEmailToo: true,
  });

  return res.json({ updated: true, status });
});

// ---------- PROPERTY & MESS MODERATION ----------
router.get('/listings/pending', (_req, res) => {
  const properties = queryAll(
    `SELECT p.*, pr.business_name, ci.name as city_name FROM properties p
     JOIN providers pr ON pr.id = p.provider_id JOIN cities ci ON ci.id = p.city_id
     WHERE p.deleted_at IS NULL ORDER BY p.created_at DESC`
  );
  const messes = queryAll(
    `SELECT m.*, pr.business_name, ci.name as city_name FROM mess_providers m
     JOIN providers pr ON pr.id = m.provider_id JOIN cities ci ON ci.id = m.city_id
     WHERE m.deleted_at IS NULL ORDER BY m.created_at DESC`
  );
  return res.json({ properties, messes });
});

router.post('/properties/:id/moderate', (req, res) => {
  const propertyId = toPosInt(req.params.id, null);
  const status = ['approved', 'rejected', 'suspended'].includes(req.body.status) ? req.body.status : null;
  const reason = cleanStr(req.body.reason, 400);
  if (!propertyId || !status) return res.status(400).json({ error: 'Valid property ID and status required.' });

  const prop = queryOne(
    `SELECT p.*, pr.user_id as provider_user_id FROM properties p JOIN providers pr ON pr.id = p.provider_id WHERE p.id = ?`,
    [propertyId]
  );
  if (!prop) return res.status(404).json({ error: 'Property not found.' });

  runSql(
    `UPDATE properties SET verification_status = ?, rejection_reason = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`,
    [status, status === 'approved' ? null : (reason || 'Rejected by admin'), propertyId]
  );

  logAdminAudit({ adminUserId: req.user.id, action: `property_${status}`, targetType: 'property', targetId: propertyId, details: { reason }, ipAddress: getClientIp(req) });

  if (status === 'approved') {
    emitToRooms(['public', `property:${propertyId}`, `provider:${prop.provider_id}`], 'property:approved', { propertyId });
  } else {
    emitToRooms(['public', `property:${propertyId}`, `provider:${prop.provider_id}`], 'property:removed', { propertyId, status, reason });
  }

  createNotification({
    userId: prop.provider_user_id,
    type: 'property_moderation',
    title: `Property ${status}: ${prop.name}`,
    body: status === 'approved' ? 'Your listing is now live to students!' : (reason || `Your listing status changed to ${status}.`),
    link: '/provider',
    sendEmailToo: true,
  });

  return res.json({ updated: true, status });
});

router.post('/messes/:id/moderate', (req, res) => {
  const messId = toPosInt(req.params.id, null);
  const status = ['approved', 'rejected', 'suspended'].includes(req.body.status) ? req.body.status : null;
  const reason = cleanStr(req.body.reason, 400);
  if (!messId || !status) return res.status(400).json({ error: 'Valid mess ID and status required.' });

  const mess = queryOne(
    `SELECT m.*, pr.user_id as provider_user_id FROM mess_providers m JOIN providers pr ON pr.id = m.provider_id WHERE m.id = ?`,
    [messId]
  );
  if (!mess) return res.status(404).json({ error: 'Mess not found.' });

  runSql(
    `UPDATE mess_providers SET verification_status = ?, rejection_reason = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`,
    [status, status === 'approved' ? null : (reason || 'Rejected by admin'), messId]
  );

  logAdminAudit({ adminUserId: req.user.id, action: `mess_${status}`, targetType: 'mess', targetId: messId, details: { reason }, ipAddress: getClientIp(req) });
  emitToRooms(['public', `mess:${messId}`, `provider:${mess.provider_id}`], status === 'approved' ? 'menu:updated' : 'meal:sold_out', { messProviderId: messId, status });
  createNotification({
    userId: mess.provider_user_id,
    type: 'mess_moderation',
    title: `Mess kitchen ${status}: ${mess.name}`,
    body: status === 'approved' ? 'Your mess kitchen is live!' : (reason || `Status updated to ${status}.`),
    link: '/provider',
  });

  return res.json({ updated: true, status });
});

// ---------- BOOKINGS, PAYMENTS, REFUNDS, COUPONS ----------
router.get('/bookings', (_req, res) => {
  const bookings = queryAll(
    `SELECT pb.*, p.name as property_name, u.full_name as customer_name, u.email as customer_email
     FROM property_bookings pb JOIN properties p ON p.id = pb.property_id JOIN users u ON u.id = pb.user_id
     ORDER BY pb.created_at DESC LIMIT 100`
  );
  const payments = queryAll(
    `SELECT pay.*, o.order_code, u.email as customer_email
     FROM payments pay JOIN orders o ON o.id = pay.order_id JOIN users u ON u.id = pay.user_id
     ORDER BY pay.created_at DESC LIMIT 100`
  );
  return res.json({ bookings, payments });
});

router.post('/payments/:paymentId/refund', async (req, res, next) => {
  try {
    const paymentId = toPosInt(req.params.paymentId, null);
    const amountPaise = req.body.amountPaise ? toPosInt(req.body.amountPaise, null) : null;
    const reason = cleanStr(req.body.reason, 300) || 'Admin initiated refund';
    const refund = await initiateRefund({ paymentId, amountPaise, reason, adminUserId: req.user.id });
    logAdminAudit({ adminUserId: req.user.id, action: 'refund_initiated', targetType: 'payment', targetId: paymentId, details: { amountPaise, reason }, ipAddress: getClientIp(req) });
    return res.status(201).json({ refund });
  } catch (err) {
    next(err);
  }
});

router.get('/coupons', (_req, res) => {
  return res.json({ coupons: queryAll('SELECT * FROM coupons ORDER BY created_at DESC') });
});

router.post('/coupons', (req, res) => {
  const code = cleanStr(req.body.code, 40).toUpperCase();
  const description = cleanStr(req.body.description, 200);
  const discountType = ['flat_paise', 'percent'].includes(req.body.discountType) ? req.body.discountType : 'flat_paise';
  const discountValue = toPosInt(req.body.discountValue, null);
  if (!code || !description || !discountValue) {
    return res.status(400).json({ error: 'Code, description, and discount value are required.' });
  }
  const ins = runSql(
    `INSERT INTO coupons (code, description, discount_type, discount_value, max_discount_paise, min_order_paise, applies_to, usage_limit, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      code,
      description,
      discountType,
      discountValue,
      toPosInt(req.body.maxDiscountPaise, null),
      toNonNegInt(req.body.minOrderPaise, 0),
      ['all', 'property_booking', 'meal_subscription', 'food_order'].includes(req.body.appliesTo) ? req.body.appliesTo : 'all',
      toPosInt(req.body.usageLimit, null),
      req.body.expiresAt || null,
    ]
  );
  logAdminAudit({ adminUserId: req.user.id, action: 'coupon_created', targetType: 'coupon', targetId: Number(ins.lastInsertRowid), details: { code }, ipAddress: getClientIp(req) });
  return res.status(201).json({ coupon: queryOne('SELECT * FROM coupons WHERE id = ?', [Number(ins.lastInsertRowid)]) });
});

// ---------- REVIEWS & SUPPORT TICKETS ----------
router.get('/support', (_req, res) => {
  const tickets = queryAll(
    `SELECT st.*, u.full_name as user_name, u.email as user_email
     FROM support_tickets st JOIN users u ON u.id = st.user_id ORDER BY st.updated_at DESC LIMIT 100`
  ).map((t) => ({
    ...t,
    messages: queryAll('SELECT sm.*, u.full_name as sender_name FROM support_messages sm JOIN users u ON u.id = sm.sender_id WHERE sm.ticket_id = ?', [t.id]),
  }));
  return res.json({ tickets });
});

router.patch('/support/:ticketId/status', (req, res) => {
  const status = ['open', 'in_progress', 'resolved', 'closed'].includes(req.body.status) ? req.body.status : null;
  if (!status) return res.status(400).json({ error: 'Valid status required.' });
  const ticket = queryOne('SELECT * FROM support_tickets WHERE id = ?', [req.params.ticketId]);
  if (!ticket) return res.status(404).json({ error: 'Ticket not found.' });
  runSql(`UPDATE support_tickets SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`, [status, ticket.id]);
  emitToRooms([`user:${ticket.user_id}`, 'admin'], 'support:updated', { ticketId: ticket.id, status });
  return res.json({ updated: true, status });
});

router.get('/reviews/reports', (_req, res) => {
  const reports = queryAll(
    `SELECT rr.*, r.title, r.comment, r.status as review_status FROM review_reports rr JOIN reviews r ON r.id = rr.review_id ORDER BY rr.created_at DESC`
  );
  return res.json({ reports });
});

router.post('/reviews/:id/moderate', (req, res) => {
  const status = ['published', 'hidden'].includes(req.body.status) ? req.body.status : null;
  if (!status) return res.status(400).json({ error: 'Invalid review status.' });
  runSql(`UPDATE reviews SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`, [status, req.params.id]);
  logAdminAudit({ adminUserId: req.user.id, action: `review_${status}`, targetType: 'review', targetId: Number(req.params.id), ipAddress: getClientIp(req) });
  return res.json({ updated: true });
});

// ---------- LOCATIONS & COLLEGES MANAGEMENT ----------
router.post('/locations/cities', (req, res) => {
  const stateId = toPosInt(req.body.stateId, null);
  const name = cleanStr(req.body.name, 80);
  const latitude = Number(req.body.latitude);
  const longitude = Number(req.body.longitude);
  if (!stateId || !name || Number.isNaN(latitude) || Number.isNaN(longitude)) {
    return res.status(400).json({ error: 'State, city name, and coordinates required.' });
  }
  const resIns = runSql('INSERT INTO cities (state_id, name, slug, latitude, longitude) VALUES (?, ?, ?, ?, ?)', [stateId, name, slugify(name), latitude, longitude]);
  return res.status(201).json({ city: queryOne('SELECT * FROM cities WHERE id = ?', [Number(resIns.lastInsertRowid)]) });
});

router.post('/locations/colleges', (req, res) => {
  const cityId = toPosInt(req.body.cityId, null);
  const name = cleanStr(req.body.name, 160);
  const shortName = cleanStr(req.body.shortName, 60) || name;
  const address = cleanStr(req.body.address, 260);
  const latitude = Number(req.body.latitude);
  const longitude = Number(req.body.longitude);
  if (!cityId || !name || !address || Number.isNaN(latitude) || Number.isNaN(longitude)) {
    return res.status(400).json({ error: 'City, college name, address, and coordinates required.' });
  }
  const resIns = runSql(
    'INSERT INTO colleges (city_id, locality_id, name, slug, short_name, address, latitude, longitude) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [cityId, toPosInt(req.body.localityId, null), name, slugify(shortName), shortName, address, latitude, longitude]
  );
  return res.status(201).json({ college: queryOne('SELECT * FROM colleges WHERE id = ?', [Number(resIns.lastInsertRowid)]) });
});

// ---------- CMS: BLOGS, FAQS, LEGAL PAGES, BANNERS, SEO, SETTINGS ----------
router.get('/cms', (_req, res) => {
  return res.json({
    blogs: queryAll('SELECT * FROM blogs ORDER BY created_at DESC'),
    blogCategories: queryAll('SELECT * FROM blog_categories'),
    faqs: queryAll('SELECT * FROM faqs ORDER BY sort_order ASC'),
    legalPages: queryAll('SELECT * FROM legal_pages'),
    banners: queryAll('SELECT * FROM banners ORDER BY sort_order ASC'),
    homepageSections: queryAll('SELECT * FROM homepage_sections ORDER BY sort_order ASC'),
    seoMetadata: queryAll('SELECT * FROM seo_metadata ORDER BY route_path ASC'),
    settings: queryAll('SELECT * FROM website_settings'),
  });
});

router.post('/cms/blogs', (req, res) => {
  const title = cleanStr(req.body.title, 180);
  const excerpt = cleanStr(req.body.excerpt, 400);
  const contentMarkdown = String(req.body.contentMarkdown || '').trim();
  const slug = cleanStr(req.body.slug, 140) || slugify(title);
  if (!title || !excerpt || !contentMarkdown) {
    return res.status(400).json({ error: 'Title, excerpt, and markdown content are required.' });
  }
  const isPublished = req.body.isPublished !== false ? 1 : 0;
  const resIns = runSql(
    `INSERT INTO blogs (
      category_id, title, slug, excerpt, content_markdown, cover_image_url, cover_alt, author_name,
      meta_title, meta_description, meta_keywords, reading_minutes, is_published, published_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CASE WHEN ? = 1 THEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now') ELSE NULL END)`,
    [
      toPosInt(req.body.categoryId, null),
      title,
      slug,
      excerpt,
      contentMarkdown,
      cleanStr(req.body.coverImageUrl, 300) || '/assets/images/settlo-icon.svg',
      cleanStr(req.body.coverAlt, 160) || title,
      cleanStr(req.body.authorName, 100) || 'SETTLO Editorial Team',
      cleanStr(req.body.metaTitle, 180) || title,
      cleanStr(req.body.metaDescription, 300) || excerpt,
      cleanStr(req.body.metaKeywords, 260) || 'SETTLO, student living India',
      toPosInt(req.body.readingMinutes, 5),
      isPublished,
      isPublished,
    ]
  );
  logAdminAudit({ adminUserId: req.user.id, action: 'blog_created', targetType: 'blog', targetId: Number(resIns.lastInsertRowid), details: { slug }, ipAddress: getClientIp(req) });
  return res.status(201).json({ blog: queryOne('SELECT * FROM blogs WHERE id = ?', [Number(resIns.lastInsertRowid)]) });
});

router.patch('/cms/blogs/:id', (req, res) => {
  const blogId = toPosInt(req.params.id, null);
  const existing = queryOne('SELECT * FROM blogs WHERE id = ?', [blogId]);
  if (!existing) return res.status(404).json({ error: 'Blog not found.' });

  const isPublished = req.body.isPublished !== undefined ? (req.body.isPublished ? 1 : 0) : existing.is_published;
  runSql(
    `UPDATE blogs SET
      title = COALESCE(?, title),
      excerpt = COALESCE(?, excerpt),
      content_markdown = COALESCE(?, content_markdown),
      meta_title = COALESCE(?, meta_title),
      meta_description = COALESCE(?, meta_description),
      meta_keywords = COALESCE(?, meta_keywords),
      is_published = ?,
      published_at = COALESCE(published_at, CASE WHEN ? = 1 THEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now') ELSE NULL END),
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`,
    [
      req.body.title ? cleanStr(req.body.title, 180) : null,
      req.body.excerpt ? cleanStr(req.body.excerpt, 400) : null,
      req.body.contentMarkdown ? String(req.body.contentMarkdown) : null,
      req.body.metaTitle ? cleanStr(req.body.metaTitle, 180) : null,
      req.body.metaDescription ? cleanStr(req.body.metaDescription, 300) : null,
      req.body.metaKeywords ? cleanStr(req.body.metaKeywords, 260) : null,
      isPublished,
      isPublished,
      blogId,
    ]
  );
  return res.json({ blog: queryOne('SELECT * FROM blogs WHERE id = ?', [blogId]) });
});

router.post('/cms/faqs', (req, res) => {
  const question = cleanStr(req.body.question, 300);
  const answer = cleanStr(req.body.answer, 1500);
  if (!question || !answer) return res.status(400).json({ error: 'Question and answer required.' });
  const ins = runSql(
    'INSERT INTO faqs (category, question, answer, sort_order) VALUES (?, ?, ?, ?)',
    [cleanStr(req.body.category, 80) || 'General', question, answer, toNonNegInt(req.body.sortOrder, 10)]
  );
  return res.status(201).json({ faq: queryOne('SELECT * FROM faqs WHERE id = ?', [Number(ins.lastInsertRowid)]) });
});

router.put('/cms/legal/:slug', (req, res) => {
  const title = cleanStr(req.body.title, 160);
  const contentMarkdown = String(req.body.contentMarkdown || '').trim();
  if (!title || !contentMarkdown) return res.status(400).json({ error: 'Title and content required.' });
  runSql(
    `UPDATE legal_pages SET title = ?, content_markdown = ?, meta_title = COALESCE(?, meta_title),
     meta_description = COALESCE(?, meta_description), version = COALESCE(?, version), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE slug = ?`,
    [title, contentMarkdown, req.body.metaTitle || null, req.body.metaDescription || null, req.body.version || null, req.params.slug]
  );
  return res.json({ legalPage: queryOne('SELECT * FROM legal_pages WHERE slug = ?', [req.params.slug]) });
});

router.post('/cms/banners', (req, res) => {
  const title = cleanStr(req.body.title, 160);
  if (!title) return res.status(400).json({ error: 'Banner title required.' });
  const ins = runSql(
    `INSERT INTO banners (title, subtitle, badge_text, cta_label, cta_link, theme_variant, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      title,
      cleanStr(req.body.subtitle, 240) || null,
      cleanStr(req.body.badgeText, 40) || null,
      cleanStr(req.body.ctaLabel, 40) || null,
      cleanStr(req.body.ctaLink, 180) || null,
      ['orange', 'forest', 'butter', 'charcoal'].includes(req.body.themeVariant) ? req.body.themeVariant : 'orange',
      toNonNegInt(req.body.sortOrder, 0),
    ]
  );
  return res.status(201).json({ banner: queryOne('SELECT * FROM banners WHERE id = ?', [Number(ins.lastInsertRowid)]) });
});

router.put('/cms/seo', (req, res) => {
  const routePath = cleanStr(req.body.routePath, 160);
  const metaTitle = cleanStr(req.body.metaTitle, 180);
  const metaDescription = cleanStr(req.body.metaDescription, 320);
  const metaKeywords = cleanStr(req.body.metaKeywords, 320);
  if (!routePath || !metaTitle || !metaDescription) {
    return res.status(400).json({ error: 'Route path, meta title, and meta description are required.' });
  }
  runSql(
    `INSERT INTO seo_metadata (route_path, meta_title, meta_description, meta_keywords, og_title, og_description, robots_directive)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(route_path) DO UPDATE SET
       meta_title = excluded.meta_title,
       meta_description = excluded.meta_description,
       meta_keywords = excluded.meta_keywords,
       og_title = excluded.og_title,
       og_description = excluded.og_description,
       robots_directive = excluded.robots_directive,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
    [routePath, metaTitle, metaDescription, metaKeywords || '', metaTitle, metaDescription, req.body.robotsDirective || 'index, follow']
  );
  return res.json({ saved: true });
});

router.put('/cms/settings', (req, res) => {
  const key = cleanStr(req.body.settingKey, 80);
  const val = cleanStr(req.body.settingValue, 500);
  if (!key) return res.status(400).json({ error: 'settingKey required.' });
  runSql(
    `INSERT INTO website_settings (setting_key, setting_value, is_public) VALUES (?, ?, ?)
     ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
    [key, val, req.body.isPublic ? 1 : 0]
  );
  logAdminAudit({ adminUserId: req.user.id, action: 'setting_updated', targetType: 'website_settings', details: { key }, ipAddress: getClientIp(req) });
  return res.json({ saved: true });
});

module.exports = router;
