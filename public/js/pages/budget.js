import { apiFetch, escapeHtml, formatINR, state } from '../api.js';
import { initIcons, renderEmptyState, toast } from '../ui.js';

export async function renderBuildMyLifePage(container) {
  const cities = state.bootstrap?.cities || [];
  const colleges = state.bootstrap?.colleges || [];
  const defaultCityId = state.selectedCityId || cities[0]?.id || '';

  container.innerHTML = `
    <section class="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-8">
      <div class="settlo-brutal-card p-6 sm:p-8 bg-[#FFD76A] flex flex-wrap items-center justify-between gap-4">
        <div>
          <span class="text-xs font-extrabold uppercase px-3 py-1 rounded-full bg-[#191919] text-[#FFD76A]">SETTLO Signature Engine</span>
          <h1 class="text-3xl sm:text-5xl font-extrabold text-[#191919] mt-2">Build My Life</h1>
          <p class="text-sm sm:text-base text-[#191919]/85 mt-1 max-w-2xl">
            Combine verified PGs, live mess plans, and your daily expenses. Refundable move-in deposits are separated cleanly from recurring monthly costs, and unknown utilities are never silently assumed as ₹0.
          </p>
        </div>
      </div>

      <div class="grid lg:grid-cols-12 gap-8 items-start">
        <form id="bml-form" class="lg:col-span-4 settlo-card p-6 bg-white space-y-4">
          <h2 class="text-xl font-extrabold">Your Monthly Inputs</h2>
          <div>
            <label class="block text-xs font-bold mb-1">City</label>
            <select id="bml-city" class="settlo-input" required>
              ${cities.map((c) => `<option value="${c.id}" ${Number(defaultCityId) === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold mb-1">Target College / Hub</label>
            <select id="bml-college" class="settlo-input">
              <option value="">Any location in city</option>
              ${colleges.map((col) => `<option value="${col.id}">${escapeHtml(col.short_name || col.name)} (${escapeHtml(col.city_name)})</option>`).join('')}
            </select>
          </div>
          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="block text-xs font-bold mb-1">Monthly Budget (₹)</label>
              <input id="bml-budget" type="number" min="2000" step="500" value="10000" class="settlo-input" required>
            </div>
            <div>
              <label class="block text-xs font-bold mb-1">Max Distance (km)</label>
              <input id="bml-dist" type="number" min="1" max="50" value="10" class="settlo-input">
            </div>
          </div>
          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="block text-xs font-bold mb-1">Room Sharing</label>
              <select id="bml-sharing" class="settlo-input">
                <option value="any">Any</option>
                <option value="single">Single</option>
                <option value="double">Double</option>
                <option value="triple">Triple</option>
              </select>
            </div>
            <div>
              <label class="block text-xs font-bold mb-1">Food Preference</label>
              <select id="bml-food" class="settlo-input">
                <option value="any">Any</option>
                <option value="veg">Pure Veg</option>
                <option value="non_veg">Veg &amp; Non-Veg</option>
                <option value="jain">Jain</option>
              </select>
            </div>
          </div>
          <div class="pt-3 border-t border-black/10 space-y-3">
            <div class="text-xs font-extrabold uppercase text-[#174C3C]">Optional User Estimates (₹/month)</div>
            <div class="grid grid-cols-3 gap-2">
              <div>
                <label class="block text-[11px] font-bold mb-1">Transport</label>
                <input id="bml-transport" type="number" min="0" placeholder="e.g. 800" class="settlo-input text-xs">
              </div>
              <div>
                <label class="block text-[11px] font-bold mb-1">Laundry</label>
                <input id="bml-laundry" type="number" min="0" placeholder="e.g. 400" class="settlo-input text-xs">
              </div>
              <div>
                <label class="block text-[11px] font-bold mb-1">Utilities</label>
                <input id="bml-utilities" type="number" min="0" placeholder="e.g. 500" class="settlo-input text-xs">
              </div>
            </div>
          </div>
          <button type="submit" class="settlo-btn settlo-btn-primary w-full">Calculate Verified Packages</button>
        </form>

        <div id="bml-results" class="lg:col-span-8 space-y-5">
          <div class="skeleton h-64"></div>
        </div>
      </div>
    </section>
  `;

  async function calculate() {
    const body = {
      cityId: Number(container.querySelector('#bml-city').value),
      collegeId: container.querySelector('#bml-college').value ? Number(container.querySelector('#bml-college').value) : null,
      monthlyBudgetPaise: Math.round(Number(container.querySelector('#bml-budget').value || 10000) * 100),
      maxDistanceKm: Number(container.querySelector('#bml-dist').value || 10),
      roomSharingPref: container.querySelector('#bml-sharing').value,
      foodPref: container.querySelector('#bml-food').value,
    };
    const tr = container.querySelector('#bml-transport').value;
    const ln = container.querySelector('#bml-laundry').value;
    const ut = container.querySelector('#bml-utilities').value;
    if (tr !== '') body.transportPaise = Math.round(Number(tr) * 100);
    if (ln !== '') body.laundryPaise = Math.round(Number(ln) * 100);
    if (ut !== '') body.utilitiesOverridePaise = Math.round(Number(ut) * 100);

    const resultsHost = container.querySelector('#bml-results');
    try {
      const data = await apiFetch('/api/marketplace/budget/recommend', { method: 'POST', body });
      const combos = data.combinations || [];

      if (combos.length === 0) {
        resultsHost.innerHTML = renderEmptyState({
          icon: 'calculator',
          title: `No verified combinations available in ${data.city.name} yet`,
          message: 'Verified accommodation and mess combinations appear automatically as approved providers list properties and meal plans in this city.',
          ctaLabel: 'Post Your Budget Requirement',
          ctaHref: '/requests',
        });
        initIcons();
        return;
      }

      resultsHost.innerHTML = combos.map((c, idx) => {
        const s = c.summary;
        const pctUsed = Math.min(100, Math.round((s.totalMonthlyKnownPaise / Math.max(1, s.monthlyBudgetPaise)) * 100));
        return `
          <article class="settlo-card p-6 bg-white">
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div>
                <span class="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold uppercase ${s.isWithinBudget ? 'bg-[#E1EFEA] text-[#174C3C]' : 'bg-[#FFE7DF] text-[#F45D32]'}">
                  ${s.isWithinBudget ? `Within Budget · ${formatINR(s.remainingBudgetPaise)} left` : `Over Budget by ${formatINR(Math.abs(s.remainingBudgetPaise))}`}
                </span>
                <h3 class="text-2xl font-extrabold mt-2">${escapeHtml(c.property.name)}</h3>
                <p class="text-xs text-[#524D47]">
                  ${escapeHtml(c.property.localityName || data.city.name)}
                  ${c.property.distanceKm !== null ? ` · ${c.property.distanceKm} km away` : ''}
                  ${c.mealPlan ? ` · Paired with ${escapeHtml(c.mealPlan.mess_name)}` : ''}
                </p>
              </div>
              <div class="text-right">
                <div class="text-2xl font-extrabold text-[#191919]">${formatINR(s.totalMonthlyKnownPaise)}<span class="text-xs font-normal text-[#524D47]">/mo</span></div>
                <div class="text-xs font-bold text-[#F45D32]">Move-in: ${formatINR(s.initialMoveInPaise)} (incl. ${formatINR(s.refundableDepositPaise)} deposit)</div>
              </div>
            </div>

            <!-- Interactive Stacked Progress Visualization -->
            <div class="mt-4">
              <div class="h-4 w-full rounded-full bg-[#EFE5D8] border border-[#191919] overflow-hidden flex">
                <div style="width:${pctUsed}%" class="${s.isWithinBudget ? 'bg-[#174C3C]' : 'bg-[#F45D32]'} h-full transition-all duration-300"></div>
              </div>
            </div>

            <!-- Honest Line-by-Line Breakdown with Pricing Confidence Badges -->
            <div class="mt-4 grid sm:grid-cols-2 gap-2 text-xs">
              ${c.lineItems.map((li) => `
                <div class="p-2.5 rounded-xl bg-[#FFF8F0] border border-black/10 flex items-center justify-between gap-2">
                  <span>${escapeHtml(li.label)}</span>
                  <div class="text-right shrink-0">
                    <strong>${li.pricingConfidence === 'unknown' ? 'Unknown' : formatINR(li.monthlyPaise)}</strong>
                    <div class="text-[10px] uppercase font-bold ${li.pricingConfidence === 'verified' ? 'text-[#174C3C]' : li.pricingConfidence === 'unknown' ? 'text-[#F45D32]' : 'text-[#524D47]'}">${escapeHtml(li.pricingConfidence.replace('_', ' '))}</div>
                  </div>
                </div>
              `).join('')}
            </div>

            <div class="mt-4 pt-3 border-t border-black/10 flex flex-wrap gap-2 justify-between items-center">
              <a href="/stays/${escapeHtml(c.property.slug)}" data-nav class="settlo-btn settlo-btn-ghost text-xs py-2 px-3 min-h-[38px]">Inspect Property</a>
              <button type="button" data-share-idx="${idx}" class="settlo-btn settlo-btn-forest text-xs py-2 px-4 min-h-[38px]">Save &amp; Share with Parents</button>
            </div>
          </article>
        `;
      }).join('');

      resultsHost.querySelectorAll('[data-share-idx]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const combo = combos[Number(btn.dataset.shareIdx)];
          try {
            const saved = await apiFetch('/api/marketplace/budget/packages', {
              method: 'POST',
              body: {
                title: `${combo.property.name} Living Plan`,
                cityId: body.cityId,
                collegeId: body.collegeId,
                monthlyBudgetPaise: body.monthlyBudgetPaise,
                propertyId: combo.property.id,
                roomTypeId: combo.roomType?.id || null,
                mealPlanId: combo.mealPlan?.id || null,
                messProviderId: combo.mealPlan?.mess_provider_id || null,
                transportPaise: body.transportPaise ?? null,
                laundryPaise: body.laundryPaise ?? null,
                utilitiesPaise: body.utilitiesOverridePaise ?? null,
                totalMonthlyPaise: combo.summary.totalMonthlyKnownPaise,
                initialMoveInPaise: combo.summary.initialMoveInPaise,
                items: [...combo.lineItems, ...combo.oneTimeItems],
              },
            });
            const fullShareUrl = `${window.location.origin}${saved.sharePath}`;
            try { await navigator.clipboard.writeText(fullShareUrl); } catch (_) {}
            toast(`Saved! Parent share link copied: ${fullShareUrl}`, 'success');
          } catch (err) {
            toast(err.message, 'error');
          }
        });
      });

      initIcons();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  container.querySelector('#bml-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    calculate();
  });

  await calculate();
}

export async function renderSharePackagePage(container, token) {
  try {
    const data = await apiFetch(`/api/marketplace/budget/share/${encodeURIComponent(token)}`);
    const pkg = data.package;
    container.innerHTML = `
      <section class="max-w-3xl mx-auto px-4 py-10">
        <div class="settlo-brutal-card p-6 sm:p-8 bg-white">
          <span class="px-3 py-1 rounded-full bg-[#FFD76A] border border-[#191919] text-xs font-extrabold uppercase">Shared Living Budget Summary</span>
          <h1 class="text-3xl font-extrabold mt-3">${escapeHtml(pkg.title)}</h1>
          <p class="text-sm text-[#524D47] mt-1">${escapeHtml(pkg.city_name)}${pkg.college_name ? ` · ${escapeHtml(pkg.college_name)}` : ''}</p>
          <div class="grid sm:grid-cols-3 gap-3 mt-5">
            <div class="p-4 rounded-2xl bg-[#FFF8F0] border border-black/10">
              <div class="text-xs text-[#524D47]">Target Budget</div>
              <div class="text-xl font-extrabold">${formatINR(pkg.monthly_budget_paise)}/mo</div>
            </div>
            <div class="p-4 rounded-2xl bg-[#E1EFEA] border border-[#174C3C]">
              <div class="text-xs text-[#174C3C]">Recurring Monthly</div>
              <div class="text-xl font-extrabold text-[#174C3C]">${formatINR(pkg.total_monthly_paise)}/mo</div>
            </div>
            <div class="p-4 rounded-2xl bg-[#FFE7DF] border border-[#F45D32]">
              <div class="text-xs text-[#F45D32]">Initial Move-In (incl. Deposit)</div>
              <div class="text-xl font-extrabold">${formatINR(pkg.initial_movein_paise)}</div>
            </div>
          </div>
          <div class="mt-6 space-y-2">
            ${data.items.map((it) => `
              <div class="p-3 rounded-xl bg-[#FFF8F0] flex justify-between text-sm border border-black/5">
                <span>${escapeHtml(it.label)} <em class="text-xs text-[#524D47]">(${escapeHtml(it.pricing_confidence)})</em></span>
                <strong>${it.one_time_paise ? `${formatINR(it.one_time_paise)} (1-time)` : formatINR(it.monthly_paise)}</strong>
              </div>
            `).join('')}
          </div>
          ${pkg.property_slug ? `<a href="/stays/${escapeHtml(pkg.property_slug)}" data-nav class="settlo-btn settlo-btn-primary mt-6">View Selected Property</a>` : ''}
        </div>
      </section>
    `;
  } catch (err) {
    container.innerHTML = `<div class="max-w-xl mx-auto p-10 text-center"><h1 class="text-2xl font-bold">${escapeHtml(err.message)}</h1></div>`;
  }
}
