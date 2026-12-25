const { escapeHtml } = require('../middleware/validate');
const { env } = require('../config/env');

function renderAppShell({
  seo,
  canonicalPath = '/',
  ssrContent = '',
  initialRoute = '/',
  user = null,
  googleMapsBrowserKey = null,
}) {
  const canonicalUrl = `${env.appUrl}${canonicalPath.startsWith('/') ? canonicalPath : '/' + canonicalPath}`;
  const ogImage = `${env.appUrl}/assets/images/settlo-icon.svg`;

  const jsonLdScript = seo.jsonLd
    ? `<script type="application/ld+json">${JSON.stringify(seo.jsonLd).replace(/</g, '\\u003c')}</script>`
    : `<script type="application/ld+json">${JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'WebSite',
        name: 'SETTLO',
        url: env.appUrl,
        description: seo.description,
      }).replace(/</g, '\\u003c')}</script>`;

  return `<!DOCTYPE html>
<html lang="en-IN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <meta name="theme-color" content="#F45D32">
  <title>${escapeHtml(seo.title)}</title>
  <meta name="description" content="${escapeHtml(seo.description)}">
  <meta name="keywords" content="${escapeHtml(seo.keywords)}">
  <meta name="robots" content="${escapeHtml(seo.robots)}">
  <link rel="canonical" href="${escapeHtml(canonicalUrl)}">

  <!-- Open Graph & Twitter -->
  <meta property="og:site_name" content="SETTLO">
  <meta property="og:type" content="${escapeHtml(seo.ogType || 'website')}">
  <meta property="og:title" content="${escapeHtml(seo.title)}">
  <meta property="og:description" content="${escapeHtml(seo.description)}">
  <meta property="og:url" content="${escapeHtml(canonicalUrl)}">
  <meta property="og:image" content="${escapeHtml(ogImage)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(seo.title)}">
  <meta name="twitter:description" content="${escapeHtml(seo.description)}">

  <link rel="icon" type="image/svg+xml" href="/assets/images/favicon.svg">
  <link rel="apple-touch-icon" href="/assets/images/settlo-icon.svg">

  <!-- Brand Typography: Bricolage Grotesque, DM Sans, Instrument Serif, Caveat -->
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,600;12..96,700;12..96,800&family=Caveat:wght@600;700&family=DM+Sans:ital,opsz,wght@0,9..40,400;0,9..40,500;0,9..40,700;1,9..40,400&family=Instrument+Serif:ital@0;1&display=swap" rel="stylesheet">

  <link rel="stylesheet" href="/css/app.css">
  ${jsonLdScript}
</head>
<body class="text-[#191919] antialiased selection:bg-[#FFD76A] selection:text-[#191919]" data-initial-route="${escapeHtml(initialRoute)}">
  <a href="#main-content" class="skip-link">Skip to main content</a>

  <!-- Offline Status Banner -->
  <div id="offline-banner" class="hidden bg-[#191919] text-[#FFD76A] text-xs font-bold text-center py-2 px-4" role="status" aria-live="polite">
    You appear offline. Cached data is shown; live prices and availability will sync automatically when reconnected.
  </div>

  <!-- Top Navigation -->
  <header class="sticky top-0 z-40 bg-[#FFF8F0]/92 backdrop-blur-md border-b-2 border-[#191919]/10">
    <nav class="max-w-7xl mx-auto px-4 sm:px-6 h-18 flex items-center justify-between gap-3" aria-label="Primary navigation">
      <a href="/" data-nav class="flex items-center shrink-0 focus-visible:outline-none">
        <img src="/assets/images/settlo-logo.svg" alt="SETTLO — New City. Feels Like Home." class="h-10 sm:h-11 w-auto" width="175" height="45">
      </a>

      <div class="hidden lg:flex items-center gap-1 text-sm font-bold">
        <a href="/stays" data-nav class="nav-link px-3 py-2 rounded-xl hover:bg-[#FFF3CC] transition">Find Stay</a>
        <a href="/food" data-nav class="nav-link px-3 py-2 rounded-xl hover:bg-[#FFF3CC] transition">Find Food</a>
        <a href="/roommates" data-nav class="nav-link px-3 py-2 rounded-xl hover:bg-[#FFF3CC] transition">Roommates</a>
        <a href="/build-my-life" data-nav class="nav-link px-3 py-2 rounded-xl bg-[#FFD76A]/65 border border-[#191919]/20 hover:bg-[#FFD76A] transition">Build My Budget</a>
        <a href="/requests" data-nav class="nav-link px-3 py-2 rounded-xl hover:bg-[#FFF3CC] transition">Requests</a>
        <a href="/saved" data-nav class="nav-link px-3 py-2 rounded-xl hover:bg-[#FFF3CC] transition">Saved</a>
        <a href="/blog" data-nav class="nav-link px-3 py-2 rounded-xl hover:bg-[#FFF3CC] transition">Guides</a>
      </div>

      <div class="flex items-center gap-2">
        <a href="/provider" data-nav class="hidden md:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border-2 border-[#174C3C] text-[#174C3C] hover:bg-[#174C3C] hover:text-[#FFF8F0] transition min-h-[40px]">
          List Your Property
        </a>

        <button id="nav-cart-btn" type="button" data-go="/cart" class="relative inline-flex items-center justify-center w-11 h-11 rounded-xl border border-[#191919]/20 bg-white hover:border-[#191919] transition" aria-label="Open Cart">
          <i data-lucide="shopping-bag" class="w-5 h-5"></i>
          <span id="nav-cart-badge" class="hidden absolute -top-1.5 -right-1.5 bg-[#F45D32] text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full border border-[#191919]">0</span>
        </button>

        <button id="nav-notif-btn" type="button" data-go="/notifications" class="hidden relative inline-flex items-center justify-center w-11 h-11 rounded-xl border border-[#191919]/20 bg-white hover:border-[#191919] transition" aria-label="Notifications">
          <i data-lucide="bell" class="w-5 h-5"></i>
          <span id="nav-notif-badge" class="hidden absolute -top-1.5 -right-1.5 bg-[#F45D32] text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full border border-[#191919]">0</span>
        </button>

        <div id="nav-auth-slot">
          ${user
            ? `<a href="/account" data-nav class="settlo-btn settlo-btn-forest text-xs sm:text-sm">${escapeHtml(user.fullName.split(' ')[0])}</a>`
            : `<a href="/login" data-nav class="settlo-btn settlo-btn-primary text-xs sm:text-sm">Login</a>`
          }
        </div>
      </div>
    </nav>
  </header>

  <!-- Main Interactive Content Container -->
  <main id="main-content" class="min-h-[70vh]">
    <div id="app-view">
      ${ssrContent || '<div class="max-w-7xl mx-auto px-4 py-12"><div class="skeleton h-64 w-full mb-6"></div><div class="grid md:grid-cols-3 gap-6"><div class="skeleton h-48"></div><div class="skeleton h-48"></div><div class="skeleton h-48"></div></div></div>'}
    </div>
  </main>

  <!-- Premium Brand Footer -->
  <footer class="bg-[#174C3C] text-[#FFF8F0] mt-20 border-t-4 border-[#191919]">
    <div class="max-w-7xl mx-auto px-4 sm:px-6 py-14 grid grid-cols-1 md:grid-cols-4 gap-10">
      <div class="md:col-span-1">
        <img src="/assets/images/settlo-logo-dark.svg" alt="SETTLO" class="h-11 w-auto mb-4" width="175" height="45">
        <p class="text-sm text-[#FFF8F0]/80 leading-relaxed">
          India’s student living and relocation marketplace for verified PGs, hostels, daily mess kitchens, monthly tiffins, roommates, and honest living budgets.
        </p>
        <p class="font-hand-accent text-xl text-[#FFD76A] mt-3">New City. Feels Like Home.</p>
      </div>

      <div>
        <h3 class="text-sm font-bold uppercase tracking-wider text-[#FFD76A] mb-3">Marketplace</h3>
        <ul class="space-y-2 text-sm text-[#FFF8F0]/85">
          <li><a href="/stays" data-nav class="hover:text-[#FFD76A]">Find PGs &amp; Hostels</a></li>
          <li><a href="/food" data-nav class="hover:text-[#FFD76A]">Mess &amp; Tiffin Plans</a></li>
          <li><a href="/build-my-life" data-nav class="hover:text-[#FFD76A]">Build My Life Budget</a></li>
          <li><a href="/roommates" data-nav class="hover:text-[#FFD76A]">Roommate Matching</a></li>
          <li><a href="/requests" data-nav class="hover:text-[#FFD76A]">Post Room Requirement</a></li>
        </ul>
      </div>

      <div>
        <h3 class="text-sm font-bold uppercase tracking-wider text-[#FFD76A] mb-3">Partners &amp; Resources</h3>
        <ul class="space-y-2 text-sm text-[#FFF8F0]/85">
          <li><a href="/provider" data-nav class="hover:text-[#FFD76A]">List Your Property / Mess</a></li>
          <li><a href="/blog" data-nav class="hover:text-[#FFD76A]">Student Living Guides</a></li>
          <li><a href="/support" data-nav class="hover:text-[#FFD76A]">Help &amp; Support</a></li>
          <li><a href="/admin" data-nav class="hover:text-[#FFD76A]">Admin Console</a></li>
        </ul>
      </div>

      <div>
        <h3 class="text-sm font-bold uppercase tracking-wider text-[#FFD76A] mb-3">Trust &amp; Legal</h3>
        <ul class="space-y-2 text-sm text-[#FFF8F0]/85">
          <li><a href="/legal/terms-and-conditions" data-nav class="hover:text-[#FFD76A]">Terms &amp; Conditions</a></li>
          <li><a href="/legal/privacy-policy" data-nav class="hover:text-[#FFD76A]">Privacy Policy</a></li>
          <li><a href="/legal/cookie-policy" data-nav class="hover:text-[#FFD76A]">Cookie Policy</a></li>
          <li><a href="/legal/gdpr-compliance" data-nav class="hover:text-[#FFD76A]">GDPR Compliance</a></li>
          <li><button id="open-cookie-prefs" type="button" class="text-left hover:text-[#FFD76A] underline">Manage Cookie Consent</button></li>
        </ul>
      </div>
    </div>
    <div class="border-t border-[#FFF8F0]/15 py-5 px-4 text-center text-xs text-[#FFF8F0]/70">
      © ${new Date().getFullYear()} SETTLO Student Living Marketplace. All prices in INR (₹). Built with transparency for students in India.
    </div>
  </footer>

  <!-- Mobile One-Handed Bottom Navigation -->
  <nav class="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t-2 border-[#191919] flex justify-around items-center h-16 px-1" aria-label="Mobile bottom navigation">
    <a href="/" data-nav class="mobile-tab flex flex-col items-center justify-center min-w-[56px] min-h-[44px] text-[11px] font-bold text-[#191919]">
      <i data-lucide="home" class="w-5 h-5 mb-0.5"></i><span>Home</span>
    </a>
    <a href="/stays" data-nav class="mobile-tab flex flex-col items-center justify-center min-w-[56px] min-h-[44px] text-[11px] font-bold text-[#191919]">
      <i data-lucide="building-2" class="w-5 h-5 mb-0.5"></i><span>Stay</span>
    </a>
    <a href="/food" data-nav class="mobile-tab flex flex-col items-center justify-center min-w-[56px] min-h-[44px] text-[11px] font-bold text-[#191919]">
      <i data-lucide="utensils" class="w-5 h-5 mb-0.5"></i><span>Food</span>
    </a>
    <a href="/saved" data-nav class="mobile-tab flex flex-col items-center justify-center min-w-[56px] min-h-[44px] text-[11px] font-bold text-[#191919]">
      <i data-lucide="heart" class="w-5 h-5 mb-0.5"></i><span>Saved</span>
    </a>
    <a href="/account" data-nav class="mobile-tab flex flex-col items-center justify-center min-w-[56px] min-h-[44px] text-[11px] font-bold text-[#191919]">
      <i data-lucide="user" class="w-5 h-5 mb-0.5"></i><span>Profile</span>
    </a>
  </nav>

  <!-- Floating AI Assistant Trigger & Drawer -->
  <button id="ai-fab" type="button" class="fixed bottom-20 lg:bottom-6 right-5 z-40 settlo-btn settlo-btn-primary rounded-full shadow-lg" aria-label="Ask SETTLO AI Assistant">
    <i data-lucide="sparkles" class="w-5 h-5"></i>
    <span class="hidden sm:inline">Ask SETTLO AI</span>
  </button>

  <aside id="ai-drawer" class="hidden fixed inset-y-0 right-0 z-50 w-full sm:w-[420px] bg-[#FFF8F0] border-l-2 border-[#191919] shadow-2xl flex flex-col" aria-label="SETTLO AI Assistant">
    <div class="p-4 bg-[#174C3C] text-[#FFF8F0] flex items-center justify-between border-b-2 border-[#191919]">
      <div>
        <h2 class="text-lg font-extrabold flex items-center gap-2"><i data-lucide="sparkles" class="w-5 h-5 text-[#FFD76A]"></i> SETTLO Living AI</h2>
        <p class="text-xs text-[#FFF8F0]/80">Powered by NVIDIA NIM · Grounded strictly in live SETTLO DB</p>
      </div>
      <button id="ai-close" type="button" class="w-10 h-10 rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center" aria-label="Close AI Assistant">
        <i data-lucide="x" class="w-5 h-5"></i>
      </button>
    </div>
    <div id="ai-messages" class="flex-1 overflow-y-auto p-4 space-y-3 text-sm">
      <div class="settlo-card p-3 bg-white">
        <p class="font-bold text-[#174C3C] mb-1">Ask me about live stays, mess plans &amp; budgets</p>
        <p class="text-[#524D47] text-xs">Example: "I am joining SB Jain College in Nagpur. My budget is ₹8,000 including food. Find a double-sharing PG with vegetarian meals."</p>
      </div>
    </div>
    <form id="ai-form" class="p-3 border-t-2 border-[#191919]/15 bg-white flex gap-2">
      <input id="ai-input" type="text" class="settlo-input flex-1" placeholder="Ask about colleges, PGs, mess plans..." maxlength="1500" required>
      <button type="submit" class="settlo-btn settlo-btn-primary px-4">Send</button>
    </form>
  </aside>

  <!-- GDPR Cookie Consent Banner -->
  <div id="cookie-banner" class="hidden fixed bottom-20 lg:bottom-5 left-4 right-4 sm:right-auto sm:max-w-md z-50 settlo-brutal-card p-5 bg-[#FFF8F0]" role="dialog" aria-label="Cookie Preferences">
    <h3 class="text-base font-extrabold text-[#191919]">Cookie &amp; Privacy Choice</h3>
    <p class="text-xs text-[#524D47] mt-1 leading-relaxed">
      SETTLO uses essential cookies for secure login &amp; checkout, plus optional functional/analytics cookies. Read our <a href="/legal/cookie-policy" data-nav class="underline font-bold text-[#174C3C]">Cookie Policy</a> &amp; <a href="/legal/gdpr-compliance" data-nav class="underline font-bold text-[#174C3C]">GDPR notice</a>.
    </p>
    <div class="mt-3 flex flex-wrap gap-2">
      <button id="cookie-accept-all" type="button" class="settlo-btn settlo-btn-primary text-xs py-2 px-3">Accept All</button>
      <button id="cookie-essential-only" type="button" class="settlo-btn settlo-btn-ghost text-xs py-2 px-3">Essential Only</button>
    </div>
  </div>

  <!-- Toast & Modal Host -->
  <div id="toast-root" class="fixed top-20 right-4 z-50 space-y-2 max-w-sm w-full pointer-events-none" aria-live="polite"></div>
  <div id="modal-root" class="hidden fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"></div>

  <!-- Local Vendor Scripts + Application Modules -->
  <script src="/socket.io/socket.io.js"></script>
  <script src="/vendor/gsap.min.js"></script>
  <script src="/vendor/ScrollTrigger.min.js"></script>
  <script src="/vendor/lucide.min.js"></script>
  ${googleMapsBrowserKey ? `<script async defer src="https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(googleMapsBrowserKey)}&libraries=places"></script>` : ''}
  <script type="module" src="/js/router.js"></script>
</body>
</html>`;
}

module.exports = { renderAppShell };
