import { apiFetch, escapeHtml, formatINR, state } from '../api.js';
import { onRealtime, subscribeListing } from '../socket.js';
import { initIcons, renderEmptyState, renderErrorState, toast } from '../ui.js';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export async function renderFoodPage(container, navigate) {
  const cities = state.bootstrap?.cities || [];
  container.innerHTML = `
    <section class="max-w-7xl mx-auto px-4 sm:px-6 py-8">
      <div class="flex flex-wrap items-center justify-between gap-4 mb-6">
        <div>
          <h1 class="text-3xl sm:text-4xl font-extrabold text-[#191919]">Mess Services &amp; Daily Tiffin Subscriptions</h1>
          <p class="text-sm text-[#524D47]">Live kitchen menus, real remaining meal stock, trial orders, and pause/skip meal credits.</p>
        </div>
        <select id="food-city-filter" class="settlo-input w-auto min-w-[180px]">
          <option value="">All Cities</option>
          ${cities.map((c) => `<option value="${c.id}" ${state.selectedCityId === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
        </select>
      </div>
      <div id="food-list-host"><div class="skeleton h-48"></div></div>
    </section>
  `;

  async function loadMesses() {
    const cityId = container.querySelector('#food-city-filter').value;
    const host = container.querySelector('#food-list-host');
    try {
      const data = await apiFetch(`/api/food/messes?cityId=${cityId}`);
      const messes = data.messes || [];
      if (messes.length === 0) {
        host.innerHTML = renderEmptyState({
          icon: 'utensils',
          title: 'No approved mess providers in this city yet',
          message: 'When local mess owners register and receive admin approval, their live daily menus and monthly meal plans appear here immediately.',
          ctaLabel: 'Register Your Mess Kitchen',
          ctaHref: '/provider',
        });
        initIcons();
        return;
      }

      host.innerHTML = `
        <div class="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
          ${messes.map((m) => `
            <article class="settlo-card settlo-card-interactive p-5 flex flex-col justify-between bg-white">
              <div>
                <div class="flex items-center justify-between gap-2 mb-2">
                  <span class="px-2.5 py-1 rounded-full text-[11px] font-extrabold uppercase bg-[#E1EFEA] text-[#174C3C]">${escapeHtml(m.dietary_type.replace(/_/g, ' '))}</span>
                  <span class="text-xs font-bold text-[#524D47]">${m.delivery_available ? 'Delivery + Pickup' : 'Pickup only'}</span>
                </div>
                <h2 class="text-xl font-extrabold text-[#191919]"><a href="/mess/${escapeHtml(m.slug)}" data-nav class="hover:text-[#F45D32]">${escapeHtml(m.name)}</a></h2>
                <p class="text-xs text-[#524D47] mt-1">${escapeHtml(m.address_line)}, ${escapeHtml(m.city_name)}</p>

                <div class="mt-4 pt-3 border-t border-black/10 space-y-2">
                  <div class="text-xs font-extrabold uppercase text-[#174C3C]">Today’s Live Menu (${escapeHtml(data.todayDate)})</div>
                  ${m.todayMenus.length === 0
                    ? '<p class="text-xs text-[#524D47]">Today’s menu has not been published by this kitchen yet.</p>'
                    : m.todayMenus.map((dm) => `
                        <div class="p-2.5 rounded-xl bg-[#FFF8F0] border border-black/10 text-xs flex justify-between items-center">
                          <div>
                            <strong class="uppercase text-[#F45D32]">${escapeHtml(dm.meal_slot)}</strong>: ${escapeHtml(dm.title)}
                            <div class="text-[11px] text-[#524D47]">${dm.status === 'sold_out' || dm.available_quantity === 0 ? 'Sold Out' : `${dm.available_quantity} plates left`}</div>
                          </div>
                          <strong>${formatINR(dm.price_paise)}</strong>
                        </div>
                      `).join('')}
                </div>
              </div>
              <div class="mt-4 pt-3 border-t border-black/10 flex items-center justify-between">
                <span class="text-sm font-extrabold">${m.starting_plan_paise ? `Plans from ${formatINR(m.starting_plan_paise)}` : 'À la carte / Trial'}</span>
                <a href="/mess/${escapeHtml(m.slug)}" data-nav class="settlo-btn settlo-btn-primary text-xs py-2 px-3 min-h-[38px]">Open Kitchen</a>
              </div>
            </article>
          `).join('')}
        </div>
      `;
      initIcons();
    } catch (err) {
      host.innerHTML = renderErrorState(err.message, 'retry-food');
      host.querySelector('#retry-food')?.addEventListener('click', loadMesses);
    }
  }

  container.querySelector('#food-city-filter')?.addEventListener('change', loadMesses);
  await loadMesses();

  const off1 = onRealtime('menu:updated', () => loadMesses());
  const off2 = onRealtime('meal:sold_out', () => loadMesses());
  return () => { off1(); off2(); };
}

export async function renderMessDetailPage(container, navigate, slug) {
  container.innerHTML = `<div class="max-w-6xl mx-auto px-4 py-10"><div class="skeleton h-64"></div></div>`;
  let messId = null;

  async function loadMess() {
    try {
      const data = await apiFetch(`/api/food/messes/${encodeURIComponent(slug)}`);
      const m = data.mess;
      messId = m.id;
      subscribeListing('mess', m.id);

      container.innerHTML = `
        <section class="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
          <a href="/food" data-nav class="text-sm font-bold text-[#174C3C] hover:text-[#F45D32]">← Back to Mess Discovery</a>
          <div class="settlo-brutal-card p-6 bg-white flex flex-wrap justify-between gap-4">
            <div>
              <span class="px-3 py-1 rounded-full bg-[#174C3C] text-[#FFF8F0] text-xs font-extrabold uppercase">Verified Kitchen · ${escapeHtml(m.dietary_type.replace(/_/g, ' '))}</span>
              <h1 class="text-3xl sm:text-4xl font-extrabold mt-2">${escapeHtml(m.name)}</h1>
              <p class="text-sm text-[#524D47] mt-1">${escapeHtml(m.address_line)}, ${escapeHtml(m.city_name)}</p>
              <p class="text-sm mt-3 max-w-2xl">${escapeHtml(m.description)}</p>
            </div>
            <div class="text-xs bg-[#FFF8F0] p-4 rounded-2xl border border-black/10 max-w-xs">
              <div class="font-extrabold">Cancellation &amp; Skip Policy</div>
              <p class="text-[#524D47] mt-1">${escapeHtml(m.cancellation_policy)}</p>
            </div>
          </div>

          <!-- Today's & Tomorrow's Live Menus -->
          <div class="grid lg:grid-cols-2 gap-6">
            <div class="settlo-card p-6 bg-white">
              <h2 class="text-xl font-extrabold mb-3">Today’s Live Menu (${escapeHtml(data.todayDate)})</h2>
              ${data.todayMenus.length === 0
                ? '<p class="text-sm text-[#524D47]">No daily menu published for today yet.</p>'
                : `<div class="space-y-3">
                    ${data.todayMenus.map((dm) => `
                      <div class="p-4 rounded-2xl bg-[#FFF8F0] border border-black/15 flex items-center justify-between gap-3">
                        <div>
                          <div class="text-xs font-extrabold uppercase text-[#F45D32]">${escapeHtml(dm.meal_slot)} · ${escapeHtml(dm.serving_time)}</div>
                          <div class="font-extrabold text-base">${escapeHtml(dm.title)}</div>
                          <div class="text-xs text-[#524D47]">${escapeHtml(dm.items_summary)}</div>
                          <div class="text-xs font-bold mt-1 ${dm.available_quantity === 0 || dm.status === 'sold_out' ? 'text-[#F45D32]' : 'text-[#174C3C]'}">
                            ${dm.available_quantity === 0 || dm.status === 'sold_out' ? 'Sold Out' : `${dm.available_quantity} portions available (Cutoff: ${escapeHtml(dm.ordering_deadline)})`}
                          </div>
                        </div>
                        <div class="text-right shrink-0">
                          <div class="text-lg font-extrabold">${formatINR(dm.price_paise)}</div>
                          <button type="button" data-order-menu="${dm.id}" class="settlo-btn settlo-btn-primary text-xs py-1.5 px-3 min-h-[36px] mt-1" ${dm.available_quantity === 0 || dm.status === 'sold_out' ? 'disabled' : ''}>
                            Order / Trial
                          </button>
                        </div>
                      </div>
                    `).join('')}
                  </div>`}
            </div>

            <div class="settlo-card p-6 bg-white">
              <h2 class="text-xl font-extrabold mb-3">Monthly Meal Subscriptions</h2>
              ${data.mealPlans.length === 0
                ? '<p class="text-sm text-[#524D47]">No active subscription plans created by this kitchen yet.</p>'
                : `<div class="space-y-3">
                    ${data.mealPlans.map((mp) => `
                      <div class="p-4 rounded-2xl border-2 border-[#191919] bg-[#FFF3CC]/45 flex items-center justify-between gap-3">
                        <div>
                          <div class="font-extrabold text-lg">${escapeHtml(mp.name)}</div>
                          <div class="text-xs text-[#524D47]">${escapeHtml(mp.description)}</div>
                          <div class="text-xs font-bold text-[#174C3C] mt-1">${mp.meals_per_day} meals/day · ${mp.duration_days} days · ${escapeHtml(mp.dietary_type)}</div>
                        </div>
                        <div class="text-right shrink-0">
                          <div class="text-xl font-extrabold">${formatINR(mp.price_paise)}</div>
                          <button type="button" data-sub-plan="${mp.id}" class="settlo-btn settlo-btn-forest text-xs py-1.5 px-3 min-h-[36px] mt-1">Subscribe</button>
                        </div>
                      </div>
                    `).join('')}
                  </div>`}
            </div>
          </div>

          <!-- Weekly Menu Calendar -->
          <div class="settlo-card p-6 bg-white">
            <h2 class="text-xl font-extrabold mb-3">Weekly Meal Calendar</h2>
            ${data.weeklyMenus.length === 0
              ? '<p class="text-sm text-[#524D47]">Weekly schedule not published yet.</p>'
              : `<div class="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  ${data.weeklyMenus.map((wm) => `
                    <div class="p-3 rounded-xl bg-[#FFF8F0] border border-black/10 text-xs">
                      <div class="font-extrabold text-[#174C3C]">${DAYS[wm.day_of_week]} · ${escapeHtml(wm.meal_slot.toUpperCase())}</div>
                      <div class="font-bold mt-1">${escapeHtml(wm.title)}</div>
                      <div class="text-[#524D47]">${escapeHtml(wm.items_summary)}</div>
                    </div>
                  `).join('')}
                </div>`}
          </div>
        </section>
      `;

      container.querySelectorAll('[data-order-menu]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          if (!state.user) return navigate('/login');
          try {
            const res = await apiFetch('/api/food/orders', {
              method: 'POST',
              body: {
                messProviderId: m.id,
                dailyMenuId: Number(btn.dataset.orderMenu),
                quantity: 1,
                isTrial: true,
                deliveryMode: m.delivery_available ? 'delivery' : 'pickup',
                deliveryAddress: state.user.address || 'Student Hostels / Local Pickup',
              },
            });
            sessionStorage.setItem('settlo_pending_checkout', JSON.stringify([{ itemType: 'food_order', itemId: res.foodOrder.id }]));
            toast(`Meal reserved (${res.foodOrder.order_code})! Proceeding to checkout.`, 'success');
            navigate('/checkout');
          } catch (err) {
            toast(err.message, 'error');
          }
        });
      });

      container.querySelectorAll('[data-sub-plan]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          if (!state.user) return navigate('/login');
          try {
            const res = await apiFetch('/api/food/subscriptions', {
              method: 'POST',
              body: {
                mealPlanId: Number(btn.dataset.subPlan),
                deliveryMode: m.delivery_available ? 'delivery' : 'pickup',
                deliveryAddress: state.user.address || 'Campus Hostel Delivery',
              },
            });
            sessionStorage.setItem('settlo_pending_checkout', JSON.stringify([{ itemType: 'meal_subscription', itemId: res.subscription.id }]));
            toast(`Subscription ${res.subscription.subscription_code} created!`, 'success');
            navigate('/checkout');
          } catch (err) {
            toast(err.message, 'error');
          }
        });
      });
    } catch (err) {
      container.innerHTML = `<div class="max-w-3xl mx-auto p-8">${renderErrorState(err.message, 'retry-mess')}</div>`;
      container.querySelector('#retry-mess')?.addEventListener('click', loadMess);
    }
  }

  await loadMess();
  const off1 = onRealtime('menu:updated', (pl) => {
    if (!messId || Number(pl?.messProviderId) === messId) {
      toast('Kitchen just updated the live menu!', 'info');
      loadMess();
    }
  });
  const off2 = onRealtime('meal:sold_out', (pl) => {
    if (!messId || Number(pl?.messProviderId) === messId) loadMess();
  });
  return () => {
    subscribeListing(null, null);
    off1(); off2();
  };
}
