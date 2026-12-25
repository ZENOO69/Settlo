const { env, getIntegrationStatus } = require('../config/env');
const { queryAll, queryOne } = require('../db/connection');
const { haversineKm } = require('../middleware/validate');
const logger = require('../config/logger');

async function searchPlaces(queryText, cityId = null) {
  const q = String(queryText || '').trim();
  const status = getIntegrationStatus().googleMapsServer;

  // Always query verified SETTLO cities/colleges/localities/workplaces first
  const like = `%${q}%`;
  const internalColleges = queryAll(
    `SELECT c.id, c.name, c.short_name, c.slug, c.address, c.latitude, c.longitude, ci.name as city_name, 'settlo_college' as source
     FROM colleges c JOIN cities ci ON ci.id = c.city_id
     WHERE c.is_active = 1 AND (c.name LIKE ? OR c.short_name LIKE ? OR ci.name LIKE ?)
     ${cityId ? 'AND c.city_id = ?' : ''}
     LIMIT 8`,
    cityId ? [like, like, like, cityId] : [like, like, like]
  );

  const internalLocalities = queryAll(
    `SELECT l.id, l.name, l.slug, l.pincode, l.latitude, l.longitude, ci.name as city_name, 'settlo_locality' as source
     FROM localities l JOIN cities ci ON ci.id = l.city_id
     WHERE l.is_active = 1 AND (l.name LIKE ? OR l.pincode LIKE ?)
     ${cityId ? 'AND l.city_id = ?' : ''}
     LIMIT 8`,
    cityId ? [like, like, cityId] : [like, like]
  );

  let externalPlaces = [];
  let externalConfigured = status.configured;
  let externalError = null;

  if (status.configured && q.length >= 2) {
    try {
      const resp = await fetch('https://places.googleapis.com/v1/places:searchText', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': env.googleMapsServerKey,
          'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.location',
        },
        body: JSON.stringify({
          textQuery: `${q} India`,
          maxResultCount: 5,
          rankPreference: 'RELEVANCE',
        }),
      });
      if (resp.ok) {
        const json = await resp.json();
        externalPlaces = (json.places || []).map((p) => ({
          placeId: p.id,
          name: p.displayName?.text || q,
          address: p.formattedAddress || '',
          latitude: p.location?.latitude ?? null,
          longitude: p.location?.longitude ?? null,
          source: 'google_places_external',
          isBookableSettloListing: false,
        }));
      } else {
        externalError = `Places API HTTP ${resp.status}`;
      }
    } catch (err) {
      logger.warn('Google Places searchText failed', { error: err.message });
      externalError = 'Google Places lookup unavailable right now.';
    }
  }

  return {
    internalMatches: {
      colleges: internalColleges,
      localities: internalLocalities,
    },
    externalPlaces,
    externalPlacesMeta: {
      configured: externalConfigured,
      note: externalConfigured
        ? 'External place results come from Google Places and are distinct from verified SETTLO listings.'
        : 'Configure GOOGLE_MAPS_SERVER_KEY for external address autocomplete; showing verified SETTLO database locations.',
      error: externalError,
    },
  };
}

async function computeRouteDistance({ originLat, originLng, destLat, destLng, travelMode = 'DRIVE' }) {
  const straightLineKm = haversineKm(Number(originLat), Number(originLng), Number(destLat), Number(destLng));
  const status = getIntegrationStatus().googleMapsServer;

  if (!status.configured) {
    return {
      mode: 'haversine_fallback',
      configured: false,
      straightLineKm,
      routeDistanceKm: straightLineKm,
      durationMinutes: straightLineKm !== null ? Math.max(3, Math.round((straightLineKm / 20) * 60)) : null,
      note: 'Estimated straight-line distance (configure GOOGLE_MAPS_SERVER_KEY for live Google Routes travel times).',
    };
  }

  try {
    const resp = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': env.googleMapsServerKey,
        'X-Goog-FieldMask': 'routes.duration,routes.distanceMeters',
      },
      body: JSON.stringify({
        origin: { location: { latLng: { latitude: Number(originLat), longitude: Number(originLng) } } },
        destination: { location: { latLng: { latitude: Number(destLat), longitude: Number(destLng) } } },
        travelMode,
        routingPreference: travelMode === 'DRIVE' ? 'TRAFFIC_AWARE' : undefined,
        languageCode: 'en-IN',
      }),
    });

    if (resp.ok) {
      const data = await resp.json();
      const route = data.routes?.[0];
      if (route) {
        const meters = Number(route.distanceMeters || 0);
        const seconds = Number.parseInt(String(route.duration || '0s').replace('s', ''), 10) || 0;
        return {
          mode: 'google_routes_v2',
          configured: true,
          straightLineKm,
          routeDistanceKm: Math.round((meters / 1000) * 100) / 100,
          durationMinutes: Math.max(1, Math.round(seconds / 60)),
        };
      }
    }
  } catch (err) {
    logger.warn('Google Routes computeRoutes error', { error: err.message });
  }

  return {
    mode: 'haversine_fallback',
    configured: status.configured,
    straightLineKm,
    routeDistanceKm: straightLineKm,
    durationMinutes: straightLineKm !== null ? Math.max(3, Math.round((straightLineKm / 20) * 60)) : null,
  };
}

function getNearbyFacilities(lat, lng, cityId = null) {
  const colleges = queryAll(
    `SELECT id, name, short_name, slug, address, latitude, longitude FROM colleges
     WHERE is_active = 1 ${cityId ? 'AND city_id = ?' : ''}`,
    cityId ? [cityId] : []
  ).map((c) => ({
    ...c,
    distanceKm: haversineKm(Number(lat), Number(lng), Number(c.latitude), Number(c.longitude)),
  })).sort((a, b) => (a.distanceKm ?? 999) - (b.distanceKm ?? 999)).slice(0, 5);

  const messProviders = queryAll(
    `SELECT id, name, slug, dietary_type, address_line, latitude, longitude FROM mess_providers
     WHERE verification_status = 'approved' AND is_active = 1 AND deleted_at IS NULL
     ${cityId ? 'AND city_id = ?' : ''}`,
    cityId ? [cityId] : []
  ).map((m) => ({
    ...m,
    distanceKm: haversineKm(Number(lat), Number(lng), Number(m.latitude), Number(m.longitude)),
  })).sort((a, b) => (a.distanceKm ?? 999) - (b.distanceKm ?? 999)).slice(0, 5);

  return { nearbyColleges: colleges, nearbyMesses: messProviders };
}

module.exports = { searchPlaces, computeRouteDistance, getNearbyFacilities };
