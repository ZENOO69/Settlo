const { queryAll, queryOne } = require('../db/connection');
const { escapeHtml, formatINR, formatIST } = require('../middleware/validate');

function renderMarkdownLite(md) {
  if (!md) return '';
  const lines = String(md).split(/\r?\n/);
  const html = [];
  let inList = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      if (inList) {
        html.push('</ul>');
        inList = false;
      }
      continue;
    }
    if (line.startsWith('### ')) {
      if (inList) { html.push('</ul>'); inList = false; }
      html.push(`<h3 class="text-xl font-bold mt-6 mb-2 text-[#191919]">${escapeHtml(line.slice(4))}</h3>`);
    } else if (line.startsWith('## ')) {
      if (inList) { html.push('</ul>'); inList = false; }
      html.push(`<h2 class="text-2xl font-bold mt-8 mb-3 text-[#191919]">${escapeHtml(line.slice(3))}</h2>`);
    } else if (line.startsWith('# ')) {
      if (inList) { html.push('</ul>'); inList = false; }
      html.push(`<h1 class="text-3xl sm:text-4xl font-extrabold mb-4 text-[#191919]">${escapeHtml(line.slice(2))}</h1>`);
    } else if (line.startsWith('- ') || /^\d+\.\s/.test(line)) {
      if (!inList) {
        html.push('<ul class="list-disc pl-6 space-y-2 my-3 text-[#524D47]">');
        inList = true;
      }
      const text = line.replace(/^(-\s+|\d+\.\s+)/, '');
      const formatted = escapeHtml(text).replace(/\*\*(.+?)\*\*/g, '<strong class="text-[#191919]">$1</strong>');
      html.push(`<li>${formatted}</li>`);
    } else {
      if (inList) { html.push('</ul>'); inList = false; }
      const formatted = escapeHtml(line).replace(/\*\*(.+?)\*\*/g, '<strong class="text-[#191919]">$1</strong>');
      html.push(`<p class="leading-relaxed text-[#524D47] my-3">${formatted}</p>`);
    }
  }
  if (inList) html.push('</ul>');
  return html.join('\n');
}

function getSeoMetadata(routePath, fallback = {}) {
  const row = queryOne('SELECT * FROM seo_metadata WHERE route_path = ?', [routePath]);
  return {
    title: row?.meta_title || fallback.title || 'SETTLO — Student Living & Relocation Marketplace',
    description: row?.meta_description || fallback.description || 'Discover verified student PGs, hostels, daily mess menus, monthly tiffins, roommates, and living budgets in India.',
    keywords: row?.meta_keywords || fallback.keywords || 'SETTLO, student PG, hostels, tiffin service, mess subscription, roommate finder',
    robots: row?.robots_directive || fallback.robots || 'index, follow',
    ogType: fallback.ogType || 'website',
    jsonLd: fallback.jsonLd || null,
  };
}

function buildBlogIndexSsr() {
  const blogs = queryAll(
    `SELECT b.*, bc.name as category_name FROM blogs b LEFT JOIN blog_categories bc ON bc.id = b.category_id
     WHERE b.is_published = 1 ORDER BY b.published_at DESC`
  );
  return `
    <section class="max-w-6xl mx-auto px-4 py-12" data-ssr-view="blog-index">
      <div class="mb-8">
        <span class="inline-block px-3 py-1 rounded-full bg-[#FFD76A] border-2 border-[#191919] text-xs font-bold uppercase tracking-wider mb-3">SETTLO Editorial</span>
        <h1 class="text-4xl font-extrabold text-[#191919]">Student Living Playbooks &amp; Relocation Guides</h1>
        <p class="text-[#524D47] mt-2 max-w-2xl">Actionable breakdowns on true monthly PG costs, mess vs tiffin math, deposit checklists, and roommate compatibility across Indian campus hubs.</p>
      </div>
      <div class="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
        ${blogs.map((b) => `
          <article class="settlo-card settlo-card-interactive p-6 flex flex-col justify-between">
            <div>
              <div class="text-xs font-bold uppercase tracking-wider text-[#174C3C] mb-2">${escapeHtml(b.category_name || 'Guide')} · ${b.reading_minutes} min read</div>
              <h2 class="text-xl font-bold text-[#191919] mb-2"><a href="/blog/${escapeHtml(b.slug)}" class="hover:text-[#F45D32]">${escapeHtml(b.title)}</a></h2>
              <p class="text-sm text-[#524D47]">${escapeHtml(b.excerpt)}</p>
            </div>
            <div class="mt-5 pt-4 border-t border-black/10 flex items-center justify-between text-xs text-[#524D47]">
              <span>${escapeHtml(b.author_name)}</span>
              <a href="/blog/${escapeHtml(b.slug)}" class="font-bold text-[#F45D32]">Read guide →</a>
            </div>
          </article>
        `).join('')}
      </div>
    </section>
  `;
}

