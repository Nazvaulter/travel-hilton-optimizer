import { ULCC_CARRIER_IDS } from '../data/airlineFees.ts';
import type {
  FlyBudgetInputs,
  FlyStandardInputs,
  LiveFlightItinerary,
  MaxStopsOption,
  SerpApiStopsParam,
} from '../types/optimizer.ts';

export const DEFAULT_MAX_STOPS: MaxStopsOption = 0;
export const DEFAULT_SERPAPI_STOPS: SerpApiStopsParam = 2;
export const DEFAULT_MAX_DURATION_MINUTES = 900; // 15 hours per leg

/**
 * SerpApi Google Flights `stops` parameter is off by one (NEVER send 0):
 * 1 = Nonstop only (0 stops)
 * 2 = 1 stop or fewer (<=1 stop, default)
 * 3 = 2 stops or fewer (<=2 stops)
 */
export function maxStopsToSerpApiStops(maxStops: MaxStopsOption): SerpApiStopsParam {
  if (maxStops === 0) return 1;
  if (maxStops === 2) return 3;
  return 2;
}

export function serpApiStopsToMaxStops(serpStops: SerpApiStopsParam): MaxStopsOption {
  if (serpStops === 1) return 0;
  if (serpStops === 3) return 2;
  return 1;
}

export function normalizeMaxStops(raw: unknown): MaxStopsOption {
  const num = Number(raw);
  if (num === 0) return 0;
  if (num === 1) return 1;
  if (num === 2) return 2;
  return DEFAULT_MAX_STOPS;
}

export function normalizeSerpApiStops(raw: unknown): SerpApiStopsParam {
  const num = Number(raw);
  if (num === 1) return 1;
  if (num === 2) return 2;
  if (num === 3) return 3;
  return DEFAULT_SERPAPI_STOPS;
}

export function normalizeMaxDurationMinutes(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) {
    return DEFAULT_MAX_DURATION_MINUTES;
  }
  return Math.max(60, Math.min(2880, Math.round(num)));
}

export function formatMaxStopsLabel(maxStops: MaxStopsOption): string {
  if (maxStops === 0) return 'Nonstop';
  if (maxStops === 2) return '2 stops max';
  return '1 stop max';
}

export function formatNoMatchingFlightsLabel(maxStops: MaxStopsOption): string {
  return `No flights match ${formatMaxStopsLabel(maxStops)}`;
}

export function parseStopsFromLabel(stopsLabel?: string | null): number | null {
  if (!stopsLabel || typeof stopsLabel !== 'string') return null;
  const trimmed = stopsLabel.trim();
  if (!trimmed) return null;
  if (/\b(nonstop|non-stop|direct)\b/i.test(trimmed)) return 0;
  const match = /(\d+)\s*stop/i.exec(trimmed);
  if (match) {
    const count = Number(match[1]);
    if (Number.isFinite(count) && count >= 0) return count;
  }
  return null;
}

export interface FlightSlotCapCheck {
  violated: boolean;
  reason: string | null;
  stops: number | null;
  oneWayFlightMinutes: number;
}

/**
 * Checks whether a persisted or active FlyBudget/FlyStandard slot violates the
 * active maxStops (0/1/2) or per-leg max_duration (default 900 min).
 * Applies to live SerpApi slots (and any slot carrying a persisted 3+ stop itinerary).
 */
