import { apiFetch, escapeHtml, formatINR, state } from './api.js';
import { toast } from './ui.js';

export function detectBrowserLocation() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      return reject(new Error('Geolocation is not supported on this device. Please select a city manually.'));
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
      () => reject(new Error('Location permission was declined. Select your city or college manually.')),
      { enableHighAccuracy: false, timeout: 8000 }
    );
  });
}

export function renderInteractiveMap(container, { properties = [], centerLat, centerLng, onSearchArea = null, onSelectProperty = null }) {
  if (!container) return;
  const hasGoogle = Boolean(window.google && window.google.maps && state.bootstrap?.integrations?.googleMapsBrowserKey);

  if (hasGoogle) {
    const map = new window.google.maps.Map(container, {
      center: { lat: Number(centerLat || 21.1458), lng: Number(centerLng || 79.0882) },
      zoom: 12,
      mapTypeControl: false,
      streetViewControl: false,
    });

    for (const p of properties) {
      const marker = new window.google.maps.Marker({
        position: { lat: Number(p.latitude), lng: Number(p.longitude) },
        map,
        title: `${p.name} (${formatINR(p.monthly_rent_paise)}/mo)`,
        label: { text: formatINR(p.monthly_rent_paise), color: '#FFF8F0', fontWeight: 'bold', fontSize: '11px' },
      });
      marker.addListener('click', () => {
        if (onSelectProperty) onSelectProperty(p);
      });
    }

    if (onSearchArea) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'settlo-btn settlo-btn-primary text-xs m-3';
      btn.textContent = 'Search this map area';
      btn.addEventListener('click', () => {
        const b = map.getBounds();
        if (!b) return;
        const ne = b.getNorthEast();
        const sw = b.getSouthWest();
        onSearchArea({ minLat: sw.lat(), maxLat: ne.lat(), minLng: sw.lng(), maxLng: ne.lng() });
      });
      map.controls[window.google.maps.ControlPosition.TOP_CENTER].push(btn);
    }
    return;
  }

  // Transparent coordinate-projected interactive vector map when Google Maps browser key isn't set
  const lats = properties.map((p) => Number(p.latitude)).filter((n) => !Number.isNaN(n));
  const lngs = properties.map((p) => Number(p.longitude)).filter((n) => !Number.isNaN(n));
  const cLat = lats.length ? lats.reduce((a, b) => a + b, 0) / lats.length : Number(centerLat || 21.1458);
  const cLng = lngs.length ? lngs.reduce((a, b) => a + b, 0) / lngs.length : Number(centerLng || 79.0882);
  const spanLat = Math.max(0.06, (Math.max(...lats, cLat + 0.02) - Math.min(...lats, cLat - 0.02)) * 1.4);
  const spanLng = Math.max(0.06, (Math.max(...lngs, cLng + 0.02) - Math.min(...lngs, cLng - 0.02)) * 1.4);

  container.innerHTML = `
    <div class="relative w-full h-full min-h-[340px] rounded-2xl bg-[#E1EFEA] border-2 border-[#191919] overflow-hidden p-4 flex flex-col justify-between">
      <div class="flex flex-wrap items-center justify-between gap-2 z-10">
        <span class="px-3 py-1 rounded-full bg-white border border-[#191919] text-xs font-bold">
          Coordinate Map (${properties.length} verified pins)
        </span>
        ${onSearchArea ? `<button id="map-area-btn" type="button" class="settlo-btn settlo-btn-primary text-xs py-1.5 px-3 min-h-[34px]">Search this map area</button>` : ''}
      </div>
      <div class="relative flex-1 my-3 rounded-xl bg-[#FFF8F0]/80 border border-black/15 overflow-hidden">
        ${properties.length === 0
          ? '<div class="absolute inset-0 flex items-center justify-center text-xs text-[#524D47] font-medium p-4 text-center">No geocoded properties in this filter. Adjust search or select another city.</div>'
          : properties.map((p) => {
              const xPct = Math.min(90, Math.max(10, 50 + ((Number(p.longitude) - cLng) / spanLng) * 80));
              const yPct = Math.min(86, Math.max(14, 50 - ((Number(p.latitude) - cLat) / spanLat) * 80));
              return `
                <button type="button" data-pin-slug="${escapeHtml(p.slug)}" style="left:${xPct}%;top:${yPct}%"
                  class="absolute -translate-x-1/2 -translate-y-1/2 px-2.5 py-1 rounded-full bg-[#F45D32] text-white text-xs font-extrabold border-2 border-[#191919] shadow-[2px_2px_0px_#191919] hover:bg-[#174C3C] hover:scale-105 transition">
                  ${formatINR(p.monthly_rent_paise)}
                </button>
              `;
            }).join('')}
      </div>
      <p class="text-[11px] text-[#524D47]">
        Configure <code>GOOGLE_MAPS_BROWSER_KEY</code> for full Google Maps tiles; pins reflect exact stored property coordinates.
      </p>
    </div>
  `;

  container.querySelectorAll('[data-pin-slug]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const prop = properties.find((x) => x.slug === btn.dataset.pinSlug);
      if (prop && onSelectProperty) onSelectProperty(prop);
    });
  });

  container.querySelector('#map-area-btn')?.addEventListener('click', () => {
    onSearchArea({
      minLat: cLat - spanLat / 2,
      maxLat: cLat + spanLat / 2,
      minLng: cLng - spanLng / 2,
      maxLng: cLng + spanLng / 2,
    });
  });
}

