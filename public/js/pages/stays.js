import { apiFetch, escapeHtml, formatINR, formatIST, state } from '../api.js';
import { renderInteractiveMap } from '../location.js';
import { onRealtime, subscribeListing } from '../socket.js';
import { initIcons, renderEmptyState, renderErrorState, toast } from '../ui.js';

export async function renderStaysPage(container, navigate, queryString) {
  const qs = new URLSearchParams(queryString || '');
  const cities = state.bootstrap?.cities || [];
  const colleges = state.bootstrap?.colleges || [];

  container.innerHTML = `
    <section class="max-w-7xl mx-auto px-4 sm:px-6 py-8">
      <div class="flex flex-wrap items-center justify-between gap-4 mb-6">
        <div>
          <h1 class="text-3xl sm:text-4xl font-extrabold text-[#191919]">Find Verified Stays</h1>
          <p class="text-sm text-[#524D47]">Live bed counts, upfront refundable deposits, and zero fabricated listings.</p>
        </div>
        <div class="flex items-center gap-2">
          <a href="/compare" data-nav class="settlo-btn settlo-btn-ghost text-xs">Compare Saved Properties</a>
          <a href="/requests" data-nav class="settlo-btn settlo-btn-forest text-xs">Post Requirement</a>
        </div>
      </div>

      <!-- Filter Bar with URL Persistence -->
      <form id="stays-filter-form" class="settlo-card p-4 bg-white mb-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
        <div>
          <label class="block text-xs font-bold mb-1">Search</label>
          <input id="sf-q" type="text" value="${escapeHtml(qs.get('q') || '')}" placeholder="Name, locality..." class="settlo-input">
        </div>
        <div>
          <label class="block text-xs font-bold mb-1">City</label>
          <select id="sf-city" class="settlo-input">
            <option value="">All Cities</option>
            ${cities.map((c) => `<option value="${c.id}" ${qs.get('cityId') === String(c.id) ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
          </select>
        </div>
        <div>
          <label class="block text-xs font-bold mb-1">College</label>
          <select id="sf-college" class="settlo-input">
            <option value="">Any College</option>
            ${colleges.map((col) => `<option value="${col.id}" ${qs.get('collegeId') === String(col.id) ? 'selected' : ''}>${escapeHtml(col.short_name || col.name)}</option>`).join('')}
          </select>
        </div>
        <div>
          <label class="block text-xs font-bold mb-1">Category &amp; Sharing</label>
          <div class="flex gap-2">
            <select id="sf-category" class="settlo-input">
              <option value="">Type</option>
              <option value="pg" ${qs.get('category') === 'pg' ? 'selected' : ''}>PG</option>
              <option value="hostel" ${qs.get('category') === 'hostel' ? 'selected' : ''}>Hostel</option>
              <option value="flat" ${qs.get('category') === 'flat' ? 'selected' : ''}>Flat</option>
              <option value="coliving" ${qs.get('category') === 'coliving' ? 'selected' : ''}>Co-living</option>
            </select>
            <select id="sf-sharing" class="settlo-input">
              <option value="">Beds</option>
              <option value="1" ${qs.get('sharing') === '1' ? 'selected' : ''}>1</option>
              <option value="2" ${qs.get('sharing') === '2' ? 'selected' : ''}>2</option>
              <option value="3" ${qs.get('sharing') === '3' ? 'selected' : ''}>3</option>
            </select>
          </div>
        </div>
        <div>
          <label class="block text-xs font-bold mb-1">Max Rent (₹/mo)</label>
          <input id="sf-max-rent" type="number" min="1000" step="500" value="${qs.get('maxRentPaise') ? Math.round(Number(qs.get('maxRentPaise')) / 100) : ''}" placeholder="Any" class="settlo-input">
        </div>
        <div class="flex gap-2">
          <button type="submit" class="settlo-btn settlo-btn-primary flex-1 text-xs">Apply</button>
          <button id="sf-clear" type="button" class="settlo-btn settlo-btn-ghost text-xs px-3">Clear</button>
        </div>
      </form>

      <div class="grid lg:grid-cols-12 gap-6 items-start">
        <div id="stays-results-col" class="lg:col-span-7 space-y-4">
          <div class="skeleton h-40"></div>
          <div class="skeleton h-40"></div>
        </div>
        <div class="lg:col-span-5 lg:sticky lg:top-24">
          <div id="stays-map-box" class="h-[420px]"></div>
        </div>
      </div>
    </section>
  `;

  initIcons();

  async function fetchAndRender(bounds = null) {
    const params = new URLSearchParams(window.location.search);
    if (bounds) {
      params.set('minLat', bounds.minLat.toFixed(6));
      params.set('maxLat', bounds.maxLat.toFixed(6));
      params.set('minLng', bounds.minLng.toFixed(6));
      params.set('maxLng', bounds.maxLng.toFixed(6));
    }

    const col = container.querySelector('#stays-results-col');
    try {
      const data = await apiFetch(`/api/properties?${params.toString()}`);
      const props = data.properties || [];

      if (props.length === 0) {
        col.innerHTML = renderEmptyState({
          icon: 'home',
          title: 'No matching properties found',
          message: 'Try clearing some filters, expanding your rent cap, or post your requirement so verified PG owners send direct offers.',
          ctaLabel: 'Post Your Requirement',
          ctaHref: '/requests',
        });
      } else {
        col.innerHTML = `
          <div class="text-xs font-bold text-[#524D47] mb-2">Showing ${props.length} of ${data.pagination.total} verified properties</div>
          ${props.map((p) => `
            <article class="settlo-card settlo-card-interactive p-4 sm:p-5 grid sm:grid-cols-12 gap-4 items-center">
              <a href="/stays/${escapeHtml(p.slug)}" data-nav class="sm:col-span-4 h-36 rounded-2xl bg-[#F6ECE0] overflow-hidden block">
                ${p.primary_image
                  ? `<img src="${escapeHtml(p.primary_image)}" alt="${escapeHtml(p.name)}" class="w-full h-full object-cover" loading="lazy">`
                  : `<div class="w-full h-full flex items-center justify-center text-xs font-bold text-[#174C3C]">No photo uploaded</div>`}
              </a>
              <div class="sm:col-span-8">
                <div class="flex items-start justify-between gap-2">
                  <div>
                    <span class="text-[11px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-[#E1EFEA] text-[#174C3C]">${escapeHtml(p.category)} · ${escapeHtml(p.allowed_occupancy)}</span>
                    <h2 class="text-xl font-extrabold text-[#191919] mt-1"><a href="/stays/${escapeHtml(p.slug)}" data-nav class="hover:text-[#F45D32]">${escapeHtml(p.name)}</a></h2>
                    <p class="text-xs text-[#524D47]">${escapeHtml(p.locality_name || p.address_line)}, ${escapeHtml(p.city_name)}${p.distanceKm !== null ? ` · <strong>${p.distanceKm} km</strong> from selected target` : ''}</p>
                  </div>
                  <button type="button" data-save-prop="${p.id}" class="w-10 h-10 rounded-xl border border-black/15 flex items-center justify-center hover:bg-[#FFE7DF]" aria-label="Save property">
                    <i data-lucide="heart" class="w-4 h-4"></i>
                  </button>
                </div>

                <div class="mt-3 flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-black/10">
                  <div>
                    <div class="text-lg font-extrabold text-[#191919]">${formatINR(p.monthly_rent_paise)}<span class="text-xs font-normal text-[#524D47]">/mo rent</span></div>
                    <div class="text-[11px] text-[#524D47]">Est. fixed monthly: ${formatINR(p.estimatedMonthlyTotalPaise)} · Deposit: ${formatINR(p.security_deposit_paise)}${p.hasVariableUtilities ? ' (+ metered power)' : ''}</div>
                  </div>
                  <div class="flex gap-2">
                    <button type="button" data-compare-prop="${p.id}" class="settlo-btn settlo-btn-ghost text-xs py-1.5 px-3 min-h-[38px]">+ Compare</button>
                    <a href="/stays/${escapeHtml(p.slug)}" data-nav class="settlo-btn settlo-btn-primary text-xs py-1.5 px-3 min-h-[38px]">${p.available_beds_cached} Beds Open</a>
                  </div>
                </div>
              </div>
            </article>
          `).join('')}
        `;
      }

      col.querySelectorAll('[data-save-prop]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          if (!state.user) return navigate('/login');
          btn.classList.add('heart-pop');
          try {
            const res = await apiFetch('/api/marketplace/wishlist/toggle', { method: 'POST', body: { itemType: 'property', itemId: Number(btn.dataset.saveProp) } });
            toast(res.saved ? 'Saved to your shortlist.' : 'Removed from shortlist.', 'success');
          } catch (e) { toast(e.message, 'error'); }
        });
      });

      col.querySelectorAll('[data-compare-prop]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          if (!state.user) return navigate('/login');
          try {
            await apiFetch(`/api/properties/compare/${btn.dataset.compareProp}`, { method: 'POST' });
            toast('Added to side-by-side comparison.', 'success');
          } catch (e) { toast(e.message, 'warning'); }
        });
      });

      const selectedCity = cities.find((c) => String(c.id) === params.get('cityId')) || cities[0];
      renderInteractiveMap(container.querySelector('#stays-map-box'), {
        properties: props,
        centerLat: data.referenceCollege?.latitude || selectedCity?.latitude,
        centerLng: data.referenceCollege?.longitude || selectedCity?.longitude,
        onSearchArea: (b) => fetchAndRender(b),
        onSelectProperty: (p) => navigate(`/stays/${p.slug}`),
      });
      initIcons();
    } catch (err) {
      col.innerHTML = renderErrorState(err.message, 'retry-stays');
      col.querySelector('#retry-stays')?.addEventListener('click', () => fetchAndRender());
    }
  }

  container.querySelector('#stays-filter-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const params = new URLSearchParams();
    const q = container.querySelector('#sf-q').value.trim();
    const cityId = container.querySelector('#sf-city').value;
    const collegeId = container.querySelector('#sf-college').value;
    const cat = container.querySelector('#sf-category').value;
    const sharing = container.querySelector('#sf-sharing').value;
    const maxRent = container.querySelector('#sf-max-rent').value;
    if (q) params.set('q', q);
    if (cityId) params.set('cityId', cityId);
    if (collegeId) params.set('collegeId', collegeId);
    if (cat) params.set('category', cat);
    if (sharing) params.set('sharing', sharing);
    if (maxRent) params.set('maxRentPaise', String(Number(maxRent) * 100));
    navigate(`/stays?${params.toString()}`);
  });

  container.querySelector('#sf-clear')?.addEventListener('click', () => navigate('/stays'));

  await fetchAndRender();
  const off1 = onRealtime('property:approved', () => fetchAndRender());
  const off2 = onRealtime('property:removed', () => fetchAndRender());
  const off3 = onRealtime('property:price_changed', () => fetchAndRender());
  const off4 = onRealtime('bed:availability_changed', () => fetchAndRender());
  return () => { off1(); off2(); off3(); off4(); };
}

export async function renderPropertyDetailPage(container, navigate, slug) {
  container.innerHTML = `<div class="max-w-6xl mx-auto px-4 py-10"><div class="skeleton h-80 w-full"></div></div>`;

  let currentPropertyId = null;
  let loadedPriceSnapshot = null;

  async function loadDetail(showLiveAlert = false) {
    try {
      const data = await apiFetch(`/api/properties/${encodeURIComponent(slug)}`);
      const p = data.property;
      currentPropertyId = p.id;
      subscribeListing('property', p.id);

      const priceChangedWhileViewing = loadedPriceSnapshot !== null &&
        (loadedPriceSnapshot.rent !== p.monthly_rent_paise || loadedPriceSnapshot.beds !== p.available_beds_cached);
      loadedPriceSnapshot = { rent: p.monthly_rent_paise, beds: p.available_beds_cached };

      container.innerHTML = `
        <section class="max-w-6xl mx-auto px-4 sm:px-6 py-8">
          <a href="/stays" data-nav class="text-sm font-bold text-[#174C3C] hover:text-[#F45D32]">← Back to Stays</a>

          <div id="live-update-banner" class="${showLiveAlert || priceChangedWhileViewing ? '' : 'hidden'} mt-4 p-4 rounded-2xl bg-[#FFD76A] border-2 border-[#191919] text-sm font-extrabold flex items-center justify-between">
            <span>Live update: Property pricing or bed availability just changed from the owner dashboard!</span>
          </div>

          <div class="mt-4 grid lg:grid-cols-12 gap-8 items-start">
            <div class="lg:col-span-8 space-y-6">
              <!-- Gallery -->
              <div class="settlo-card p-3 bg-white">
                <div class="grid sm:grid-cols-3 gap-3">
                  <div class="sm:col-span-2 h-64 sm:h-80 rounded-2xl bg-[#F6ECE0] overflow-hidden">
                    ${data.images[0]
                      ? `<img src="${escapeHtml(data.images[0].url)}" alt="${escapeHtml(data.images[0].alt_text)}" class="w-full h-full object-cover">`
                      : `<div class="w-full h-full flex items-center justify-center font-bold text-[#174C3C]">No photos uploaded by owner yet</div>`}
                  </div>
                  <div class="grid grid-cols-2 sm:grid-cols-1 gap-3">
                    ${data.images.slice(1, 3).map((img) => `
                      <img src="${escapeHtml(img.url)}" alt="${escapeHtml(img.alt_text)}" class="w-full h-32 sm:h-[154px] rounded-2xl object-cover">
                    `).join('') || `<div class="rounded-2xl bg-[#FFF8F0] border border-black/10 flex items-center justify-center text-xs text-[#524D47] p-4 text-center">Verified Owner: ${escapeHtml(p.business_name)}</div>`}
                  </div>
                </div>
              </div>

              <!-- Title & Key Attributes -->
              <div class="settlo-card p-6 bg-white">
                <div class="flex flex-wrap items-center gap-2 mb-2">
                  <span class="px-3 py-1 rounded-full bg-[#174C3C] text-[#FFF8F0] text-xs font-extrabold uppercase">Admin Verified · ${escapeHtml(p.category)}</span>
                  <span class="px-3 py-1 rounded-full bg-[#FFF3CC] border border-[#191919] text-xs font-bold uppercase">${escapeHtml(p.allowed_occupancy)}</span>
                  <span class="px-3 py-1 rounded-full bg-[#FFE7DF] text-[#F45D32] text-xs font-extrabold" id="live-beds-badge">${p.available_beds_cached} Beds Available</span>
                </div>
                <h1 class="text-3xl sm:text-4xl font-extrabold text-[#191919]">${escapeHtml(p.name)}</h1>
                <p class="text-sm text-[#524D47] mt-1">${escapeHtml(p.address_line)}, ${escapeHtml(p.city_name)} - ${escapeHtml(p.pincode)}</p>
                <p class="mt-4 text-[#191919] leading-relaxed">${escapeHtml(p.description)}</p>

                <!-- Amenities -->
                ${data.amenities.length > 0 ? `
                  <h2 class="text-lg font-extrabold mt-6 mb-2">Amenities</h2>
                  <div class="flex flex-wrap gap-2">
                    ${data.amenities.map((a) => `<span class="px-3 py-1.5 rounded-xl bg-[#FFF8F0] border border-black/15 text-xs font-bold">${escapeHtml(a.amenity_label)}</span>`).join('')}
                  </div>
                ` : ''}

                <!-- Rules & Curfew -->
                <div class="mt-6 grid sm:grid-cols-2 gap-4 pt-5 border-t border-black/10 text-sm">
                  <div>
                    <div class="font-extrabold text-[#191919]">Curfew &amp; House Rules</div>
                    <p class="text-xs text-[#524D47] mt-1">Curfew: <strong>${escapeHtml(p.curfew_time || 'Not specified')}</strong></p>
                    <ul class="mt-2 space-y-1 text-xs text-[#524D47]">
                      ${data.rules.map((r) => `<li>• ${escapeHtml(r.rule_text)}</li>`).join('') || '<li>• Standard house discipline applies.</li>'}
                    </ul>
                  </div>
                  <div>
                    <div class="font-extrabold text-[#191919]">Cancellation Policy</div>
                    <p class="text-xs text-[#524D47] mt-1">${escapeHtml(p.cancellation_policy)}</p>
                  </div>
                </div>
              </div>

              <!-- Room Types & Live Beds -->
              <div class="settlo-card p-6 bg-white">
                <h2 class="text-xl font-extrabold mb-3">Rooms &amp; Live Bed Inventory</h2>
                ${data.roomTypes.length > 0 ? `
                  <div class="grid sm:grid-cols-2 gap-3 mb-4">
                    ${data.roomTypes.map((rt) => `
                      <div class="p-4 rounded-2xl border border-black/15 bg-[#FFF8F0]">
                        <div class="font-extrabold">${escapeHtml(rt.name)} (${rt.sharing_capacity}-sharing)</div>
                        <div class="text-sm font-bold text-[#F45D32] mt-1">${formatINR(rt.monthly_rent_paise)}/mo · Deposit ${formatINR(rt.security_deposit_paise)}</div>
                        <div class="text-xs text-[#174C3C] mt-1">${rt.available_beds} of ${rt.total_beds} beds open</div>
                      </div>
                    `).join('')}
                  </div>
                ` : ''}
                ${data.beds.length > 0 ? `
                  <div class="flex flex-wrap gap-2">
                    ${data.beds.map((b) => `
                      <span class="px-3 py-1.5 rounded-xl text-xs font-bold border ${b.status === 'available' ? 'bg-[#E1EFEA] border-[#174C3C] text-[#174C3C]' : 'bg-gray-100 border-gray-300 text-gray-500'}">
                        Room ${escapeHtml(b.room_number)} · ${escapeHtml(b.bed_code)} (${escapeHtml(b.status)})
                      </span>
                    `).join('')}
                  </div>
                ` : '<p class="text-xs text-[#524D47]">No individual beds added by provider yet.</p>'}
              </div>

              <!-- Nearby Colleges & Messes -->
              <div class="settlo-card p-6 bg-white">
                <h2 class="text-xl font-extrabold mb-3">Nearby Campuses &amp; Mess Kitchens</h2>
                <div class="grid sm:grid-cols-2 gap-4 text-xs">
                  <div>
                    <h3 class="font-bold text-[#174C3C] uppercase mb-2">Colleges</h3>
                    ${data.nearby.nearbyColleges.map((c) => `<div class="py-1 border-b border-black/5 flex justify-between"><span>${escapeHtml(c.short_name || c.name)}</span><strong>${c.distanceKm} km</strong></div>`).join('')}
                  </div>
                  <div>
                    <h3 class="font-bold text-[#F45D32] uppercase mb-2">Approved Messes</h3>
                    ${data.nearby.nearbyMesses.map((m) => `<div class="py-1 border-b border-black/5 flex justify-between"><a href="/mess/${escapeHtml(m.slug)}" data-nav class="underline">${escapeHtml(m.name)}</a><strong>${m.distanceKm} km</strong></div>`).join('') || '<p class="text-[#524D47]">No approved mess kitchens nearby yet.</p>'}
                  </div>
                </div>
              </div>

              <!-- Verified Resident Reviews -->
              <div class="settlo-card p-6 bg-white">
                <div class="flex flex-wrap items-center justify-between gap-2 mb-4">
                  <h2 class="text-xl font-extrabold">Resident Reviews (${data.ratingBreakdown?.total_reviews || 0})</h2>
                  ${data.ratingBreakdown?.overall ? `<span class="px-3 py-1 rounded-full bg-[#FFD76A] border border-[#191919] text-xs font-extrabold">★ ${data.ratingBreakdown.overall} Overall</span>` : ''}
                </div>
                ${data.reviews.length === 0
                  ? '<p class="text-sm text-[#524D47]">No resident reviews published yet.</p>'
                  : `<div class="space-y-4">
                      ${data.reviews.map((r) => `
                        <div class="p-4 rounded-2xl bg-[#FFF8F0] border border-black/10">
                          <div class="flex items-center justify-between text-xs">
                            <span class="font-extrabold">${escapeHtml(r.reviewer_name)} ${r.is_verified_stay ? '<span class="ml-1 px-2 py-0.5 rounded bg-[#174C3C] text-white">Verified Stay</span>' : ''}</span>
                            <span>★ ${r.rating_overall}</span>
                          </div>
                          <div class="font-bold text-sm mt-1">${escapeHtml(r.title)}</div>
                          <p class="text-xs text-[#524D47] mt-1">${escapeHtml(r.comment)}</p>
                        </div>
                      `).join('')}
                    </div>`}
                <form id="prop-review-form" class="mt-5 pt-4 border-t border-black/10 space-y-2">
                  <div class="text-sm font-extrabold">Write a Review</div>
                  <div class="grid sm:grid-cols-2 gap-2">
                    <input id="rev-title" type="text" placeholder="Review headline" class="settlo-input" required>
                    <select id="rev-rating" class="settlo-input">
                      <option value="5">5 - Excellent</option>
                      <option value="4">4 - Very Good</option>
                      <option value="3">3 - Okay</option>
                      <option value="2">2 - Needs Work</option>
                      <option value="1">1 - Poor</option>
                    </select>
                  </div>
                  <textarea id="rev-comment" rows="2" placeholder="Share real experience about water, Wi-Fi, cleanliness, and deposit return..." class="settlo-input" required></textarea>
                  <button type="submit" class="settlo-btn settlo-btn-ghost text-xs">Submit Review</button>
                </form>
              </div>
            </div>

            <!-- Sticky Booking & Transparent Cost Box -->
            <aside class="lg:col-span-4 lg:sticky lg:top-24 space-y-4">
              <div class="settlo-brutal-card p-6 bg-white">
                <div class="text-xs font-extrabold uppercase text-[#174C3C]">Transparent Monthly Pricing</div>
                <div class="text-3xl font-extrabold text-[#191919] mt-1" id="live-rent-display">${formatINR(p.monthly_rent_paise)}<span class="text-sm font-normal text-[#524D47]">/month</span></div>

                <dl class="mt-4 space-y-2 text-xs border-t border-b border-black/10 py-3">
                  <div class="flex justify-between"><dt>Refundable Security Deposit</dt><dd class="font-bold">${formatINR(p.security_deposit_paise)}</dd></div>
                  <div class="flex justify-between"><dt>Maintenance</dt><dd class="font-bold">${formatINR(p.maintenance_paise)}/mo</dd></div>
                  <div class="flex justify-between"><dt>Electricity</dt><dd class="font-bold">${escapeHtml(p.electricity_charge_type)}${p.electricity_rate_paise ? ` (${formatINR(p.electricity_rate_paise)})` : ''}</dd></div>
                  <div class="flex justify-between"><dt>Food Bundled</dt><dd class="font-bold">${p.food_included ? 'Yes' : 'Separate Mess'}</dd></div>
                </dl>

                <form id="book-bed-form" class="mt-4 space-y-3">
                  <div>
                    <label class="block text-xs font-bold mb-1">Select Bed</label>
                    <select id="bk-bed-id" class="settlo-input">
                      ${data.beds.filter((b) => b.status === 'available').map((b) => `<option value="${b.id}">Room ${escapeHtml(b.room_number)} · ${escapeHtml(b.bed_code)}</option>`).join('') || '<option value="">No beds open</option>'}
                    </select>
                  </div>
                  <div>
                    <label class="block text-xs font-bold mb-1">Move-in Date</label>
                    <input id="bk-date" type="date" class="settlo-input" value="${new Date(Date.now() + 86400000).toISOString().slice(0, 10)}" required>
                  </div>
                  <label class="flex items-center gap-2 text-xs font-bold">
                    <input id="bk-trial" type="checkbox"> Book as short Trial Stay (no deposit)
                  </label>
                  <button type="submit" class="settlo-btn settlo-btn-primary w-full" ${data.beds.filter((b) => b.status === 'available').length === 0 ? 'disabled' : ''}>
                    Hold Bed &amp; Proceed to Checkout
                  </button>
                </form>

                <form id="visit-form" class="mt-5 pt-4 border-t border-black/10 space-y-2">
                  <div class="text-xs font-extrabold uppercase text-[#524D47]">Schedule Physical / Video Visit</div>
                  <input id="vis-dt" type="datetime-local" class="settlo-input text-xs" required>
                  <button type="submit" class="settlo-btn settlo-btn-forest w-full text-xs">Request Visit</button>
                </form>
              </div>
            </aside>
          </div>
        </section>
      `;

      initIcons();

      container.querySelector('#book-bed-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!state.user) return navigate('/login');
        try {
          const bedId = Number(container.querySelector('#bk-bed-id').value);
          const moveInDate = container.querySelector('#bk-date').value;
          const isTrialStay = container.querySelector('#bk-trial').checked;
          const res = await apiFetch(`/api/properties/${p.id}/book`, {
            method: 'POST',
            body: { bedId, moveInDate, isTrialStay },
          });
          toast(`Bed held! Booking ${res.booking.booking_code} created.`, 'success');
          sessionStorage.setItem('settlo_pending_checkout', JSON.stringify([{ itemType: 'property_booking', itemId: res.booking.id }]));
          navigate('/checkout');
        } catch (err) {
          toast(err.message, 'error');
        }
      });

      container.querySelector('#visit-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!state.user) return navigate('/login');
        try {
          await apiFetch(`/api/properties/${p.id}/visits`, {
            method: 'POST',
            body: { scheduledAt: new Date(container.querySelector('#vis-dt').value).toISOString() },
          });
          toast('Visit request sent to owner!', 'success');
        } catch (err) {
          toast(err.message, 'error');
        }
      });

      container.querySelector('#prop-review-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!state.user) return navigate('/login');
        try {
          await apiFetch(`/api/properties/${p.id}/reviews`, {
            method: 'POST',
            body: {
              title: container.querySelector('#rev-title').value,
              ratingOverall: Number(container.querySelector('#rev-rating').value),
              comment: container.querySelector('#rev-comment').value,
            },
          });
          toast('Review published!', 'success');
          loadDetail(false);
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    } catch (err) {
      container.innerHTML = `<div class="max-w-3xl mx-auto p-8">${renderErrorState(err.message, 'retry-prop')}</div>`;
      container.querySelector('#retry-prop')?.addEventListener('click', () => loadDetail(false));
    }
  }

  await loadDetail(false);

  const onUpdate = (payload) => {
    if (!currentPropertyId || Number(payload?.propertyId) === currentPropertyId || payload?.property?.id === currentPropertyId) {
      loadDetail(true);
    }
  };
  const off1 = onRealtime('property:price_changed', onUpdate);
  const off2 = onRealtime('bed:availability_changed', onUpdate);
  const off3 = onRealtime('room:availability_changed', onUpdate);
  const off4 = onRealtime('property:removed', (pl) => {
    if (Number(pl?.propertyId) === currentPropertyId) {
      toast('This property was unpublished by administration.', 'warning');
      navigate('/stays');
    }
  });

  return () => {
    subscribeListing(null, null);
    off1(); off2(); off3(); off4();
  };
}
