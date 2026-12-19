import {
  US_STATE_NAMES_TO_CODES,
  VALID_US_STATE_CODES,
  extractUsStateCodeFromText,
  findNearestAirports,
  haversineMiles,
  resolveLocalPlaceFallback,
  type NearestAirportMatch,
} from '../data/usAirports';

export interface GeocodedPlace {
  query: string;
  formattedName: string;
  city: string;
  stateCode: string | null;
  lat: number;
  lng: number;
  source: 'nominatim' | 'fallback';
}

export interface RouteCalculationResult {
  origin: GeocodedPlace;
  destination: GeocodedPlace;
  oneWayMiles: number;
  roundTripMiles: number;
  oneWayDriveHours: number;
  roundTripDriveHours: number;
  source: 'live_route' | 'estimated';
  originNearestAirports: NearestAirportMatch[];
  destNearestAirports: NearestAirportMatch[];
  recommendedOriginIata?: string;
  recommendedDestIata?: string;
}

const NOMINATIM_TIMEOUT_MS = 4000;
const OSRM_TIMEOUT_MS = 4500;
const ESTIMATED_ROAD_FACTOR = 1.18;
const ESTIMATED_FALLBACK_MPH = 60;
const METERS_PER_MILE = 1609.344;

async function fetchWithTimeout(
  url: string,
  timeoutMs: number,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
  } finally {
    clearTimeout(timer);
  }
}

function parseStateCodeFromNominatimAddress(
  address: Record<string, string> | undefined,
  fallbackText?: string,
): string | null {
  if (address) {
    const iso = address['ISO3166-2-lvl4'];
    if (typeof iso === 'string' && iso.toUpperCase().startsWith('US-')) {
      const code = iso.slice(3).toUpperCase();
      if (VALID_US_STATE_CODES.has(code)) return code;
    }
    if (typeof address.state === 'string') {
      const upper = address.state.trim().toUpperCase();
      if (VALID_US_STATE_CODES.has(upper)) return upper;
      if (US_STATE_NAMES_TO_CODES[upper]) return US_STATE_NAMES_TO_CODES[upper];
    }
  }
  return fallbackText ? extractUsStateCodeFromText(fallbackText) : null;
}

export function extractUsStateCode(input: string): string | null {
  const direct = extractUsStateCodeFromText(input);
  if (direct) return direct;
  const fallback = resolveLocalPlaceFallback(input);
  return fallback ? fallback.stateCode : null;
}

export function getBrowserCoordinates(): Promise<{ lat: number; lng: number }> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('Browser geolocation is unavailable.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        });
      },
      (err) => {
        reject(new Error(err.message || 'Location permission was declined or timed out.'));
      },
      {
        enableHighAccuracy: false,
        timeout: 8000,
        maximumAge: 60000,
      },
    );
  });
}

export async function reverseGeocodeCoordinates(
  lat: number,
  lng: number,
  fetchImpl: typeof fetch = fetch,
): Promise<GeocodedPlace> {
  const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
    lat,
  )}&lon=${encodeURIComponent(lng)}&zoom=10&addressdetails=1`;

  try {
    const resp = await fetchWithTimeout(url, NOMINATIM_TIMEOUT_MS, fetchImpl);
    if (resp.ok) {
      const data = (await resp.json()) as {
        address?: Record<string, string>;
        display_name?: string;
      };
      const addr = data.address;
      const city =
        addr?.city ||
        addr?.town ||
        addr?.village ||
        addr?.hamlet ||
        addr?.municipality ||
        addr?.county ||
        'Current Location';
      const stateCode = parseStateCodeFromNominatimAddress(addr);
      const formattedName = stateCode ? `${city}, ${stateCode}` : city;
      return {
        query: formattedName,
        formattedName,
        city,
        stateCode,
        lat,
        lng,
        source: 'nominatim',
      };
    }
  } catch {
    // Fall back silently to nearest U.S. airport city
  }

  const nearest = findNearestAirports(lat, lng, 1)[0]?.airport;
  if (nearest) {
    const formattedName = `${nearest.city}, ${nearest.state}`;
    return {
      query: formattedName,
      formattedName,
      city: nearest.city,
      stateCode: nearest.state,
      lat,
      lng,
      source: 'fallback',
    };
  }

  return {
    query: `${lat.toFixed(3)}, ${lng.toFixed(3)}`,
    formattedName: `${lat.toFixed(3)}, ${lng.toFixed(3)}`,
    city: 'Current Location',
    stateCode: null,
    lat,
    lng,
    source: 'fallback',
  };
}

export async function geocodeLocationQuery(
  query: string,
  fetchImpl: typeof fetch = fetch,
): Promise<GeocodedPlace | null> {
  const trimmed = query.trim();
  if (!trimmed) return null;

  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=us&limit=1&addressdetails=1&q=${encodeURIComponent(
    trimmed,
  )}`;

  try {
    const resp = await fetchWithTimeout(url, NOMINATIM_TIMEOUT_MS, fetchImpl);
    if (resp.ok) {
      const rows = (await resp.json()) as Array<{
        lat: string;
        lon: string;
        address?: Record<string, string>;
        display_name?: string;
      }>;
      if (Array.isArray(rows) && rows.length > 0) {
        const hit = rows[0];
        const lat = Number(hit.lat);
        const lng = Number(hit.lon);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          const stateCode = parseStateCodeFromNominatimAddress(hit.address, trimmed);
          const city =
            hit.address?.city ||
            hit.address?.town ||
            hit.address?.village ||
            hit.address?.county ||
            trimmed.split(',')[0].trim();
          const formattedName = stateCode ? `${city}, ${stateCode}` : trimmed;
          return {
            query: trimmed,
            formattedName,
            city,
            stateCode,
            lat,
            lng,
            source: 'nominatim',
          };
        }
      }
    }
  } catch {
    // Graceful fallback to local dataset
  }

  const local = resolveLocalPlaceFallback(trimmed);
  if (!local) return null;

  return {
    query: trimmed,
    formattedName: `${local.city}, ${local.stateCode}`,
    city: local.city,
    stateCode: local.stateCode,
    lat: local.lat,
    lng: local.lng,
    source: 'fallback',
  };
}