export async function attachPlacesAutocomplete(inputEl, resultsContainer, onSelect) {
  if (!inputEl || !resultsContainer) return;
  let timer = null;
  inputEl.addEventListener('input', () => {
    clearTimeout(timer);
    const val = inputEl.value.trim();
    if (val.length < 2) {
      resultsContainer.innerHTML = '';
      resultsContainer.classList.add('hidden');
      return;
    }
    timer = setTimeout(async () => {
      try {
        const res = await apiFetch(`/api/public/places/search?q=${encodeURIComponent(val)}&cityId=${state.selectedCityId || ''}`);
        const colleges = res.internalMatches?.colleges || [];
        const locs = res.internalMatches?.localities || [];
        const ext = res.externalPlaces || [];
        if (colleges.length + locs.length + ext.length === 0) {
          resultsContainer.classList.add('hidden');
          return;
        }
        resultsContainer.classList.remove('hidden');
        resultsContainer.innerHTML = [
          ...colleges.map((c) => `<button type="button" class="w-full text-left px-3 py-2 text-xs hover:bg-[#FFF3CC] border-b border-black/5" data-place='${escapeHtml(JSON.stringify({ type: 'college', id: c.id, label: c.short_name || c.name, lat: c.latitude, lng: c.longitude }))}'><strong>🎓 ${escapeHtml(c.short_name || c.name)}</strong> · ${escapeHtml(c.city_name)}</button>`),
          ...locs.map((l) => `<button type="button" class="w-full text-left px-3 py-2 text-xs hover:bg-[#FFF3CC] border-b border-black/5" data-place='${escapeHtml(JSON.stringify({ type: 'locality', id: l.id, label: l.name, lat: l.latitude, lng: l.longitude }))}'><strong>📍 ${escapeHtml(l.name)}</strong> · ${escapeHtml(l.city_name)}</button>`),
          ...ext.map((e) => `<button type="button" class="w-full text-left px-3 py-2 text-xs hover:bg-[#E1EFEA] border-b border-black/5" data-place='${escapeHtml(JSON.stringify({ type: 'external', label: e.name, lat: e.latitude, lng: e.longitude }))}'><span class="text-[#174C3C] font-bold">Google Place:</span> ${escapeHtml(e.name)} — ${escapeHtml(e.address)}</button>`),
        ].join('');

        resultsContainer.querySelectorAll('[data-place]').forEach((b) => {
          b.addEventListener('click', () => {
            const parsed = JSON.parse(b.dataset.place);
            resultsContainer.classList.add('hidden');
            onSelect(parsed);
          });
        });
      } catch (err) {
        toast(err.message, 'error');
      }
    }, 260);
  });
}
