const express = require('express');
const { queryAll, queryOne } = require('../db/connection');
const { env } = require('../config/env');
const { renderAppShell } = require('../views/shell');
const {
  getSeoMetadata,
  buildBlogIndexSsr,
  buildBlogPostSsr,
  buildLegalSsr,
  buildCollegeCitySsr,
} = require('../views/seoPages');
const { formatINR } = require('../middleware/validate');

const router = express.Router();

// Allow all search bots on public pages; private dashboards carry noindex meta tags
router.get('/robots.txt', (_req, res) => {
  res.type('text/plain').send(
    `User-agent: *\nAllow: /\n\nSitemap: ${env.appUrl}/sitemap.xml\n`
  );
});

router.get('/sitemap.xml', (_req, res) => {
  const staticUrls = ['/', '/stays', '/food', '/build-my-life', '/roommates', '/requests', '/blog'];
  const blogs = queryAll('SELECT slug, updated_at FROM blogs WHERE is_published = 1');
  const properties = queryAll("SELECT slug, updated_at FROM properties WHERE verification_status = 'approved' AND is_active = 1 AND deleted_at IS NULL");
  const messes = queryAll("SELECT slug, updated_at FROM mess_providers WHERE verification_status = 'approved' AND is_active = 1 AND deleted_at IS NULL");
  const cities = queryAll('SELECT slug, updated_at FROM cities WHERE is_active = 1');
  const colleges = queryAll('SELECT slug, updated_at FROM colleges WHERE is_active = 1');
  const legal = queryAll('SELECT slug, updated_at FROM legal_pages');

  const urls = [
    ...staticUrls.map((p) => ({ loc: `${env.appUrl}${p}`, priority: p === '/' ? '1.0' : '0.8' })),
    ...properties.map((r) => ({ loc: `${env.appUrl}/stays/${r.slug}`, lastmod: r.updated_at, priority: '0.9' })),
    ...messes.map((r) => ({ loc: `${env.appUrl}/mess/${r.slug}`, lastmod: r.updated_at, priority: '0.85' })),
    ...cities.map((r) => ({ loc: `${env.appUrl}/cities/${r.slug}`, lastmod: r.updated_at, priority: '0.8' })),
    ...colleges.map((r) => ({ loc: `${env.appUrl}/colleges/${r.slug}`, lastmod: r.updated_at, priority: '0.85' })),
    ...blogs.map((r) => ({ loc: `${env.appUrl}/blog/${r.slug}`, lastmod: r.updated_at, priority: '0.75' })),
    ...legal.map((r) => ({ loc: `${env.appUrl}/legal/${r.slug}`, lastmod: r.updated_at, priority: '0.4' })),
  ];

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${u.loc}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}<priority>${u.priority}</priority></url>`).join('\n')}
</urlset>`;
  res.type('application/xml').send(xml);
});

function sendShell(req, res, { routePath, seo, ssrContent = '' }) {
  return res.send(
    renderAppShell({
      seo,
      canonicalPath: req.path,
      ssrContent,
      initialRoute: req.originalUrl,
      user: req.user,
      googleMapsBrowserKey: env.googleMapsBrowserKey || null,
    })
  );
}

router.get('/', (req, res) => {
  const seo = getSeoMetadata('/');
  return sendShell(req, res, { routePath: '/', seo });
});

router.get('/stays', (req, res) => {
  return sendShell(req, res, { routePath: '/stays', seo: getSeoMetadata('/stays') });
});

