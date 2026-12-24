import { formatIsoDateUtc } from '../constants/presets';
import type {
  FlexibleDateWindowResult,
  FlexibleFlightScanResult,
  FlightsApiResponse,
  LiveFlightItinerary,
  MaxStopsOption,
  SerpQuotaExceededPayload,
  SerpQuotaStatusResponse,
} from '../types/optimizer';
import {
  DEFAULT_MAX_DURATION_MINUTES,
  filterItinerariesByStopCap,
  formatNoMatchingFlightsLabel,
  maxStopsToSerpApiStops,
  normalizeMaxDurationMinutes,
  normalizeMaxStops,
} from '../utils/flightStopFilter';
import { resolveEffectiveTripDates } from './deepLinks';
import { CLIENT_CACHE_TTL_MS, fetchLiveFlights, getCachedLiveFlights } from './liveDataClient';

/**
 * Capped ±1 week flexible scan offsets: 4 shifted windows (-7d, -3d, +3d, +7d)
 * plus the active trip baseline (0d). Baseline is reused from live/cached trip
 * quotes when available (0 extra credits), keeping a standard scan to at most
 * 4 SerpApi credits (hard cap 5 even on a cold baseline).
 */
export const FLEXIBLE_SCAN_OFFSETS = [-7, -3, 0, 3, 7] as const;
export const MAX_FLEXIBLE_SCAN_CREDITS = 5;
export const FLEXIBLE_CACHE_PREFIX = 'hilton_optimizer_flex_flights_v1:';
export const FLEXIBLE_CACHE_TTL_MS = CLIENT_CACHE_TTL_MS;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface FlexibleWindowCandidate {
  offsetDays: number;
  label: string;
  outboundDate: string;
  returnDate: string;
  tripLengthDays: number;
  skippedPast: boolean;
}

export interface FlexibleScanPlan {
  cacheKey: string;
  originIata: string;
  destIata: string;
  baseStartDate: string;
  baseEndDate: string;
  tripLengthDays: number;
  travelers: 1 | 2;
  maxStops: MaxStopsOption;
  maxDurationMinutes: number;
  candidates: FlexibleWindowCandidate[];
  activeCandidates: FlexibleWindowCandidate[];
  skippedPastCount: number;
  cachedScan: FlexibleFlightScanResult | null;
  uncachedWindowCount: number;
  estimatedCredits: number;
  forcedRescanCredits: number;
  remainingThisWeek: number | null;
  quotaExhausted: boolean;
  cappedByQuota: boolean;
  effectiveLiveBudget: number;
}

interface StoredFlexibleScanEntry {
  savedAt: number;
  data: FlexibleFlightScanResult;
}

function isIsoDate(val: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(val.trim());
}

function parseIsoDateUtcMs(isoDate: string): number | null {
  if (!isIsoDate(isoDate)) return null;
  const [y, m, d] = isoDate.trim().split('-').map(Number);
  const ms = Date.UTC(y, m - 1, d);
  const dt = new Date(ms);
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }
  return ms;
}

export function shiftIsoDateUtc(isoDate: string, deltaDays: number): string {
  const baseMs = parseIsoDateUtcMs(isoDate);
  if (baseMs === null) return isoDate;
  const shifted = new Date(baseMs + Math.round(deltaDays) * DAY_MS);
  return formatIsoDateUtc(shifted);
}

export function computeTripLengthDays(
  startDate: string,
  endDate: string,
  fallbackNights: number,
): number {
  const startMs = parseIsoDateUtcMs(startDate);
  const endMs = parseIsoDateUtcMs(endDate);
  if (startMs !== null && endMs !== null && endMs > startMs) {
    return Math.max(1, Math.round((endMs - startMs) / DAY_MS));
  }
  return Math.max(1, Math.round(Number.isFinite(fallbackNights) ? fallbackNights : 1));
}

export function formatOffsetLabel(offsetDays: number): string {
  if (offsetDays === 0) return 'Current dates';
  const sign = offsetDays > 0 ? '+' : '';
  const unit = Math.abs(offsetDays) === 1 ? 'day' : 'days';
  return `${sign}${offsetDays} ${unit}`;
}

