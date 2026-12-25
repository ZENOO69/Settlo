import { apiFetch, escapeHtml, formatINR, formatIST, state } from '../api.js';
import { onRealtime } from '../socket.js';
import { initIcons, openModal, renderEmptyState, toast } from '../ui.js';

export async function renderRoommatesPage(container, navigate) {
  if (!state.user) {
    container.innerHTML = `
      <section class="max-w-3xl mx-auto px-4 py-12">
        ${renderEmptyState({
          icon: 'users',
          title: 'Sign in to discover compatible roommates',
          message: 'Roommate profiles are strictly opt-in from real verified SETTLO accounts—never fabricated. Log in to set your sleep, cleanliness, study, and budget preferences.',
          ctaLabel: 'Login / Register',
          ctaHref: '/login',
        })}
      </section>
    `;
    initIcons();
    return;
  }

  const cities = state.bootstrap?.cities || [];
  const colleges = state.bootstrap?.colleges || [];

  container.innerHTML = `
    <section class="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-8">
      <div class="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 class="text-3xl sm:text-4xl font-extrabold text-[#191919]">Roommate Compatibility Matching</h1>
          <p class="text-sm text-[#524D47]">Weighted lifestyle matching across real opted-in students. Private chat unlocks only after mutual approval.</p>
        </div>
      </div>

      <div class="grid lg:grid-cols-12 gap-8 items-start">
        <form id="rm-profile-form" class="lg:col-span-4 settlo-card p-6 bg-white space-y-3">
          <h2 class="text-xl font-extrabold">Your Roommate Profile</h2>
          <div>
            <label class="block text-xs font-bold mb-1">City</label>
            <select id="rm-city" class="settlo-input" required>
              ${cities.map((c) => `<option value="${c.id}" ${state.selectedCityId === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold mb-1">College (Optional)</label>
            <select id="rm-college" class="settlo-input">
              <option value="">Any College</option>
              ${colleges.map((c) => `<option value="${c.id}">${escapeHtml(c.short_name || c.name)}</option>`).join('')}
            </select>
          </div>
          <div class="grid grid-cols-2 gap-2">
            <div>
              <label class="block text-xs font-bold mb-1">Monthly Budget (₹)</label>
              <input id="rm-budget" type="number" min="1500" value="6000" class="settlo-input" required>
            </div>
            <div>
              <label class="block text-xs font-bold mb-1">Cleanliness (1-5)</label>
              <input id="rm-clean" type="number" min="1" max="5" value="4" class="settlo-input" required>
            </div>
          </div>
          <div class="grid grid-cols-2 gap-2">
            <div>
              <label class="block text-xs font-bold mb-1">Sleep Schedule</label>
              <select id="rm-sleep" class="settlo-input">
                <option value="early_bird">Early Bird</option>
                <option value="flexible" selected>Flexible</option>
                <option value="night_owl">Night Owl</option>
              </select>
            </div>
            <div>
              <label class="block text-xs font-bold mb-1">Study Habit</label>
              <select id="rm-study" class="settlo-input">
                <option value="quiet_focus">Quiet Focus</option>
                <option value="moderate" selected>Moderate</option>
                <option value="group_study">Group Study</option>
              </select>
            </div>
          </div>
          <div class="grid grid-cols-2 gap-2">
            <div>
              <label class="block text-xs font-bold mb-1">Food Preference</label>
              <select id="rm-food" class="settlo-input">
                <option value="any">Any</option>
                <option value="veg">Veg</option>
                <option value="non_veg">Non-Veg</option>
                <option value="jain">Jain</option>
              </select>
            </div>
            <div>
              <label class="block text-xs font-bold mb-1">Guest Policy</label>
              <select id="rm-guest" class="settlo-input">
                <option value="no_guests">No Guests</option>
                <option value="daytime_only" selected>Daytime Only</option>
                <option value="occasional_overnight">Occasional Overnight</option>
              </select>
            </div>
          </div>
          <div>
            <label class="block text-xs font-bold mb-1">Short Bio</label>
            <textarea id="rm-bio" rows="3" placeholder="Course, year, daily routine, what matters in a roommate..." class="settlo-input" required></textarea>
          </div>
          <label class="flex items-center gap-2 text-xs font-bold">
            <input id="rm-discoverable" type="checkbox" checked> Opt in to roommate discovery
          </label>
          <button type="submit" class="settlo-btn settlo-btn-primary w-full">Save Profile &amp; Find Matches</button>
        </form>

        <div id="rm-matches-col" class="lg:col-span-8 space-y-4">
          <div class="skeleton h-48"></div>
        </div>
      </div>
    </section>
  `;

  async function loadMatches() {
    const col = container.querySelector('#rm-matches-col');
    try {
      const data = await apiFetch('/api/marketplace/roommates');
      if (data.myProfile) {
        container.querySelector('#rm-city').value = String(data.myProfile.city_id);
        if (data.myProfile.college_id) container.querySelector('#rm-college').value = String(data.myProfile.college_id);
        container.querySelector('#rm-budget').value = Math.round(data.myProfile.budget_paise / 100);
        container.querySelector('#rm-clean').value = data.myProfile.cleanliness_level;
        container.querySelector('#rm-sleep').value = data.myProfile.sleep_schedule;
        container.querySelector('#rm-study').value = data.myProfile.study_habit;
        container.querySelector('#rm-food').value = data.myProfile.food_preference;
        container.querySelector('#rm-guest').value = data.myProfile.guest_policy;
        container.querySelector('#rm-bio').value = data.myProfile.bio;
        container.querySelector('#rm-discoverable').checked = Boolean(data.myProfile.is_discoverable);
      }

      if (!data.myProfile) {
        col.innerHTML = renderEmptyState({
          icon: 'user-plus',
          title: 'Complete your Roommate Profile first',
          message: 'Save your budget, sleep schedule, and study routine on the left to compute compatibility scores with other opted-in students.',
        });
        initIcons();
        return;
      }

      const matches = data.matches || [];
      if (matches.length === 0) {
        col.innerHTML = renderEmptyState({
          icon: 'users',
          title: 'No opted-in roommates in this city yet',
          message: 'Your profile is saved! As other verified students opt in to roommate discovery in your city, compatible matches appear here automatically.',
        });
        initIcons();
        return;
      }

      col.innerHTML = matches.map((m) => `
        <article class="settlo-card p-5 bg-white">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div class="flex items-center gap-2">
                <span class="px-3 py-1 rounded-full bg-[#FFD76A] border border-[#191919] text-xs font-extrabold">${m.compatibilityScore}% Match</span>
                <span class="text-xs font-bold text-[#174C3C]">${escapeHtml(m.cityName)}${m.collegeName ? ' · ' + escapeHtml(m.collegeName) : ''}</span>
              </div>
              <h3 class="text-xl font-extrabold mt-2">${escapeHtml(m.fullName)}</h3>
              <p class="text-xs text-[#524D47]">Target Budget: <strong>${formatINR(m.budgetPaise)}/mo</strong> · Sleep: ${escapeHtml(m.sleepSchedule.replace('_', ' '))}</p>
            </div>
            <div class="flex gap-2">
              ${!m.connectionStatus ? `<button type="button" data-connect-user="${m.userId}" class="settlo-btn settlo-btn-primary text-xs py-2 px-3 min-h-[38px]">Connect</button>` : ''}
              ${m.isIncomingRequest ? `
                <button type="button" data-respond-match="${m.connectionId}" data-action="accepted" class="settlo-btn settlo-btn-forest text-xs py-2 px-3 min-h-[38px]">Accept</button>
                <button type="button" data-respond-match="${m.connectionId}" data-action="rejected" class="settlo-btn settlo-btn-ghost text-xs py-2 px-3 min-h-[38px]">Decline</button>
              ` : ''}
              ${m.connectionStatus === 'accepted' ? `<a href="/account" data-nav class="settlo-btn settlo-btn-forest text-xs py-2 px-3 min-h-[38px]">Open Private Chat</a>` : ''}
              ${m.connectionStatus === 'pending' && !m.isIncomingRequest ? `<span class="px-3 py-2 rounded-xl bg-[#FFF3CC] text-xs font-bold">Request Pending</span>` : ''}
              ${m.connectionId ? `<button type="button" data-respond-match="${m.connectionId}" data-action="blocked" class="text-xs text-[#524D47] underline px-2">Block</button>` : ''}
            </div>
          </div>
          <p class="text-sm text-[#191919] mt-3">${escapeHtml(m.bio)}</p>
          <div class="mt-3 grid sm:grid-cols-3 gap-2 text-[11px]">
            ${m.breakdown.map((b) => `
              <div class="p-2 rounded-xl bg-[#FFF8F0] border border-black/10">
                <div class="font-bold">${escapeHtml(b.axis)}: ${b.points}/${b.maxPoints}</div>
                <div class="text-[#524D47]">${escapeHtml(b.reason)}</div>
              </div>
            `).join('')}
          </div>
        </article>
      `).join('');

      col.querySelectorAll('[data-connect-user]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            await apiFetch('/api/marketplace/roommates/connect', { method: 'POST', body: { targetUserId: Number(btn.dataset.connectUser) } });
            toast('Connection request sent!', 'success');
            loadMatches();
          } catch (err) { toast(err.message, 'error'); }
        });
      });

      col.querySelectorAll('[data-respond-match]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            await apiFetch(`/api/marketplace/roommates/matches/${btn.dataset.respondMatch}/respond`, {
              method: 'POST',
              body: { action: btn.dataset.action },
            });
            toast(`Updated match status to ${btn.dataset.action}.`, 'success');
            loadMatches();
          } catch (err) { toast(err.message, 'error'); }
        });
      });

      initIcons();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  container.querySelector('#rm-profile-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await apiFetch('/api/marketplace/roommates/profile', {
        method: 'PUT',
        body: {
          cityId: Number(container.querySelector('#rm-city').value),
          collegeId: container.querySelector('#rm-college').value ? Number(container.querySelector('#rm-college').value) : null,
          budgetPaise: Math.round(Number(container.querySelector('#rm-budget').value) * 100),
          cleanlinessLevel: Number(container.querySelector('#rm-clean').value),
          sleepSchedule: container.querySelector('#rm-sleep').value,
          studyHabit: container.querySelector('#rm-study').value,
          foodPreference: container.querySelector('#rm-food').value,
          guestPolicy: container.querySelector('#rm-guest').value,
          bio: container.querySelector('#rm-bio').value,
          isDiscoverable: container.querySelector('#rm-discoverable').checked,
        },
      });
      toast('Roommate profile updated!', 'success');
      loadMatches();
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  await loadMatches();
}

export async function renderRequestsPage(container, navigate) {
  const cities = state.bootstrap?.cities || [];
  const colleges = state.bootstrap?.colleges || [];

  container.innerHTML = `
    <section class="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-8">
      <div>
        <span class="px-3 py-1 rounded-full bg-[#FFD76A] border border-[#191919] text-xs font-extrabold uppercase">Reverse Marketplace</span>
        <h1 class="text-3xl sm:text-4xl font-extrabold text-[#191919] mt-2">Post Your Accommodation Requirement</h1>
        <p class="text-sm text-[#524D47]">Tell verified PG &amp; hostel owners what you need. Receive transparent offers without sharing your phone or email publicly.</p>
      </div>

      <div class="grid lg:grid-cols-12 gap-8 items-start">
        <form id="req-post-form" class="lg:col-span-4 settlo-card p-6 bg-white space-y-3">
          <h2 class="text-xl font-extrabold">Publish Requirement</h2>
          <div>
            <label class="block text-xs font-bold mb-1">City</label>
            <select id="rq-city" class="settlo-input" required>
              ${cities.map((c) => `<option value="${c.id}" ${state.selectedCityId === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold mb-1">College (Optional)</label>
            <select id="rq-college" class="settlo-input">
              <option value="">Any College</option>
              ${colleges.map((c) => `<option value="${c.id}">${escapeHtml(c.short_name || c.name)}</option>`).join('')}
            </select>
          </div>
          <div class="grid grid-cols-2 gap-2">
            <div>
              <label class="block text-xs font-bold mb-1">Max Budget (₹/mo)</label>
              <input id="rq-budget" type="number" min="2000" value="7500" class="settlo-input" required>
            </div>
            <div>
              <label class="block text-xs font-bold mb-1">Move-In Date</label>
              <input id="rq-date" type="date" value="${new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10)}" class="settlo-input" required>
            </div>
          </div>
          <div class="grid grid-cols-2 gap-2">
            <div>
              <label class="block text-xs font-bold mb-1">Sharing</label>
              <select id="rq-sharing" class="settlo-input">
                <option value="any">Any</option>
                <option value="single">Single</option>
                <option value="double">Double</option>
                <option value="triple">Triple</option>
              </select>
            </div>
            <div>
              <label class="block text-xs font-bold mb-1">Food</label>
              <select id="rq-food" class="settlo-input">
                <option value="any">Any</option>
                <option value="veg">Veg</option>
                <option value="non_veg">Non-Veg</option>
                <option value="jain">Jain</option>
              </select>
            </div>
          </div>
          <div>
            <label class="block text-xs font-bold mb-1">Notes</label>
            <textarea id="rq-notes" rows="2" placeholder="Quiet study room, Wi-Fi, near bus stop..." class="settlo-input"></textarea>
          </div>
          <button type="submit" class="settlo-btn settlo-btn-primary w-full">Post Requirement</button>
        </form>

        <div id="req-list-col" class="lg:col-span-8 space-y-4">
          <div class="skeleton h-40"></div>
        </div>
      </div>
    </section>
  `;

  async function loadRequests() {
    const col = container.querySelector('#req-list-col');
    try {
      const data = await apiFetch('/api/marketplace/requests');
      const reqs = data.requests || [];
      if (reqs.length === 0) {
        col.innerHTML = renderEmptyState({
          icon: 'megaphone',
          title: 'No open student requirements right now',
          message: 'Be the first to publish your move-in budget and sharing preference so approved property owners can send tailored offers.',
        });
        initIcons();
        return;
      }

      col.innerHTML = reqs.map((r) => `
        <article class="settlo-card p-5 bg-white">
          <div class="flex flex-wrap justify-between items-start gap-2">
            <div>
              <span class="px-2.5 py-0.5 rounded-full bg-[#E1EFEA] text-[#174C3C] text-[11px] font-extrabold uppercase">${escapeHtml(r.city_name)}${r.college_name ? ' · Near ' + escapeHtml(r.college_name) : ''}</span>
              <h3 class="text-lg font-extrabold mt-1">${escapeHtml(r.student_first_name || 'Student')} · Budget up to ${formatINR(r.max_budget_paise)}/mo</h3>
              <p class="text-xs text-[#524D47]">Move-in: ${escapeHtml(r.move_in_date)} · Sharing: ${escapeHtml(r.room_sharing_pref)} · Food: ${escapeHtml(r.food_pref)}</p>
              ${r.notes ? `<p class="text-sm mt-2">${escapeHtml(r.notes)}</p>` : ''}
            </div>
            <span class="text-xs font-extrabold px-2.5 py-1 rounded-xl bg-[#FFF3CC] border border-[#191919]">${r.offer_count} Offer(s)</span>
          </div>

          ${r.isOwner && r.offers?.length > 0 ? `
            <div class="mt-4 pt-3 border-t border-black/10 space-y-2">
              <div class="text-xs font-extrabold uppercase text-[#174C3C]">Incoming Offers from Verified Owners</div>
              ${r.offers.map((o) => `
                <div class="p-3 rounded-xl bg-[#FFF8F0] border border-black/10 flex flex-wrap justify-between items-center gap-2 text-xs">
                  <div>
                    <a href="/stays/${escapeHtml(o.property_slug)}" data-nav class="font-extrabold underline">${escapeHtml(o.property_name)}</a> (${escapeHtml(o.business_name)})
                    <div>Offered Rent: <strong>${formatINR(o.offered_rent_paise)}/mo</strong> · Deposit: <strong>${formatINR(o.deposit_paise)}</strong> · Status: <strong>${escapeHtml(o.status)}</strong></div>
                    ${o.conditions ? `<div class="text-[#524D47]">${escapeHtml(o.conditions)}</div>` : ''}
                  </div>
                  ${o.status === 'pending' ? `
                    <div class="flex gap-2">
                      <button type="button" data-offer-id="${o.id}" data-act="accept" class="settlo-btn settlo-btn-forest text-xs py-1 px-3 min-h-[34px]">Accept</button>
                      <button type="button" data-offer-id="${o.id}" data-act="reject" class="settlo-btn settlo-btn-ghost text-xs py-1 px-3 min-h-[34px]">Reject</button>
                    </div>
                  ` : ''}
                </div>
              `).join('')}
            </div>
          ` : ''}
        </article>
      `).join('');

      col.querySelectorAll('[data-offer-id]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            await apiFetch(`/api/marketplace/offers/${btn.dataset.offerId}/respond`, {
              method: 'POST',
              body: { action: btn.dataset.act },
            });
            toast(`Offer ${btn.dataset.act}ed.`, 'success');
            loadRequests();
          } catch (err) { toast(err.message, 'error'); }
        });
      });

      initIcons();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  container.querySelector('#req-post-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.user) return navigate('/login');
    try {
      await apiFetch('/api/marketplace/requests', {
        method: 'POST',
        body: {
          cityId: Number(container.querySelector('#rq-city').value),
          collegeId: container.querySelector('#rq-college').value ? Number(container.querySelector('#rq-college').value) : null,
          maxBudgetPaise: Math.round(Number(container.querySelector('#rq-budget').value) * 100),
          moveInDate: container.querySelector('#rq-date').value,
          roomSharingPref: container.querySelector('#rq-sharing').value,
          foodPref: container.querySelector('#rq-food').value,
          notes: container.querySelector('#rq-notes').value,
        },
      });
      toast('Requirement published to verified property owners!', 'success');
      loadRequests();
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  await loadRequests();
  const off1 = onRealtime('offer:received', () => loadRequests());
  const off2 = onRealtime('request:created', () => loadRequests());
  return () => { off1(); off2(); };
}