router.get('/stays/:slug', (req, res) => {
  const prop = queryOne(
    `SELECT p.*, ci.name as city_name FROM properties p JOIN cities ci ON ci.id = p.city_id
     WHERE p.slug = ? AND p.verification_status = 'approved' AND p.is_active = 1 AND p.deleted_at IS NULL`,
    [req.params.slug]
  );
  const seo = prop
    ? {
        title: `${prop.name} (${prop.city_name}) — ${formatINR(prop.monthly_rent_paise)}/mo | SETTLO`,
        description: prop.description.slice(0, 155),
        keywords: `${prop.name}, ${prop.city_name} PG, student accommodation ${prop.city_name}, SETTLO`,
        robots: 'index, follow',
        ogType: 'product',
        jsonLd: {
          '@context': 'https://schema.org',
          '@type': 'LodgingBusiness',
          name: prop.name,
          description: prop.description,
          address: prop.address_line,
          priceRange: `${formatINR(prop.monthly_rent_paise)}/month`,
        },
      }
    : getSeoMetadata('/stays');
  return sendShell(req, res, { routePath: req.path, seo });
});

router.get('/food', (req, res) => {
  return sendShell(req, res, { routePath: '/food', seo: getSeoMetadata('/food') });
});

router.get('/mess/:slug', (req, res) => {
  const mess = queryOne(
    `SELECT m.*, ci.name as city_name FROM mess_providers m JOIN cities ci ON ci.id = m.city_id
     WHERE m.slug = ? AND m.verification_status = 'approved' AND m.is_active = 1 AND m.deleted_at IS NULL`,
    [req.params.slug]
  );
  const seo = mess
    ? {
        title: `${mess.name} (${mess.city_name}) — Daily Mess & Tiffin Plans | SETTLO`,
        description: mess.description.slice(0, 155),
        keywords: `${mess.name}, mess ${mess.city_name}, student tiffin, SETTLO`,
        robots: 'index, follow',
        ogType: 'restaurant',
        jsonLd: {
          '@context': 'https://schema.org',
          '@type': 'FoodEstablishment',
          name: mess.name,
          description: mess.description,
          address: mess.address_line,
        },
      }
    : getSeoMetadata('/food');
  return sendShell(req, res, { routePath: req.path, seo });
});

router.get('/cities/:slug', (req, res) => {
  const city = queryOne('SELECT * FROM cities WHERE slug = ? AND is_active = 1', [req.params.slug]);
  if (!city) return sendShell(req, res, { routePath: req.path, seo: getSeoMetadata('/stays') });
  const properties = queryAll("SELECT id, name, slug, monthly_rent_paise FROM properties WHERE city_id = ? AND verification_status = 'approved' AND is_active = 1 AND deleted_at IS NULL", [city.id]);
  const messes = queryAll("SELECT id, name, slug, dietary_type FROM mess_providers WHERE city_id = ? AND verification_status = 'approved' AND is_active = 1 AND deleted_at IS NULL", [city.id]);
  const seo = {
    title: `Student PGs, Hostels & Mess Services in ${city.name} | SETTLO`,
    description: `Compare verified student accommodation and daily mess subscriptions in ${city.name} on SETTLO.`,
    keywords: `PG in ${city.name}, hostel in ${city.name}, tiffin service ${city.name}, SETTLO`,
    robots: 'index, follow',
  };
  return sendShell(req, res, {
    routePath: req.path,
    seo,
    ssrContent: buildCollegeCitySsr({ title: `Student Living in ${city.name}`, subtitle: `Verified PGs, hostels, and daily mess services across ${city.name}.`, properties, messes }),
  });
});

