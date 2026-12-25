import { apiFetch, escapeHtml } from './api.js';

export function initIcons() {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
}

export function toast(message, variant = 'info') {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const styles = {
    info: 'bg-[#191919] text-[#FFF8F0] border-[#191919]',
    success: 'bg-[#174C3C] text-[#FFF8F0] border-[#191919]',
    warning: 'bg-[#FFD76A] text-[#191919] border-[#191919]',
    error: 'bg-[#F45D32] text-white border-[#191919]',
  };
  const el = document.createElement('div');
  el.className = `pointer-events-auto rounded-2xl border-2 px-4 py-3 text-sm font-bold shadow-[4px_4px_0px_#191919] flex items-center justify-between gap-3 ${styles[variant] || styles.info}`;
  el.innerHTML = `<span>${escapeHtml(message)}</span><button type="button" aria-label="Dismiss" class="opacity-80 hover:opacity-100 text-xs">✕</button>`;
  el.querySelector('button').addEventListener('click', () => el.remove());
  root.appendChild(el);
  setTimeout(() => {
    if (el.isConnected) el.remove();
  }, 5000);
}

export function openModal(title, bodyHtml, onMount = null) {
  const root = document.getElementById('modal-root');
  if (!root) return;
  root.innerHTML = `
    <div class="settlo-brutal-card bg-[#FFF8F0] w-full max-w-xl max-h-[90vh] overflow-y-auto p-6 relative" role="dialog" aria-modal="true">
      <div class="flex items-center justify-between pb-3 mb-4 border-b border-black/10">
        <h3 class="text-xl font-extrabold text-[#191919]">${escapeHtml(title)}</h3>
        <button id="modal-close-btn" type="button" class="w-10 h-10 rounded-xl border border-black/20 flex items-center justify-center hover:bg-white" aria-label="Close dialog">✕</button>
      </div>
      <div id="modal-body-content">${bodyHtml}</div>
    </div>
  `;
  root.classList.remove('hidden');
  root.querySelector('#modal-close-btn').addEventListener('click', closeModal);
  root.addEventListener('click', (e) => {
    if (e.target === root) closeModal();
  }, { once: true });
  initIcons();
  if (typeof onMount === 'function') onMount(root);
}

export function closeModal() {
  const root = document.getElementById('modal-root');
  if (!root) return;
  root.classList.add('hidden');
  root.innerHTML = '';
}

export function renderEmptyState({ icon = 'search', title, message, ctaLabel = null, ctaHref = null }) {
  return `
    <div class="settlo-card p-8 sm:p-10 text-center bg-white">
      <div class="w-14 h-14 mx-auto mb-4 rounded-2xl bg-[#FFF3CC] border-2 border-[#191919] flex items-center justify-center">
        <i data-lucide="${escapeHtml(icon)}" class="w-6 h-6 text-[#191919]"></i>
      </div>
      <h3 class="text-xl font-extrabold text-[#191919]">${escapeHtml(title)}</h3>
      <p class="text-sm text-[#524D47] mt-2 max-w-md mx-auto">${escapeHtml(message)}</p>
      ${ctaLabel && ctaHref ? `<a href="${escapeHtml(ctaHref)}" data-nav class="settlo-btn settlo-btn-primary mt-5">${escapeHtml(ctaLabel)}</a>` : ''}
    </div>
  `;
}

export function renderErrorState(message, onRetryId = 'retry-action-btn') {
  return `
    <div class="settlo-card p-8 text-center bg-[#FFE7DF] border-2 border-[#F45D32]">
      <h3 class="text-lg font-extrabold text-[#191919]">Unable to load data</h3>
      <p class="text-sm text-[#524D47] mt-1">${escapeHtml(message)}</p>
      <button id="${escapeHtml(onRetryId)}" type="button" class="settlo-btn settlo-btn-primary mt-4">Retry</button>
    </div>
  `;
}

export function animateReveal() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (!window.gsap) return;
  if (window.ScrollTrigger && !window.__settloGsapRegistered) {
    window.gsap.registerPlugin(window.ScrollTrigger);
    window.__settloGsapRegistered = true;
  }
  const items = document.querySelectorAll('.reveal-up');
  if (items.length === 0) return;
  window.gsap.fromTo(
    items,
    { y: 18, opacity: 0 },
    {
      y: 0,
      opacity: 1,
      duration: 0.45,
      stagger: 0.06,
      ease: 'power2.out',
      clearProps: 'transform,opacity',
    }
  );
}

export function initCookieBanner() {
  const banner = document.getElementById('cookie-banner');
  const openBtn = document.getElementById('open-cookie-prefs');
  const acceptBtn = document.getElementById('cookie-accept-all');
  const essentialBtn = document.getElementById('cookie-essential-only');

  const stored = localStorage.getItem('settlo_cookie_consent');
  if (!stored && banner) banner.classList.remove('hidden');

  const saveConsent = async (prefs) => {
    try {
      await apiFetch('/api/public/cookies', { method: 'POST', body: prefs });
    } catch {
      // still persist locally
    }
    localStorage.setItem('settlo_cookie_consent', JSON.stringify({ ...prefs, savedAt: new Date().toISOString() }));
    if (banner) banner.classList.add('hidden');
    toast('Cookie preferences saved.', 'success');
  };

  acceptBtn?.addEventListener('click', () => saveConsent({ analytics: true, functional: true, marketing: false }));
  essentialBtn?.addEventListener('click', () => saveConsent({ analytics: false, functional: true, marketing: false }));
  openBtn?.addEventListener('click', () => banner?.classList.remove('hidden'));
}

export function initOfflineListener() {
  const banner = document.getElementById('offline-banner');
  const update = () => {
    if (!banner) return;
    if (navigator.onLine) banner.classList.add('hidden');
    else banner.classList.remove('hidden');
  };
  window.addEventListener('online', update);
  window.addEventListener('offline', update);
  update();
}