export function evaluateFlightSlotCap(
  slot: FlyBudgetInputs | FlyStandardInputs,
  maxStops: MaxStopsOption,
  maxDurationMinutes: number = DEFAULT_MAX_DURATION_MINUTES,
): FlightSlotCapCheck {
  const safeMaxStops = normalizeMaxStops(maxStops);
  const hardCap = Math.min(2, safeMaxStops);
  const safeMaxDuration = normalizeMaxDurationMinutes(maxDurationMinutes);

  const stops =
    typeof slot.stopsCount === 'number' && Number.isFinite(slot.stopsCount) && slot.stopsCount >= 0
      ? Math.round(slot.stopsCount)
      : parseStopsFromLabel(slot.stopsLabel);

  const layoverOrConnRT =
    'layoverHoursRT' in slot ? slot.layoverHoursRT : slot.connectionHoursRT;
  const derivedOneWayFlightMins = Math.round(
    (Math.max(0, slot.flightHoursRT) + Math.max(0, layoverOrConnRT)) * 30,
  );
  const oneWayFlightMinutes =
    typeof slot.oneWayDurationMinutes === 'number' &&
    Number.isFinite(slot.oneWayDurationMinutes) &&
    slot.oneWayDurationMinutes > 0
      ? Math.round(slot.oneWayDurationMinutes)
      : derivedOneWayFlightMins;

  const isLiveSlot = slot.fareSource === 'live_serpapi';
  const hasHardThreePlusStops = stops !== null && stops >= 3;

  if (!isLiveSlot && !hasHardThreePlusStops) {
    return {
      violated: false,
      reason: null,
      stops,
      oneWayFlightMinutes,
    };
  }

  const allowedFallbackOneStop =
    safeMaxStops === 0 && slot.isOneStopFallback === true && stops === 1;
  const exceedsStops =
    stops !== null && !allowedFallbackOneStop && (stops > hardCap || stops >= 3);
  const exceedsDuration = oneWayFlightMinutes > safeMaxDuration;

  if (exceedsStops || exceedsDuration) {
    return {
      violated: true,
      reason: formatNoMatchingFlightsLabel(safeMaxStops),
      stops,
      oneWayFlightMinutes,
    };
  }

  return {
    violated: false,
    reason: null,
    stops,
    oneWayFlightMinutes,
  };
}

/**
 * Derives the Fly Budget duplicate/fallback notice at render time so that
 * whenever Fly Budget and Fly Standard display the same non-ULCC itinerary
 * (same carrier, duration, and stops, differing only by bags/seats), Fly Budget
 * always shows "Same flight · no ULCC [active cap]" even for hydrated state.
 */
export function resolveBudgetSlotNotice(
  flyBudget: FlyBudgetInputs,
  flyStandard: FlyStandardInputs,
  maxStops: MaxStopsOption,
): string | null {
  const safeMaxStops = normalizeMaxStops(maxStops);
  const effectiveCap: MaxStopsOption =
    safeMaxStops === 0 && flyBudget.isOneStopFallback === true ? 1 : safeMaxStops;
  const capLabel = formatMaxStopsLabel(effectiveCap);

  const budgetStops =
    typeof flyBudget.stopsCount === 'number'
      ? flyBudget.stopsCount
      : parseStopsFromLabel(flyBudget.stopsLabel);
  const standardStops =
    typeof flyStandard.stopsCount === 'number'
      ? flyStandard.stopsCount
      : parseStopsFromLabel(flyStandard.stopsLabel);

  const budgetFlightRT = Math.max(0, flyBudget.flightHoursRT) + Math.max(0, flyBudget.layoverHoursRT);
  const standardFlightRT =
    Math.max(0, flyStandard.flightHoursRT) + Math.max(0, flyStandard.connectionHoursRT);

  const bothLive =
    flyBudget.fareSource === 'live_serpapi' &&
    flyStandard.fareSource === 'live_serpapi' &&
    flyBudget.roundTripFarePerPerson > 0 &&
    flyStandard.roundTripFarePerPerson > 0;

  const sameItineraryId =
    Boolean(flyBudget.selectedItineraryId) &&
    flyBudget.selectedItineraryId === flyStandard.selectedItineraryId;

  const sameFlightAttributes =
    flyBudget.carrierId === flyStandard.carrierId &&
    budgetStops !== null &&
    standardStops !== null &&
    budgetStops === standardStops &&
    Math.abs(budgetFlightRT - standardFlightRT) < 0.05 &&
    Math.abs(flyBudget.roundTripFarePerPerson - flyStandard.roundTripFarePerPerson) < 0.01;

  if (bothLive && !ULCC_CARRIER_IDS.has(flyBudget.carrierId) && (sameItineraryId || sameFlightAttributes)) {
    return `Same flight · no budget airline (${capLabel})`;
  }

  if (flyBudget.fareSource === 'live_serpapi' && flyBudget.slotNotice) {
    return flyBudget.slotNotice;
  }

  return null;
}

