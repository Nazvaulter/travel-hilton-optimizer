import { describe, expect, it } from 'vitest';
import { createDefaultOptimizerState } from '../constants/presets';
import { calculateOptimizerResults } from '../engine/calculator';
import { CLIENT_CACHE_PREFIX, fetchLiveFlights } from '../services/liveDataClient';
import { mergeWithDefaultState } from '../state/useOptimizerState';
import type { FlightsApiResponse, LiveFlightItinerary } from '../types/optimizer';
import {
  DEFAULT_MAX_DURATION_MINUTES,
  DEFAULT_MAX_STOPS,
  DEFAULT_SERPAPI_STOPS,
  evaluateFlightSlotCap,
  filterItinerariesByStopCap,
  formatNoMatchingFlightsLabel,
  maxStopsToSerpApiStops,
  normalizeMaxDurationMinutes,
  normalizeSerpApiStops,
  selectBudgetAndStandardSlots,
  selectFlightsWithNonstopFallback,
  serpApiStopsToMaxStops,
} from './flightStopFilter';

function makeItinerary(overrides: Partial<LiveFlightItinerary>): LiveFlightItinerary {
  const oneWayMins = overrides.oneWayDurationMinutes ?? 200;
  const stops = overrides.stops ?? 1;
  return {
    id: overrides.id ?? 'it-1',
    bucket: overrides.bucket ?? 'standard',
    carrierId: overrides.carrierId ?? 'american',
    airlineName: overrides.airlineName ?? 'American',
    flightNumbers: overrides.flightNumbers ?? ['AA 100', 'AA 200'],
    departureAirportId: overrides.departureAirportId ?? 'SAV',
    arrivalAirportId: overrides.arrivalAirportId ?? 'ABE',
    stops,
    stopsLabel: overrides.stopsLabel ?? (stops === 0 ? 'Nonstop' : `${stops} ${stops === 1 ? 'stop' : 'stops'}`),
    oneWayDurationMinutes: oneWayMins,
    roundTripDurationHours: Number(((oneWayMins * 2) / 60).toFixed(2)),
    roundTripAirHours: Number(((oneWayMins * 2) / 60).toFixed(2)),
    roundTripLayoverHours: 0,
    totalPartyFareUsd: overrides.totalPartyFareUsd ?? 600,
    farePerPersonUsd: overrides.farePerPersonUsd ?? 300,
    isUlcc: overrides.isUlcc ?? false,
    isBasicEconomy: overrides.isBasicEconomy ?? false,
    extensions: overrides.extensions ?? [],
  };
}

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