function buildBlogPostSsr(blog) {
  return `
    <article class="max-w-3xl mx-auto px-4 py-12" data-ssr-view="blog-post">
      <a href="/blog" class="text-sm font-bold text-[#174C3C] hover:text-[#F45D32]">← All Student Guides</a>
      <div class="mt-4 mb-6">
        <span class="inline-block px-3 py-1 rounded-full bg-[#E1EFEA] text-[#174C3C] text-xs font-bold uppercase">${escapeHtml(blog.category_name || 'Student Living')}</span>
        <h1 class="text-3xl sm:text-5xl font-extrabold text-[#191919] mt-3 leading-tight">${escapeHtml(blog.title)}</h1>
        <p class="text-sm text-[#524D47] mt-3">By ${escapeHtml(blog.author_name)} · ${blog.reading_minutes} min read · Updated ${escapeHtml(formatIST(blog.published_at || blog.updated_at))}</p>
      </div>
      <div class="settlo-card p-6 sm:p-10">
        ${renderMarkdownLite(blog.content_markdown)}
      </div>
    </article>
  `;
}

function buildLegalSsr(legalPage) {
  return `
    <section class="max-w-3xl mx-auto px-4 py-12" data-ssr-view="legal-page">
      <div class="mb-4 text-xs font-bold uppercase tracking-wider text-[#174C3C]">Version ${escapeHtml(legalPage.version)} · Updated ${escapeHtml(formatIST(legalPage.updated_at))}</div>
      <div class="settlo-card p-6 sm:p-10">
        ${renderMarkdownLite(legalPage.content_markdown)}
      </div>
    </section>
  `;
}

function buildCollegeCitySsr({ title, subtitle, properties, messes }) {
  return `
    <section class="max-w-6xl mx-auto px-4 py-10" data-ssr-view="location-hub">
      <h1 class="text-3xl sm:text-4xl font-extrabold text-[#191919]">${escapeHtml(title)}</h1>
      <p class="text-[#524D47] mt-2">${escapeHtml(subtitle)}</p>
      <div class="grid md:grid-cols-2 gap-6 mt-8">
        <div class="settlo-card p-6">
          <h2 class="text-xl font-bold mb-3">Approved Stays Nearby (${properties.length})</h2>
          ${properties.length === 0
            ? '<p class="text-sm text-[#524D47]">No approved stays in this hub yet. Post your requirement in <a href="/requests" class="text-[#F45D32] font-bold">Reverse Marketplace</a>.</p>'
            : `<ul class="space-y-3">${properties.map((p) => `<li class="flex justify-between items-center border-b border-black/10 pb-2"><a href="/stays/${escapeHtml(p.slug)}" class="font-bold text-[#191919] hover:text-[#F45D32]">${escapeHtml(p.name)}</a><span class="font-bold text-[#174C3C]">${formatINR(p.monthly_rent_paise)}/mo</span></li>`).join('')}</ul>`}
        </div>
        <div class="settlo-card p-6">
          <h2 class="text-xl font-bold mb-3">Verified Mess &amp; Tiffin Kitchens (${messes.length})</h2>
          ${messes.length === 0
            ? '<p class="text-sm text-[#524D47]">No approved mess providers listed in this area yet.</p>'
            : `<ul class="space-y-3">${messes.map((m) => `<li class="flex justify-between items-center border-b border-black/10 pb-2"><a href="/mess/${escapeHtml(m.slug)}" class="font-bold text-[#191919] hover:text-[#F45D32]">${escapeHtml(m.name)}</a><span class="text-xs uppercase font-bold px-2 py-1 rounded bg-[#FFF3CC]">${escapeHtml(m.dietary_type.replace(/_/g, ' '))}</span></li>`).join('')}</ul>`}
        </div>
      </div>
    </section>
  `;
}

module.exports = {
  renderMarkdownLite,
  getSeoMetadata,
  buildBlogIndexSsr,
  buildBlogPostSsr,
  buildLegalSsr,
  buildCollegeCitySsr,
};
