import { apiFetch, escapeHtml, formatINR, formatIST, refreshAuthAndBootstrap, state } from '../api.js';
import { connectSocket, onRealtime } from '../socket.js';
import { initIcons, openModal, renderEmptyState, toast } from '../ui.js';

export async function renderAuthScreen(container, navigate, mode = 'login', queryString = '') {
  const qs = new URLSearchParams(queryString || '');
  const token = qs.get('token') || '';

  if (mode === 'verify-email') {
    container.innerHTML = `<section class="max-w-md mx-auto px-4 py-16 text-center"><div class="settlo-card p-8"><h1 class="text-2xl font-extrabold">Verifying your email...</h1></div></section>`;
    try {
      await apiFetch('/api/auth/verify-email', { method: 'POST', body: { token } });
      toast('Email verified successfully!', 'success');
      navigate('/account');
    } catch (err) {
      container.innerHTML = `<section class="max-w-md mx-auto px-4 py-16 text-center"><div class="settlo-card p-8"><h1 class="text-2xl font-extrabold text-[#F45D32]">Verification Failed</h1><p class="text-sm mt-2">${escapeHtml(err.message)}</p><a href="/login" data-nav class="settlo-btn settlo-btn-primary mt-4">Back to Login</a></div></section>`;
    }
    return;
  }

  if (mode === 'forgot') {
    container.innerHTML = `
      <section class="max-w-md mx-auto px-4 py-12">
        <form id="forgot-form" class="settlo-brutal-card p-7 bg-white space-y-4">
          <h1 class="text-2xl font-extrabold">Forgot Password</h1>
          <p class="text-xs text-[#524D47]">Enter your registered email to receive a 30-minute reset link.</p>
          <input id="fg-email" type="email" class="settlo-input" placeholder="you@example.com" required>
          <button type="submit" class="settlo-btn settlo-btn-primary w-full">Send Reset Link</button>
          <a href="/login" data-nav class="block text-center text-xs font-bold text-[#174C3C]">Back to Login</a>
        </form>
      </section>
    `;
    container.querySelector('#forgot-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await apiFetch('/api/auth/forgot-password', { method: 'POST', body: { email: container.querySelector('#fg-email').value } });
        toast(res.message, 'success');
      } catch (err) { toast(err.message, 'error'); }
    });
    return;
  }

  if (mode === 'reset') {
    container.innerHTML = `
      <section class="max-w-md mx-auto px-4 py-12">
        <form id="reset-form" class="settlo-brutal-card p-7 bg-white space-y-4">
          <h1 class="text-2xl font-extrabold">Set New Password</h1>
          <input id="rs-token" type="text" value="${escapeHtml(token)}" class="settlo-input" placeholder="Reset token" required>
          <input id="rs-pass" type="password" minlength="8" class="settlo-input" placeholder="New password (min 8 characters)" required>
          <button type="submit" class="settlo-btn settlo-btn-primary w-full">Reset Password</button>
        </form>
      </section>
    `;
    container.querySelector('#reset-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await apiFetch('/api/auth/reset-password', { method: 'POST', body: { token: container.querySelector('#rs-token').value, newPassword: container.querySelector('#rs-pass').value } });
        toast('Password updated! Please sign in.', 'success');
        navigate('/login');
      } catch (err) { toast(err.message, 'error'); }
    });
    return;
  }

  if (mode === 'register') {
    container.innerHTML = `
      <section class="max-w-lg mx-auto px-4 py-10">
        <form id="register-form" class="settlo-brutal-card p-7 bg-white space-y-4">
          <div>
            <h1 class="text-3xl font-extrabold">Create Your SETTLO Account</h1>
            <p class="text-xs text-[#524D47] mt-1">Secured with Argon2id hashing &amp; encrypted HTTP-only sessions.</p>
          </div>
          <div class="grid sm:grid-cols-2 gap-3">
            <div><label class="block text-xs font-bold mb-1">Full Name</label><input id="reg-name" type="text" class="settlo-input" required></div>
            <div><label class="block text-xs font-bold mb-1">Contact Number</label><input id="reg-phone" type="tel" placeholder="10-digit Indian mobile" class="settlo-input" required></div>
          </div>
          <div><label class="block text-xs font-bold mb-1">Email</label><input id="reg-email" type="email" class="settlo-input" required></div>
          <div><label class="block text-xs font-bold mb-1">Current Address</label><input id="reg-address" type="text" class="settlo-input" required></div>
          <div><label class="block text-xs font-bold mb-1">Password (min 8 chars)</label><input id="reg-pass" type="password" minlength="8" class="settlo-input" required></div>
          <button type="submit" class="settlo-btn settlo-btn-primary w-full">Create Account</button>
          <p class="text-xs text-center text-[#524D47]">Already registered? <a href="/login" data-nav class="font-bold text-[#174C3C] underline">Sign In</a></p>
        </form>
      </section>
    `;
    container.querySelector('#register-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await apiFetch('/api/auth/register', {
          method: 'POST',
          body: {
            fullName: container.querySelector('#reg-name').value,
            phone: container.querySelector('#reg-phone').value,
            email: container.querySelector('#reg-email').value,
            address: container.querySelector('#reg-address').value,
            password: container.querySelector('#reg-pass').value,
          },
        });
        await refreshAuthAndBootstrap();
        connectSocket();
        toast('Welcome to SETTLO!', 'success');
        navigate('/onboarding');
      } catch (err) { toast(err.message, 'error'); }
    });
    return;
  }

  // Login screen
  container.innerHTML = `
    <section class="max-w-md mx-auto px-4 py-12">
      <form id="login-form" class="settlo-brutal-card p-7 bg-white space-y-4">
        <div>
          <h1 class="text-3xl font-extrabold">Welcome Back</h1>
          <p class="text-xs text-[#524D47] mt-1">Sign in as a student, service provider, or administrator.</p>
        </div>
        <div><label class="block text-xs font-bold mb-1">Email</label><input id="lg-email" type="email" class="settlo-input" required></div>
        <div><label class="block text-xs font-bold mb-1">Password</label><input id="lg-pass" type="password" class="settlo-input" required></div>
        <button type="submit" class="settlo-btn settlo-btn-primary w-full">Sign In</button>
        <div class="flex justify-between text-xs font-bold text-[#174C3C]">
          <a href="/forgot-password" data-nav class="underline">Forgot password?</a>
          <a href="/register" data-nav class="underline">Create account</a>
        </div>
      </form>
    </section>
  `;

  container.querySelector('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const res = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: { email: container.querySelector('#lg-email').value, password: container.querySelector('#lg-pass').value },
      });
      await refreshAuthAndBootstrap();
      connectSocket();
      toast('Signed in!', 'success');
      if (res.requiresPasswordChange) return navigate('/account');
      if (res.user.roles.includes('admin')) return navigate('/admin');
      if (res.user.roles.includes('provider') && res.user.provider) return navigate('/provider');
      return navigate('/account');
    } catch (err) { toast(err.message, 'error'); }
  });
}