router.get('/colleges/:slug', (req, res) => {
  const college = queryOne(
    `SELECT col.*, ci.name as city_name FROM colleges col JOIN cities ci ON ci.id = col.city_id WHERE col.slug = ? AND col.is_active = 1`,
    [req.params.slug]
  );
  if (!college) return sendShell(req, res, { routePath: req.path, seo: getSeoMetadata('/stays') });
  const properties = queryAll("SELECT id, name, slug, monthly_rent_paise FROM properties WHERE city_id = ? AND verification_status = 'approved' AND is_active = 1 AND deleted_at IS NULL", [college.city_id]);
  const messes = queryAll("SELECT id, name, slug, dietary_type FROM mess_providers WHERE city_id = ? AND verification_status = 'approved' AND is_active = 1 AND deleted_at IS NULL", [college.city_id]);
  const seo = {
    title: `PGs, Hostels & Tiffins Near ${college.short_name || college.name}, ${college.city_name} | SETTLO`,
    description: `Find verified PGs, hostels, mess kitchens, and roommates near ${college.name}, ${college.city_name}.`,
    keywords: `PG near ${college.short_name || college.name}, hostel near ${college.name}, tiffin ${college.city_name}, SETTLO`,
    robots: 'index, follow',
  };
  return sendShell(req, res, {
    routePath: req.path,
    seo,
    ssrContent: buildCollegeCitySsr({ title: `Student Ecosystem Near ${college.name}`, subtitle: college.address, properties, messes }),
  });
});

router.get('/blog', (req, res) => {
  return sendShell(req, res, { routePath: '/blog', seo: getSeoMetadata('/blog'), ssrContent: buildBlogIndexSsr() });
});

router.get('/blog/:slug', (req, res) => {
  const blog = queryOne(
    `SELECT b.*, bc.name as category_name FROM blogs b LEFT JOIN blog_categories bc ON bc.id = b.category_id WHERE b.slug = ? AND b.is_published = 1`,
    [req.params.slug]
  );
  if (!blog) return res.status(404).send(renderAppShell({ seo: { title: 'Article Not Found | SETTLO', description: '', keywords: '', robots: 'noindex' }, ssrContent: '<div class="max-w-xl mx-auto p-12 text-center"><h1 class="text-2xl font-bold">Article not found</h1><a href="/blog" class="settlo-btn settlo-btn-primary mt-4">Back to Guides</a></div>' }));
  const seo = {
    title: blog.meta_title,
    description: blog.meta_description,
    keywords: blog.meta_keywords,
    robots: 'index, follow',
    ogType: 'article',
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: blog.title,
      description: blog.meta_description,
      author: { '@type': 'Organization', name: blog.author_name },
      datePublished: blog.published_at,
    },
  };
  return sendShell(req, res, { routePath: req.path, seo, ssrContent: buildBlogPostSsr(blog) });
});

router.get('/legal/:slug', (req, res) => {
  const lp = queryOne('SELECT * FROM legal_pages WHERE slug = ?', [req.params.slug]);
  if (!lp) return res.status(404).send(renderAppShell({ seo: { title: 'Document Not Found | SETTLO', description: '', keywords: '', robots: 'noindex' } }));
  const seo = {
    title: lp.meta_title,
    description: lp.meta_description,
    keywords: `SETTLO, ${lp.title}`,
    robots: 'index, follow',
  };
  return sendShell(req, res, { routePath: req.path, seo, ssrContent: buildLegalSsr(lp) });
});

// Public interactive feature routes
for (const pathKey of ['/build-my-life', '/roommates', '/requests', '/share/:token', '/support']) {
  router.get(pathKey, (req, res) => sendShell(req, res, { routePath: pathKey, seo: getSeoMetadata(pathKey) }));
}

// Private / Authenticated / Checkout routes MUST NOT be indexed by search engines
const PRIVATE_ROUTES = [
  '/login',
  '/register',
  '/forgot-password',
  '/reset-password',
  '/verify-email',
  '/onboarding',
  '/saved',
  '/compare',
  '/cart',
  '/checkout',
  '/account',
  '/notifications',
  '/provider',
  '/admin',
];
for (const privPath of PRIVATE_ROUTES) {
  router.get(privPath, (req, res) => {
    return sendShell(req, res, {
      routePath: privPath,
      seo: {
        title: 'SETTLO Account & Operations',
        description: 'SETTLO authenticated marketplace workspace.',
        keywords: 'SETTLO',
        robots: 'noindex, nofollow',
      },
    });
  });
}

module.exports = router;
