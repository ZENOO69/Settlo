import { apiFetch, escapeHtml, formatINR, formatIST, state } from '../api.js';
import { onRealtime } from '../socket.js';
import { initIcons, renderEmptyState, toast } from '../ui.js';

export async function renderAdminPage(container, navigate) {
  if (!state.user || !state.user.roles.includes('admin')) {
    container.innerHTML = `<section class="max-w-xl mx-auto p-10">${renderEmptyState({ icon: 'shield-alert', title: 'Administrator Access Required', message: 'Sign in with an administrator account to access operations, moderation, and CMS.', ctaLabel: 'Login', ctaHref: '/login' })}</section>`;
    initIcons();
    return;
  }

  if (state.user.mustChangePassword) {
    toast('Change your initial admin password in Account before administering the platform.', 'warning');
    return navigate('/account');
  }

  async function loadAdmin() {
    const [ov, provs, listings, cms, analytics, logs] = await Promise.all([
      apiFetch('/api/admin/overview'),
      apiFetch('/api/admin/providers'),
      apiFetch('/api/admin/listings/pending'),
      apiFetch('/api/admin/cms'),
      apiFetch('/api/admin/analytics?granularity=daily'),
      apiFetch('/api/admin/audit-logs'),
    ]);
    const m = ov.metrics;

    container.innerHTML = `
      <section class="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-8">
        <div class="flex flex-wrap justify-between items-center gap-4">
          <div>
            <span class="px-3 py-1 rounded-full bg-[#191919] text-[#FFD76A] text-xs font-extrabold uppercase">Admin Command Center</span>
            <h1 class="text-3xl font-extrabold mt-2">Platform Operations, Moderation &amp; CMS</h1>
          </div>
          <div class="flex flex-wrap gap-2">
            <a href="/api/admin/analytics?granularity=daily&format=csv" class="settlo-btn settlo-btn-ghost text-xs">Export CSV Report</a>
            <button id="adm-backup-btn" type="button" class="settlo-btn settlo-btn-forest text-xs">Create SQLite Backup</button>
          </div>
        </div>

        <!-- Real Database KPIs -->
        <div class="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
          ${[
            ['Users', m.totalUsers],
            ['Providers', `${m.approvedProviders}/${m.totalProviders}`],
            ['Pending Reviews', m.pendingVerifications],
            ['Properties', m.totalProperties],
            ['Open Beds', m.availableBeds],
            ['GMV', formatINR(m.grossBookingValuePaise)],
            ['Open Tickets', m.openComplaints],
          ].map(([label, val]) => `
            <div class="settlo-card p-4 bg-white">
              <div class="text-[11px] font-bold uppercase text-[#524D47]">${escapeHtml(label)}</div>
              <div class="text-xl font-extrabold text-[#191919] mt-1">${escapeHtml(String(val))}</div>
            </div>
          `).join('')}
        </div>

        <!-- Pending Provider & Listing Verifications -->
        <div class="grid lg:grid-cols-2 gap-6">
          <div class="settlo-card p-6 bg-white space-y-3">
            <h2 class="text-xl font-extrabold">Provider Verifications (${provs.providers.length})</h2>
            ${provs.providers.map((pr) => `
              <div class="p-3 rounded-xl bg-[#FFF8F0] border border-black/10 text-xs space-y-2">
                <div class="flex justify-between">
                  <strong>${escapeHtml(pr.business_name)} (${escapeHtml(pr.category)})</strong>
                  <span class="uppercase font-extrabold text-[#174C3C]">${escapeHtml(pr.verification_status)}</span>
                </div>
                <div>Owner: ${escapeHtml(pr.owner_name)} · City: ${escapeHtml(pr.city_name)}</div>
                ${pr.documents.length > 0 ? `<div class="flex flex-wrap gap-2">${pr.documents.map((d) => `<a href="/api/providers/documents/${d.id}/download" target="_blank" class="underline text-[#F45D32] font-bold">Inspect ${escapeHtml(d.doc_type)}</a>`).join('')}</div>` : '<div>No docs uploaded yet</div>'}
                <div class="flex gap-2">
                  <button type="button" data-prov-id="${pr.id}" data-prov-act="approved" class="settlo-btn settlo-btn-forest text-xs py-1 px-3 min-h-[32px]">Approve</button>
                  <button type="button" data-prov-id="${pr.id}" data-prov-act="rejected" class="settlo-btn settlo-btn-ghost text-xs py-1 px-3 min-h-[32px]">Reject</button>
                </div>
              </div>
            `).join('') || '<p class="text-xs text-[#524D47]">No provider applications.</p>'}
          </div>

          <div class="settlo-card p-6 bg-white space-y-3">
            <h2 class="text-xl font-extrabold">Property &amp; Mess Moderation</h2>
            ${listings.properties.map((p) => `
              <div class="p-3 rounded-xl bg-[#FFF8F0] border border-black/10 text-xs flex justify-between items-center gap-2">
                <div>
                  <strong>Property: ${escapeHtml(p.name)}</strong> (${escapeHtml(p.city_name)})
                  <div>${formatINR(p.monthly_rent_paise)}/mo · Status: <strong>${escapeHtml(p.verification_status)}</strong></div>
                </div>
                <div class="flex gap-1">
                  <button type="button" data-mod-prop="${p.id}" data-st="approved" class="settlo-btn settlo-btn-forest text-xs py-1 px-2 min-h-[30px]">Approve</button>
                  <button type="button" data-mod-prop="${p.id}" data-st="rejected" class="settlo-btn settlo-btn-primary text-xs py-1 px-2 min-h-[30px]">Reject</button>
                </div>
              </div>
            `).join('')}
            ${listings.messes.map((ms) => `
              <div class="p-3 rounded-xl bg-[#FFF3CC]/50 border border-black/10 text-xs flex justify-between items-center gap-2">
                <div>
                  <strong>Mess: ${escapeHtml(ms.name)}</strong> (${escapeHtml(ms.city_name)}) · <strong>${escapeHtml(ms.verification_status)}</strong>
                </div>
                <div class="flex gap-1">
                  <button type="button" data-mod-mess="${ms.id}" data-st="approved" class="settlo-btn settlo-btn-forest text-xs py-1 px-2 min-h-[30px]">Approve</button>
                  <button type="button" data-mod-mess="${ms.id}" data-st="rejected" class="settlo-btn settlo-btn-primary text-xs py-1 px-2 min-h-[30px]">Reject</button>
                </div>
              </div>
            `).join('')}
          </div>
        </div>

        <!-- Dynamic CMS (Create Blogs, Banners, Coupons) -->
        <div class="grid lg:grid-cols-2 gap-6">
          <form id="adm-blog-form" class="settlo-card p-6 bg-white space-y-3">
            <h2 class="text-xl font-extrabold">Publish SEO Blog Post (${cms.blogs.length} total)</h2>
            <input id="ab-title" type="text" placeholder="Article Headline" class="settlo-input" required>
            <input id="ab-excerpt" type="text" placeholder="SEO Excerpt / Meta Description" class="settlo-input" required>
            <input id="ab-kw" type="text" placeholder="Comma-separated Meta Keywords" class="settlo-input" required>
            <textarea id="ab-md" rows="4" placeholder="Markdown content..." class="settlo-input" required></textarea>
            <button type="submit" class="settlo-btn settlo-btn-primary w-full">Publish Blog Article</button>
          </form>

          <div class="space-y-4">
            <form id="adm-banner-form" class="settlo-card p-6 bg-white space-y-3">
              <h2 class="text-xl font-extrabold">Add Homepage Promotional Banner</h2>
              <input id="bn-title" type="text" placeholder="Banner Headline" class="settlo-input" required>
              <input id="bn-sub" type="text" placeholder="Subtitle" class="settlo-input">
              <div class="grid grid-cols-2 gap-2">
                <input id="bn-cta" type="text" placeholder="CTA Label" class="settlo-input">
                <input id="bn-link" type="text" placeholder="/stays" class="settlo-input">
              </div>
              <button type="submit" class="settlo-btn settlo-btn-forest w-full">Publish Banner</button>
            </form>

            <div class="settlo-card p-5 bg-white">
              <h3 class="font-extrabold text-sm mb-2">Recent Admin Audit Logs (${logs.logs.length})</h3>
              <div class="max-h-40 overflow-y-auto space-y-1 text-[11px] text-[#524D47]">
                ${logs.logs.slice(0, 10).map((l) => `<div><strong>${escapeHtml(l.action)}</strong> on ${escapeHtml(l.target_type)} #${l.target_id || '-'} · ${formatIST(l.created_at)}</div>`).join('')}
              </div>
            </div>
          </div>
        </div>
      </section>
    `;

    container.querySelector('#adm-backup-btn')?.addEventListener('click', async () => {
      const res = await apiFetch('/api/admin/backup', { method: 'POST' });
      toast(`Backup created: ${res.file}`, 'success');
    });

    container.querySelectorAll('[data-prov-id]').forEach((b) => {
      b.addEventListener('click', async () => {
        await apiFetch(`/api/admin/providers/${b.dataset.provId}/review`, { method: 'POST', body: { status: b.dataset.provAct } });
        toast(`Provider ${b.dataset.provAct}.`, 'success');
        loadAdmin();
      });
    });

    container.querySelectorAll('[data-mod-prop]').forEach((b) => {
      b.addEventListener('click', async () => {
        await apiFetch(`/api/admin/properties/${b.dataset.modProp}/moderate`, { method: 'POST', body: { status: b.dataset.st } });
        toast(`Property ${b.dataset.st}.`, 'success');
        loadAdmin();
      });
    });

    container.querySelectorAll('[data-mod-mess]').forEach((b) => {
      b.addEventListener('click', async () => {
        await apiFetch(`/api/admin/messes/${b.dataset.modMess}/moderate`, { method: 'POST', body: { status: b.dataset.st } });
        toast(`Mess ${b.dataset.st}.`, 'success');
        loadAdmin();
      });
    });

    container.querySelector('#adm-blog-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      await apiFetch('/api/admin/cms/blogs', {
        method: 'POST',
        body: {
          title: container.querySelector('#ab-title').value,
          excerpt: container.querySelector('#ab-excerpt').value,
          metaKeywords: container.querySelector('#ab-kw').value,
          contentMarkdown: container.querySelector('#ab-md').value,
        },
      });
      toast('SEO Blog published!', 'success');
      loadAdmin();
    });

    container.querySelector('#adm-banner-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      await apiFetch('/api/admin/cms/banners', {
        method: 'POST',
        body: {
          title: container.querySelector('#bn-title').value,
          subtitle: container.querySelector('#bn-sub').value,
          ctaLabel: container.querySelector('#bn-cta').value,
          ctaLink: container.querySelector('#bn-link').value,
        },
      });
      toast('Homepage banner saved!', 'success');
      loadAdmin();
    });

    initIcons();
  }

  await loadAdmin();
  const off1 = onRealtime('provider:registered', () => loadAdmin());
  const off2 = onRealtime('listing:pending', () => loadAdmin());
  return () => { off1(); off2(); };
}