export function buildFlexibleDateWindows(params: {
  baseStartDate: string;
  baseEndDate: string;
  fallbackNights: number;
  todayIso?: string;
  offsets?: readonly number[];
}): {
  baseStartDate: string;
  baseEndDate: string;
  tripLengthDays: number;
  candidates: FlexibleWindowCandidate[];
} {
  const { arrivalDate, departureDate } = resolveEffectiveTripDates(
    params.baseStartDate,
    params.baseEndDate,
    params.fallbackNights,
  );
  const tripLengthDays = computeTripLengthDays(arrivalDate, departureDate, params.fallbackNights);
  const todayIso = params.todayIso ?? formatIsoDateUtc(new Date());
  const rawOffsets = params.offsets ?? FLEXIBLE_SCAN_OFFSETS;
  const uniqueOffsets = Array.from(new Set(rawOffsets.map((o) => Math.round(o)))).slice(
    0,
    MAX_FLEXIBLE_SCAN_CREDITS,
  );

  const candidates: FlexibleWindowCandidate[] = uniqueOffsets.map((offsetDays) => {
    const outboundDate =
      offsetDays === 0 ? arrivalDate : shiftIsoDateUtc(arrivalDate, offsetDays);
    const returnDate = shiftIsoDateUtc(outboundDate, tripLengthDays);
    const skippedPast = offsetDays !== 0 && outboundDate < todayIso;
    return {
      offsetDays,
      label: formatOffsetLabel(offsetDays),
      outboundDate,
      returnDate,
      tripLengthDays,
      skippedPast,
    };
  });

  return {
    baseStartDate: arrivalDate,
    baseEndDate: departureDate,
    tripLengthDays,
    candidates,
  };
}

export function buildFlexibleScanCacheKey(params: {
  originIata: string;
  destIata: string;
  baseStartDate: string;
  baseEndDate: string;
  tripLengthDays: number;
  travelers: 1 | 2;
  maxStops: MaxStopsOption;
  maxDurationMinutes?: number;
}): string {
  const dep = params.originIata.trim().toUpperCase();
  const arr = params.destIata.trim().toUpperCase();
  const adults: 1 | 2 = params.travelers === 1 ? 1 : 2;
  const safeStops = normalizeMaxStops(params.maxStops);
  const safeMaxDur = normalizeMaxDurationMinutes(params.maxDurationMinutes);
  return `${dep}->${arr}:${params.baseStartDate}:${params.baseEndDate}:${params.tripLengthDays}d:${adults}a:s${safeStops}:d${safeMaxDur}`;
}

export function sanitizePriceInsights(
  insights: FlightsApiResponse['priceInsights'] | null | undefined,
): FlightsApiResponse['priceInsights'] {
  if (!insights) return null;
  const lowestPriceTotalUsd =
    typeof insights.lowestPriceTotalUsd === 'number' &&
    Number.isFinite(insights.lowestPriceTotalUsd) &&
    insights.lowestPriceTotalUsd > 0
      ? Math.round(insights.lowestPriceTotalUsd)
      : undefined;
  const priceLevel =
    insights.priceLevel === 'low' ||
    insights.priceLevel === 'typical' ||
    insights.priceLevel === 'high'
      ? insights.priceLevel
      : null;
  const typicalPriceRangeTotalUsd: [number, number] | null =
    Array.isArray(insights.typicalPriceRangeTotalUsd) &&
    insights.typicalPriceRangeTotalUsd.length >= 2 &&
    Number.isFinite(insights.typicalPriceRangeTotalUsd[0]) &&
    Number.isFinite(insights.typicalPriceRangeTotalUsd[1]) &&
    insights.typicalPriceRangeTotalUsd[0] > 0 &&
    insights.typicalPriceRangeTotalUsd[1] > 0
      ? [
          Math.round(insights.typicalPriceRangeTotalUsd[0]),
          Math.round(insights.typicalPriceRangeTotalUsd[1]),
        ]
      : null;

  if (
    lowestPriceTotalUsd === undefined &&
    priceLevel === null &&
    typicalPriceRangeTotalUsd === null
  ) {
    return null;
  }

  return {
    lowestPriceTotalUsd,
    priceLevel,
    typicalPriceRangeTotalUsd,
  };
}

