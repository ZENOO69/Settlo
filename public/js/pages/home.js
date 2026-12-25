import { apiFetch, escapeHtml, formatINR, state } from '../api.js';
import { mountNeighbourhoodScene } from '../hero3d.js';
import { detectBrowserLocation } from '../location.js';
import { animateReveal, initIcons, renderEmptyState, renderErrorState, toast } from '../ui.js';
import { onRealtime } from '../socket.js';

export async function renderHomePage(container, navigate) {
  const cities = state.bootstrap?.cities || [];
  const colleges = state.bootstrap?.colleges || [];
  const cityId = state.selectedCityId || cities[0]?.id || '';

  container.innerHTML = `
    <section class="max-w-7xl mx-auto px-4 sm:px-6 pt-8 pb-12">
      <!-- Expressive Urban Warmth Hero -->
      <div class="grid lg:grid-cols-12 gap-8 items-center">
        <div class="lg:col-span-7 space-y-5">
          <div class="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#FFD76A] border-2 border-[#191919] text-xs font-extrabold uppercase tracking-wider shadow-[2px_2px_0px_#191919]">
            <span>Student Living Marketplace · India</span>
          </div>
          <h1 class="text-4xl sm:text-6xl font-extrabold text-[#191919] leading-[1.03] tracking-tight">
            New city.<br>
            <span class="font-serif-accent font-normal text-[#F45D32] text-5xl sm:text-7xl">Already feels like home.</span>
          </h1>
          <p class="text-base sm:text-lg text-[#524D47] max-w-xl leading-relaxed">
            Find your verified room, subscribe to homemade mess meals, compare real monthly living costs, and settle into campus life without hidden deposits or guesswork.
          </p>
          <div class="flex flex-wrap gap-3 pt-1">
            <a href="/stays" data-nav class="settlo-btn settlo-btn-primary text-base px-6 py-3">Find My Space</a>
            <a href="/food" data-nav class="settlo-btn settlo-btn-forest text-base px-6 py-3">Explore Meal Plans</a>
            <a href="/build-my-life" data-nav class="settlo-btn settlo-btn-ghost text-base px-5 py-3">Build My Budget</a>
          </div>
        </div>

        <div class="lg:col-span-5">
          <div class="settlo-brutal-card p-3 bg-[#FFF3CC]">
            <div id="hero-3d-stage" class="w-full h-[290px] sm:h-[320px] rounded-2xl overflow-hidden"></div>
            <div class="mt-2.5 flex items-center justify-between px-1 text-xs font-bold text-[#174C3C]">
              <span>Interactive Neighbourhood · PG + Tiffin + Campus</span>
              <span class="font-hand-accent text-base text-[#F45D32]">live availability</span>
            </div>
          </div>
        </div>
      </div>

      <!-- Intelligent Search Bar -->
      <form id="home-smart-search" class="settlo-brutal-card bg-white p-4 sm:p-5 mt-8 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
        <div>
          <label for="hs-city" class="block text-xs font-extrabold uppercase tracking-wider text-[#524D47] mb-1">City</label>
          <select id="hs-city" class="settlo-input">
            <option value="">All Cities</option>
            ${cities.map((c) => `<option value="${c.id}" ${Number(cityId) === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
          </select>
        </div>
        <div>
          <label for="hs-college" class="block text-xs font-extrabold uppercase tracking-wider text-[#524D47] mb-1">College or Hub</label>
          <select id="hs-college" class="settlo-input">
            <option value="">Any College / Workplace</option>
            ${colleges.map((col) => `<option value="${col.id}">${escapeHtml(col.short_name || col.name)} (${escapeHtml(col.city_name)})</option>`).join('')}
          </select>
        </div>
        <div>
          <label for="hs-budget" class="block text-xs font-extrabold uppercase tracking-wider text-[#524D47] mb-1">Monthly Rent Cap (₹)</label>
          <input id="hs-budget" type="number" min="1000" step="500" placeholder="e.g. 8000" class="settlo-input">
        </div>
        <div>
          <label for="hs-cat" class="block text-xs font-extrabold uppercase tracking-wider text-[#524D47] mb-1">Stay Type</label>
          <select id="hs-cat" class="settlo-input">
            <option value="">All Categories</option>
            <option value="pg">PG Accommodation</option>
            <option value="hostel">Student Hostel</option>
            <option value="flat">Rental Flat</option>
            <option value="coliving">Co-living</option>
          </select>
        </div>
        <div class="flex gap-2">
          <button type="submit" class="settlo-btn settlo-btn-primary flex-1">Search Stays</button>
          <button id="hs-gps-btn" type="button" class="settlo-btn settlo-btn-ghost px-3" title="Detect my location" aria-label="Use GPS location">
            <i data-lucide="locate-fixed" class="w-4 h-4"></i>
          </button>
        </div>
      </form>
    </section>

    <div id="home-dynamic-sections" class="max-w-7xl mx-auto px-4 sm:px-6 space-y-16">
      <div class="grid md:grid-cols-3 gap-6"><div class="skeleton h-48"></div><div class="skeleton h-48"></div><div class="skeleton h-48"></div></div>
    </div>
  `;

  initIcons();
  mountNeighbourhoodScene(container.querySelector('#hero-3d-stage'));

  container.querySelector('#hs-city')?.addEventListener('change', (e) => {
    const val = Number(e.target.value) || null;
    state.selectedCityId = val;
    if (val) localStorage.setItem('settlo_city_id', String(val));
    loadHomeSections();
  });

  container.querySelector('#hs-gps-btn')?.addEventListener('click', async () => {
    try {
      const coords = await detectBrowserLocation();
      navigate(`/stays?lat=${coords.latitude.toFixed(5)}&lng=${coords.longitude.toFixed(5)}&sort=distance_asc`);
    } catch (err) {
      toast(err.message, 'warning');
    }
  });

  container.querySelector('#home-smart-search')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const params = new URLSearchParams();
    const c = container.querySelector('#hs-city').value;
    const col = container.querySelector('#hs-college').value;
    const b = container.querySelector('#hs-budget').value;
    const cat = container.querySelector('#hs-cat').value;
    if (c) params.set('cityId', c);
    if (col) params.set('collegeId', col);
    if (b) params.set('maxRentPaise', String(Number(b) * 100));
    if (cat) params.set('category', cat);
    navigate(`/stays?${params.toString()}`);
  });

  async function loadHomeSections() {
    const host = container.querySelector('#home-dynamic-sections');
    if (!host) return;
    try {
      const data = await apiFetch(`/api/public/homepage?cityId=${state.selectedCityId || ''}&collegeId=${state.selectedCollegeId || ''}`);
      renderSections(host, data, colleges);
    } catch (err) {
      host.innerHTML = renderErrorState(err.message, 'retry-home');
      host.querySelector('#retry-home')?.addEventListener('click', loadHomeSections);
    }
  }

  function renderSections(host, data, allColleges) {
    const bannersHtml = (data.banners || []).length > 0
      ? `<div class="grid md:grid-cols-2 gap-4">
          ${data.banners.map((b) => `
            <div class="settlo-brutal-card p-6 ${b.theme_variant === 'forest' ? 'bg-[#174C3C] text-[#FFF8F0]' : b.theme_variant === 'butter' ? 'bg-[#FFD76A]' : 'bg-[#FFE7DF]'}">
              ${b.badge_text ? `<span class="text-xs font-extrabold uppercase px-2.5 py-1 rounded-full bg-white text-[#191919] border border-[#191919]">${escapeHtml(b.badge_text)}</span>` : ''}
              <h2 class="text-2xl font-extrabold mt-3">${escapeHtml(b.title)}</h2>
              ${b.subtitle ? `<p class="text-sm opacity-90 mt-1">${escapeHtml(b.subtitle)}</p>` : ''}
              ${b.cta_label && b.cta_link ? `<a href="${escapeHtml(b.cta_link)}" data-nav class="settlo-btn settlo-btn-primary mt-4 text-xs">${escapeHtml(b.cta_label)}</a>` : ''}
            </div>
          `).join('')}
        </div>`
      : '';

    const stayCard = (p) => `
      <article class="settlo-card settlo-card-interactive overflow-hidden flex flex-col justify-between reveal-up">
        <div>
          <a href="/stays/${escapeHtml(p.slug)}" data-nav class="block relative h-44 bg-[#F6ECE0] overflow-hidden">
            ${p.primary_image
              ? `<img src="${escapeHtml(p.primary_image)}" alt="${escapeHtml(p.name)}" loading="lazy" class="w-full h-full object-cover">`
              : `<div class="w-full h-full flex items-center justify-center text-[#174C3C] font-bold text-sm">Verified Listing · Photos Coming Soon</div>`}
            <span class="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-[#174C3C] text-[#FFF8F0] text-[11px] font-bold uppercase">${escapeHtml(p.category)} · ${escapeHtml(p.allowed_occupancy)}</span>
            <span class="absolute bottom-3 right-3 px-2.5 py-1 rounded-full bg-white border border-[#191919] text-[11px] font-extrabold">${p.available_beds_cached} beds open</span>
          </a>
          <div class="p-5">
            <h3 class="text-lg font-extrabold text-[#191919]"><a href="/stays/${escapeHtml(p.slug)}" data-nav class="hover:text-[#F45D32]">${escapeHtml(p.name)}</a></h3>
            <p class="text-xs text-[#524D47] mt-1">${escapeHtml(p.locality_name || p.city_name)}${p.locality_name ? ', ' + escapeHtml(p.city_name) : ''}</p>
            <div class="mt-3 flex items-baseline justify-between">
              <div>
                <span class="text-xl font-extrabold text-[#191919]">${formatINR(p.monthly_rent_paise)}</span>
                <span class="text-xs text-[#524D47]">/month</span>
              </div>
              <span class="text-xs font-bold text-[#174C3C]">${p.review_count ? `★ ${Number(p.avg_rating).toFixed(1)} (${p.review_count})` : 'Verified Owner'}</span>
            </div>
          </div>
        </div>
        <div class="px-5 pb-5">
          <a href="/stays/${escapeHtml(p.slug)}" data-nav class="settlo-btn settlo-btn-ghost w-full text-xs">View Rooms &amp; Deposit Breakdown</a>
        </div>
      </article>
    `;

    const mealCard = (mp) => `
      <article class="settlo-card settlo-card-interactive p-5 flex flex-col justify-between reveal-up">
        <div>
          <div class="flex items-center justify-between gap-2 mb-2">
            <span class="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold uppercase border border-[#191919] ${mp.dietary_type === 'veg' || mp.dietary_type === 'jain' ? 'bg-[#E1EFEA] text-[#174C3C]' : 'bg-[#FFE7DF] text-[#F45D32]'}">
              ${escapeHtml(mp.dietary_type.replace('_', ' '))}
            </span>
            <span class="text-xs font-bold text-[#524D47]">${mp.meals_per_day} meals/day · ${mp.duration_days}d</span>
          </div>
          <h3 class="text-lg font-extrabold text-[#191919]"><a href="/mess/${escapeHtml(mp.mess_slug)}" data-nav class="hover:text-[#F45D32]">${escapeHtml(mp.name)}</a></h3>
          <p class="text-xs font-bold text-[#174C3C] mt-0.5">${escapeHtml(mp.mess_name)} · ${escapeHtml(mp.city_name)}</p>
          <p class="text-xs text-[#524D47] mt-2 line-clamp-2">${escapeHtml(mp.description)}</p>
        </div>
        <div class="mt-4 pt-3 border-t border-black/10 flex items-center justify-between">
          <span class="text-xl font-extrabold text-[#191919]">${formatINR(mp.price_paise)}</span>
          <a href="/mess/${escapeHtml(mp.mess_slug)}" data-nav class="settlo-btn settlo-btn-primary text-xs py-2 px-3 min-h-[38px]">View Menu</a>
        </div>
      </article>
    `;

    host.innerHTML = `
      ${bannersHtml}

      <!-- Explore by College -->
      <section>
        <div class="flex flex-wrap items-end justify-between gap-4 mb-6">
          <div>
            <h2 class="text-2xl sm:text-3xl font-extrabold text-[#191919]">Explore by College</h2>
            <p class="text-sm text-[#524D47]">Jump directly to verified PGs, tiffins, and transit hubs around your campus.</p>
          </div>
          <a href="/stays" data-nav class="text-sm font-bold text-[#F45D32]">Browse all cities →</a>
        </div>
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
          ${allColleges.slice(0, 8).map((col) => `
            <a href="/colleges/${escapeHtml(col.slug)}" data-nav class="settlo-card settlo-card-interactive p-4 block">
              <div class="text-xs font-bold uppercase text-[#174C3C]">${escapeHtml(col.city_name)}</div>
              <div class="font-extrabold text-[#191919] mt-1 text-sm sm:text-base">${escapeHtml(col.short_name || col.name)}</div>
              <div class="text-[11px] text-[#524D47] mt-1 truncate">${escapeHtml(col.address)}</div>
            </a>
          `).join('')}
        </div>
      </section>

      <!-- Recommended & Approved Stays -->
      <section>
        <div class="flex flex-wrap items-end justify-between gap-4 mb-6">
          <div>
            <h2 class="text-2xl sm:text-3xl font-extrabold text-[#191919]">Approved Stays with Live Bed Availability</h2>
            <p class="text-sm text-[#524D47]">Every listing is provider-verified and admin-moderated—never fabricated.</p>
          </div>
          <a href="/stays" data-nav class="settlo-btn settlo-btn-ghost text-xs">Explore Map &amp; Filters</a>
        </div>
        ${data.recommendedStays.length > 0
          ? `<div class="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">${data.recommendedStays.map(stayCard).join('')}</div>`
          : renderEmptyState({
              icon: 'building-2',
              title: 'No approved stays in this city yet',
              message: 'SETTLO never displays fake listings. Post your room requirement so verified local PG owners can send offers, or list your own property.',
              ctaLabel: 'Post Room Requirement',
              ctaHref: '/requests',
            })}
      </section>

      <!-- Affordable Meal Plans -->
      <section>
        <div class="flex flex-wrap items-end justify-between gap-4 mb-6">
          <div>
            <h2 class="text-2xl sm:text-3xl font-extrabold text-[#191919]">Mess &amp; Monthly Tiffin Subscriptions</h2>
            <p class="text-sm text-[#524D47]">Live kitchen menus, flexible pause/resume, and meal skip credits.</p>
          </div>
          <a href="/food" data-nav class="settlo-btn settlo-btn-ghost text-xs">See Today’s Menus</a>
        </div>
        ${data.mealPlans.length > 0
          ? `<div class="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">${data.mealPlans.map(mealCard).join('')}</div>`
          : renderEmptyState({
              icon: 'utensils',
              title: 'No approved mess plans in this city yet',
              message: 'Approved kitchens publish today’s menus and flexible monthly meal subscriptions directly from their Mess Owner dashboard.',
              ctaLabel: 'Apply as Mess Provider',
              ctaHref: '/provider',
            })}
      </section>

      <!-- Signature Build My Life + Roommates Split -->
      <section class="grid lg:grid-cols-2 gap-6">
        <div class="settlo-brutal-card p-7 bg-[#FFD76A]">
          <span class="text-xs font-extrabold uppercase tracking-wider px-2.5 py-1 rounded-full bg-[#191919] text-[#FFD76A]">Signature Engine</span>
          <h2 class="text-3xl font-extrabold text-[#191919] mt-3">Build My Life</h2>
          <p class="text-sm text-[#191919]/85 mt-2 leading-relaxed">
            Combine real PG rent + mess meal plans + commute + laundry into one interactive monthly budget—with refundable deposits separated cleanly from monthly cashflow.
          </p>
          <a href="/build-my-life" data-nav class="settlo-btn settlo-btn-forest mt-5">Launch Budget Planner</a>
        </div>
        <div class="settlo-brutal-card p-7 bg-[#174C3C] text-[#FFF8F0]">
          <span class="text-xs font-extrabold uppercase tracking-wider px-2.5 py-1 rounded-full bg-[#F45D32] text-white">Verified Matching</span>
          <h2 class="text-3xl font-extrabold mt-3">Find a Compatible Roommate</h2>
          <p class="text-sm text-[#FFF8F0]/85 mt-2 leading-relaxed">
            Match transparently across sleep schedules, cleanliness habits, study routines, dietary rules, and shared budget before locking a twin-sharing room.
          </p>
          <a href="/roommates" data-nav class="settlo-btn settlo-btn-primary mt-5">Explore Roommate Matches</a>
        </div>
      </section>

      <!-- How SETTLO Works -->
      <section class="settlo-card p-8 bg-white">
        <h2 class="text-2xl sm:text-3xl font-extrabold text-[#191919] mb-6">How SETTLO Works</h2>
        <div class="grid md:grid-cols-3 gap-6">
          <div class="p-4 rounded-2xl bg-[#FFF8F0] border border-black/10">
            <span class="font-display text-2xl font-extrabold text-[#F45D32]">01</span>
            <h3 class="font-extrabold text-lg mt-1">Compare True Monthly Costs</h3>
            <p class="text-sm text-[#524D47] mt-1">Inspect live bed availability, security deposit terms, curfew policies, and nearby mess prices side-by-side.</p>
          </div>
          <div class="p-4 rounded-2xl bg-[#FFF8F0] border border-black/10">
            <span class="font-display text-2xl font-extrabold text-[#174C3C]">02</span>
            <h3 class="font-extrabold text-lg mt-1">Visit, Trial Meal &amp; Lock Safely</h3>
            <p class="text-sm text-[#524D47] mt-1">Schedule property visits, book 1-day trial tiffins, and hold your exact bed with atomic database protection against double booking.</p>
          </div>
          <div class="p-4 rounded-2xl bg-[#FFF8F0] border border-black/10">
            <span class="font-display text-2xl font-extrabold text-[#191919]">03</span>
            <h3 class="font-extrabold text-lg mt-1">Manage Monthly Living Live</h3>
            <p class="text-sm text-[#524D47] mt-1">Pause or skip mess meals for credits, share living budgets with parents, and track invoices in one dashboard.</p>
          </div>
        </div>
      </section>

      <!-- Recently Viewed (when signed in & available) -->
      ${data.recentlyViewed?.length > 0 ? `
        <section>
          <h2 class="text-2xl font-extrabold text-[#191919] mb-4">Recently Viewed</h2>
          <div class="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            ${data.recentlyViewed.map((rv) => `
              <a href="/stays/${escapeHtml(rv.slug)}" data-nav class="settlo-card p-4 hover:border-[#191919]">
                <div class="font-extrabold text-sm text-[#191919]">${escapeHtml(rv.name)}</div>
                <div class="text-xs text-[#524D47] mt-1">${escapeHtml(rv.city_name)} · ${formatINR(rv.monthly_rent_paise)}/mo</div>
              </a>
            `).join('')}
          </div>
        </section>
      ` : ''}

      <!-- Editorial Blogs -->
      <section>
        <div class="flex items-end justify-between gap-4 mb-6">
          <div>
            <h2 class="text-2xl sm:text-3xl font-extrabold text-[#191919]">Student Relocation &amp; Budget Guides</h2>
            <p class="text-sm text-[#524D47]">Original playbooks written for Indian college movers and families.</p>
          </div>
          <a href="/blog" data-nav class="text-sm font-bold text-[#F45D32]">All guides →</a>
        </div>
        <div class="grid md:grid-cols-3 gap-6">
          ${(data.blogs || []).slice(0, 3).map((b) => `
            <article class="settlo-card settlo-card-interactive p-5 flex flex-col justify-between">
              <div>
                <div class="text-xs font-bold uppercase text-[#174C3C]">${escapeHtml(b.category_name || 'Guide')} · ${b.reading_minutes} min</div>
                <h3 class="text-lg font-extrabold text-[#191919] mt-2"><a href="/blog/${escapeHtml(b.slug)}" data-nav class="hover:text-[#F45D32]">${escapeHtml(b.title)}</a></h3>
                <p class="text-xs text-[#524D47] mt-2">${escapeHtml(b.excerpt)}</p>
              </div>
              <a href="/blog/${escapeHtml(b.slug)}" data-nav class="text-xs font-bold text-[#F45D32] mt-4">Read article →</a>
            </article>
          `).join('')}
        </div>
      </section>

      <!-- Dynamic FAQs -->
      <section>
        <h2 class="text-2xl sm:text-3xl font-extrabold text-[#191919] mb-5">Frequently Asked Questions</h2>
        <div class="grid md:grid-cols-2 gap-4">
          ${(data.faqs || []).map((f) => `
            <details class="settlo-card p-5 bg-white group">
              <summary class="font-extrabold text-[#191919] cursor-pointer list-none flex items-center justify-between gap-2">
                <span>${escapeHtml(f.question)}</span>
                <span class="text-[#F45D32] text-lg">+</span>
              </summary>
              <p class="text-sm text-[#524D47] mt-3 leading-relaxed">${escapeHtml(f.answer)}</p>
            </details>
          `).join('')}
        </div>
      </section>
    `;

    initIcons();
    animateReveal();
  }

  await loadHomeSections();

  const off1 = onRealtime('property:approved', () => loadHomeSections());
  const off2 = onRealtime('property:removed', () => loadHomeSections());
  return () => { off1(); off2(); };
}
