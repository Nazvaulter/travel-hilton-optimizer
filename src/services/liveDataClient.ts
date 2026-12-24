import { findNearestAirports, getAirportByIata, haversineMiles } from '../data/usAirports';
import type {
  FlightsApiResponse,
  FuelGrade,
  GasApiResponse,
  HotelsApiResponse,
  NearbyHiltonsApiResponse,
  RouteApiResponse,
  SerpQuotaStatusResponse,
} from '../types/optimizer';
import { computeRegionalFallbackGasPrice } from './gasPriceService';
import { calculateRouteBetweenPlaces } from './locationRouteService';
import {
  DEFAULT_MAX_DURATION_MINUTES,
  filterItinerariesByStopCap,
  normalizeMaxDurationMinutes,
  normalizeMaxStops,
  normalizeSerpApiStops,
  serpApiStopsToMaxStops,
} from '../utils/flightStopFilter';

export const CLIENT_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
export const CLIENT_CACHE_PREFIX = 'hilton_optimizer_live_cache_v3:';
export const MAX_CLIENT_CACHE_ENTRIES = 40;
export const NEARBY_HILTONS_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const NEARBY_HILTONS_CACHE_PREFIX = 'hilton_optimizer_nearby_hiltons_v1:';
export const MAX_NEARBY_HILTONS_ENTRIES = 15;
const FLEXIBLE_SCAN_CACHE_PREFIX = 'hilton_optimizer_flex_flights_v1:';
const LEGACY_CACHE_PREFIXES = [
  'hilton_optimizer_live_cache_v1:',
  'hilton_optimizer_live_cache_v2:',
];

const purgedStorages = new WeakSet<Storage>();

export function purgeLegacyLiveCaches(storage?: Storage): void {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    if (!store || purgedStorages.has(store)) return;
    purgedStorages.add(store);
    const keysToDelete: string[] = [];
    for (let i = 0; i < store.length; i += 1) {
      const k = store.key(i);
      if (k && LEGACY_CACHE_PREFIXES.some((prefix) => k.startsWith(prefix))) {
        keysToDelete.push(k);
      }
    }
    for (const k of keysToDelete) {
      store.removeItem(k);
    }
  } catch {
    // ignore storage errors
  }
}

interface ClientCacheEntry<T> {
  savedAt: number;
  data: T;
}

