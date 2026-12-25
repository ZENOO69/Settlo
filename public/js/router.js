import { apiFetch, escapeHtml, refreshAuthAndBootstrap, state } from './api.js';
import { connectSocket, onRealtime } from './socket.js';
import { initCookieBanner, initIcons, initOfflineListener, toast } from './ui.js';
import { renderHomePage } from './pages/home.js';
import { renderPropertyDetailPage, renderStaysPage } from './pages/stays.js';
import { renderFoodPage, renderMessDetailPage } from './pages/food.js';
import { renderBuildMyLifePage, renderSharePackagePage } from './pages/budget.js';
import { renderRequestsPage, renderRoommatesPage } from './pages/community.js';
import {
  renderAccountPage,
  renderAuthScreen,
  renderCheckoutPage,
  renderComparePage,
  renderOnboardingPage,
  renderSavedPage,
} from './pages/account.js';
import { renderProviderPage } from './pages/provider.js';
import { renderAdminPage } from './pages/admin.js';
import { initAiAssistant } from './pages/ai-assistant.js';

let currentCleanup = null;

function syncNavbarChrome() {
  const authSlot = document.getElementById('nav-auth-slot');
  const notifBtn = document.getElementById('nav-notif-btn');
  const notifBadge = document.getElementById('nav-notif-badge');

  if (authSlot) {
    authSlot.innerHTML = state.user
      ? `<a href="/account" data-nav class="settlo-btn settlo-btn-forest text-xs sm:text-sm">${escapeHtml(state.user.fullName.split(' ')[0])}</a>`
      : `<a href="/login" data-nav class="settlo-btn settlo-btn-primary text-xs sm:text-sm">Login</a>`;
  }

  if (notifBtn) {
    if (state.user) {
      notifBtn.classList.remove('hidden');
      if (state.unreadNotifications > 0 && notifBadge) {
        notifBadge.textContent = String(state.unreadNotifications);
        notifBadge.classList.remove('hidden');
      } else if (notifBadge) {
        notifBadge.classList.add('hidden');
      }
    } else {
      notifBtn.classList.add('hidden');
    }
  }

  const pathname = window.location.pathname;
  document.querySelectorAll('.mobile-tab').forEach((tab) => {
    const href = tab.getAttribute('href');
    const active = href === '/' ? pathname === '/' : pathname.startsWith(href);
    tab.classList.toggle('text-[#F45D32]', active);
    tab.classList.toggle('text-[#191919]', !active);
  });
}

async function renderBlogSpa(container, slug = null) {
  if (!slug) {
    const res = await apiFetch('/api/public/blogs');
    container.innerHTML = `
      <section class="max-w-6xl mx-auto px-4 py-10">
        <h1 class="text-3xl sm:text-4xl font-extrabold mb-6">Student Living Playbooks &amp; Relocation Guides</h1>
        <div class="grid md:grid-cols-3 gap-6">
          ${res.blogs.map((b) => `
            <article class="settlo-card settlo-card-interactive p-6 bg-white flex flex-col justify-between">
              <div>
                <div class="text-xs font-bold uppercase text-[#174C3C]">${escapeHtml(b.category_name || 'Guide')} · ${b.reading_minutes} min</div>
                <h2 class="text-xl font-extrabold mt-2"><a href="/blog/${escapeHtml(b.slug)}" data-nav class="hover:text-[#F45D32]">${escapeHtml(b.title)}</a></h2>
                <p class="text-xs text-[#524D47] mt-2">${escapeHtml(b.excerpt)}</p>
              </div>
              <a href="/blog/${escapeHtml(b.slug)}" data-nav class="text-xs font-bold text-[#F45D32] mt-4">Read Guide →</a>
            </article>
          `).join('')}
        </div>
      </section>
    `;
    return;
  }
  const { blog } = await apiFetch(`/api/public/blogs/${encodeURIComponent(slug)}`);
  const paragraphs = blog.content_markdown.split(/\r?\n\r?\n/).map((p) => `<p class="leading-relaxed text-[#524D47] my-3">${escapeHtml(p).replace(/\*\*(.+?)\*\*/g, '<strong class="text-[#191919]">$1</strong>')}</p>`).join('');
  container.innerHTML = `
    <article class="max-w-3xl mx-auto px-4 py-10">
      <a href="/blog" data-nav class="text-sm font-bold text-[#174C3C]">← All Guides</a>
      <h1 class="text-3xl sm:text-4xl font-extrabold mt-3 mb-4">${escapeHtml(blog.title)}</h1>
      <div class="settlo-card p-6 sm:p-8 bg-white">${paragraphs}</div>
    </article>
  `;
}

async function renderLegalSpa(container, slug) {
  const { legalPage } = await apiFetch(`/api/public/legal/${encodeURIComponent(slug)}`);
  const blocks = legalPage.content_markdown.split(/\r?\n\r?\n/).map((p) => `<p class="leading-relaxed text-[#524D47] my-3">${escapeHtml(p).replace(/\*\*(.+?)\*\*/g, '<strong class="text-[#191919]">$1</strong>')}</p>`).join('');
  container.innerHTML = `
    <section class="max-w-3xl mx-auto px-4 py-10">
      <h1 class="text-3xl font-extrabold mb-4">${escapeHtml(legalPage.title)}</h1>
      <div class="settlo-card p-6 sm:p-8 bg-white">${blocks}</div>
    </section>
  `;
}