export async function calculateRouteBetweenPlaces(params: {
  originQuery: string;
  destQuery: string;
  originCoords?: { lat: number; lng: number; stateCode?: string | null };
  destCoords?: { lat: number; lng: number; stateCode?: string | null };
  fetchImpl?: typeof fetch;
}): Promise<RouteCalculationResult | null> {
  const fetchImpl = params.fetchImpl ?? fetch;

  const originPromise =
    params.originCoords &&
    Number.isFinite(params.originCoords.lat) &&
    Number.isFinite(params.originCoords.lng)
      ? Promise.resolve<GeocodedPlace>({
          query: params.originQuery,
          formattedName: params.originQuery,
          city: params.originQuery.split(',')[0].trim(),
          stateCode:
            params.originCoords.stateCode ?? extractUsStateCode(params.originQuery),
          lat: params.originCoords.lat,
          lng: params.originCoords.lng,
          source: 'nominatim',
        })
      : geocodeLocationQuery(params.originQuery, fetchImpl);

  const destPromise =
    params.destCoords &&
    Number.isFinite(params.destCoords.lat) &&
    Number.isFinite(params.destCoords.lng)
      ? Promise.resolve<GeocodedPlace>({
          query: params.destQuery,
          formattedName: params.destQuery,
          city: params.destQuery.split(',')[0].trim(),
          stateCode: params.destCoords.stateCode ?? extractUsStateCode(params.destQuery),
          lat: params.destCoords.lat,
          lng: params.destCoords.lng,
          source: 'nominatim',
        })
      : geocodeLocationQuery(params.destQuery, fetchImpl);

  const [origin, destination] = await Promise.all([originPromise, destPromise]);
  if (!origin || !destination) return null;

  const originNearestAirports = findNearestAirports(origin.lat, origin.lng, 3);
  const destNearestAirports = findNearestAirports(destination.lat, destination.lng, 3);

  const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${origin.lng},${origin.lat};${destination.lng},${destination.lat}?overview=false`;

  try {
    const resp = await fetchWithTimeout(osrmUrl, OSRM_TIMEOUT_MS, fetchImpl);
    if (resp.ok) {
      const json = (await resp.json()) as {
        code?: string;
        routes?: Array<{ distance: number; duration: number }>;
      };
      if (json.code === 'Ok' && Array.isArray(json.routes) && json.routes.length > 0) {
        const route = json.routes[0];
        if (Number.isFinite(route.distance) && Number.isFinite(route.duration)) {
          const oneWayMiles = route.distance / METERS_PER_MILE;
          const roundTripMiles = Math.max(1, Math.round(oneWayMiles * 2));
          const oneWayDriveHours = Number((route.duration / 3600).toFixed(1));
          const roundTripDriveHours = Number(((route.duration / 3600) * 2).toFixed(1));
          return {
            origin,
            destination,
            oneWayMiles,
            roundTripMiles,
            oneWayDriveHours,
            roundTripDriveHours,
            source: 'live_route',
            originNearestAirports,
            destNearestAirports,
            recommendedOriginIata: originNearestAirports[0]?.airport.iata,
            recommendedDestIata: destNearestAirports[0]?.airport.iata,
          };
        }
      }
    }
  } catch {
    // Silent fallback to Haversine road-factor estimate
  }

  const straightMiles = haversineMiles(
    origin.lat,
    origin.lng,
    destination.lat,
    destination.lng,
  );
  const oneWayMiles = straightMiles * ESTIMATED_ROAD_FACTOR;
  const roundTripMiles = Math.max(1, Math.round(oneWayMiles * 2));
  const oneWayDriveHours = Number((oneWayMiles / ESTIMATED_FALLBACK_MPH).toFixed(1));
  const roundTripDriveHours = Number(((oneWayMiles / ESTIMATED_FALLBACK_MPH) * 2).toFixed(1));

  return {
    origin,
    destination,
    oneWayMiles,
    roundTripMiles,
    oneWayDriveHours,
    roundTripDriveHours,
    source: 'estimated',
    originNearestAirports,
    destNearestAirports,
    recommendedOriginIata: originNearestAirports[0]?.airport.iata,
    recommendedDestIata: destNearestAirports[0]?.airport.iata,
  };
}
