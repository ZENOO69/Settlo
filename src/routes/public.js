const express = require('express');
const crypto = require('crypto');
const { queryAll, queryOne, runSql } = require('../db/connection');
const { searchPlaces, computeRouteDistance } = require('../services/mapsService');
const { env, getIntegrationStatus } = require('../config/env');
const { toPosInt } = require('../middleware/validate');

const router = express.Router();

router.get('/bootstrap', (req, res) => {
  const cities = queryAll(
    `SELECT c.id, c.name, c.slug, c.latitude, c.longitude, s.name as state_name, s.code as state_code,
            (SELECT COUNT(*) FROM properties p WHERE p.city_id = c.id AND p.verification_status = 'approved' AND p.is_active = 1 AND p.deleted_at IS NULL) as property_count,
            (SELECT COUNT(*) FROM mess_providers m WHERE m.city_id = c.id AND m.verification_status = 'approved' AND m.is_active = 1 AND m.deleted_at IS NULL) as mess_count
     FROM cities c JOIN states s ON s.id = c.state_id
     WHERE c.is_active = 1
     ORDER BY property_count DESC, c.name ASC`
  );

  const colleges = queryAll(
    `SELECT col.id, col.city_id, col.locality_id, col.name, col.short_name, col.slug, col.address, col.latitude, col.longitude, ci.name as city_name, ci.slug as city_slug
     FROM colleges col JOIN cities ci ON ci.id = col.city_id
     WHERE col.is_active = 1 ORDER BY col.name ASC`
  );

  const localities = queryAll(
    `SELECT l.id, l.city_id, l.name, l.slug, l.pincode, l.latitude, l.longitude
     FROM localities l WHERE l.is_active = 1 ORDER BY l.name ASC`
  );

  const settingsRows = queryAll('SELECT setting_key, setting_value FROM website_settings WHERE is_public = 1');
  const settings = Object.fromEntries(settingsRows.map((r) => [r.setting_key, r.setting_value]));

  return res.json({
    cities,
    colleges,
    localities,
    settings,
    integrations: {
      googleMapsBrowserKey: env.googleMapsBrowserKey || null,
      status: getIntegrationStatus(),
    },
  });
});