/**
 * Hard-caps flights at the active stop limit AND strictly rejects 3+ stop flights.
 * Optionally enforces per-leg max_duration in minutes when provided.
 */
export function filterItinerariesByStopCap(
  itineraries: LiveFlightItinerary[],
  maxStops: MaxStopsOption,
  maxDurationMinutes?: number,
): LiveFlightItinerary[] {
  const hardCap = Math.min(2, normalizeMaxStops(maxStops));
  return itineraries.filter((it) => {
    if (!Number.isFinite(it.stops) || it.stops < 0 || it.stops > hardCap || it.stops >= 3) {
      return false;
    }
    if (
      typeof maxDurationMinutes === 'number' &&
      Number.isFinite(maxDurationMinutes) &&
      maxDurationMinutes > 0 &&
      Number.isFinite(it.oneWayDurationMinutes) &&
      it.oneWayDurationMinutes > 0 &&
      it.oneWayDurationMinutes > maxDurationMinutes
    ) {
      return false;
    }
    return true;
  });
}

function compareByFareThenDuration(a: LiveFlightItinerary, b: LiveFlightItinerary): number {
  if (a.farePerPersonUsd !== b.farePerPersonUsd) {
    return a.farePerPersonUsd - b.farePerPersonUsd;
  }
  if (a.oneWayDurationMinutes !== b.oneWayDurationMinutes) {
    return a.oneWayDurationMinutes - b.oneWayDurationMinutes;
  }
  return a.stops - b.stops;
}

export function isSameFlightItinerary(a: LiveFlightItinerary, b: LiveFlightItinerary): boolean {
  if (a.id === b.id) return true;
  const aFlights = a.flightNumbers.join('|');
  const bFlights = b.flightNumbers.join('|');
  return (
    a.carrierId === b.carrierId &&
    a.stops === b.stops &&
    a.totalPartyFareUsd === b.totalPartyFareUsd &&
    (a.departureAirportId ?? '') === (b.departureAirportId ?? '') &&
    (a.arrivalAirportId ?? '') === (b.arrivalAirportId ?? '') &&
    aFlights === bFlights
  );
}

export interface FlightSlotSelectionResult {
  eligibleItineraries: LiveFlightItinerary[];
  budgetItineraries: LiveFlightItinerary[];
  standardItineraries: LiveFlightItinerary[];
  selectedBudget: LiveFlightItinerary | null;
  selectedStandard: LiveFlightItinerary | null;
  budgetSlotNotice: string | null;
  isDuplicateFlight: boolean;
  noMatchMessage: string | null;
}

/**
 * Splits eligible itineraries into Fly Budget and Fly Standard slots while:
 * 1) Hard-capping 3+ stop flights and enforcing maxStops
 * 2) Prioritizing ULCCs for Fly Budget
 * 3) When no ULCC meets maxStops, preferring a distinct nonstop option for Fly Standard
 *    when available, or labeling Fly Budget plainly when both slots share the same flight.
 */