export function pickBestEligibleItinerary(
  resp: FlightsApiResponse,
  maxStops: MaxStopsOption,
  maxDurationMinutes: number = DEFAULT_MAX_DURATION_MINUTES,
): LiveFlightItinerary | null {
  const safeStops = normalizeMaxStops(maxStops);
  const safeMaxDur = normalizeMaxDurationMinutes(maxDurationMinutes);
  const rawPool: LiveFlightItinerary[] =
    resp.allItineraries && resp.allItineraries.length > 0
      ? resp.allItineraries
      : [...(resp.budgetItineraries ?? []), ...(resp.standardItineraries ?? [])];

  const eligible = filterItinerariesByStopCap(rawPool, safeStops, safeMaxDur);
  if (eligible.length === 0) return null;

  eligible.sort((a, b) => {
    if (a.totalPartyFareUsd !== b.totalPartyFareUsd) {
      return a.totalPartyFareUsd - b.totalPartyFareUsd;
    }
    if (a.oneWayDurationMinutes !== b.oneWayDurationMinutes) {
      return a.oneWayDurationMinutes - b.oneWayDurationMinutes;
    }
    return a.stops - b.stops;
  });

  return eligible[0] ?? null;
}

function sanitizeWindowResult(
  win: FlexibleDateWindowResult,
  maxStops: MaxStopsOption,
  maxDurationMinutes: number,
  markCached: boolean,
): FlexibleDateWindowResult {
  const safeStops = normalizeMaxStops(maxStops);
  const safeMaxDur = normalizeMaxDurationMinutes(maxDurationMinutes);
  const priceInsights = sanitizePriceInsights(win.priceInsights);

  if (win.bestItinerary) {
    const allowed = filterItinerariesByStopCap([win.bestItinerary], safeStops, safeMaxDur);
    if (allowed.length === 0) {
      return {
        ...win,
        status: 'empty',
        source: markCached ? 'cached' : win.source,
        bestItinerary: null,
        estimatedTotalFareUsd: null,
        estimatedFarePerPersonUsd: null,
        stopsLabel: null,
        oneWayDurationMinutes: null,
        airlineName: null,
        priceInsights,
        message: formatNoMatchingFlightsLabel(safeStops),
      };
    }
  }

  return {
    ...win,
    source: markCached && win.source === 'live' ? 'cached' : win.source,
    priceInsights,
  };
}

function resolveStorage(storage?: Storage): Storage | undefined {
  return storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
}