router.get('/homepage', (req, res) => {
  const cityId = toPosInt(req.query.cityId, null);
  const collegeId = toPosInt(req.query.collegeId, null);

  const sections = queryAll('SELECT * FROM homepage_sections WHERE is_enabled = 1 ORDER BY sort_order ASC');
  const banners = queryAll(
    `SELECT * FROM banners
     WHERE is_active = 1
       AND (starts_at IS NULL OR starts_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
       AND (ends_at IS NULL OR ends_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
     ORDER BY sort_order ASC, id DESC`
  );

  const cityFilterSql = cityId ? 'AND p.city_id = ?' : '';
  const cityParams = cityId ? [cityId] : [];

  const recommendedStays = queryAll(
    `SELECT p.*, ci.name as city_name, ci.slug as city_slug, loc.name as locality_name,
            (SELECT url FROM property_images pi WHERE pi.property_id = p.id ORDER BY pi.is_primary DESC, pi.sort_order ASC LIMIT 1) as primary_image,
            COALESCE((SELECT AVG(rating_overall) FROM reviews r WHERE r.target_type = 'property' AND r.target_id = p.id AND r.status = 'published'), 0) as avg_rating,
            (SELECT COUNT(*) FROM reviews r WHERE r.target_type = 'property' AND r.target_id = p.id AND r.status = 'published') as review_count
     FROM properties p
     JOIN cities ci ON ci.id = p.city_id
     LEFT JOIN localities loc ON loc.id = p.locality_id
     WHERE p.verification_status = 'approved' AND p.is_active = 1 AND p.deleted_at IS NULL ${cityFilterSql}
     ORDER BY p.available_beds_cached DESC, p.created_at DESC
     LIMIT 6`,
    cityParams
  );

  // Genuine trending based strictly on real listing_views + wishlist_items + confirmed bookings
  const trendingStays = queryAll(
    `SELECT p.id, p.name, p.slug, p.category, p.monthly_rent_paise, p.available_beds_cached,
            ci.name as city_name, loc.name as locality_name,
            (SELECT url FROM property_images pi WHERE pi.property_id = p.id ORDER BY pi.is_primary DESC, pi.sort_order ASC LIMIT 1) as primary_image,
            (
              (SELECT COUNT(*) FROM listing_views lv WHERE lv.item_type = 'property' AND lv.item_id = p.id) +
              (SELECT COUNT(*) * 3 FROM wishlist_items wi WHERE wi.item_type = 'property' AND wi.item_id = p.id) +
              (SELECT COUNT(*) * 5 FROM property_bookings pb WHERE pb.property_id = p.id AND pb.status = 'confirmed')
            ) as activity_score
     FROM properties p
     JOIN cities ci ON ci.id = p.city_id
     LEFT JOIN localities loc ON loc.id = p.locality_id
     WHERE p.verification_status = 'approved' AND p.is_active = 1 AND p.deleted_at IS NULL ${cityFilterSql}
     ORDER BY activity_score DESC, p.created_at DESC
     LIMIT 6`,
    cityParams
  );

  const trendingNeighbourhoods = queryAll(
    `SELECT loc.id, loc.name, loc.slug, ci.name as city_name, ci.slug as city_slug,
            COUNT(DISTINCT p.id) as stay_count,
            COALESCE(MIN(p.monthly_rent_paise), 0) as min_rent_paise,
            (SELECT COUNT(*) FROM listing_views lv JOIN properties p2 ON p2.id = lv.item_id WHERE lv.item_type = 'property' AND p2.locality_id = loc.id) as real_views
     FROM localities loc
     JOIN cities ci ON ci.id = loc.city_id
     LEFT JOIN properties p ON p.locality_id = loc.id AND p.verification_status = 'approved' AND p.is_active = 1 AND p.deleted_at IS NULL
     WHERE loc.is_active = 1 ${cityId ? 'AND loc.city_id = ?' : ''}
     GROUP BY loc.id
     HAVING stay_count > 0 OR real_views > 0
     ORDER BY real_views DESC, stay_count DESC
     LIMIT 6`,
    cityId ? [cityId] : []
  );

  const messFilterSql = cityId ? 'AND m.city_id = ?' : '';
  const mealPlans = queryAll(
    `SELECT mp.*, m.name as mess_name, m.slug as mess_slug, m.dietary_type as mess_dietary_type, m.cover_image_url, ci.name as city_name
     FROM meal_plans mp
     JOIN mess_providers m ON m.id = mp.mess_provider_id
     JOIN cities ci ON ci.id = m.city_id
     WHERE m.verification_status = 'approved' AND m.is_active = 1 AND m.deleted_at IS NULL AND mp.is_active = 1 ${messFilterSql}
     ORDER BY mp.price_paise ASC
     LIMIT 6`,
    cityParams
  );

  const realReviews = queryAll(
    `SELECT r.*, u.full_name as reviewer_name
     FROM reviews r JOIN users u ON u.id = r.user_id
     WHERE r.status = 'published'
     ORDER BY r.is_verified_stay DESC, r.created_at DESC
     LIMIT 6`
  );

  const blogs = queryAll(
    `SELECT b.id, b.title, b.slug, b.excerpt, b.cover_image_url, b.cover_alt, b.author_name, b.reading_minutes, b.published_at, bc.name as category_name
     FROM blogs b LEFT JOIN blog_categories bc ON bc.id = b.category_id
     WHERE b.is_published = 1
     ORDER BY b.published_at DESC
     LIMIT 6`
  );

  const faqs = queryAll('SELECT * FROM faqs WHERE is_active = 1 ORDER BY sort_order ASC');

  let recentlyViewed = [];
  if (req.user) {
    recentlyViewed = queryAll(
      `SELECT p.id, p.name, p.slug, p.monthly_rent_paise, ci.name as city_name,
              (SELECT url FROM property_images pi WHERE pi.property_id = p.id ORDER BY pi.is_primary DESC LIMIT 1) as primary_image,
              MAX(lv.viewed_at) as last_viewed_at
       FROM listing_views lv
       JOIN properties p ON p.id = lv.item_id
       JOIN cities ci ON ci.id = p.city_id
       WHERE lv.item_type = 'property' AND lv.user_id = ? AND p.verification_status = 'approved' AND p.is_active = 1 AND p.deleted_at IS NULL
       GROUP BY p.id
       ORDER BY last_viewed_at DESC LIMIT 4`,
      [req.user.id]
    );
  }

  return res.json({
    selectedCityId: cityId,
    selectedCollegeId: collegeId,
    sections,
    banners,
    recommendedStays,
    trendingStays,
    trendingNeighbourhoods,
    mealPlans,
    realReviews,
    recentlyViewed,
    blogs,
    faqs,
  });
});