export function selectBudgetAndStandardSlots(
  itineraries: LiveFlightItinerary[],
  maxStops: MaxStopsOption,
  maxDurationMinutes?: number,
): FlightSlotSelectionResult {
  const safeMaxStops = normalizeMaxStops(maxStops);
  const eligible = filterItinerariesByStopCap(itineraries, safeMaxStops, maxDurationMinutes);

  if (eligible.length === 0) {
    return {
      eligibleItineraries: [],
      budgetItineraries: [],
      standardItineraries: [],
      selectedBudget: null,
      selectedStandard: null,
      budgetSlotNotice: null,
      isDuplicateFlight: false,
      noMatchMessage: formatNoMatchingFlightsLabel(safeMaxStops),
    };
  }

  const ulccSorted = eligible.filter((o) => o.isUlcc).sort(compareByFareThenDuration);
  const legacySorted = eligible.filter((o) => !o.isUlcc).sort(compareByFareThenDuration);

  const capLabel = formatMaxStopsLabel(safeMaxStops);

  if (ulccSorted.length > 0) {
    const budgetPool: LiveFlightItinerary[] = [...ulccSorted];
    for (const candidate of legacySorted) {
      if (budgetPool.length >= 5) break;
      if (ulccSorted.length < 3 || candidate.isBasicEconomy) {
        budgetPool.push({ ...candidate, isBasicEconomy: true, bucket: 'budget' });
      }
    }

    const budgetItineraries = budgetPool
      .slice(0, 5)
      .map((item) => ({ ...item, bucket: 'budget' as const }));
    const standardItineraries = legacySorted
      .slice(0, 5)
      .map((item) => ({ ...item, bucket: 'standard' as const }));

    return {
      eligibleItineraries: eligible,
      budgetItineraries,
      standardItineraries,
      selectedBudget: budgetItineraries[0] ?? null,
      selectedStandard: standardItineraries[0] ?? null,
      budgetSlotNotice: null,
      isDuplicateFlight: false,
      noMatchMessage: null,
    };
  }

  // No ULCC meets the active stop limit — pick from legacySorted
  const lowestLegacy = legacySorted[0];
  const distinctNonstop = legacySorted.find(
    (candidate) => candidate.stops === 0 && !isSameFlightItinerary(candidate, lowestLegacy),
  );

  const budgetItineraries = legacySorted
    .slice(0, 5)
    .map((item) => ({ ...item, isBasicEconomy: true, bucket: 'budget' as const }));

  let orderedStandard: LiveFlightItinerary[];
  let isDuplicateFlight: boolean;
  let budgetSlotNotice: string;

  if (distinctNonstop) {
    orderedStandard = [
      distinctNonstop,
      ...legacySorted.filter((item) => !isSameFlightItinerary(item, distinctNonstop)),
    ];
    isDuplicateFlight = false;
    budgetSlotNotice = `No budget airline at ${capLabel} — showing next lowest`;
  } else {
    orderedStandard = [...legacySorted];
    isDuplicateFlight = true;
    budgetSlotNotice = `Same flight · no budget airline (${capLabel})`;
  }

  const standardItineraries = orderedStandard
    .slice(0, 5)
    .map((item) => ({ ...item, bucket: 'standard' as const }));

  return {
    eligibleItineraries: eligible,
    budgetItineraries,
    standardItineraries,
    selectedBudget: budgetItineraries[0] ?? null,
    selectedStandard: standardItineraries[0] ?? null,
    budgetSlotNotice,
    isDuplicateFlight,
    noMatchMessage: null,
  };
}

function compareByDurationThenFare(a: LiveFlightItinerary, b: LiveFlightItinerary): number {
  if (a.oneWayDurationMinutes !== b.oneWayDurationMinutes) {
    return a.oneWayDurationMinutes - b.oneWayDurationMinutes;
  }
  if (a.farePerPersonUsd !== b.farePerPersonUsd) {
    return a.farePerPersonUsd - b.farePerPersonUsd;
  }
  return a.stops - b.stops;
}

export interface NonstopFallbackSlotSelectionResult extends FlightSlotSelectionResult {
  effectiveMaxStops: MaxStopsOption;
  usedOneStopFallback: boolean;
  fallbackBanner: string | null;
}

/**
 * Client-side nonstop filtering with 0-extra-credit 1-stop fallback:
 * - When maxStops === 0 (Nonstop) and nonstop flights exist, filters strictly to nonstop.
 * - When maxStops === 0 and ZERO nonstop flights exist in the stops=2 result set,
 *   automatically surfaces the shortest 1-stop options with a 1-line fallback banner.
 * - For maxStops === 1 or 2, delegates directly to selectBudgetAndStandardSlots.
 */
