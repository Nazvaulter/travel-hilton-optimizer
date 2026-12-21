import type {
  LiveFlightItinerary,
  MaxStopsOption,
  SerpApiStopsParam,
} from '../types/optimizer.ts';

export const DEFAULT_MAX_STOPS: MaxStopsOption = 1;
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
  if (maxStops === 2) return '<=2 stops';
  return '<=1 stop';
}

export function formatNoMatchingFlightsLabel(maxStops: MaxStopsOption): string {
  return `No flights match ${formatMaxStopsLabel(maxStops)}`;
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
    budgetSlotNotice = `No ULCC at ${capLabel} — showing next lowest`;
  } else {
    orderedStandard = [...legacySorted];
    isDuplicateFlight = true;
    budgetSlotNotice = `Same flight · no ULCC ${capLabel}`;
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
