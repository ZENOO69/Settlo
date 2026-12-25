export const state = {
  user: null,
  preferences: null,
  sessionCsrf: null,
  unreadNotifications: 0,
  bootstrap: null,
  selectedCityId: null,
  selectedCollegeId: null,
};

export function getCookie(name) {
  const parts = document.cookie.split(';').map((s) => s.trim());
  for (const part of parts) {
    if (part.startsWith(name + '=')) {
      return decodeURIComponent(part.slice(name.length + 1));
    }
  }
  return null;
}

export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatINR(paise) {
  const rupees = Math.round(Number(paise || 0) / 100);
  return '₹' + rupees.toLocaleString('en-IN');
}

export function formatIST(iso) {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export async function apiFetch(url, options = {}) {
  const opts = {
    credentials: 'same-origin',
    ...options,
    headers: {
      ...(options.headers || {}),
    },
  };

  const method = (opts.method || 'GET').toUpperCase();
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    const csrfCookie = getCookie('settlo_csrf');
    if (csrfCookie) opts.headers['X-CSRF-Token'] = csrfCookie;
    if (state.sessionCsrf) opts.headers['X-Session-CSRF'] = state.sessionCsrf;
    if (opts.body && !(opts.body instanceof FormData) && !opts.headers['Content-Type']) {
      opts.headers['Content-Type'] = 'application/json';
      if (typeof opts.body !== 'string') {
        opts.body = JSON.stringify(opts.body);
      }
    }
  }

  let response;
  try {
    response = await fetch(url, opts);
  } catch {
    const err = new Error('Network connection unavailable. Check your internet and try again.');
    err.isNetwork = true;
    throw err;
  }

  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await response.json() : await response.text();

  if (!response.ok) {
    const err = new Error((data && data.error) || `Request failed (${response.status})`);
    err.status = response.status;
    err.code = data && data.code;
    err.data = data;
    throw err;
  }
  return data;
}

export async function refreshAuthAndBootstrap() {
  const [me, boot] = await Promise.all([
    apiFetch('/api/auth/me'),
    apiFetch('/api/public/bootstrap'),
  ]);

  state.user = me.authenticated ? me.user : null;
  state.preferences = me.preferences || null;
  state.sessionCsrf = me.sessionCsrf || null;
  state.unreadNotifications = me.unreadNotifications || 0;
  state.bootstrap = boot;

  if (!state.selectedCityId) {
    const savedCity = Number(localStorage.getItem('settlo_city_id') || 0);
    state.selectedCityId = state.user?.preferredCityId || savedCity || boot.cities?.[0]?.id || null;
  }
  if (!state.selectedCollegeId && state.user?.preferredCollegeId) {
    state.selectedCollegeId = state.user.preferredCollegeId;
  }
  return { me, boot };
}