export function selectFlightsWithNonstopFallback(params: {
  itineraries: LiveFlightItinerary[];
  maxStops: MaxStopsOption;
  originIata?: string | null;
  destIata?: string | null;
  maxDurationMinutes?: number;
}): NonstopFallbackSlotSelectionResult {
  const safeMaxStops = normalizeMaxStops(params.maxStops);
  const maxDuration = params.maxDurationMinutes ?? DEFAULT_MAX_DURATION_MINUTES;

  if (safeMaxStops !== 0) {
    const base = selectBudgetAndStandardSlots(params.itineraries, safeMaxStops, maxDuration);
    return {
      ...base,
      effectiveMaxStops: safeMaxStops,
      usedOneStopFallback: false,
      fallbackBanner: null,
    };
  }

  const nonstopSlots = selectBudgetAndStandardSlots(params.itineraries, 0, maxDuration);
  if (nonstopSlots.eligibleItineraries.length > 0) {
    return {
      ...nonstopSlots,
      effectiveMaxStops: 0,
      usedOneStopFallback: false,
      fallbackBanner: null,
    };
  }

  const oneStopPool = filterItinerariesByStopCap(params.itineraries, 1, maxDuration)
    .filter((it) => it.stops === 1)
    .sort(compareByDurationThenFare);

  if (oneStopPool.length === 0) {
    return {
      ...nonstopSlots,
      effectiveMaxStops: 0,
      usedOneStopFallback: false,
      fallbackBanner: null,
    };
  }

  const orig = params.originIata?.trim().toUpperCase() || oneStopPool[0].departureAirportId || 'Origin';
  const dest = params.destIata?.trim().toUpperCase() || oneStopPool[0].arrivalAirportId || 'Dest';
  const fallbackBanner = `No nonstop flights found on ${orig} -> ${dest} — showing 1-stop options instead.`;

  const ulccOneStop = oneStopPool.filter((it) => it.isUlcc);
  const legacyOneStop = oneStopPool.filter((it) => !it.isUlcc);

  if (ulccOneStop.length > 0) {
    const budgetPool: LiveFlightItinerary[] = [...ulccOneStop];
    for (const candidate of legacyOneStop) {
      if (budgetPool.length >= 5) break;
      if (ulccOneStop.length < 3 || candidate.isBasicEconomy) {
        budgetPool.push({ ...candidate, isBasicEconomy: true, bucket: 'budget' });
      }
    }
    const budgetItineraries = budgetPool
      .slice(0, 5)
      .map((item) => ({ ...item, bucket: 'budget' as const }));
    const standardItineraries = legacyOneStop
      .slice(0, 5)
      .map((item) => ({ ...item, bucket: 'standard' as const }));

    return {
      eligibleItineraries: oneStopPool,
      budgetItineraries,
      standardItineraries,
      selectedBudget: budgetItineraries[0] ?? null,
      selectedStandard: standardItineraries[0] ?? null,
      budgetSlotNotice: null,
      isDuplicateFlight: false,
      noMatchMessage: null,
      effectiveMaxStops: 1,
      usedOneStopFallback: true,
      fallbackBanner,
    };
  }

  // No ULCC 1-stop flights; both slots show shortest 1-stop legacy options
  const budgetItineraries = legacyOneStop
    .slice(0, 5)
    .map((item) => ({ ...item, isBasicEconomy: true, bucket: 'budget' as const }));
  const standardItineraries = legacyOneStop
    .slice(0, 5)
    .map((item) => ({ ...item, bucket: 'standard' as const }));

  return {
    eligibleItineraries: oneStopPool,
    budgetItineraries,
    standardItineraries,
    selectedBudget: budgetItineraries[0] ?? null,
    selectedStandard: standardItineraries[0] ?? null,
    budgetSlotNotice: `Same flight · no budget airline (${formatMaxStopsLabel(1)})`,
    isDuplicateFlight: true,
    noMatchMessage: null,
    effectiveMaxStops: 1,
    usedOneStopFallback: true,
    fallbackBanner,
  };
}
