import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  US_STATE_NAMES_TO_CODES,
  VALID_US_STATE_CODES,
  extractUsStateCodeFromText,
  findNearestAirports,
  haversineMiles,
  resolveLocalPlaceFallback,
} from '../src/data/usAirports.ts';
import type { RouteApiResponse } from '../src/types/optimizer.ts';
import { getQueryParams, sendJson } from './_lib/http.ts';
import { SIX_HOURS_MS, getServerCached, setServerCached } from './_lib/serverCache.ts';

const METERS_PER_MILE = 1609.344;
const ESTIMATED_ROAD_FACTOR = 1.18;
const ESTIMATED_FALLBACK_MPH = 60;
const NOMINATIM_HEADERS = {
  Accept: 'application/json',
  'User-Agent': 'TravelHiltonOptimizer/2.0 (route-proxy)',
};

function parseStateCode(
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

async function geocodePlaceServer(
  query: string,
  fetchImpl: typeof fetch,
): Promise<{
  query: string;
  formattedName: string;
  city: string;
  stateCode: string | null;
  lat: number;
  lng: number;
} | null> {
  const trimmed = query.trim();
  if (!trimmed) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=us&limit=1&addressdetails=1&q=${encodeURIComponent(
      trimmed,
    )}`;
    const resp = await fetchImpl(url, {
      signal: controller.signal,
      headers: NOMINATIM_HEADERS,
    });
    if (resp.ok) {
      const rows = (await resp.json()) as Array<{
        lat: string;
        lon: string;
        address?: Record<string, string>;
      }>;
      if (Array.isArray(rows) && rows.length > 0) {
        const hit = rows[0];
        const lat = Number(hit.lat);
        const lng = Number(hit.lon);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          const stateCode = parseStateCode(hit.address, trimmed);
          const city =
            hit.address?.city ||
            hit.address?.town ||
            hit.address?.village ||
            hit.address?.county ||
            trimmed.split(',')[0].trim();
          const formattedName = stateCode ? `${city}, ${stateCode}` : trimmed;
          return { query: trimmed, formattedName, city, stateCode, lat, lng };
        }
      }
    }
  } catch {
    // Fall back to bundled U.S. place table
  } finally {
    clearTimeout(timer);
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
  };
}

export async function queryRouteProxy(params: {
  origin: string;
  destination: string;
  originLat?: number;
  originLng?: number;
  originState?: string | null;
  destLat?: number;
  destLng?: number;
  destState?: string | null;
  refresh?: boolean;
  fetchImpl?: typeof fetch;
  nowMs?: number;
}): Promise<RouteApiResponse | null> {
  const originQuery = params.origin.trim();
  const destQuery = params.destination.trim();
  if (!originQuery || !destQuery) return null;

  const nowMs = params.nowMs ?? Date.now();
  const fetchedAt = new Date(nowMs).toISOString();
  const cacheKey = `route:${originQuery.toLowerCase()}:${destQuery.toLowerCase()}`;

  if (!params.refresh && params.originLat === undefined && params.destLat === undefined) {
    const cached = getServerCached<RouteApiResponse>(cacheKey, nowMs);
    if (cached) {
      return { ...cached, cached: true };
    }
  }

  const fetchImpl = params.fetchImpl ?? fetch;

  const originPlace =
    typeof params.originLat === 'number' &&
    typeof params.originLng === 'number' &&
    Number.isFinite(params.originLat) &&
    Number.isFinite(params.originLng)
      ? {
          query: originQuery,
          formattedName: originQuery,
          city: originQuery.split(',')[0].trim(),
          stateCode: params.originState ?? extractUsStateCodeFromText(originQuery),
          lat: params.originLat,
          lng: params.originLng,
        }
      : await geocodePlaceServer(originQuery, fetchImpl);

  const destPlace =
    typeof params.destLat === 'number' &&
    typeof params.destLng === 'number' &&
    Number.isFinite(params.destLat) &&
    Number.isFinite(params.destLng)
      ? {
          query: destQuery,
          formattedName: destQuery,
          city: destQuery.split(',')[0].trim(),
          stateCode: params.destState ?? extractUsStateCodeFromText(destQuery),
          lat: params.destLat,
          lng: params.destLng,
        }
      : await geocodePlaceServer(destQuery, fetchImpl);

  if (!originPlace || !destPlace) return null;

  const originAirportIata = findNearestAirports(originPlace.lat, originPlace.lng, 1)[0]?.airport.iata;
  const destAirportIata = findNearestAirports(destPlace.lat, destPlace.lng, 1)[0]?.airport.iata;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5500);
  try {
    const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${originPlace.lng},${originPlace.lat};${destPlace.lng},${destPlace.lat}?overview=false`;
    const resp = await fetchImpl(osrmUrl, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (resp.ok) {
      const json = (await resp.json()) as {
        code?: string;
        routes?: Array<{ distance: number; duration: number }>;
      };
      const route = json.routes?.[0];
      if (json.code === 'Ok' && route && Number.isFinite(route.distance) && Number.isFinite(route.duration)) {
        const oneWayMiles = Number((route.distance / METERS_PER_MILE).toFixed(1));
        const roundTripMiles = Math.max(1, Math.round(oneWayMiles * 2));
        const oneWayDriveHours = Number((route.duration / 3600).toFixed(1));
        const roundTripDriveHours = Number(((route.duration / 3600) * 2).toFixed(1));

        const result: RouteApiResponse = {
          source: 'live_route',
          cached: false,
          fetchedAt,
          origin: originPlace,
          destination: destPlace,
          oneWayMiles,
          roundTripMiles,
          oneWayDriveHours,
          roundTripDriveHours,
          originAirportIata,
          destAirportIata,
        };
        setServerCached(cacheKey, result, SIX_HOURS_MS, nowMs);
        return result;
      }
    }
  } catch {
    // Fall back silently to Haversine 1.18x estimate
  } finally {
    clearTimeout(timer);
  }

  const straightMiles = haversineMiles(
    originPlace.lat,
    originPlace.lng,
    destPlace.lat,
    destPlace.lng,
  );
  const oneWayMiles = Number((straightMiles * ESTIMATED_ROAD_FACTOR).toFixed(1));
  const roundTripMiles = Math.max(1, Math.round(oneWayMiles * 2));
  const oneWayDriveHours = Number((oneWayMiles / ESTIMATED_FALLBACK_MPH).toFixed(1));
  const roundTripDriveHours = Number(((oneWayMiles / ESTIMATED_FALLBACK_MPH) * 2).toFixed(1));

  return {
    source: 'estimated',
    cached: false,
    fetchedAt,
    origin: originPlace,
    destination: destPlace,
    oneWayMiles,
    roundTripMiles,
    oneWayDriveHours,
    roundTripDriveHours,
    originAirportIata,
    destAirportIata,
  };
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const q = getQueryParams(req);
  const origin = q.get('origin') ?? '';
  const destination = q.get('destination') ?? '';
  const originLat = q.get('origin_lat') ? Number(q.get('origin_lat')) : undefined;
  const originLng = q.get('origin_lng') ? Number(q.get('origin_lng')) : undefined;
  const originState = q.get('origin_state');
  const destLat = q.get('dest_lat') ? Number(q.get('dest_lat')) : undefined;
  const destLng = q.get('dest_lng') ? Number(q.get('dest_lng')) : undefined;
  const destState = q.get('dest_state');
  const refresh = q.get('refresh') === '1' || q.get('refresh') === 'true';

  const result = await queryRouteProxy({
    origin,
    destination,
    originLat,
    originLng,
    originState,
    destLat,
    destLng,
    destState,
    refresh,
  });

  if (!result) {
    sendJson(res, 404, { error: 'Unable to match route endpoints.' });
    return;
  }

  sendJson(res, 200, result);
}