router.get('/places/search', async (req, res, next) => {
  try {
    const q = req.query.q || '';
    const cityId = toPosInt(req.query.cityId, null);
    const result = await searchPlaces(q, cityId);
    return res.json(result);
  } catch (err) {
    next(err);
  }
});

router.get('/route-distance', async (req, res, next) => {
  try {
    const originLat = Number(req.query.originLat);
    const originLng = Number(req.query.originLng);
    const destLat = Number(req.query.destLat);
    const destLng = Number(req.query.destLng);
    if ([originLat, originLng, destLat, destLng].some((v) => Number.isNaN(v))) {
      return res.status(400).json({ error: 'Valid origin and destination coordinates are required.' });
    }
    const mode = ['DRIVE', 'TWO_WHEELER', 'WALK', 'TRANSIT'].includes(req.query.mode) ? req.query.mode : 'DRIVE';
    const result = await computeRouteDistance({ originLat, originLng, destLat, destLng, travelMode: mode });
    return res.json(result);
  } catch (err) {
    next(err);
  }
});

router.get('/blogs', (req, res) => {
  const category = req.query.category || null;
  const rows = queryAll(
    `SELECT b.id, b.title, b.slug, b.excerpt, b.cover_image_url, b.cover_alt, b.author_name, b.reading_minutes, b.published_at, bc.name as category_name, bc.slug as category_slug
     FROM blogs b LEFT JOIN blog_categories bc ON bc.id = b.category_id
     WHERE b.is_published = 1 ${category ? 'AND bc.slug = ?' : ''}
     ORDER BY b.published_at DESC`,
    category ? [category] : []
  );
  return res.json({ blogs: rows });
});

router.get('/blogs/:slug', (req, res) => {
  const blog = queryOne(
    `SELECT b.*, bc.name as category_name, bc.slug as category_slug
     FROM blogs b LEFT JOIN blog_categories bc ON bc.id = b.category_id
     WHERE b.slug = ? AND b.is_published = 1`,
    [req.params.slug]
  );
  if (!blog) return res.status(404).json({ error: 'Article not found.' });
  return res.json({ blog });
});

router.get('/legal/:slug', (req, res) => {
  const page = queryOne('SELECT * FROM legal_pages WHERE slug = ?', [req.params.slug]);
  if (!page) return res.status(404).json({ error: 'Legal document not found.' });
  return res.json({ legalPage: page });
});

router.post('/cookies', (req, res) => {
  let visitorId = req.cookies?.settlo_vid;
  if (!visitorId) {
    visitorId = crypto.randomBytes(16).toString('hex');
    res.cookie('settlo_vid', visitorId, {
      httpOnly: true,
      sameSite: 'lax',
      secure: env.cookieSecure,
      path: '/',
      maxAge: 365 * 24 * 60 * 60 * 1000,
    });
  }
  const analytics = req.body.analytics ? 1 : 0;
  const functional = req.body.functional === false ? 0 : 1;
  const marketing = req.body.marketing ? 1 : 0;

  runSql(
    `INSERT INTO cookie_preferences (visitor_id, user_id, essential, analytics, functional, marketing)
     VALUES (?, ?, 1, ?, ?, ?)
     ON CONFLICT(visitor_id) DO UPDATE SET
       user_id = COALESCE(excluded.user_id, cookie_preferences.user_id),
       analytics = excluded.analytics,
       functional = excluded.functional,
       marketing = excluded.marketing,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
    [visitorId, req.user?.id || null, analytics, functional, marketing]
  );

  return res.json({ saved: true, preferences: { essential: true, analytics: Boolean(analytics), functional: Boolean(functional), marketing: Boolean(marketing) } });
});

module.exports = router;