export async function renderOnboardingPage(container, navigate) {
  if (!state.user) return navigate('/login');
  const cities = state.bootstrap?.cities || [];
  const colleges = state.bootstrap?.colleges || [];
  container.innerHTML = `
    <section class="max-w-lg mx-auto px-4 py-10">
      <form id="onb-form" class="settlo-brutal-card p-7 bg-white space-y-4">
        <span class="px-3 py-1 rounded-full bg-[#FFD76A] border border-[#191919] text-xs font-extrabold uppercase">Personalised Setup</span>
        <h1 class="text-3xl font-extrabold">Where are you moving?</h1>
        <div>
          <label class="block text-xs font-bold mb-1">City</label>
          <select id="ob-city" class="settlo-input">
            ${cities.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('')}
          </select>
        </div>
        <div>
          <label class="block text-xs font-bold mb-1">College / Workplace</label>
          <select id="ob-college" class="settlo-input">
            <option value="">Select later</option>
            ${colleges.map((c) => `<option value="${c.id}">${escapeHtml(c.short_name || c.name)} (${escapeHtml(c.city_name)})</option>`).join('')}
          </select>
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div><label class="block text-xs font-bold mb-1">Monthly Budget (₹)</label><input id="ob-budget" type="number" value="9000" class="settlo-input"></div>
          <div>
            <label class="block text-xs font-bold mb-1">Food Preference</label>
            <select id="ob-food" class="settlo-input">
              <option value="any">Any</option><option value="veg">Veg</option><option value="non_veg">Non-Veg</option><option value="jain">Jain</option>
            </select>
          </div>
        </div>
        <button type="submit" class="settlo-btn settlo-btn-primary w-full">Save Preferences &amp; Start Exploring</button>
      </form>
    </section>
  `;
  container.querySelector('#onb-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    await apiFetch('/api/auth/onboarding', {
      method: 'PUT',
      body: {
        preferredCityId: Number(container.querySelector('#ob-city').value),
        preferredCollegeId: container.querySelector('#ob-college').value ? Number(container.querySelector('#ob-college').value) : null,
        monthlyBudgetPaise: Number(container.querySelector('#ob-budget').value || 9000) * 100,
        foodPreference: container.querySelector('#ob-food').value,
      },
    });
    await refreshAuthAndBootstrap();
    toast('Preferences saved!', 'success');
    navigate('/');
  });
}

