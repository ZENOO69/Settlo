import { apiFetch, escapeHtml, formatINR, state } from '../api.js';
import { onRealtime } from '../socket.js';
import { initIcons, toast } from '../ui.js';

export async function renderProviderPage(container, navigate) {
  if (!state.user) return navigate('/login');
  const cities = state.bootstrap?.cities || [];

  async function loadProviderView() {
    const me = await apiFetch('/api/providers/me');
    if (!me.provider) {
      container.innerHTML = `
        <section class="max-w-2xl mx-auto px-4 py-10">
          <form id="prov-apply-form" class="settlo-brutal-card p-7 bg-white space-y-4">
            <span class="px-3 py-1 rounded-full bg-[#E1EFEA] text-[#174C3C] text-xs font-extrabold uppercase">Service Provider Onboarding</span>
            <h1 class="text-3xl font-extrabold">Partner with SETTLO</h1>
            <p class="text-xs text-[#524D47]">Apply as a PG Owner, Hostel Operator, Property Owner, or Mess / Tiffin Kitchen. Admin verification is required before listings go live.</p>
            <div class="grid sm:grid-cols-2 gap-3">
              <div>
                <label class="block text-xs font-bold mb-1">Provider Category</label>
                <select id="pa-cat" class="settlo-input">
                  <option value="pg_owner">PG Owner</option>
                  <option value="hostel_owner">Hostel Owner</option>
                  <option value="property_owner">Property Owner</option>
                  <option value="mess_owner">Mess Owner</option>
                  <option value="tiffin_provider">Tiffin Service Provider</option>
                </select>
              </div>
              <div>
                <label class="block text-xs font-bold mb-1">City</label>
                <select id="pa-city" class="settlo-input">
                  ${cities.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('')}
                </select>
              </div>
            </div>
            <div class="grid sm:grid-cols-2 gap-3">
              <div><label class="block text-xs font-bold mb-1">Business Name</label><input id="pa-biz" type="text" class="settlo-input" required></div>
              <div><label class="block text-xs font-bold mb-1">Owner Name</label><input id="pa-owner" type="text" value="${escapeHtml(state.user.fullName)}" class="settlo-input" required></div>
            </div>
            <div class="grid sm:grid-cols-2 gap-3">
              <div><label class="block text-xs font-bold mb-1">Phone</label><input id="pa-phone" type="tel" value="${escapeHtml(state.user.phone || '')}" class="settlo-input" required></div>
              <div><label class="block text-xs font-bold mb-1">Business Address</label><input id="pa-addr" type="text" class="settlo-input" required></div>
            </div>
            <button type="submit" class="settlo-btn settlo-btn-primary w-full">Submit Provider Application</button>
          </form>
        </section>
      `;
      container.querySelector('#prov-apply-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await apiFetch('/api/providers/apply', {
            method: 'POST',
            body: {
              category: container.querySelector('#pa-cat').value,
              cityId: Number(container.querySelector('#pa-city').value),
              businessName: container.querySelector('#pa-biz').value,
              ownerName: container.querySelector('#pa-owner').value,
              phone: container.querySelector('#pa-phone').value,
              businessAddress: container.querySelector('#pa-addr').value,
            },
          });
          toast('Provider application submitted! Upload verification documents next.', 'success');
          loadProviderView();
        } catch (err) { toast(err.message, 'error'); }
      });
      return;
    }

    const p = me.provider;
    if (p.verification_status !== 'approved') {
      container.innerHTML = `
        <section class="max-w-3xl mx-auto px-4 py-10 space-y-6">
          <div class="settlo-brutal-card p-7 bg-white">
            <span class="px-3 py-1 rounded-full bg-[#FFD76A] border border-[#191919] text-xs font-extrabold uppercase">Status: ${escapeHtml(p.verification_status)}</span>
            <h1 class="text-2xl font-extrabold mt-2">${escapeHtml(p.business_name)}</h1>
            <p class="text-xs text-[#524D47] mt-1">Upload identity &amp; ownership or FSSAI documents below into private encrypted storage for admin approval.</p>

            <form id="doc-upload-form" class="mt-5 grid sm:grid-cols-3 gap-3 items-end">
              <div>
                <label class="block text-xs font-bold mb-1">Document Type</label>
                <select id="du-type" class="settlo-input">
                  <option value="identity_proof">Identity Proof</option>
                  <option value="ownership_or_lease">Ownership / Lease</option>
                  <option value="fssai_license">FSSAI License</option>
                  <option value="trade_license">Trade License</option>
                </select>
              </div>
              <div>
                <label class="block text-xs font-bold mb-1">PDF / Image (max 10MB)</label>
                <input id="du-file" type="file" accept=".pdf,image/jpeg,image/png,image/webp" class="settlo-input text-xs" required>
              </div>
              <button type="submit" class="settlo-btn settlo-btn-forest">Upload Private Document</button>
            </form>

            <div class="mt-5 space-y-2">
              <div class="text-xs font-bold uppercase text-[#524D47]">Submitted Documents (${me.documents.length})</div>
              ${me.documents.map((d) => `<div class="p-2.5 rounded-xl bg-[#FFF8F0] text-xs flex justify-between"><span>${escapeHtml(d.doc_type)}: ${escapeHtml(d.original_filename)}</span><strong>${escapeHtml(d.verification_status)}</strong></div>`).join('')}
            </div>
          </div>
        </section>
      `;
      container.querySelector('#doc-upload-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData();
        fd.append('docType', container.querySelector('#du-type').value);
        fd.append('document', container.querySelector('#du-file').files[0]);
        try {
          await apiFetch('/api/providers/documents', { method: 'POST', body: fd });
          toast('Verification document uploaded privately.', 'success');
          loadProviderView();
        } catch (err) { toast(err.message, 'error'); }
      });
      return;
    }

    const dash = await apiFetch('/api/providers/dashboard');
    container.innerHTML = `
      <section class="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-8">
        <div class="settlo-brutal-card p-6 bg-[#174C3C] text-[#FFF8F0] flex flex-wrap justify-between items-center gap-4">
          <div>
            <span class="px-3 py-1 rounded-full bg-[#FFD76A] text-[#191919] text-xs font-extrabold uppercase">Approved Provider · ${escapeHtml(p.category.replace('_', ' '))}</span>
            <h1 class="text-3xl font-extrabold mt-2">${escapeHtml(p.business_name)}</h1>
          </div>
          <div class="text-right">
            <div class="text-xs opacity-80">Total Net Earnings</div>
            <div class="text-2xl font-extrabold text-[#FFD76A]">${formatINR(dash.earningsSummary.net_paise)}</div>
          </div>
        </div>

        <div class="grid lg:grid-cols-2 gap-6">
          <!-- Add PG / Hostel -->
          <form id="add-prop-form" class="settlo-card p-6 bg-white space-y-3">
            <h2 class="text-xl font-extrabold">Add PG / Hostel Listing</h2>
            <div class="grid grid-cols-2 gap-2">
              <input id="np-name" type="text" placeholder="Property Name" class="settlo-input" required>
              <select id="np-cat" class="settlo-input"><option value="pg">PG</option><option value="hostel">Hostel</option><option value="flat">Flat</option></select>
            </div>
            <div class="grid grid-cols-3 gap-2">
              <select id="np-occ" class="settlo-input"><option value="coed">Co-ed</option><option value="boys">Boys</option><option value="girls">Girls</option></select>
              <select id="np-city" class="settlo-input">${cities.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('')}</select>
              <input id="np-pin" type="text" placeholder="Pincode" class="settlo-input" required>
            </div>
            <input id="np-addr" type="text" placeholder="Full Street Address" class="settlo-input" required>
            <div class="grid grid-cols-4 gap-2">
              <input id="np-rent" type="number" placeholder="Rent ₹/mo" class="settlo-input" required>
              <input id="np-dep" type="number" placeholder="Deposit ₹" class="settlo-input" required>
              <input id="np-lat" type="number" step="0.0001" value="21.1984" placeholder="Lat" class="settlo-input" required>
              <input id="np-lng" type="number" step="0.0001" value="78.9690" placeholder="Lng" class="settlo-input" required>
            </div>
            <textarea id="np-desc" rows="2" placeholder="Property description, curfew, facilities..." class="settlo-input" required></textarea>
            <button type="submit" class="settlo-btn settlo-btn-primary w-full">Create Property (Pending Admin Approval)</button>
          </form>

          <!-- Add Mess & Today's Menu -->
          <div class="space-y-4">
            <form id="add-mess-form" class="settlo-card p-6 bg-white space-y-3">
              <h2 class="text-xl font-extrabold">Register Mess / Tiffin Kitchen</h2>
              <div class="grid grid-cols-2 gap-2">
                <input id="nm-name" type="text" placeholder="Kitchen Name" class="settlo-input" required>
                <select id="nm-diet" class="settlo-input"><option value="pure_veg">Pure Veg</option><option value="veg_and_nonveg">Veg &amp; Non-Veg</option><option value="jain_friendly">Jain Friendly</option></select>
              </div>
              <div class="grid grid-cols-3 gap-2">
                <select id="nm-city" class="settlo-input">${cities.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('')}</select>
                <input id="nm-lat" type="number" step="0.0001" value="21.199" class="settlo-input" required>
                <input id="nm-lng" type="number" step="0.0001" value="78.970" class="settlo-input" required>
              </div>
              <input id="nm-addr" type="text" placeholder="Kitchen Address" class="settlo-input" required>
              <textarea id="nm-desc" rows="2" placeholder="Meal timings, hygiene, delivery radius..." class="settlo-input" required></textarea>
              <button type="submit" class="settlo-btn settlo-btn-forest w-full">Submit Mess Kitchen</button>
            </form>
          </div>
        </div>

        <!-- Manage Properties (Live Rent Update, Room/Bed Add, Image Upload) -->
        <div class="settlo-card p-6 bg-white space-y-4">
          <h2 class="text-xl font-extrabold">Your Properties (${dash.properties.length})</h2>
          ${dash.properties.map((pr) => `
            <div class="p-4 rounded-2xl bg-[#FFF8F0] border border-black/15 space-y-3">
              <div class="flex flex-wrap justify-between items-center gap-2">
                <div>
                  <span class="text-xs font-extrabold uppercase px-2 py-0.5 rounded bg-white border">${escapeHtml(pr.verification_status)}</span>
                  <strong class="text-lg ml-2">${escapeHtml(pr.name)}</strong> · ${formatINR(pr.monthly_rent_paise)}/mo · ${pr.available_beds_cached} beds open
                </div>
                <div class="flex flex-wrap gap-2">
                  <input type="number" data-rent-input="${pr.id}" value="${Math.round(pr.monthly_rent_paise / 100)}" class="settlo-input w-28 text-xs py-1">
                  <button type="button" data-save-rent="${pr.id}" class="settlo-btn settlo-btn-primary text-xs py-1 px-3 min-h-[36px]">Update Rent Live</button>
                </div>
              </div>
              <div class="flex flex-wrap gap-2 items-center text-xs">
                <input type="text" data-rm-num="${pr.id}" placeholder="Room #" class="settlo-input w-24 text-xs">
                <input type="number" data-rm-beds="${pr.id}" value="2" min="1" class="settlo-input w-20 text-xs">
                <button type="button" data-add-room="${pr.id}" class="settlo-btn settlo-btn-forest text-xs py-1 px-3 min-h-[36px]">+ Add Room &amp; Beds</button>
                <input type="file" data-img-file="${pr.id}" accept="image/*" class="text-xs">
                <button type="button" data-upload-img="${pr.id}" class="settlo-btn settlo-btn-ghost text-xs py-1 px-3 min-h-[36px]">Upload Photo</button>
              </div>
            </div>
          `).join('')}
        </div>

        <!-- Manage Messes & Publish Live Daily Menu / Meal Plans -->
        <div class="settlo-card p-6 bg-white space-y-4">
          <h2 class="text-xl font-extrabold">Your Mess Kitchens (${dash.messes.length})</h2>
          ${dash.messes.map((ms) => `
            <div class="p-4 rounded-2xl bg-[#FFF8F0] border border-black/15 space-y-3">
              <div class="flex justify-between">
                <div><span class="text-xs font-extrabold uppercase px-2 py-0.5 rounded bg-white border">${escapeHtml(ms.verification_status)}</span> <strong class="text-lg ml-2">${escapeHtml(ms.name)}</strong></div>
              </div>
              <div class="grid md:grid-cols-2 gap-3 text-xs">
                <div class="p-3 bg-white rounded-xl border border-black/10 space-y-2">
                  <div class="font-extrabold">Publish Today’s Live Menu</div>
                  <input type="text" data-dm-title="${ms.id}" placeholder="e.g. Homestyle Veg Thali" class="settlo-input text-xs">
                  <input type="text" data-dm-items="${ms.id}" placeholder="4 Roti, Dal Tadka, Jeera Rice, Paneer..." class="settlo-input text-xs">
                  <div class="grid grid-cols-2 gap-2">
                    <input type="number" data-dm-price="${ms.id}" value="90" placeholder="Price ₹" class="settlo-input text-xs">
                    <input type="number" data-dm-qty="${ms.id}" value="40" placeholder="Qty" class="settlo-input text-xs">
                  </div>
                  <button type="button" data-pub-menu="${ms.id}" class="settlo-btn settlo-btn-primary text-xs w-full">Publish Live Menu</button>
                </div>
                <div class="p-3 bg-white rounded-xl border border-black/10 space-y-2">
                  <div class="font-extrabold">Create Monthly Meal Plan</div>
                  <input type="text" data-mp-name="${ms.id}" placeholder="e.g. 2-Time Student Tiffin" class="settlo-input text-xs">
                  <input type="text" data-mp-desc="${ms.id}" placeholder="Lunch + Dinner for 30 days with weekend skip credits" class="settlo-input text-xs">
                  <input type="number" data-mp-price="${ms.id}" value="3000" placeholder="Monthly Price ₹" class="settlo-input text-xs">
                  <button type="button" data-create-plan="${ms.id}" class="settlo-btn settlo-btn-forest text-xs w-full">Add Meal Plan</button>
                </div>
              </div>
            </div>
          `).join('')}
        </div>
      </section>
    `;

    container.querySelector('#add-prop-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await apiFetch('/api/providers/properties', {
          method: 'POST',
          body: {
            name: container.querySelector('#np-name').value,
            category: container.querySelector('#np-cat').value,
            allowedOccupancy: container.querySelector('#np-occ').value,
            cityId: Number(container.querySelector('#np-city').value),
            pincode: container.querySelector('#np-pin').value,
            addressLine: container.querySelector('#np-addr').value,
            monthlyRentPaise: Math.round(Number(container.querySelector('#np-rent').value) * 100),
            securityDepositPaise: Math.round(Number(container.querySelector('#np-dep').value) * 100),
            latitude: Number(container.querySelector('#np-lat').value),
            longitude: Number(container.querySelector('#np-lng').value),
            description: container.querySelector('#np-desc').value,
          },
        });
        toast('Property created and sent for admin approval!', 'success');
        loadProviderView();
      } catch (err) { toast(err.message, 'error'); }
    });

    container.querySelector('#add-mess-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await apiFetch('/api/providers/messes', {
          method: 'POST',
          body: {
            name: container.querySelector('#nm-name').value,
            dietaryType: container.querySelector('#nm-diet').value,
            cityId: Number(container.querySelector('#nm-city').value),
            latitude: Number(container.querySelector('#nm-lat').value),
            longitude: Number(container.querySelector('#nm-lng').value),
            addressLine: container.querySelector('#nm-addr').value,
            description: container.querySelector('#nm-desc').value,
          },
        });
        toast('Mess kitchen created and sent for admin approval!', 'success');
        loadProviderView();
      } catch (err) { toast(err.message, 'error'); }
    });

    container.querySelectorAll('[data-save-rent]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const pid = btn.dataset.saveRent;
        const rentRupees = Number(container.querySelector(`[data-rent-input="${pid}"]`).value);
        await apiFetch(`/api/providers/properties/${pid}`, {
          method: 'PATCH',
          body: { monthlyRentPaise: Math.round(rentRupees * 100) },
        });
        toast('Rent updated & broadcasted live to viewers!', 'success');
        loadProviderView();
      });
    });

    container.querySelectorAll('[data-add-room]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const pid = btn.dataset.addRoom;
        const roomNumber = container.querySelector(`[data-rm-num="${pid}"]`).value.trim();
        const totalBeds = Number(container.querySelector(`[data-rm-beds="${pid}"]`).value);
        await apiFetch(`/api/providers/properties/${pid}/rooms`, {
          method: 'POST',
          body: { roomNumber, totalBeds, sharingCapacity: totalBeds, roomTypeName: `${totalBeds}-Sharing` },
        });
        toast('Room & beds added!', 'success');
        loadProviderView();
      });
    });

    container.querySelectorAll('[data-upload-img]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const pid = btn.dataset.uploadImg;
        const fileInp = container.querySelector(`[data-img-file="${pid}"]`);
        if (!fileInp.files?.[0]) return toast('Select an image file first.', 'warning');
        const fd = new FormData();
        fd.append('images', fileInp.files[0]);
        await apiFetch(`/api/providers/properties/${pid}/images`, { method: 'POST', body: fd });
        toast('Photo uploaded!', 'success');
        loadProviderView();
      });
    });

    container.querySelectorAll('[data-pub-menu]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const mid = btn.dataset.pubMenu;
        await apiFetch(`/api/providers/messes/${mid}/daily-menu`, {
          method: 'POST',
          body: {
            mealSlot: 'lunch',
            title: container.querySelector(`[data-dm-title="${mid}"]`).value,
            itemsSummary: container.querySelector(`[data-dm-items="${mid}"]`).value,
            pricePaise: Math.round(Number(container.querySelector(`[data-dm-price="${mid}"]`).value) * 100),
            totalQuantity: Number(container.querySelector(`[data-dm-qty="${mid}"]`).value),
          },
        });
        toast('Daily menu published & synced in real time!', 'success');
        loadProviderView();
      });
    });

    container.querySelectorAll('[data-create-plan]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const mid = btn.dataset.createPlan;
        await apiFetch(`/api/providers/messes/${mid}/meal-plans`, {
          method: 'POST',
          body: {
            name: container.querySelector(`[data-mp-name="${mid}"]`).value,
            description: container.querySelector(`[data-mp-desc="${mid}"]`).value,
            pricePaise: Math.round(Number(container.querySelector(`[data-mp-price="${mid}"]`).value) * 100),
            mealsPerDay: 2,
            durationDays: 30,
          },
        });
        toast('Meal subscription plan added!', 'success');
        loadProviderView();
      });
    });

    initIcons();
  }

  await loadProviderView();
  const off1 = onRealtime('booking:created', () => loadProviderView());
  return () => { off1(); };
}