export function readFlexibleScanCache(params: {
  cacheKey: string;
  maxStops: MaxStopsOption;
  maxDurationMinutes?: number;
  storage?: Storage;
  nowMs?: number;
}): FlexibleFlightScanResult | null {
  try {
    const store = resolveStorage(params.storage);
    const fullKey = `${FLEXIBLE_CACHE_PREFIX}${params.cacheKey}`;
    const raw = store?.getItem(fullKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredFlexibleScanEntry>;
    const nowMs = params.nowMs ?? Date.now();
    if (
      typeof parsed.savedAt !== 'number' ||
      nowMs - parsed.savedAt >= FLEXIBLE_CACHE_TTL_MS ||
      !parsed.data ||
      !Array.isArray(parsed.data.windows)
    ) {
      store?.removeItem(fullKey);
      return null;
    }

    const safeStops = normalizeMaxStops(params.maxStops);
    const safeMaxDur = normalizeMaxDurationMinutes(params.maxDurationMinutes);

    return {
      ...parsed.data,
      maxStops: safeStops,
      maxDurationMinutes: safeMaxDur,
      fromCache: true,
      creditsUsed: 0,
      windows: parsed.data.windows.map((w) =>
        sanitizeWindowResult(w, safeStops, safeMaxDur, true),
      ),
    };
  } catch {
    return null;
  }
}

export function writeFlexibleScanCache(
  result: FlexibleFlightScanResult,
  storage?: Storage,
  nowMs = Date.now(),
): void {
  try {
    const store = resolveStorage(storage);
    store?.setItem(
      `${FLEXIBLE_CACHE_PREFIX}${result.cacheKey}`,
      JSON.stringify({ savedAt: nowMs, data: result }),
    );
  } catch {
    // ignore storage quota errors
  }
}

export function clearFlexibleScanCache(storage?: Storage): void {
  try {
    const store = resolveStorage(storage);
    if (!store) return;
    const keysToDelete: string[] = [];
    for (let i = 0; i < store.length; i += 1) {
      const k = store.key(i);
      if (k && k.startsWith(FLEXIBLE_CACHE_PREFIX)) {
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

function matchesBaselineResponse(params: {
  baselineResponse?: FlightsApiResponse | null;
  originIata: string;
  destIata: string;
  outboundDate: string;
  returnDate: string;
  travelers: 1 | 2;
  maxStops: MaxStopsOption;
  maxDurationMinutes: number;
}): FlightsApiResponse | null {
  const resp = params.baselineResponse;
  if (!resp || resp.status !== 'ok') return null;
  if (
    resp.departureId.trim().toUpperCase() !== params.originIata.trim().toUpperCase() ||
    resp.arrivalId.trim().toUpperCase() !== params.destIata.trim().toUpperCase() ||
    resp.outboundDate !== params.outboundDate ||
    resp.returnDate !== params.returnDate ||
    resp.adults !== params.travelers
  ) {
    return null;
  }
  const requiredStops = maxStopsToSerpApiStops(params.maxStops);
  const respStops = resp.stops ?? 2;
  if (params.maxStops === 2 && respStops < 3) return null;
  if (params.maxStops === 1 && respStops < 2) return null;
  if (
    params.maxStops === 0 &&
    respStops !== 1 &&
    pickBestEligibleItinerary(resp, 0, params.maxDurationMinutes) === null
  ) {
    return null;
  }
  if (requiredStops === 1 && respStops === 1) return resp;
  return resp;
}

function windowResultFromFlightsResponse(params: {
  candidate: FlexibleWindowCandidate;
  resp: FlightsApiResponse;
  maxStops: MaxStopsOption;
  maxDurationMinutes: number;
  source: 'live' | 'cached' | 'baseline';
}): FlexibleDateWindowResult {
  const { candidate, resp, maxStops, maxDurationMinutes, source } = params;
  const priceInsights = sanitizePriceInsights(resp.priceInsights);

  if (resp.status === 'quota_reached' || resp.code === 'WEEKLY_QUOTA_REACHED') {
    return {
      offsetDays: candidate.offsetDays,
      label: candidate.label,
      outboundDate: candidate.outboundDate,
      returnDate: candidate.returnDate,
      tripLengthDays: candidate.tripLengthDays,
      status: 'quota_reached',
      source,
      fetchedAt: resp.fetchedAt,
      bestItinerary: null,
      estimatedTotalFareUsd: null,
      estimatedFarePerPersonUsd: null,
      stopsLabel: null,
      oneWayDurationMinutes: null,
      airlineName: null,
      priceInsights: null,
      message: resp.message ?? 'Weekly SerpApi quota reached.',
    };
  }

  if (resp.status === 'unconfigured') {
    return {
      offsetDays: candidate.offsetDays,
      label: candidate.label,
      outboundDate: candidate.outboundDate,
      returnDate: candidate.returnDate,
      tripLengthDays: candidate.tripLengthDays,
      status: 'unconfigured',
      source,
      fetchedAt: resp.fetchedAt,
      bestItinerary: null,
      estimatedTotalFareUsd: null,
      estimatedFarePerPersonUsd: null,
      stopsLabel: null,
      oneWayDurationMinutes: null,
      airlineName: null,
      priceInsights: null,
      message: resp.message ?? 'Live flight search is not configured.',
    };
  }

  if (resp.status !== 'ok') {
    return {
      offsetDays: candidate.offsetDays,
      label: candidate.label,
      outboundDate: candidate.outboundDate,
      returnDate: candidate.returnDate,
      tripLengthDays: candidate.tripLengthDays,
      status: 'error',
      source,
      fetchedAt: resp.fetchedAt,
      bestItinerary: null,
      estimatedTotalFareUsd: null,
      estimatedFarePerPersonUsd: null,
      stopsLabel: null,
      oneWayDurationMinutes: null,
      airlineName: null,
      priceInsights,
      message: resp.message ?? 'Unable to load flights for these dates.',
    };
  }

  const best = pickBestEligibleItinerary(resp, maxStops, maxDurationMinutes);
  if (!best) {
    return {
      offsetDays: candidate.offsetDays,
      label: candidate.label,
      outboundDate: candidate.outboundDate,
      returnDate: candidate.returnDate,
      tripLengthDays: candidate.tripLengthDays,
      status: 'empty',
      source,
      fetchedAt: resp.fetchedAt,
      bestItinerary: null,
      estimatedTotalFareUsd: null,
      estimatedFarePerPersonUsd: null,
      stopsLabel: null,
      oneWayDurationMinutes: null,
      airlineName: null,
      priceInsights,
      message: formatNoMatchingFlightsLabel(maxStops),
    };
  }

  return {
    offsetDays: candidate.offsetDays,
    label: candidate.label,
    outboundDate: candidate.outboundDate,
    returnDate: candidate.returnDate,
    tripLengthDays: candidate.tripLengthDays,
    status: 'ok',
    source,
    fetchedAt: resp.fetchedAt,
    bestItinerary: best,
    estimatedTotalFareUsd: best.totalPartyFareUsd,
    estimatedFarePerPersonUsd: best.farePerPersonUsd,
    stopsLabel: best.stopsLabel,
    oneWayDurationMinutes: best.oneWayDurationMinutes,
    airlineName: best.airlineName,
    priceInsights,
    message: null,
  };
}

export function estimateFlexibleScanPlan(params: {
  originIata: string;
  destIata: string;
  baseStartDate: string;
  baseEndDate: string;
  fallbackNights: number;
  travelers: 1 | 2;
  maxStops?: MaxStopsOption;
  maxDurationMinutes?: number;
  baselineResponse?: FlightsApiResponse | null;
  quotaStatus?: SerpQuotaStatusResponse | null;
  storage?: Storage;
  nowMs?: number;
  todayIso?: string;
  offsets?: readonly number[];
}): FlexibleScanPlan {
  const originIata = params.originIata.trim().toUpperCase();
  const destIata = params.destIata.trim().toUpperCase();
  const travelers: 1 | 2 = params.travelers === 1 ? 1 : 2;
  const maxStops = normalizeMaxStops(params.maxStops);
  const maxDurationMinutes = normalizeMaxDurationMinutes(params.maxDurationMinutes);
  const serpStops = maxStopsToSerpApiStops(maxStops);
  const nowMs = params.nowMs ?? Date.now();

  const { baseStartDate, baseEndDate, tripLengthDays, candidates } = buildFlexibleDateWindows({
    baseStartDate: params.baseStartDate,
    baseEndDate: params.baseEndDate,
    fallbackNights: params.fallbackNights,
    todayIso: params.todayIso,
    offsets: params.offsets,
  });

  const activeCandidates = candidates.filter((c) => !c.skippedPast);
  const skippedPastCount = candidates.length - activeCandidates.length;

  const cacheKey = buildFlexibleScanCacheKey({
    originIata,
    destIata,
    baseStartDate,
    baseEndDate,
    tripLengthDays,
    travelers,
    maxStops,
    maxDurationMinutes,
  });

  const cachedScan =
    originIata && destIata
      ? readFlexibleScanCache({
          cacheKey,
          maxStops,
          maxDurationMinutes,
          storage: params.storage,
          nowMs,
        })
      : null;

  let uncachedWindowCount = 0;
  let forcedRescanCredits = 0;

  for (const candidate of activeCandidates) {
    const hasBaselineMatch =
      candidate.offsetDays === 0 &&
      matchesBaselineResponse({
        baselineResponse: params.baselineResponse,
        originIata,
        destIata,
        outboundDate: candidate.outboundDate,
        returnDate: candidate.returnDate,
        travelers,
        maxStops,
        maxDurationMinutes,
      }) !== null;

    if (!hasBaselineMatch) {
      forcedRescanCredits += 1;
    }

    if (cachedScan) {
      continue;
    }

    if (hasBaselineMatch) {
      continue;
    }

    const perDateCached = getCachedLiveFlights({
      departureId: originIata,
      arrivalId: destIata,
      outboundDate: candidate.outboundDate,
      returnDate: candidate.returnDate,
      adults: travelers,
      travelClass: 1,
      stops: serpStops,
      maxDurationMinutes,
      storage: params.storage,
      nowMs,
    });
    if (!perDateCached) {
      uncachedWindowCount += 1;
    }
  }

  const rawEstimated = cachedScan
    ? 0
    : Math.min(MAX_FLEXIBLE_SCAN_CREDITS, uncachedWindowCount);
  const clampedForced = Math.min(MAX_FLEXIBLE_SCAN_CREDITS, forcedRescanCredits);

  const remainingThisWeek =
    params.quotaStatus?.status === 'ok' ? Math.max(0, params.quotaStatus.remainingThisWeek) : null;
  const quotaExhausted = Boolean(
    params.quotaStatus?.status === 'ok' &&
      (params.quotaStatus.quotaReached || params.quotaStatus.remainingThisWeek <= 0),
  );

  const effectiveLiveBudget =
    remainingThisWeek !== null
      ? Math.min(MAX_FLEXIBLE_SCAN_CREDITS, remainingThisWeek)
      : MAX_FLEXIBLE_SCAN_CREDITS;
  const estimatedCredits =
    remainingThisWeek !== null ? Math.min(rawEstimated, remainingThisWeek) : rawEstimated;
  const cappedByQuota =
    remainingThisWeek !== null && rawEstimated > 0 && remainingThisWeek < rawEstimated;

  return {
    cacheKey,
    originIata,
    destIata,
    baseStartDate,
    baseEndDate,
    tripLengthDays,
    travelers,
    maxStops,
    maxDurationMinutes,
    candidates,
    activeCandidates,
    skippedPastCount,
    cachedScan,
    uncachedWindowCount: rawEstimated,
    estimatedCredits,
    forcedRescanCredits:
      remainingThisWeek !== null ? Math.min(clampedForced, remainingThisWeek) : clampedForced,
    remainingThisWeek,
    quotaExhausted,
    cappedByQuota,
    effectiveLiveBudget,
  };
}

function extractQuotaPayload(resp: FlightsApiResponse): SerpQuotaExceededPayload | null {
  if (resp.status !== 'quota_reached' && resp.code !== 'WEEKLY_QUOTA_REACHED') return null;
  return {
    code: 'WEEKLY_QUOTA_REACHED',
    week: resp.week ?? 1,
    used: resp.used ?? 0,
    weekCeiling: resp.weekCeiling ?? 55,
    monthlyUsed: resp.monthlyUsed ?? resp.used ?? 0,
    monthlyLimit: resp.monthlyLimit ?? 250,
    nextUnlockDate: resp.nextUnlockDate ?? '',
    message: resp.message,
  };
}

export async function runFlexibleFlightScan(params: {
  originIata: string;
  destIata: string;
  baseStartDate: string;
  baseEndDate: string;
  fallbackNights: number;
  travelers: 1 | 2;
  maxStops?: MaxStopsOption;
  maxDurationMinutes?: number;
  baselineResponse?: FlightsApiResponse | null;
  quotaStatus?: SerpQuotaStatusResponse | null;
  forceRefresh?: boolean;
  isOffline?: boolean;
  fetchImpl?: typeof fetch;
  storage?: Storage;
  nowMs?: number;
  todayIso?: string;
  offsets?: readonly number[];
}): Promise<FlexibleFlightScanResult> {
  const nowMs = params.nowMs ?? Date.now();
  const checkedAt = new Date(nowMs).toISOString();
  const plan = estimateFlexibleScanPlan({
    originIata: params.originIata,
    destIata: params.destIata,
    baseStartDate: params.baseStartDate,
    baseEndDate: params.baseEndDate,
    fallbackNights: params.fallbackNights,
    travelers: params.travelers,
    maxStops: params.maxStops,
    maxDurationMinutes: params.maxDurationMinutes,
    baselineResponse: params.baselineResponse,
    quotaStatus: params.quotaStatus,
    storage: params.storage,
    nowMs,
    todayIso: params.todayIso,
    offsets: params.offsets,
  });

  if (!plan.originIata || !plan.destIata) {
    return {
      cacheKey: plan.cacheKey,
      originIata: plan.originIata,
      destIata: plan.destIata,
      baseStartDate: plan.baseStartDate,
      baseEndDate: plan.baseEndDate,
      tripLengthDays: plan.tripLengthDays,
      travelers: plan.travelers,
      maxStops: plan.maxStops,
      maxDurationMinutes: plan.maxDurationMinutes,
      checkedAt,
      fromCache: false,
      creditsUsed: 0,
      windows: [],
      quotaNotice: null,
      statusMessage: 'Select both an origin and destination airport before scanning flexible dates.',
    };
  }

  if (!params.forceRefresh && plan.cachedScan) {
    return plan.cachedScan;
  }

  const offlineDetected =
    params.isOffline ??
    (!params.fetchImpl && typeof navigator !== 'undefined' && navigator.onLine === false);

  const serpStops = maxStopsToSerpApiStops(plan.maxStops);
  const windows: FlexibleDateWindowResult[] = [];
  let creditsUsed = 0;
  let liveRequestsAttempted = 0;
  let quotaNotice: SerpQuotaExceededPayload | null = null;
  let statusMessage: string | null = null;
  let stopLiveCallsReason: 'quota' | 'unconfigured' | 'offline' | null = null;

  if (plan.quotaExhausted && (params.forceRefresh || plan.uncachedWindowCount > 0)) {
    const q = params.quotaStatus!;
    quotaNotice = {
      code: 'WEEKLY_QUOTA_REACHED',
      week: q.week,
      used: q.used,
      weekCeiling: q.weekCeiling,
      monthlyUsed: q.monthlyUsed,
      monthlyLimit: q.monthlyLimit,
      nextUnlockDate: q.nextUnlockDate,
      message: `Weekly SerpApi quota reached (${q.used}/${q.weekCeiling}). Next allotment unlocks ${q.nextUnlockDate}.`,
    };
    stopLiveCallsReason = 'quota';
    statusMessage = quotaNotice.message ?? null;
  } else if (offlineDetected) {
    stopLiveCallsReason = 'offline';
    statusMessage =
      'You appear to be offline. Reconnect to scan live flexible dates, or use cached quotes.';
  }

  for (const candidate of plan.activeCandidates) {
    // 1. Reuse active trip baseline when it matches (0 SerpApi credits)
    if (candidate.offsetDays === 0) {
      const matchedBaseline = matchesBaselineResponse({
        baselineResponse: params.baselineResponse,
        originIata: plan.originIata,
        destIata: plan.destIata,
        outboundDate: candidate.outboundDate,
        returnDate: candidate.returnDate,
        travelers: plan.travelers,
        maxStops: plan.maxStops,
        maxDurationMinutes: plan.maxDurationMinutes,
      });
      if (matchedBaseline) {
        windows.push(
          windowResultFromFlightsResponse({
            candidate,
            resp: matchedBaseline,
            maxStops: plan.maxStops,
            maxDurationMinutes: plan.maxDurationMinutes,
            source: 'baseline',
          }),
        );
        continue;
      }
    }

    // 2. Check per-date localStorage flight cache (0 credits) when not forcing a live rescan
    if (!params.forceRefresh) {
      const perDateCached = getCachedLiveFlights({
        departureId: plan.originIata,
        arrivalId: plan.destIata,
        outboundDate: candidate.outboundDate,
        returnDate: candidate.returnDate,
        adults: plan.travelers,
        travelClass: 1,
        stops: serpStops,
        maxDurationMinutes: plan.maxDurationMinutes,
        storage: params.storage,
        nowMs,
      });
      if (perDateCached) {
        windows.push(
          windowResultFromFlightsResponse({
            candidate,
            resp: perDateCached,
            maxStops: plan.maxStops,
            maxDurationMinutes: plan.maxDurationMinutes,
            source: 'cached',
          }),
        );
        continue;
      }
    }

    // 3. Enforce hard credit cap and stop-early guards before any network call
    if (
      stopLiveCallsReason !== null ||
      liveRequestsAttempted >= plan.effectiveLiveBudget ||
      liveRequestsAttempted >= MAX_FLEXIBLE_SCAN_CREDITS
    ) {
      const hitQuota =
        stopLiveCallsReason === 'quota' ||
        (plan.remainingThisWeek !== null && liveRequestsAttempted >= plan.remainingThisWeek);
      if (hitQuota && !quotaNotice && params.quotaStatus?.status === 'ok') {
        const q = params.quotaStatus;
        quotaNotice = {
          code: 'WEEKLY_QUOTA_REACHED',
          week: q.week,
          used: Math.min(q.weekCeiling, q.used + creditsUsed),
          weekCeiling: q.weekCeiling,
          monthlyUsed: Math.min(q.monthlyLimit, q.monthlyUsed + creditsUsed),
          monthlyLimit: q.monthlyLimit,
          nextUnlockDate: q.nextUnlockDate,
          message: `Weekly SerpApi quota limit reached (${q.weekCeiling} weekly cap). Remaining windows were skipped.`,
        };
        statusMessage = quotaNotice.message ?? null;
      }
      windows.push({
        offsetDays: candidate.offsetDays,
        label: candidate.label,
        outboundDate: candidate.outboundDate,
        returnDate: candidate.returnDate,
        tripLengthDays: candidate.tripLengthDays,
        status:
          stopLiveCallsReason === 'unconfigured'
            ? 'unconfigured'
            : hitQuota
              ? 'quota_reached'
              : 'error',
        source: 'live',
        fetchedAt: checkedAt,
        bestItinerary: null,
        estimatedTotalFareUsd: null,
        estimatedFarePerPersonUsd: null,
        stopsLabel: null,
        oneWayDurationMinutes: null,
        airlineName: null,
        priceInsights: null,
        message:
          stopLiveCallsReason === 'offline'
            ? 'Offline — unable to check live fares.'
            : stopLiveCallsReason === 'unconfigured'
              ? 'Live flight search is not configured.'
              : hitQuota
                ? 'Skipped to stay within weekly SerpApi quota.'
                : 'Skipped due to scan credit cap.',
      });
      continue;
    }

    // 4. Execute single sequential guarded /api/flights call
    liveRequestsAttempted += 1;
    const resp = await fetchLiveFlights({
      departureId: plan.originIata,
      arrivalId: plan.destIata,
      outboundDate: candidate.outboundDate,
      returnDate: candidate.returnDate,
      adults: plan.travelers,
      travelClass: 1,
      stops: serpStops,
      maxDurationMinutes: plan.maxDurationMinutes,
      forceRefresh: params.forceRefresh,
      fetchImpl: params.fetchImpl,
      storage: params.storage,
      nowMs,
    });

    const quotaPayload = extractQuotaPayload(resp);
    if (quotaPayload) {
      quotaNotice = quotaPayload;
      stopLiveCallsReason = 'quota';
      statusMessage = quotaPayload.message ?? 'Weekly SerpApi quota reached.';
    } else if (resp.status === 'unconfigured') {
      stopLiveCallsReason = 'unconfigured';
      statusMessage =
        resp.message ?? 'Live flight proxy unavailable; use Google Flights links to check dates.';
    } else if (resp.status === 'ok' && !resp.cached) {
      creditsUsed += 1;
    }

    windows.push(
      windowResultFromFlightsResponse({
        candidate,
        resp,
        maxStops: plan.maxStops,
        maxDurationMinutes: plan.maxDurationMinutes,
        source: resp.cached ? 'cached' : 'live',
      }),
    );
  }

  const hasAnyShiftedSuccess = windows.some(
    (w) => w.offsetDays !== 0 && (w.status === 'ok' || w.status === 'empty'),
  );
  const hasAnyFailure = windows.some(
    (w) =>
      w.status === 'error' ||
      w.status === 'quota_reached' ||
      w.status === 'unconfigured',
  );
  const allFromCacheOrBaseline =
    creditsUsed === 0 &&
    windows.length > 0 &&
    windows.every((w) => w.source === 'cached' || w.source === 'baseline');

  const result: FlexibleFlightScanResult = {
    cacheKey: plan.cacheKey,
    originIata: plan.originIata,
    destIata: plan.destIata,
    baseStartDate: plan.baseStartDate,
    baseEndDate: plan.baseEndDate,
    tripLengthDays: plan.tripLengthDays,
    travelers: plan.travelers,
    maxStops: plan.maxStops,
    maxDurationMinutes: plan.maxDurationMinutes,
    checkedAt,
    fromCache: allFromCacheOrBaseline,
    creditsUsed,
    windows,
    quotaNotice,
    statusMessage,
  };

  if (hasAnyShiftedSuccess && !hasAnyFailure && !quotaNotice) {
    writeFlexibleScanCache(result, params.storage, nowMs);
  }

  return result;
}