export async function renderSavedPage(container, navigate) {
  if (!state.user) {
    container.innerHTML = `<section class="max-w-3xl mx-auto p-8">${renderEmptyState({ icon: 'heart', title: 'Sign in to view your saved stays & kitchens', message: 'Save PGs and mess services to compare them side-by-side.', ctaLabel: 'Sign In', ctaHref: '/login' })}</section>`;
    initIcons();
    return;
  }
  const data = await apiFetch('/api/marketplace/wishlist');
  container.innerHTML = `
    <section class="max-w-6xl mx-auto px-4 py-8 space-y-6">
      <div class="flex justify-between items-center">
        <h1 class="text-3xl font-extrabold">Saved Places &amp; Kitchens</h1>
        <a href="/compare" data-nav class="settlo-btn settlo-btn-forest text-xs">Open Side-by-Side Comparison</a>
      </div>
      ${data.properties.length === 0 && data.messes.length === 0
        ? renderEmptyState({ icon: 'heart', title: 'Nothing saved yet', message: 'Tap the heart icon on any PG, hostel, or mess kitchen to shortlist it here.', ctaLabel: 'Explore Stays', ctaHref: '/stays' })
        : `<div class="grid md:grid-cols-3 gap-5">
            ${data.properties.map((p) => `
              <div class="settlo-card p-5 bg-white">
                <h3 class="font-extrabold text-lg"><a href="/stays/${escapeHtml(p.slug)}" data-nav class="hover:text-[#F45D32]">${escapeHtml(p.name)}</a></h3>
                <p class="text-xs text-[#524D47]">${escapeHtml(p.city_name)} · ${formatINR(p.monthly_rent_paise)}/mo</p>
              </div>
            `).join('')}
          </div>`}
    </section>
  `;
  initIcons();
}

export async function renderComparePage(container) {
  if (!state.user) return renderSavedPage(container);
  const data = await apiFetch('/api/properties/compare/list');
  const props = data.properties || [];
  container.innerHTML = `
    <section class="max-w-7xl mx-auto px-4 py-8">
      <h1 class="text-3xl font-extrabold mb-6">Side-by-Side Property Comparison</h1>
      ${props.length === 0
        ? renderEmptyState({ icon: 'columns-2', title: 'Comparison tray is empty', message: 'Click "+ Compare" on up to 4 properties in Stays Discovery to inspect monthly rent, deposits, rules, and amenities side-by-side.', ctaLabel: 'Browse Stays', ctaHref: '/stays' })
        : `<div class="overflow-x-auto settlo-card bg-white p-4">
            <table class="w-full text-sm text-left">
              <thead>
                <tr class="border-b-2 border-[#191919]">
                  <th class="p-3">Metric</th>
                  ${props.map((p) => `<th class="p-3 font-extrabold"><a href="/stays/${escapeHtml(p.slug)}" data-nav class="underline text-[#F45D32]">${escapeHtml(p.name)}</a></th>`).join('')}
                </tr>
              </thead>
              <tbody class="divide-y divide-black/10">
                <tr><td class="p-3 font-bold">City / Locality</td>${props.map((p) => `<td class="p-3">${escapeHtml(p.locality_name || p.city_name)}</td>`).join('')}</tr>
                <tr><td class="p-3 font-bold">Monthly Rent</td>${props.map((p) => `<td class="p-3 font-extrabold">${formatINR(p.monthly_rent_paise)}</td>`).join('')}</tr>
                <tr><td class="p-3 font-bold">Refundable Deposit</td>${props.map((p) => `<td class="p-3">${formatINR(p.security_deposit_paise)}</td>`).join('')}</tr>
                <tr><td class="p-3 font-bold">Maintenance</td>${props.map((p) => `<td class="p-3">${formatINR(p.maintenance_paise)}</td>`).join('')}</tr>
                <tr><td class="p-3 font-bold">Available Beds</td>${props.map((p) => `<td class="p-3">${p.available_beds_cached}</td>`).join('')}</tr>
                <tr><td class="p-3 font-bold">Curfew</td>${props.map((p) => `<td class="p-3">${escapeHtml(p.curfew_time || 'None listed')}</td>`).join('')}</tr>
                <tr><td class="p-3 font-bold">Remove</td>${props.map((p) => `<td class="p-3"><button type="button" data-rm-cmp="${p.id}" class="text-xs text-[#F45D32] underline font-bold">Remove</button></td>`).join('')}</tr>
              </tbody>
            </table>
          </div>`}
    </section>
  `;
  container.querySelectorAll('[data-rm-cmp]').forEach((b) => {
    b.addEventListener('click', async () => {
      await apiFetch(`/api/properties/compare/${b.dataset.rmCmp}`, { method: 'DELETE' });
      renderComparePage(container);
    });
  });
  initIcons();
}