function readClientCache<T>(key: string, storage?: Storage, nowMs = Date.now()): T | null {
  try {
    purgeLegacyLiveCaches(storage);
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    const raw = store?.getItem(`${CLIENT_CACHE_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ClientCacheEntry<T>>;
    if (typeof parsed.savedAt !== 'number' || nowMs - parsed.savedAt >= CLIENT_CACHE_TTL_MS) {
      store?.removeItem(`${CLIENT_CACHE_PREFIX}${key}`);
      return null;
    }
    return parsed.data ?? null;
  } catch {
    return null;
  }
}

export function pruneClientCache(
  storage?: Storage,
  nowMs = Date.now(),
  maxEntries = MAX_CLIENT_CACHE_ENTRIES,
): void {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    if (!store) return;
    const validEntries: Array<{ key: string; savedAt: number }> = [];
    const keysToDelete: string[] = [];

    for (let i = 0; i < store.length; i += 1) {
      const k = store.key(i);
      if (!k || !k.startsWith(CLIENT_CACHE_PREFIX)) continue;
      const raw = store.getItem(k);
      if (!raw) {
        keysToDelete.push(k);
        continue;
      }
      try {
        const parsed = JSON.parse(raw) as Partial<ClientCacheEntry<unknown>>;
        if (typeof parsed.savedAt !== 'number' || nowMs - parsed.savedAt >= CLIENT_CACHE_TTL_MS) {
          keysToDelete.push(k);
        } else {
          validEntries.push({ key: k, savedAt: parsed.savedAt });
        }
      } catch {
        keysToDelete.push(k);
      }
    }

    for (const k of keysToDelete) {
      store.removeItem(k);
    }

    if (validEntries.length > maxEntries) {
      validEntries.sort((a, b) => a.savedAt - b.savedAt);
      const excess = validEntries.length - maxEntries;
      for (let i = 0; i < excess; i += 1) {
        store.removeItem(validEntries[i].key);
      }
    }
  } catch {
    // ignore storage errors
  }
}

function writeClientCache<T>(
  key: string,
  data: T,
  storage?: Storage,
  nowMs = Date.now(),
): void {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    if (!store) return;
    store.setItem(`${CLIENT_CACHE_PREFIX}${key}`, JSON.stringify({ savedAt: nowMs, data }));
    pruneClientCache(store, nowMs, MAX_CLIENT_CACHE_ENTRIES);
  } catch {
    // ignore storage quota errors
  }
}

export function clearLiveBrowserCache(storage?: Storage): void {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    if (!store) return;
    const keysToDelete: string[] = [];
    for (let i = 0; i < store.length; i += 1) {
      const k = store.key(i);
      if (
        k &&
        (k.startsWith(CLIENT_CACHE_PREFIX) ||
          k.startsWith(FLEXIBLE_SCAN_CACHE_PREFIX) ||
          LEGACY_CACHE_PREFIXES.some((prefix) => k.startsWith(prefix)))
      ) {
        keysToDelete.push(k);
      }
    }
    for (const k of keysToDelete) {
      store.removeItem(k);
    }
  } catch {
    // ignore storage errors
  }
}

export function estimateAirportGroundTransferHoursRT(
  originLat?: number,
  originLng?: number,
  originIata?: string,
  destLat?: number,
  destLng?: number,
  destIata?: string,
): number {
  const originAirport = getAirportByIata(originIata);
  const destAirport = getAirportByIata(destIata);

  const originOneWayMiles =
    typeof originLat === 'number' && typeof originLng === 'number' && originAirport
      ? haversineMiles(originLat, originLng, originAirport.lat, originAirport.lng) * 1.18
      : typeof originLat === 'number' && typeof originLng === 'number'
        ? (findNearestAirports(originLat, originLng, 1)[0]?.drivingMiles ?? 20)
        : 20;

  const destOneWayMiles =
    typeof destLat === 'number' && typeof destLng === 'number' && destAirport
      ? haversineMiles(destLat, destLng, destAirport.lat, destAirport.lng) * 1.18
      : typeof destLat === 'number' && typeof destLng === 'number'
        ? (findNearestAirports(destLat, destLng, 1)[0]?.drivingMiles ?? 15)
        : 15;

  // RT driving time between home<->origin airport and dest airport<->hotel (@ ~38 mph blended + 0.5h curb pickup)
  const drivingHoursRT = ((originOneWayMiles + destOneWayMiles) * 2) / 38;
  return Number(Math.max(0.6, drivingHoursRT + 0.5).toFixed(1));
}

export async function fetchLiveRoute(params: {
  origin: string;
  destination: string;
  originCoords?: { lat: number; lng: number; stateCode?: string | null };
  destCoords?: { lat: number; lng: number; stateCode?: string | null };
  forceRefresh?: boolean;
  fetchImpl?: typeof fetch;
  storage?: Storage;
  nowMs?: number;
}): Promise<RouteApiResponse | null> {
  const origin = params.origin.trim();
  const destination = params.destination.trim();
  if (!origin || !destination) return null;

  const nowMs = params.nowMs ?? Date.now();
  const cacheKey = `route:${origin.toLowerCase()}:${destination.toLowerCase()}`;
  if (!params.forceRefresh && !params.originCoords && !params.destCoords) {
    const cached = readClientCache<RouteApiResponse>(cacheKey, params.storage, nowMs);
    if (cached) return { ...cached, cached: true };
  }

  const fetchImpl = params.fetchImpl ?? fetch;
  const q = new URLSearchParams({ origin, destination });
  if (params.originCoords) {
    q.set('origin_lat', String(params.originCoords.lat));
    q.set('origin_lng', String(params.originCoords.lng));
    if (params.originCoords.stateCode) q.set('origin_state', params.originCoords.stateCode);
  }
  if (params.destCoords) {
    q.set('dest_lat', String(params.destCoords.lat));
    q.set('dest_lng', String(params.destCoords.lng));
    if (params.destCoords.stateCode) q.set('dest_state', params.destCoords.stateCode);
  }
  if (params.forceRefresh) q.set('refresh', '1');

  try {
    const resp = await fetchImpl(`/api/route?${q.toString()}`, {
      headers: { Accept: 'application/json' },
    });
    if (resp.ok) {
      const json = (await resp.json()) as RouteApiResponse;
      if (json && typeof json.roundTripMiles === 'number') {
        if (json.source === 'live_route') {
          writeClientCache(cacheKey, json, params.storage, nowMs);
        }
        return json;
      }
    }
  } catch {
    // Fall back to direct client OSRM/Haversine lookup
  }

  const direct = await calculateRouteBetweenPlaces({
    originQuery: origin,
    destQuery: destination,
    originCoords: params.originCoords,
    destCoords: params.destCoords,
    fetchImpl,
  });
  if (!direct) return null;

  const converted: RouteApiResponse = {
    source: direct.source,
    cached: false,
    fetchedAt: new Date(nowMs).toISOString(),
    origin: {
      query: direct.origin.query,
      formattedName: direct.origin.formattedName,
      city: direct.origin.city,
      stateCode: direct.origin.stateCode,
      lat: direct.origin.lat,
      lng: direct.origin.lng,
    },
    destination: {
      query: direct.destination.query,
      formattedName: direct.destination.formattedName,
      city: direct.destination.city,
      stateCode: direct.destination.stateCode,
      lat: direct.destination.lat,
      lng: direct.destination.lng,
    },
    oneWayMiles: direct.oneWayMiles,
    roundTripMiles: direct.roundTripMiles,
    oneWayDriveHours: direct.oneWayDriveHours,
    roundTripDriveHours: direct.roundTripDriveHours,
    originAirportIata: direct.recommendedOriginIata,
    destAirportIata: direct.recommendedDestIata,
  };
  if (converted.source === 'live_route') {
    writeClientCache(cacheKey, converted, params.storage, nowMs);
  }
  return converted;
}

export async function fetchLiveGas(params: {
  originState: string | null;
  destState: string | null;
  fuelGrade: FuelGrade;
  forceRefresh?: boolean;
  fetchImpl?: typeof fetch;
  storage?: Storage;
  nowMs?: number;
}): Promise<GasApiResponse> {
  const nowMs = params.nowMs ?? Date.now();
  const oState = params.originState?.trim().toUpperCase() ?? '';
  const dState = params.destState?.trim().toUpperCase() ?? '';
  const cacheKey = `gas:${oState}:${dState}:${params.fuelGrade}`;

  if (!params.forceRefresh) {
    const cached = readClientCache<GasApiResponse>(cacheKey, params.storage, nowMs);
    if (cached) return { ...cached, cached: true };
  }

  const fetchImpl = params.fetchImpl ?? fetch;
  const q = new URLSearchParams({
    origin_state: oState,
    dest_state: dState,
    fuel_grade: params.fuelGrade,
  });
  if (params.forceRefresh) q.set('refresh', '1');

  try {
    const resp = await fetchImpl(`/api/gas?${q.toString()}`, {
      headers: { Accept: 'application/json' },
    });
    if (resp.ok) {
      const json = (await resp.json()) as GasApiResponse;
      if (json && typeof json.pricePerGallon === 'number') {
        if (json.source === 'eia_live') {
          writeClientCache(cacheKey, json, params.storage, nowMs);
        }
        return json;
      }
    }
  } catch {
    // Fall back to regional state baseline
  }

  const fallback = computeRegionalFallbackGasPrice(
    params.originState,
    params.destState,
    params.fuelGrade,
  );
  return {
    configured: false,
    source: 'regional_estimate',
    cached: false,
    fetchedAt: new Date(nowMs).toISOString(),
    pricePerGallon: fallback.pricePerGallon,
    regularPricePerGallon: fallback.regularPricePerGallon,
    fuelGrade: fallback.fuelGrade,
    originState: fallback.originState,
    destState: fallback.destState,
    provenanceLabel: fallback.provenanceLabel,
  };
}

function normalizeIataListClient(raw: string): string {
  return Array.from(
    new Set(
      raw
        .split(',')
        .map((c) => c.trim().toUpperCase())
        .filter((c) => /^[A-Z]{3}$/.test(c)),
    ),
  ).join(',');
}

export function getCachedLiveFlights(params: {
  departureId: string;
  arrivalId: string;
  outboundDate: string;
  returnDate: string;
  adults: 1 | 2;
  travelClass?: number;
  stops?: number;
  maxDurationMinutes?: number;
  storage?: Storage;
  nowMs?: number;
}): FlightsApiResponse | null {
  const dep = normalizeIataListClient(params.departureId);
  const arr = normalizeIataListClient(params.arrivalId);
  if (!dep || !arr || !params.outboundDate || !params.returnDate) return null;

  const adults: 1 | 2 = params.adults === 1 ? 1 : 2;
  const travelClass = params.travelClass ?? 1;
  const serpStops = normalizeSerpApiStops(params.stops);
  const maxDurationMinutes = normalizeMaxDurationMinutes(params.maxDurationMinutes);
  const nowMs = params.nowMs ?? Date.now();
  const cacheKey = `flights:${dep}:${arr}:${params.outboundDate}:${params.returnDate}:${adults}:c${travelClass}:s${serpStops}:d${maxDurationMinutes}`;

  const cached = readClientCache<FlightsApiResponse>(cacheKey, params.storage, nowMs);
  if (
    cached &&
    cached.stops === serpStops &&
    cached.maxDurationMinutes === maxDurationMinutes
  ) {
    const maxAllowed = serpApiStopsToMaxStops(serpStops);
    const cachedAll = cached.allItineraries ?? [];
    const sanitizedAll = filterItinerariesByStopCap(cachedAll, maxAllowed, maxDurationMinutes);
    if (sanitizedAll.length === cachedAll.length) {
      return { ...cached, cached: true };
    }
  }
  return null;
}

export async function fetchLiveFlights(params: {
  departureId: string;
  arrivalId: string;
  outboundDate: string;
  returnDate: string;
  adults: 1 | 2;
  travelClass?: number;
  stops?: number;
  maxDurationMinutes?: number;
  forceRefresh?: boolean;
  fetchImpl?: typeof fetch;
  storage?: Storage;
  nowMs?: number;
}): Promise<FlightsApiResponse> {
  const dep = normalizeIataListClient(params.departureId);
  const arr = normalizeIataListClient(params.arrivalId);
  const adults: 1 | 2 = params.adults === 1 ? 1 : 2;
  const travelClass = params.travelClass ?? 1;
  const serpStops = normalizeSerpApiStops(params.stops);
  const maxDurationMinutes = normalizeMaxDurationMinutes(params.maxDurationMinutes);
  const nowMs = params.nowMs ?? Date.now();
  const cacheKey = `flights:${dep}:${arr}:${params.outboundDate}:${params.returnDate}:${adults}:c${travelClass}:s${serpStops}:d${maxDurationMinutes}`;

  if (!params.forceRefresh) {
    const cached = getCachedLiveFlights({
      departureId: dep,
      arrivalId: arr,
      outboundDate: params.outboundDate,
      returnDate: params.returnDate,
      adults,
      travelClass,
      stops: serpStops,
      maxDurationMinutes,
      storage: params.storage,
      nowMs,
    });
    if (cached) return cached;
  }

  const fetchImpl = params.fetchImpl ?? fetch;
  const q = new URLSearchParams({
    departure_id: dep,
    arrival_id: arr,
    outbound_date: params.outboundDate,
    return_date: params.returnDate,
    adults: String(adults),
    travel_class: String(travelClass),
    stops: String(serpStops),
    max_duration: String(maxDurationMinutes),
    currency: 'USD',
  });
  if (params.forceRefresh) q.set('refresh', '1');

  try {
    const resp = await fetchImpl(`/api/flights?${q.toString()}`, {
      headers: { Accept: 'application/json' },
    });
    if (resp.ok || resp.status === 429) {
      const json = (await resp.json()) as FlightsApiResponse;
      if (resp.status === 429 || json.code === 'WEEKLY_QUOTA_REACHED') {
        return {
          ...json,
          configured: true,
          status: 'quota_reached',
          code: 'WEEKLY_QUOTA_REACHED',
          fetchedAt: json.fetchedAt || new Date(nowMs).toISOString(),
          departureId: json.departureId || dep,
          arrivalId: json.arrivalId || arr,
          outboundDate: json.outboundDate || params.outboundDate,
          returnDate: json.returnDate || params.returnDate,
          adults,
          travelClass,
          stops: serpStops,
          maxDurationMinutes,
          budgetItineraries: [],
          standardItineraries: [],
          allItineraries: [],
        };
      }
      if (json.status === 'ok') {
        writeClientCache(cacheKey, json, params.storage, nowMs);
      }
      return json;
    }
  } catch {
    // Graceful fallback when /api/flights is unreachable
  }

  return {
    configured: false,
    status: 'unconfigured',
    message: 'Live flight proxy unavailable; enter live fare manually or open Google Flights.',
    fetchedAt: new Date(nowMs).toISOString(),
    departureId: dep,
    arrivalId: arr,
    outboundDate: params.outboundDate,
    returnDate: params.returnDate,
    adults,
    travelClass,
    stops: serpStops,
    maxDurationMinutes,
    budgetSlotNotice: null,
    priceInsights: null,
    budgetItineraries: [],
    standardItineraries: [],
    allItineraries: [],
  };
}

export function buildNearbyHiltonsClientKey(lat: number, lng: number): string {
  return `${lat.toFixed(2)}:${lng.toFixed(2)}`;
}

export function pruneNearbyHiltonsCache(
  storage?: Storage,
  nowMs = Date.now(),
  maxEntries = MAX_NEARBY_HILTONS_ENTRIES,
): void {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    if (!store) return;
    const validEntries: Array<{ key: string; savedAt: number }> = [];
    const keysToDelete: string[] = [];

    for (let i = 0; i < store.length; i += 1) {
      const k = store.key(i);
      if (!k || !k.startsWith(NEARBY_HILTONS_CACHE_PREFIX)) continue;
      const raw = store.getItem(k);
      if (!raw) {
        keysToDelete.push(k);
        continue;
      }
      try {
        const parsed = JSON.parse(raw) as Partial<ClientCacheEntry<unknown>>;
        if (typeof parsed.savedAt !== 'number' || nowMs - parsed.savedAt >= NEARBY_HILTONS_TTL_MS) {
          keysToDelete.push(k);
        } else {
          validEntries.push({ key: k, savedAt: parsed.savedAt });
        }
      } catch {
        keysToDelete.push(k);
      }
    }

    for (const k of keysToDelete) {
      store.removeItem(k);
    }

    if (validEntries.length > maxEntries) {
      validEntries.sort((a, b) => a.savedAt - b.savedAt);
      const excess = validEntries.length - maxEntries;
      for (let i = 0; i < excess; i += 1) {
        store.removeItem(validEntries[i].key);
      }
    }
  } catch {
    // ignore storage errors
  }
}

export function getCachedNearbyHiltons(params: {
  lat: number;
  lng: number;
  storage?: Storage;
  nowMs?: number;
}): NearbyHiltonsApiResponse | null {
  if (!Number.isFinite(params.lat) || !Number.isFinite(params.lng)) return null;
  try {
    const nowMs = params.nowMs ?? Date.now();
    const store = params.storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    const fullKey = `${NEARBY_HILTONS_CACHE_PREFIX}${buildNearbyHiltonsClientKey(params.lat, params.lng)}`;
    const raw = store?.getItem(fullKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ClientCacheEntry<NearbyHiltonsApiResponse>>;
    if (typeof parsed.savedAt !== 'number' || nowMs - parsed.savedAt >= NEARBY_HILTONS_TTL_MS) {
      store?.removeItem(fullKey);
      return null;
    }
    return parsed.data ? { ...parsed.data, cached: true } : null;
  } catch {
    return null;
  }
}

function writeNearbyHiltonsCache(
  lat: number,
  lng: number,
  data: NearbyHiltonsApiResponse,
  storage?: Storage,
  nowMs = Date.now(),
): void {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    if (!store) return;
    const fullKey = `${NEARBY_HILTONS_CACHE_PREFIX}${buildNearbyHiltonsClientKey(lat, lng)}`;
    store.setItem(fullKey, JSON.stringify({ savedAt: nowMs, data }));
    pruneNearbyHiltonsCache(store, nowMs, MAX_NEARBY_HILTONS_ENTRIES);
  } catch {
    // ignore storage quota errors
  }
}

export async function fetchNearbyHiltons(params: {
  lat: number;
  lng: number;
  city?: string;
  forceRefresh?: boolean;
  fetchImpl?: typeof fetch;
  storage?: Storage;
  nowMs?: number;
}): Promise<NearbyHiltonsApiResponse> {
  const nowMs = params.nowMs ?? Date.now();
  const city = (params.city ?? '').trim();

  if (!Number.isFinite(params.lat) || !Number.isFinite(params.lng)) {
    return {
      status: 'error',
      source: 'curated',
      configured: false,
      fetchedAt: new Date(nowMs).toISOString(),
      city,
      lat: 0,
      lng: 0,
      radiusMeters: 28000,
      message: 'Valid destination coordinates are required to find nearby Hiltons.',
      properties: [],
    };
  }

  if (!params.forceRefresh) {
    const cached = getCachedNearbyHiltons({
      lat: params.lat,
      lng: params.lng,
      storage: params.storage,
      nowMs,
    });
    if (cached) return cached;
  }

  const fetchImpl = params.fetchImpl ?? fetch;
  const q = new URLSearchParams({
    lat: String(params.lat),
    lng: String(params.lng),
  });
  if (city) q.set('city', city);
  if (params.forceRefresh) q.set('refresh', '1');

  try {
    const resp = await fetchImpl(`/api/hilton-nearby?${q.toString()}`, {
      headers: { Accept: 'application/json' },
    });
    if (resp.ok) {
      const json = (await resp.json()) as NearbyHiltonsApiResponse;
      if (json && json.status === 'ok') {
        if (json.properties.length > 0) {
          writeNearbyHiltonsCache(params.lat, params.lng, json, params.storage, nowMs);
        }
        return json;
      }
    }
  } catch {
    // Graceful offline fallback
  }

  return {
    status: 'ok',
    source: 'curated',
    configured: false,
    cached: false,
    fetchedAt: new Date(nowMs).toISOString(),
    city,
    lat: params.lat,
    lng: params.lng,
    radiusMeters: 28000,
    message: 'Nearby Hilton lookup unavailable; use Tier Quick-Estimate below or Check Live Rate.',
    properties: [],
  };
}

export async function fetchLiveHotels(params: {
  destination: string;
  propertyName?: string;
  checkInDate: string;
  checkOutDate: string;
  adults: 1 | 2;
  forceRefresh?: boolean;
  fetchImpl?: typeof fetch;
  storage?: Storage;
  nowMs?: number;
}): Promise<HotelsApiResponse> {
  const dest = params.destination.trim();
  const propName = (params.propertyName ?? '').trim();
  const adults: 1 | 2 = params.adults === 1 ? 1 : 2;
  const nowMs = params.nowMs ?? Date.now();
  const cacheKey = propName
    ? `hotels:${dest.toLowerCase()}:${propName.toLowerCase()}:${params.checkInDate}:${params.checkOutDate}:${adults}`
    : `hotels:${dest.toLowerCase()}:${params.checkInDate}:${params.checkOutDate}:${adults}`;

  if (!params.forceRefresh) {
    const cached = readClientCache<HotelsApiResponse>(cacheKey, params.storage, nowMs);
    if (cached) return { ...cached, cached: true };
  }

  const fetchImpl = params.fetchImpl ?? fetch;
  const q = new URLSearchParams({
    destination: dest,
    check_in_date: params.checkInDate,
    check_out_date: params.checkOutDate,
    adults: String(adults),
  });
  if (propName) q.set('property_name', propName);
  if (params.forceRefresh) q.set('refresh', '1');

  try {
    const resp = await fetchImpl(`/api/hotels?${q.toString()}`, {
      headers: { Accept: 'application/json' },
    });
    if (resp.ok || resp.status === 429) {
      const json = (await resp.json()) as HotelsApiResponse;
      if (resp.status === 429 || json.code === 'WEEKLY_QUOTA_REACHED') {
        return {
          ...json,
          configured: true,
          status: 'quota_reached',
          code: 'WEEKLY_QUOTA_REACHED',
          fetchedAt: json.fetchedAt || new Date(nowMs).toISOString(),
          destination: json.destination || dest,
          checkInDate: json.checkInDate || params.checkInDate,
          checkOutDate: json.checkOutDate || params.checkOutDate,
          adults,
          properties: [],
        };
      }
      if (json.status === 'ok') {
        writeClientCache(cacheKey, json, params.storage, nowMs);
      }
      return json;
    }
  } catch {
    // Graceful fallback when /api/hotels is unreachable
  }

  return {
    configured: false,
    status: 'unconfigured',
    message: 'Live hotel proxy unavailable; enter hotel rate manually or check Hilton.com.',
    fetchedAt: new Date(nowMs).toISOString(),
    destination: dest,
    checkInDate: params.checkInDate,
    checkOutDate: params.checkOutDate,
    adults,
    properties: [],
  };
}

export async function fetchLiveQuotaStatus(params?: {
  forceRefresh?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<SerpQuotaStatusResponse | null> {
  const fetchImpl = params?.fetchImpl ?? fetch;
  const q = params?.forceRefresh ? '?refresh=1' : '';
  try {
    const resp = await fetchImpl(`/api/quota${q}`, {
      headers: { Accept: 'application/json' },
    });
    if (resp.ok) {
      return (await resp.json()) as SerpQuotaStatusResponse;
    }
  } catch {
    // Non-critical status readout
  }
  return null;
}

/**
 * Refreshes live route, gas, and flight data ONLY — intentionally skips /api/hotels
 * so Refresh Live Data spends SerpApi credits strictly on flights.
 */
export async function refreshLiveTripData(params: {
  origin: string;
  destination: string;
  originState: string | null;
  destState: string | null;
  fuelGrade: FuelGrade;
  originAirportIata?: string;
  destAirportIata?: string;
  startDate: string;
  endDate: string;
  travelers: 1 | 2;
  maxStops?: number;
  forceRefresh?: boolean;
  fetchImpl?: typeof fetch;
  storage?: Storage;
  nowMs?: number;
}): Promise<{
  routeRes: RouteApiResponse | null;
  gasRes: GasApiResponse;
  flightsRes: FlightsApiResponse | null;
}> {
  const activeMaxStops = normalizeMaxStops(params.maxStops);
  const refreshStops = activeMaxStops === 2 ? 3 : 2;
  const force = params.forceRefresh ?? true;

  const [routeRes, gasRes, flightsRes] = await Promise.all([
    fetchLiveRoute({
      origin: params.origin,
      destination: params.destination,
      forceRefresh: force,
      fetchImpl: params.fetchImpl,
      storage: params.storage,
      nowMs: params.nowMs,
    }),
    fetchLiveGas({
      originState: params.originState,
      destState: params.destState,
      fuelGrade: params.fuelGrade,
      forceRefresh: force,
      fetchImpl: params.fetchImpl,
      storage: params.storage,
      nowMs: params.nowMs,
    }),
    params.originAirportIata && params.destAirportIata
      ? fetchLiveFlights({
          departureId: params.originAirportIata,
          arrivalId: params.destAirportIata,
          outboundDate: params.startDate,
          returnDate: params.endDate,
          adults: params.travelers,
          stops: refreshStops,
          maxDurationMinutes: DEFAULT_MAX_DURATION_MINUTES,
          forceRefresh: force,
          fetchImpl: params.fetchImpl,
          storage: params.storage,
          nowMs: params.nowMs,
        })
      : Promise.resolve(null),
  ]);

  return { routeRes, gasRes, flightsRes };
}