describe('flightStopFilter & client cache keys', () => {
  it('maps user maxStops (0/1/2) to SerpApi off-by-one stops enum (1/2/3) and never allows stops=0', () => {
    expect(maxStopsToSerpApiStops(0)).toBe(1);
    expect(maxStopsToSerpApiStops(1)).toBe(2);
    expect(maxStopsToSerpApiStops(2)).toBe(3);

    expect(serpApiStopsToMaxStops(1)).toBe(0);
    expect(serpApiStopsToMaxStops(2)).toBe(1);
    expect(serpApiStopsToMaxStops(3)).toBe(2);

    // Invalid/zero values fall back to default 2 (<=1 stop), never 0
    expect(normalizeSerpApiStops(undefined)).toBe(2);
    expect(normalizeSerpApiStops(0)).toBe(2);
    expect(normalizeSerpApiStops(4)).toBe(2);
    expect(normalizeSerpApiStops(-1)).toBe(2);
    expect(normalizeSerpApiStops(1)).toBe(1);
    expect(normalizeSerpApiStops(2)).toBe(2);
    expect(normalizeSerpApiStops(3)).toBe(3);

    expect(normalizeMaxDurationMinutes(undefined)).toBe(DEFAULT_MAX_DURATION_MINUTES);
    expect(normalizeMaxDurationMinutes(0)).toBe(900);
    expect(normalizeMaxDurationMinutes(600)).toBe(600);
  });

  it('hard-caps 3+ stop flights and overnight durations with explicit no-match labels', () => {
    const threeStop = makeItinerary({ id: 'aa-3', stops: 3, oneWayDurationMinutes: 540 });
    const twoStop = makeItinerary({ id: 'aa-2', stops: 2, oneWayDurationMinutes: 420 });
    const oneStop = makeItinerary({ id: 'aa-1', stops: 1, oneWayDurationMinutes: 240 });
    const overnight = makeItinerary({ id: 'aa-overnight', stops: 1, oneWayDurationMinutes: 1020 });

    // Even at <=2 stops, 3-stop flights and >900m flights are strictly rejected
    expect(
      filterItinerariesByStopCap([threeStop, twoStop, oneStop, overnight], 2, 900).map((i) => i.id),
    ).toEqual(['aa-2', 'aa-1']);

    // At <=1 stop, 2-stop and 3-stop flights are rejected
    expect(
      filterItinerariesByStopCap([threeStop, twoStop, oneStop], 1, 900).map((i) => i.id),
    ).toEqual(['aa-1']);

    // When only 3-stop flights exist, never fall back silently
    const noMatch1 = selectBudgetAndStandardSlots([threeStop], 1, 900);
    expect(noMatch1.budgetItineraries).toEqual([]);
    expect(noMatch1.standardItineraries).toEqual([]);
    expect(noMatch1.noMatchMessage).toBe('No flights match 1 stop max');

    const noMatch0 = selectBudgetAndStandardSlots([oneStop], 0, 900);
    expect(noMatch0.eligibleItineraries).toEqual([]);
    expect(noMatch0.noMatchMessage).toBe('No flights match Nonstop');
    expect(formatNoMatchingFlightsLabel(2)).toBe('No flights match 2 stops max');
  });

  it('prefers a distinct nonstop for Fly Standard when no ULCC meets stop cap, and labels duplicate slots plainly', () => {
    const aaOneStop = makeItinerary({
      id: 'aa-1stop',
      carrierId: 'american',
      airlineName: 'American',
      flightNumbers: ['AA 101', 'AA 202'],
      stops: 1,
      farePerPersonUsd: 260,
      totalPartyFareUsd: 520,
      isUlcc: false,
    });
    const deltaNonstop = makeItinerary({
      id: 'dl-nonstop',
      carrierId: 'delta',
      airlineName: 'Delta',
      flightNumbers: ['DL 404'],
      stops: 0,
      farePerPersonUsd: 330,
      totalPartyFareUsd: 660,
      isUlcc: false,
    });

    // Case 1: No budget airline + distinct nonstop exists -> Budget gets cheapest legacy, Standard gets distinct nonstop
    const splitSlots = selectBudgetAndStandardSlots([aaOneStop, deltaNonstop], 1);
    expect(splitSlots.isDuplicateFlight).toBe(false);
    expect(splitSlots.selectedBudget?.id).toBe('aa-1stop');
    expect(splitSlots.selectedStandard?.id).toBe('dl-nonstop');
    expect(splitSlots.budgetSlotNotice).toBe('No budget airline at 1 stop max — showing next lowest');

    // Case 2: No budget airline + no distinct nonstop exists -> duplicate labeled plainly on Fly Budget
    const dupSlots = selectBudgetAndStandardSlots([aaOneStop], 1);
    expect(dupSlots.isDuplicateFlight).toBe(true);
    expect(dupSlots.selectedBudget?.id).toBe('aa-1stop');
    expect(dupSlots.selectedStandard?.id).toBe('aa-1stop');
    expect(dupSlots.budgetSlotNotice).toBe('Same flight · no budget airline (1 stop max)');

    // Case 3: ULCC meets stop cap -> clean split with no fallback notice
    const allegiant = makeItinerary({
      id: 'g4-nonstop',
      carrierId: 'allegiant',
      airlineName: 'Allegiant',
      flightNumbers: ['G4 412'],
      stops: 0,
      farePerPersonUsd: 149,
      totalPartyFareUsd: 298,
      isUlcc: true,
    });
    const ulccSlots = selectBudgetAndStandardSlots([aaOneStop, allegiant], 1);
    expect(ulccSlots.isDuplicateFlight).toBe(false);
    expect(ulccSlots.selectedBudget?.id).toBe('g4-nonstop');
    expect(ulccSlots.selectedStandard?.id).toBe('aa-1stop');
    expect(ulccSlots.budgetSlotNotice).toBeNull();
  });

  it('caches client /api/flights calls separately by stops and max_duration so tier toggles reuse cached batches', async () => {
    const storage = createMemoryStorage();
    const requestedUrls: string[] = [];

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      const u = new URL(url, 'http://localhost');
      const stops = Number(u.searchParams.get('stops') ?? '2') as 1 | 2 | 3;
      const maxDuration = Number(u.searchParams.get('max_duration') ?? '900');
      const body: FlightsApiResponse = {
        configured: true,
        status: 'ok',
        cached: false,
        fetchedAt: '2026-12-20T12:00:00.000Z',
        departureId: 'SAV',
        arrivalId: 'ABE',
        outboundDate: '2027-01-19',
        returnDate: '2027-01-23',
        adults: 2,
        travelClass: 1,
        stops,
        maxDurationMinutes: maxDuration,
        budgetSlotNotice: null,
        priceInsights: null,
        budgetItineraries: [],
        standardItineraries: [],
        allItineraries: [],
      };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    // 1) Default call uses stops=2 & max_duration=900
    const rDefault = await fetchLiveFlights({
      departureId: 'SAV',
      arrivalId: 'ABE',
      outboundDate: '2027-01-19',
      returnDate: '2027-01-23',
      adults: 2,
      fetchImpl: mockFetch,
      storage,
      nowMs: 1_000_000,
    });
    expect(requestedUrls).toHaveLength(1);
    expect(requestedUrls[0]).toContain('stops=2');
    expect(requestedUrls[0]).toContain('max_duration=900');
    expect(rDefault.cached).toBe(false);

    // 2) Switching up to <=2 stops (stops=3) makes one new request
    const rTwoStops = await fetchLiveFlights({
      departureId: 'SAV',
      arrivalId: 'ABE',
      outboundDate: '2027-01-19',
      returnDate: '2027-01-23',
      adults: 2,
      stops: 3,
      fetchImpl: mockFetch,
      storage,
      nowMs: 1_005_000,
    });
    expect(requestedUrls).toHaveLength(2);
    expect(requestedUrls[1]).toContain('stops=3');
    expect(rTwoStops.cached).toBe(false);

    // 3) Toggling back to <=1 stop (stops=2) hits client cache (0 extra requests)
    const rBackToOneStop = await fetchLiveFlights({
      departureId: 'SAV',
      arrivalId: 'ABE',
      outboundDate: '2027-01-19',
      returnDate: '2027-01-23',
      adults: 2,
      stops: 2,
      fetchImpl: mockFetch,
      storage,
      nowMs: 1_010_000,
    });
    expect(requestedUrls).toHaveLength(2);
    expect(rBackToOneStop.cached).toBe(true);

    // 4) Distinct max_duration uses separate cache key
    await fetchLiveFlights({
      departureId: 'SAV',
      arrivalId: 'ABE',
      outboundDate: '2027-01-19',
      returnDate: '2027-01-23',
      adults: 2,
      stops: 2,
      maxDurationMinutes: 600,
      fetchImpl: mockFetch,
      storage,
      nowMs: 1_015_000,
    });
    expect(requestedUrls).toHaveLength(3);
    expect(requestedUrls[2]).toContain('max_duration=600');
    expect(CLIENT_CACHE_PREFIX).toBe('hilton_optimizer_live_cache_v3:');
  });

  it('rejects persisted 3-stop / 43h 08m flights on hydration and at render/calc time under Nonstop or <=1 stop while keeping Drive intact', () => {
    const base = createDefaultOptimizerState();
    const baselineDrive = calculateOptimizerResults(base).columns.drive;

    // Simulate pre-e599020 localStorage payload with stale American 3 stops (43h 08m RT = ~21h 34m/way)
    const stalePersisted = structuredClone(base);
    stalePersisted.trip.maxStops = 0; // Nonstop
    stalePersisted.flyBudget = {
      ...stalePersisted.flyBudget,
      carrierId: 'american',
      carrierLabel: 'American',
      stopsLabel: '3 stops',
      fareSource: 'live_serpapi',
      selectedItineraryId: 'SAV-ABE_american_0_AA1-AA2-AA3-AA4',
      roundTripFarePerPerson: 430,
      flightHoursRT: 16.0,
      layoverHoursRT: 22.43, // + 3.0 buffer + 1.7 ground = ~43h 08m RT
      slotNotice: null,
    };
    stalePersisted.flyStandard = {
      ...stalePersisted.flyStandard,
      carrierId: 'american',
      carrierLabel: 'American',
      stopsLabel: '3 stops',
      fareSource: 'live_serpapi',
      selectedItineraryId: 'SAV-ABE_american_0_AA1-AA2-AA3-AA4',
      roundTripFarePerPerson: 430,
      flightHoursRT: 16.0,
      connectionHoursRT: 22.43,
    };

    // 1) Render/calculation-time check rejects stale 3-stop / 43h 08m slots under BOTH Nonstop and <=1 stop
    for (const activeCap of [0, 1] as const) {
      const stateUnderCap = structuredClone(stalePersisted);
      stateUnderCap.trip.maxStops = activeCap;
      const expectedMsg = activeCap === 0 ? 'No flights match Nonstop' : 'No flights match 1 stop max';

      const res = calculateOptimizerResults(stateUnderCap);
      expect(res.columns.fly_budget.noMatchingFlightsLabel).toBe(expectedMsg);
      expect(res.columns.fly_budget.carrierSummaryLabel).toBe(expectedMsg);
      expect(res.columns.fly_budget.carrierSummaryLabel).not.toContain('3 stops');
      expect(res.columns.fly_budget.fareProvenanceLabel).not.toContain('Live · Google Flights');

      expect(res.columns.fly_standard.noMatchingFlightsLabel).toBe(expectedMsg);
      expect(res.columns.fly_standard.carrierSummaryLabel).toBe(expectedMsg);
      expect(res.columns.fly_standard.carrierSummaryLabel).not.toContain('3 stops');
      expect(res.columns.fly_standard.fareProvenanceLabel).not.toContain('Live · Google Flights');

      // Drive math must be completely untouched
      expect(res.columns.drive.grossCashOutOfPocketUsd).toBeCloseTo(
        baselineDrive.grossCashOutOfPocketUsd,
        6,
      );
      expect(res.columns.drive.netEffectiveCostUsd).toBeCloseTo(
        baselineDrive.netEffectiveCostUsd,
        6,
      );
      expect(res.columns.drive.totalTravelHours).toBeCloseTo(baselineDrive.totalTravelHours, 6);
    }

    // 2) Hydration via mergeWithDefaultState purges stale pre-e599020 3-stop flights automatically
    for (const activeCap of [0, 1] as const) {
      const rawPersisted = structuredClone(stalePersisted);
      rawPersisted.trip.maxStops = activeCap;
      const hydrated = mergeWithDefaultState(rawPersisted);
      expect(hydrated.flyBudget.fareSource).toBe('manual');
      expect(hydrated.flyBudget.roundTripFarePerPerson).toBe(0);
      expect(hydrated.flyBudget.stopsLabel).not.toContain('3 stops');
      expect(hydrated.flyStandard.fareSource).toBe('manual');
      expect(hydrated.flyStandard.roundTripFarePerPerson).toBe(0);
      expect(hydrated.flyStandard.stopsLabel).not.toContain('3 stops');
    }
  });

  it('always displays "Same flight · no ULCC <=1 stop" when Fly Budget and Fly Standard hold the same live non-ULCC itinerary, and discards stale v2 cache entries', async () => {
    const state = createDefaultOptimizerState();
    state.trip.maxStops = 1;
    state.flyBudget = {
      ...state.flyBudget,
      carrierId: 'american',
      carrierLabel: 'American',
      stopsLabel: '1 stop',
      stopsCount: 1,
      oneWayDurationMinutes: 210,
      fareSource: 'live_serpapi',
      selectedItineraryId: 'SAV-ABE_american_0_AA101-AA202',
      roundTripFarePerPerson: 295,
      flightHoursRT: 5.2,
      layoverHoursRT: 1.8,
      slotNotice: null, // Simulate missing slotNotice
    };
    state.flyStandard = {
      ...state.flyStandard,
      carrierId: 'american',
      carrierLabel: 'American',
      stopsLabel: '1 stop',
      stopsCount: 1,
      oneWayDurationMinutes: 210,
      fareSource: 'live_serpapi',
      selectedItineraryId: 'SAV-ABE_american_0_AA101-AA202',
      roundTripFarePerPerson: 295,
      flightHoursRT: 5.2,
      connectionHoursRT: 1.8,
    };

    const res1 = calculateOptimizerResults(state);
    expect(res1.columns.fly_budget.noMatchingFlightsLabel).toBeNull();
    expect(res1.columns.fly_budget.budgetSlotNotice).toBe(
      'Same flight · no budget airline (1 stop max)',
    );

    // Switching down to Nonstop immediately rejects both 1-stop live slots at render/calc time
    state.trip.maxStops = 0;
    const res0 = calculateOptimizerResults(state);
    expect(res0.columns.fly_budget.noMatchingFlightsLabel).toBe('No flights match Nonstop');
    expect(res0.columns.fly_standard.noMatchingFlightsLabel).toBe('No flights match Nonstop');

    // Legacy v2 cache entries without stop/duration metadata are discarded and purged on read
    const storage = createMemoryStorage();
    storage.setItem(
      'hilton_optimizer_live_cache_v2:flights:SAV:ABE:2027-01-19:2027-01-23:2:c1',
      JSON.stringify({
        savedAt: 1_000_000,
        data: { status: 'ok', allItineraries: [makeItinerary({ stops: 3 })] },
      }),
    );

    let fetchCount = 0;
    const mockFetch: typeof fetch = async () => {
      fetchCount += 1;
      return new Response(
        JSON.stringify({
          configured: true,
          status: 'ok',
          cached: false,
          fetchedAt: '2026-12-20T12:00:00.000Z',
          departureId: 'SAV',
          arrivalId: 'ABE',
          outboundDate: '2027-01-19',
          returnDate: '2027-01-23',
          adults: 2,
          travelClass: 1,
          stops: 2,
          maxDurationMinutes: 900,
          budgetSlotNotice: null,
          priceInsights: null,
          budgetItineraries: [],
          standardItineraries: [],
          allItineraries: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    await fetchLiveFlights({
      departureId: 'SAV',
      arrivalId: 'ABE',
      outboundDate: '2027-01-19',
      returnDate: '2027-01-23',
      adults: 2,
      fetchImpl: mockFetch,
      storage,
      nowMs: 1_000_500,
    });
    expect(fetchCount).toBe(1);
    expect(
      storage.getItem('hilton_optimizer_live_cache_v2:flights:SAV:ABE:2027-01-19:2027-01-23:2:c1'),
    ).toBeNull();
  });

  it('defaults UI maxStops to Nonstop (0) while keeping general fetches at stops=2, filtering nonstop client-side with 0-extra-credit 1-stop fallback', () => {
    const defaults = createDefaultOptimizerState();
    expect(DEFAULT_MAX_STOPS).toBe(0);
    expect(defaults.trip.maxStops).toBe(0);
    expect(DEFAULT_SERPAPI_STOPS).toBe(2);

    const nonstopFlight = makeItinerary({
      id: 'phl-sav-nonstop',
      departureAirportId: 'PHL',
      arrivalAirportId: 'SAV',
      stops: 0,
      stopsLabel: 'Nonstop',
      oneWayDurationMinutes: 120,
      farePerPersonUsd: 260,
      totalPartyFareUsd: 520,
    });
    const oneStopShort = makeItinerary({
      id: 'abe-sav-1stop-short',
      departureAirportId: 'ABE',
      arrivalAirportId: 'SAV',
      stops: 1,
      stopsLabel: '1 stop',
      oneWayDurationMinutes: 195,
      farePerPersonUsd: 280,
      totalPartyFareUsd: 560,
    });
    const oneStopLong = makeItinerary({
      id: 'abe-sav-1stop-long',
      departureAirportId: 'ABE',
      arrivalAirportId: 'SAV',
      stops: 1,
      stopsLabel: '1 stop',
      oneWayDurationMinutes: 310,
      farePerPersonUsd: 230,
      totalPartyFareUsd: 460,
    });

    // Case 1: Nonstop exists -> filters strictly to nonstop, zero fallback banner
    const withNonstop = selectFlightsWithNonstopFallback({
      itineraries: [oneStopLong, oneStopShort, nonstopFlight],
      maxStops: 0,
      originIata: 'PHL',
      destIata: 'SAV',
    });
    expect(withNonstop.usedOneStopFallback).toBe(false);
    expect(withNonstop.fallbackBanner).toBeNull();
    expect(withNonstop.effectiveMaxStops).toBe(0);
    expect(withNonstop.eligibleItineraries.map((i) => i.id)).toEqual(['phl-sav-nonstop']);

    // Case 2: Zero nonstop flights exist -> automatically shows shortest 1-stop option with exact banner
    const fallback = selectFlightsWithNonstopFallback({
      itineraries: [oneStopLong, oneStopShort],
      maxStops: 0,
      originIata: 'ABE',
      destIata: 'SAV',
    });
    expect(fallback.usedOneStopFallback).toBe(true);
    expect(fallback.effectiveMaxStops).toBe(1);
    expect(fallback.fallbackBanner).toBe(
      'No nonstop flights found on ABE -> SAV — showing 1-stop options instead.',
    );
    expect(fallback.selectedStandard?.id).toBe('abe-sav-1stop-short');
    expect(fallback.selectedBudget?.id).toBe('abe-sav-1stop-short');
    expect(fallback.budgetSlotNotice).toBe('Same flight · no budget airline (1 stop max)');

    // Intentional 1-stop fallback slot is permitted under maxStops=0, while unflagged 1-stop is still rejected
    const fallbackState = createDefaultOptimizerState();
    fallbackState.trip.maxStops = 0;
    fallbackState.flyStandard = {
      ...fallbackState.flyStandard,
      fareSource: 'live_serpapi',
      stopsCount: 1,
      stopsLabel: '1 stop',
      oneWayDurationMinutes: 195,
      isOneStopFallback: true,
    };
    expect(evaluateFlightSlotCap(fallbackState.flyStandard, 0, DEFAULT_MAX_DURATION_MINUTES).violated).toBe(false);
    fallbackState.flyStandard.isOneStopFallback = false;
    expect(evaluateFlightSlotCap(fallbackState.flyStandard, 0, DEFAULT_MAX_DURATION_MINUTES).violated).toBe(true);
  });
});