export async function renderCheckoutPage(container, navigate, mode = 'checkout') {
  if (!state.user) return navigate('/login');
  const pending = JSON.parse(sessionStorage.getItem('settlo_pending_checkout') || '[]');
  if (mode === 'cart') {
    const cart = await apiFetch('/api/marketplace/cart');
    container.innerHTML = `
      <section class="max-w-4xl mx-auto px-4 py-8 space-y-6">
        <h1 class="text-3xl font-extrabold">Your Cart &amp; Pending Reservations</h1>
        ${pending.length === 0 && cart.cartItems.length === 0
          ? renderEmptyState({ icon: 'shopping-bag', title: 'Your cart is empty', message: 'Select a bed on a stay listing or pick a meal plan to proceed to transparent checkout.', ctaLabel: 'Find a Stay', ctaHref: '/stays' })
          : `<div class="settlo-card p-6 bg-white space-y-3">
              <p class="text-sm font-bold">${pending.length} pending booking/meal reservation(s) ready for checkout.</p>
              <a href="/checkout" data-nav class="settlo-btn settlo-btn-primary">Proceed to Checkout</a>
            </div>`}
      </section>
    `;
    initIcons();
    return;
  }

  container.innerHTML = `
    <section class="max-w-2xl mx-auto px-4 py-10 space-y-6">
      <div class="settlo-brutal-card p-7 bg-white space-y-5">
        <h1 class="text-3xl font-extrabold">Checkout &amp; Verification</h1>
        <p class="text-xs text-[#524D47]">All amounts are recalculated strictly on the SETTLO server. Never trust client-side price tampering.</p>
        ${pending.length === 0
          ? `<p class="text-sm">No active reservation selected. Go to your <a href="/account" data-nav class="underline font-bold text-[#174C3C]">Account</a> to view pending bookings.</p>`
          : `<div class="space-y-3">
              <div>
                <label class="block text-xs font-bold mb-1">Coupon Code (Optional)</label>
                <input id="ck-coupon" type="text" placeholder="Enter coupon code" class="settlo-input">
              </div>
              <button id="ck-pay-btn" type="button" class="settlo-btn settlo-btn-primary w-full">Calculate Server Order &amp; Pay with Razorpay</button>
              <div id="ck-result-box" class="text-xs"></div>
            </div>`}
      </div>
    </section>
  `;

  container.querySelector('#ck-pay-btn')?.addEventListener('click', async () => {
    const box = container.querySelector('#ck-result-box');
    try {
      const res = await apiFetch('/api/payments/checkout', {
        method: 'POST',
        body: { items: pending, couponCode: container.querySelector('#ck-coupon').value.trim() || null },
      });

      if (!res.gatewayConfigured) {
        box.innerHTML = `
          <div class="p-4 rounded-2xl bg-[#FFF3CC] border-2 border-[#191919] space-y-2">
            <div class="font-extrabold">Order ${escapeHtml(res.order.order_code)} Calculated: ${formatINR(res.order.total_paise)}</div>
            <p>${escapeHtml(res.message)}</p>
          </div>
        `;
        return;
      }

      if (!window.Razorpay) {
        await new Promise((resolve, reject) => {
          const s = document.createElement('script');
          s.src = 'https://checkout.razorpay.com/v1/checkout.js';
          s.onload = resolve;
          s.onerror = () => reject(new Error('Failed to load Razorpay Checkout SDK.'));
          document.head.appendChild(s);
        });
      }

      const rzp = new window.Razorpay({
        key: res.razorpay.keyId,
        amount: res.razorpay.amount,
        currency: res.razorpay.currency,
        name: 'SETTLO',
        description: `Order ${res.order.order_code}`,
        order_id: res.razorpay.razorpayOrderId,
        prefill: { name: state.user.fullName, email: state.user.email, contact: state.user.phone || '' },
        handler: async (response) => {
          try {
            const ver = await apiFetch('/api/payments/verify', {
              method: 'POST',
              body: {
                orderId: res.order.id,
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
              },
            });
            sessionStorage.removeItem('settlo_pending_checkout');
            toast(`Payment verified! Invoice ${ver.invoice?.invoice_number || ''} generated.`, 'success');
            navigate('/account');
          } catch (e) { toast(e.message, 'error'); }
        },
      });
      rzp.open();
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}

export async function renderAccountPage(container, navigate, section = 'account') {
  if (!state.user) return navigate('/login');

  if (section === 'notifications') {
    const data = await apiFetch('/api/comms/notifications');
    container.innerHTML = `
      <section class="max-w-3xl mx-auto px-4 py-8 space-y-4">
        <div class="flex justify-between items-center">
          <h1 class="text-3xl font-extrabold">Notifications</h1>
          <button id="notif-read-all" type="button" class="settlo-btn settlo-btn-ghost text-xs">Mark All Read</button>
        </div>
        ${data.notifications.length === 0
          ? renderEmptyState({ icon: 'bell', title: 'No notifications yet', message: 'Real-time booking, meal menu, offer, and payment alerts appear here.' })
          : data.notifications.map((n) => `
              <div class="settlo-card p-4 ${n.is_read ? 'bg-white' : 'bg-[#FFF3CC] border-[#191919]'} flex justify-between gap-3">
                <div>
                  <div class="font-extrabold text-sm">${escapeHtml(n.title)}</div>
                  <p class="text-xs text-[#524D47] mt-0.5">${escapeHtml(n.body)}</p>
                  <div class="text-[11px] text-[#524D47] mt-1">${formatIST(n.created_at)}</div>
                </div>
                ${n.link ? `<a href="${escapeHtml(n.link)}" data-nav class="text-xs font-bold text-[#F45D32] shrink-0">Open →</a>` : ''}
              </div>
            `).join('')}
      </section>
    `;
    container.querySelector('#notif-read-all')?.addEventListener('click', async () => {
      await apiFetch('/api/comms/notifications/read-all', { method: 'POST' });
      renderAccountPage(container, navigate, 'notifications');
    });
    initIcons();
    return;
  }

  if (section === 'support') {
    const data = await apiFetch('/api/comms/support');
    container.innerHTML = `
      <section class="max-w-5xl mx-auto px-4 py-8 grid md:grid-cols-12 gap-6 items-start">
        <form id="sup-form" class="md:col-span-5 settlo-card p-6 bg-white space-y-3">
          <h1 class="text-2xl font-extrabold">Help &amp; Support</h1>
          <select id="sup-cat" class="settlo-input">
            <option value="booking">Booking / Deposit</option>
            <option value="food">Mess / Tiffin</option>
            <option value="payment">Payment / Refund</option>
            <option value="safety">Safety &amp; Verification</option>
            <option value="other">Other</option>
          </select>
          <input id="sup-sub" type="text" placeholder="Short subject" class="settlo-input" required>
          <textarea id="sup-body" rows="4" placeholder="Describe your issue clearly..." class="settlo-input" required></textarea>
          <button type="submit" class="settlo-btn settlo-btn-primary w-full">Raise Support Ticket</button>
        </form>
        <div class="md:col-span-7 space-y-3">
          <h2 class="text-xl font-extrabold">Your Tickets</h2>
          ${data.tickets.length === 0
            ? '<p class="text-sm text-[#524D47]">No support tickets raised yet.</p>'
            : data.tickets.map((t) => `
                <div class="settlo-card p-4 bg-white">
                  <div class="flex justify-between text-xs font-bold">
                    <span>${escapeHtml(t.ticket_code)} · ${escapeHtml(t.category)}</span>
                    <span class="uppercase text-[#174C3C]">${escapeHtml(t.status)}</span>
                  </div>
                  <div class="font-extrabold mt-1">${escapeHtml(t.subject)}</div>
                </div>
              `).join('')}
        </div>
      </section>
    `;
    container.querySelector('#sup-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      await apiFetch('/api/comms/support', {
        method: 'POST',
        body: { category: container.querySelector('#sup-cat').value, subject: container.querySelector('#sup-sub').value, body: container.querySelector('#sup-body').value },
      });
      toast('Support ticket submitted.', 'success');
      renderAccountPage(container, navigate, 'support');
    });
    return;
  }

  const dash = await apiFetch('/api/marketplace/dashboard');
  const convs = await apiFetch('/api/comms/conversations');

  container.innerHTML = `
    <section class="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      ${state.user.mustChangePassword ? `
        <form id="force-pw-form" class="settlo-brutal-card p-5 bg-[#FFE7DF] space-y-3">
          <h2 class="text-lg font-extrabold text-[#F45D32]">Security Notice: Initial Password Change Required</h2>
          <p class="text-xs">Please replace your initial bootstrap password before performing admin or booking actions.</p>
          <div class="grid sm:grid-cols-3 gap-2">
            <input id="fp-cur" type="password" placeholder="Current password" class="settlo-input" required>
            <input id="fp-new" type="password" minlength="8" placeholder="New strong password (8+ chars)" class="settlo-input" required>
            <button type="submit" class="settlo-btn settlo-btn-primary">Update Password</button>
          </div>
        </form>
      ` : ''}

      <div class="settlo-brutal-card p-6 bg-white flex flex-wrap justify-between items-center gap-4">
        <div>
          <h1 class="text-2xl sm:text-3xl font-extrabold">${escapeHtml(state.user.fullName)}</h1>
          <p class="text-xs text-[#524D47]">${escapeHtml(state.user.email)} · Roles: ${escapeHtml(state.user.roles.join(', '))} · Meal Credits: <strong class="text-[#174C3C]">${formatINR(dash.mealCreditsPaise)}</strong></p>
        </div>
        <div class="flex flex-wrap gap-2">
          ${state.user.roles.includes('admin') ? `<a href="/admin" data-nav class="settlo-btn settlo-btn-forest text-xs">Admin Console</a>` : ''}
          <a href="/provider" data-nav class="settlo-btn settlo-btn-ghost text-xs">Provider Portal</a>
          <a href="/support" data-nav class="settlo-btn settlo-btn-ghost text-xs">Support</a>
          <button id="logout-btn" type="button" class="settlo-btn settlo-btn-primary text-xs">Logout</button>
        </div>
      </div>

      <div class="grid lg:grid-cols-2 gap-6">
        <!-- Bookings -->
        <div class="settlo-card p-6 bg-white space-y-3">
          <h2 class="text-xl font-extrabold">Property Bookings (${dash.bookings.length})</h2>
          ${dash.bookings.length === 0 ? '<p class="text-xs text-[#524D47]">No stay bookings yet.</p>' : dash.bookings.map((b) => `
            <div class="p-3 rounded-xl bg-[#FFF8F0] border border-black/10 text-xs flex justify-between items-center gap-2">
              <div>
                <a href="/stays/${escapeHtml(b.property_slug)}" data-nav class="font-extrabold underline">${escapeHtml(b.property_name)}</a>
                <div>${escapeHtml(b.booking_code)} · Room ${escapeHtml(b.room_number)} (${escapeHtml(b.bed_code)}) · Status: <strong class="uppercase">${escapeHtml(b.status)}</strong></div>
                <div>Initial: ${formatINR(b.total_initial_paise)} (Rent ${formatINR(b.monthly_rent_paise)} + Deposit ${formatINR(b.security_deposit_paise)})</div>
              </div>
              ${!['cancelled', 'expired', 'completed'].includes(b.status) ? `<button type="button" data-cancel-bk="${b.id}" class="settlo-btn settlo-btn-ghost text-xs py-1 px-2 min-h-[34px]">Cancel</button>` : ''}
            </div>
          `).join('')}
        </div>

        <!-- Meal Subscriptions -->
        <div class="settlo-card p-6 bg-white space-y-3">
          <h2 class="text-xl font-extrabold">Meal Subscriptions (${dash.subscriptions.length})</h2>
          ${dash.subscriptions.length === 0 ? '<p class="text-xs text-[#524D47]">No meal subscriptions yet.</p>' : dash.subscriptions.map((s) => `
            <div class="p-3 rounded-xl bg-[#FFF8F0] border border-black/10 text-xs space-y-2">
              <div class="flex justify-between">
                <strong>${escapeHtml(s.plan_name)} (${escapeHtml(s.mess_name)})</strong>
                <span class="uppercase font-extrabold text-[#174C3C]">${escapeHtml(s.status)}</span>
              </div>
              <div>Meals left: <strong>${s.meals_remaining}</strong>/${s.total_meals_included} · Credits earned: ${formatINR(s.credit_paise)}</div>
              <div class="flex flex-wrap gap-2">
                ${s.status === 'active' ? `<button type="button" data-sub-pause="${s.id}" class="settlo-btn settlo-btn-ghost text-xs py-1 px-2 min-h-[32px]">Pause</button>` : ''}
                ${s.status === 'paused' ? `<button type="button" data-sub-resume="${s.id}" class="settlo-btn settlo-btn-forest text-xs py-1 px-2 min-h-[32px]">Resume</button>` : ''}
                ${s.status === 'active' ? `<button type="button" data-sub-skip="${s.id}" class="settlo-btn settlo-btn-primary text-xs py-1 px-2 min-h-[32px]">Skip Meal for Credit</button>` : ''}
              </div>
            </div>
          `).join('')}
        </div>

        <!-- Orders & Invoices -->
        <div class="settlo-card p-6 bg-white space-y-3">
          <h2 class="text-xl font-extrabold">Payment Orders (${dash.orders.length})</h2>
          ${dash.orders.length === 0 ? '<p class="text-xs text-[#524D47]">No checkout orders yet.</p>' : dash.orders.map((o) => `
            <div class="p-3 rounded-xl bg-[#FFF8F0] border border-black/10 text-xs flex justify-between items-center">
              <div><strong>${escapeHtml(o.order_code)}</strong> · ${formatINR(o.total_paise)} · <span class="uppercase font-bold">${escapeHtml(o.status)}</span></div>
              ${o.status === 'paid' ? `<button type="button" data-view-inv="${o.id}" class="underline font-bold text-[#174C3C]">Invoice</button>` : ''}
            </div>
          `).join('')}
        </div>

        <!-- Conversations & Profile -->
        <div class="settlo-card p-6 bg-white space-y-3">
          <h2 class="text-xl font-extrabold">Messages &amp; Profile</h2>
          ${convs.conversations.length === 0 ? '<p class="text-xs text-[#524D47]">Accepted roommate or offer conversations appear here.</p>' : convs.conversations.map((c) => `
            <button type="button" data-open-conv="${c.id}" class="w-full text-left p-3 rounded-xl bg-[#FFF8F0] border border-black/10 text-xs hover:border-[#191919]">
              <div class="font-extrabold">${escapeHtml(c.members.map((m) => m.full_name).join(' & '))}</div>
              <div class="text-[#524D47] truncate">${escapeHtml(c.last_message || 'Start chatting...')}</div>
            </button>
          `).join('')}
        </div>
      </div>
    </section>
  `;

  container.querySelector('#force-pw-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: { currentPassword: container.querySelector('#fp-cur').value, newPassword: container.querySelector('#fp-new').value },
      });
      await refreshAuthAndBootstrap();
      toast('Password updated! Full permissions unlocked.', 'success');
      renderAccountPage(container, navigate, 'account');
    } catch (err) { toast(err.message, 'error'); }
  });

  container.querySelector('#logout-btn')?.addEventListener('click', async () => {
    await apiFetch('/api/auth/logout', { method: 'POST' });
    await refreshAuthAndBootstrap();
    connectSocket();
    toast('Signed out.', 'info');
    navigate('/');
  });

  container.querySelectorAll('[data-cancel-bk]').forEach((b) => {
    b.addEventListener('click', async () => {
      await apiFetch(`/api/properties/bookings/${b.dataset.cancelBk}/cancel`, { method: 'POST', body: { reason: 'Cancelled by user' } });
      toast('Booking cancelled and bed released.', 'success');
      renderAccountPage(container, navigate, 'account');
    });
  });

  container.querySelectorAll('[data-sub-pause]').forEach((b) => {
    b.addEventListener('click', async () => {
      await apiFetch(`/api/food/subscriptions/${b.dataset.subPause}/pause`, { method: 'POST', body: {} });
      toast('Subscription paused.', 'success');
      renderAccountPage(container, navigate, 'account');
    });
  });

  container.querySelectorAll('[data-sub-resume]').forEach((b) => {
    b.addEventListener('click', async () => {
      await apiFetch(`/api/food/subscriptions/${b.dataset.subResume}/resume`, { method: 'POST', body: {} });
      toast('Subscription resumed.', 'success');
      renderAccountPage(container, navigate, 'account');
    });
  });

  container.querySelectorAll('[data-sub-skip]').forEach((b) => {
    b.addEventListener('click', async () => {
      const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
      try {
        const res = await apiFetch(`/api/food/subscriptions/${b.dataset.subSkip}/skip`, {
          method: 'POST',
          body: { skipDate: tomorrow, mealSlot: 'lunch', reason: 'Out of campus' },
        });
        toast(`Skipped lunch on ${tomorrow}. Credit awarded: ${formatINR(res.creditAwardedPaise)}`, 'success');
        renderAccountPage(container, navigate, 'account');
      } catch (err) { toast(err.message, 'error'); }
    });
  });

  container.querySelectorAll('[data-view-inv]').forEach((b) => {
    b.addEventListener('click', async () => {
      const res = await apiFetch(`/api/payments/invoices/${b.dataset.viewInv}`);
      const inv = res.invoice;
      openModal(`Invoice ${inv.invoice_number}`, `
        <div class="space-y-2 text-xs">
          <div><strong>Order:</strong> ${escapeHtml(inv.order_code)}</div>
          <div><strong>Billed To:</strong> ${escapeHtml(inv.full_name)} (${escapeHtml(inv.email)})</div>
          <div><strong>Total Paid:</strong> ${formatINR(inv.total_paise)}</div>
          <div class="pt-2 border-t border-black/10">${inv.lineItems.map((i) => `<div class="flex justify-between py-1"><span>${escapeHtml(i.title)}</span><strong>${formatINR(i.totalPaise ?? i.total_paise)}</strong></div>`).join('')}</div>
        </div>
      `);
    });
  });

  container.querySelectorAll('[data-open-conv]').forEach((b) => {
    b.addEventListener('click', async () => {
      const convId = b.dataset.openConv;
      const data = await apiFetch(`/api/comms/conversations/${convId}/messages`);
      openModal('Conversation', `
        <div id="conv-msg-list" class="space-y-2 max-h-64 overflow-y-auto mb-3 text-xs">
          ${data.messages.map((m) => `<div class="p-2 rounded-xl bg-white border border-black/10"><strong>${escapeHtml(m.sender_name)}:</strong> ${escapeHtml(m.body)}</div>`).join('')}
        </div>
        <form id="conv-send-form" class="flex gap-2">
          <input id="conv-input" type="text" class="settlo-input flex-1 text-xs" placeholder="Write message..." required>
          <button type="submit" class="settlo-btn settlo-btn-primary text-xs">Send</button>
        </form>
      `, (root) => {
        root.querySelector('#conv-send-form').addEventListener('submit', async (ev) => {
          ev.preventDefault();
          const inp = root.querySelector('#conv-input');
          const res = await apiFetch(`/api/comms/conversations/${convId}/messages`, { method: 'POST', body: { body: inp.value } });
          root.querySelector('#conv-msg-list').insertAdjacentHTML('beforeend', `<div class="p-2 rounded-xl bg-white border border-black/10"><strong>${escapeHtml(res.message.sender_name)}:</strong> ${escapeHtml(res.message.body)}</div>`);
          inp.value = '';
        });
      });
    });
  });
}