export async function navigate(targetUrl, { push = true, isInitial = false } = {}) {
  if (typeof currentCleanup === 'function') {
    currentCleanup();
    currentCleanup = null;
  }

  const parsed = new URL(targetUrl, window.location.origin);
  const fullPath = parsed.pathname + parsed.search;
  if (push && fullPath !== window.location.pathname + window.location.search) {
    window.history.pushState({}, '', fullPath);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  syncNavbarChrome();
  const container = document.getElementById('app-view');
  if (!container) return;

  const p = parsed.pathname;
  const qs = parsed.search.replace(/^\?/, '');

  // Preserve server-rendered SEO views on initial load without wiping SSR HTML
  if (isInitial && container.querySelector('[data-ssr-view]')) {
    initIcons();
    return;
  }

  if (p === '/') {
    currentCleanup = await renderHomePage(container, navigate);
  } else if (p === '/stays') {
    currentCleanup = await renderStaysPage(container, navigate, qs);
  } else if (p.startsWith('/stays/')) {
    currentCleanup = await renderPropertyDetailPage(container, navigate, p.slice('/stays/'.length));
  } else if (p === '/food') {
    currentCleanup = await renderFoodPage(container, navigate);
  } else if (p.startsWith('/mess/')) {
    currentCleanup = await renderMessDetailPage(container, navigate, p.slice('/mess/'.length));
  } else if (p === '/build-my-life') {
    await renderBuildMyLifePage(container);
  } else if (p.startsWith('/share/')) {
    await renderSharePackagePage(container, p.slice('/share/'.length));
  } else if (p === '/roommates') {
    await renderRoommatesPage(container, navigate);
  } else if (p === '/requests') {
    currentCleanup = await renderRequestsPage(container, navigate);
  } else if (p === '/saved') {
    await renderSavedPage(container, navigate);
  } else if (p === '/compare') {
    await renderComparePage(container);
  } else if (p === '/cart') {
    await renderCheckoutPage(container, navigate, 'cart');
  } else if (p === '/checkout') {
    await renderCheckoutPage(container, navigate, 'checkout');
  } else if (p === '/account') {
    await renderAccountPage(container, navigate, 'account');
  } else if (p === '/notifications') {
    await renderAccountPage(container, navigate, 'notifications');
  } else if (p === '/support') {
    await renderAccountPage(container, navigate, 'support');
  } else if (p === '/provider') {
    currentCleanup = await renderProviderPage(container, navigate);
  } else if (p === '/admin') {
    currentCleanup = await renderAdminPage(container, navigate);
  } else if (p === '/login') {
    await renderAuthScreen(container, navigate, 'login', qs);
  } else if (p === '/register') {
    await renderAuthScreen(container, navigate, 'register', qs);
  } else if (p === '/forgot-password') {
    await renderAuthScreen(container, navigate, 'forgot', qs);
  } else if (p === '/reset-password') {
    await renderAuthScreen(container, navigate, 'reset', qs);
  } else if (p === '/verify-email') {
    await renderAuthScreen(container, navigate, 'verify-email', qs);
  } else if (p === '/onboarding') {
    await renderOnboardingPage(container, navigate);
  } else if (p === '/blog') {
    await renderBlogSpa(container, null);
  } else if (p.startsWith('/blog/')) {
    await renderBlogSpa(container, p.slice('/blog/'.length));
  } else if (p.startsWith('/legal/')) {
    await renderLegalSpa(container, p.slice('/legal/'.length));
  } else if (p.startsWith('/cities/') || p.startsWith('/colleges/')) {
    // Let server render SEO city/college hub cleanly on navigation
    window.location.href = fullPath;
    return;
  } else {
    container.innerHTML = `<div class="max-w-xl mx-auto p-12 text-center"><h1 class="text-3xl font-extrabold">Page Not Found</h1><a href="/" data-nav class="settlo-btn settlo-btn-primary mt-4">Back Home</a></div>`;
  }

  initIcons();
}

async function boot() {
  try {
    await refreshAuthAndBootstrap();
  } catch (err) {
    toast(err.message, 'error');
  }

  connectSocket();
  initCookieBanner();
  initOfflineListener();
  initAiAssistant(navigate);

  onRealtime('notification:created', (pl) => {
    state.unreadNotifications += 1;
    syncNavbarChrome();
    if (pl?.notification?.title) toast(pl.notification.title, 'info');
  });

  document.addEventListener('click', (e) => {
    const link = e.target.closest('[data-nav]');
    if (link) {
      e.preventDefault();
      navigate(link.getAttribute('href'));
      return;
    }
    const goBtn = e.target.closest('[data-go]');
    if (goBtn) {
      e.preventDefault();
      navigate(goBtn.dataset.go);
    }
  });

  window.addEventListener('popstate', () => {
    navigate(window.location.pathname + window.location.search, { push: false });
  });

  await navigate(window.location.pathname + window.location.search, { push: false, isInitial: true });
}

boot();
