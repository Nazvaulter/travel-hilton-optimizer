import { describe, expect, it } from 'vitest';
import { formatIsoDateLocal } from '../constants/presets';
import type {
  FlightsApiResponse,
  LiveFlightItinerary,
  SerpQuotaStatusResponse,
} from '../types/optimizer';
import { buildGoogleFlightsUrl } from './deepLinks';
import {
  FLEXIBLE_CACHE_PREFIX,
  FLEXIBLE_CACHE_TTL_MS,
  MAX_FLEXIBLE_CACHE_ENTRIES,
  MAX_FLEXIBLE_SCAN_CREDITS,
  buildFlexibleDateWindows,
  buildFlexibleScanCacheKey,
  clearFlexibleScanCache,
  computeTripLengthDays,
  estimateFlexibleScanPlan,
  matchesBaselineResponse,
  pickBestEligibleItinerary,
  readFlexibleScanCache,
  rehydratePartialFlexibleScan,
  runFlexibleFlightScan,
  shiftIsoDateUtc,
  writeFlexibleScanCache,
} from './flexibleFlightsService';
import { clearLiveBrowserCache, getCachedLiveFlights } from './liveDataClient';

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

function makeItinerary(overrides: Partial<LiveFlightItinerary> = {}): LiveFlightItinerary {
  return {
    id: overrides.id ?? 'SAV-ABE_american_0_AA101',
    bucket: overrides.bucket ?? 'standard',
    carrierId: overrides.carrierId ?? 'american',
    airlineName: overrides.airlineName ?? 'American Airlines',
    flightNumbers: overrides.flightNumbers ?? ['AA 101'],
    departureAirportId: overrides.departureAirportId ?? 'SAV',
    arrivalAirportId: overrides.arrivalAirportId ?? 'ABE',
    stops: overrides.stops ?? 1,
    stopsLabel: overrides.stopsLabel ?? '1 stop',
    oneWayDurationMinutes: overrides.oneWayDurationMinutes ?? 210,
    roundTripDurationHours: overrides.roundTripDurationHours ?? 7,
    roundTripAirHours: overrides.roundTripAirHours ?? 5.2,
    roundTripLayoverHours: overrides.roundTripLayoverHours ?? 1.8,
    totalPartyFareUsd: overrides.totalPartyFareUsd ?? 480,
    farePerPersonUsd: overrides.farePerPersonUsd ?? 240,
    isUlcc: overrides.isUlcc ?? false,
    isBasicEconomy: overrides.isBasicEconomy ?? false,
    extensions: overrides.extensions ?? [],
    priceLevel: overrides.priceLevel ?? null,
  };
}

function makeFlightsResponse(params: {
  outboundDate: string;
  returnDate: string;
  departureId?: string;
  arrivalId?: string;
  adults?: 1 | 2;
  stops?: 1 | 2 | 3;
  itineraries?: LiveFlightItinerary[];
  priceInsights?: FlightsApiResponse['priceInsights'];
  status?: FlightsApiResponse['status'];
  cached?: boolean;
  code?: FlightsApiResponse['code'];
  nextUnlockDate?: string;
  message?: string;
}): FlightsApiResponse {
  const list = params.itineraries ?? [makeItinerary()];
  return {
    configured: params.status !== 'unconfigured',
    status: params.status ?? 'ok',
    code: params.code,
    nextUnlockDate: params.nextUnlockDate,
    message: params.message,
    cached: params.cached ?? false,
    fetchedAt: '2026-12-24T15:00:00.000Z',
    departureId: params.departureId ?? 'SAV',
    arrivalId: params.arrivalId ?? 'ABE',
    outboundDate: params.outboundDate,
    returnDate: params.returnDate,
    adults: params.adults ?? 2,
    travelClass: 1,
    stops: params.stops ?? 2,
    maxDurationMinutes: 900,
    budgetSlotNotice: null,
    priceInsights: params.priceInsights ?? null,
    budgetItineraries: list.filter((i) => i.bucket === 'budget'),
    standardItineraries: list.filter((i) => i.bucket === 'standard'),
    allItineraries: list,
  };
}

function makeQuotaStatus(overrides: Partial<SerpQuotaStatusResponse> = {}): SerpQuotaStatusResponse {
  return {
    configured: true,
    status: 'ok',
    week: 1,
    cycleDay: 3,
    used: 10,
    weekCeiling: 55,
    monthlyUsed: 10,
    monthlyLimit: 250,
    reserveBuffer: 30,
    remainingThisWeek: 45,
    remainingThisMonth: 240,
    quotaReached: false,
    nextUnlockDate: '2027-01-08',
    cycleStartDate: '2027-01-01',
    cycleEndDate: '2027-02-01',
    fetchedAt: '2026-12-24T15:00:00.000Z',
    ...overrides,
  };
}

describe('Flexible ±1 Week Flight Comparison Service', () => {
  it('shifts dates in UTC preserving exact trip length across month/year/leap boundaries and skips past dates', () => {
    expect(computeTripLengthDays('2026-12-29', '2027-01-02', 4)).toBe(4);
    expect(shiftIsoDateUtc('2026-12-29', 7)).toBe('2027-01-05');

    // Leap year boundary: 2028-02-27 to 2028-03-02 (4 nights)
    expect(computeTripLengthDays('2028-02-27', '2028-03-02', 4)).toBe(4);
    const leapBuilt = buildFlexibleDateWindows({
      baseStartDate: '2028-02-27',
      baseEndDate: '2028-03-02',
      fallbackNights: 4,
      todayIso: '2028-02-01',
    });
    expect(leapBuilt.tripLengthDays).toBe(4);
    expect(leapBuilt.candidates.map((c) => [c.offsetDays, c.outboundDate, c.returnDate])).toEqual([
      [-7, '2028-02-20', '2028-02-24'],
      [-3, '2028-02-24', '2028-02-28'],
      [0, '2028-02-27', '2028-03-02'],
      [3, '2028-03-01', '2028-03-05'],
      [7, '2028-03-05', '2028-03-09'],
    ]);
    for (const c of leapBuilt.candidates) {
      expect(computeTripLengthDays(c.outboundDate, c.returnDate, 1)).toBe(4);
      expect(c.skippedPast).toBe(false);
    }

    // Skips shifted departure dates earlier than todayIso to avoid wasting credits
    const nearTerm = buildFlexibleDateWindows({
      baseStartDate: '2026-12-26',
      baseEndDate: '2026-12-30',
      fallbackNights: 4,
      todayIso: '2026-12-24',
    });
    expect(nearTerm.candidates.find((c) => c.offsetDays === -7)?.skippedPast).toBe(true);
    expect(nearTerm.candidates.find((c) => c.offsetDays === -3)?.skippedPast).toBe(true);
    expect(nearTerm.candidates.find((c) => c.offsetDays === 0)?.skippedPast).toBe(false);
    expect(nearTerm.candidates.find((c) => c.offsetDays === 3)?.skippedPast).toBe(false);
    expect(nearTerm.candidates.find((c) => c.offsetDays === 7)?.skippedPast).toBe(false);

    // Enforces hard offset cap even if caller passes 14+ offsets
    const oversized = buildFlexibleDateWindows({
      baseStartDate: '2027-03-15',
      baseEndDate: '2027-03-19',
      fallbackNights: 4,
      todayIso: '2027-01-01',
      offsets: [-7, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7],
    });
    expect(oversized.candidates.length).toBeLessThanOrEqual(MAX_FLEXIBLE_SCAN_CREDITS);
  });

  it('caps scans to 4 shifted calls when baseline is reused, caches in localStorage (0 credits on revisit), and invalidates on key changes or TTL expiry', async () => {
    const storage = createMemoryStorage();
    const nowMs = Date.UTC(2026, 11, 24, 15, 0, 0);
    const baseline = makeFlightsResponse({
      outboundDate: '2027-01-23',
      returnDate: '2027-01-27',
      itineraries: [makeItinerary({ totalPartyFareUsd: 500, farePerPersonUsd: 250 })],
      priceInsights: {
        lowestPriceTotalUsd: 500,
        priceLevel: 'typical',
        typicalPriceRangeTotalUsd: [420, 610],
      },
    });

    const planBefore = estimateFlexibleScanPlan({
      originIata: 'SAV',
      destIata: 'ABE',
      baseStartDate: '2027-01-23',
      baseEndDate: '2027-01-27',
      fallbackNights: 4,
      travelers: 2,
      maxStops: 1,
      baselineResponse: baseline,
      quotaStatus: makeQuotaStatus({ remainingThisWeek: 40 }),
      storage,
      nowMs,
      todayIso: '2026-12-24',
    });
    expect(planBefore.estimatedCredits).toBe(4);
    expect(planBefore.cachedScan).toBeNull();

    const fetchedUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      fetchedUrls.push(url);
      const parsed = new URL(url, 'http://localhost');
      const outboundDate = parsed.searchParams.get('outbound_date') ?? '';
      const returnDate = parsed.searchParams.get('return_date') ?? '';
      const priceMap: Record<string, number> = {
        '2027-01-16': 440,
        '2027-01-20': 410,
        '2027-01-26': 520,
        '2027-01-30': 470,
      };
      const total = priceMap[outboundDate] ?? 490;
      return new Response(
        JSON.stringify(
          makeFlightsResponse({
            outboundDate,
            returnDate,
            itineraries: [
              makeItinerary({
                id: `it_${outboundDate}`,
                totalPartyFareUsd: total,
                farePerPersonUsd: total / 2,
              }),
            ],
            priceInsights:
              outboundDate === '2027-01-20'
                ? {
                    lowestPriceTotalUsd: 410,
                    priceLevel: 'low',
                    typicalPriceRangeTotalUsd: [430, 620],
                  }
                : null,
          }),
        ),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const liveResult = await runFlexibleFlightScan({
      originIata: 'SAV',
      destIata: 'ABE',
      baseStartDate: '2027-01-23',
      baseEndDate: '2027-01-27',
      fallbackNights: 4,
      travelers: 2,
      maxStops: 1,
      baselineResponse: baseline,
      quotaStatus: makeQuotaStatus({ remainingThisWeek: 40 }),
      fetchImpl: mockFetch,
      storage,
      nowMs,
      todayIso: '2026-12-24',
    });

    expect(fetchedUrls).toHaveLength(4);
    expect(liveResult.creditsUsed).toBe(4);
    expect(liveResult.fromCache).toBe(false);
    expect(liveResult.windows).toHaveLength(5);
    expect(liveResult.windows.find((w) => w.offsetDays === 0)?.source).toBe('baseline');
    expect(liveResult.windows.find((w) => w.offsetDays === -3)?.priceInsights?.priceLevel).toBe(
      'low',
    );
    expect(liveResult.windows.find((w) => w.offsetDays === 7)?.priceInsights).toBeNull();

    // Revisiting within 6h hits localStorage cache with 0 network calls and 0 credits
    const planAfter = estimateFlexibleScanPlan({
      originIata: 'SAV',
      destIata: 'ABE',
      baseStartDate: '2027-01-23',
      baseEndDate: '2027-01-27',
      fallbackNights: 4,
      travelers: 2,
      maxStops: 1,
      baselineResponse: baseline,
      quotaStatus: makeQuotaStatus({ remainingThisWeek: 36 }),
      storage,
      nowMs: nowMs + 60_000,
      todayIso: '2026-12-24',
    });
    expect(planAfter.estimatedCredits).toBe(0);
    expect(planAfter.cachedScan).not.toBeNull();

    const cachedResult = await runFlexibleFlightScan({
      originIata: 'SAV',
      destIata: 'ABE',
      baseStartDate: '2027-01-23',
      baseEndDate: '2027-01-27',
      fallbackNights: 4,
      travelers: 2,
      maxStops: 1,
      baselineResponse: baseline,
      fetchImpl: mockFetch,
      storage,
      nowMs: nowMs + 60_000,
      todayIso: '2026-12-24',
    });
    expect(fetchedUrls).toHaveLength(4);
    expect(cachedResult.fromCache).toBe(true);
    expect(cachedResult.creditsUsed).toBe(0);

    // Cache invalidates when traveler count, airport pair, trip length, or TTL changes
    expect(
      estimateFlexibleScanPlan({
        originIata: 'SAV',
        destIata: 'ABE',
        baseStartDate: '2027-01-23',
        baseEndDate: '2027-01-27',
        fallbackNights: 4,
        travelers: 1,
        maxStops: 1,
        storage,
        nowMs: nowMs + 60_000,
        todayIso: '2026-12-24',
      }).cachedScan,
    ).toBeNull();

    expect(
      estimateFlexibleScanPlan({
        originIata: 'CHS',
        destIata: 'PHL',
        baseStartDate: '2027-01-23',
        baseEndDate: '2027-01-27',
        fallbackNights: 4,
        travelers: 2,
        maxStops: 1,
        storage,
        nowMs: nowMs + 60_000,
        todayIso: '2026-12-24',
      }).cachedScan,
    ).toBeNull();

    expect(
      estimateFlexibleScanPlan({
        originIata: 'SAV',
        destIata: 'ABE',
        baseStartDate: '2027-01-23',
        baseEndDate: '2027-01-29',
        fallbackNights: 6,
        travelers: 2,
        maxStops: 1,
        storage,
        nowMs: nowMs + 60_000,
        todayIso: '2026-12-24',
      }).cachedScan,
    ).toBeNull();

    expect(
      estimateFlexibleScanPlan({
        originIata: 'SAV',
        destIata: 'ABE',
        baseStartDate: '2027-01-23',
        baseEndDate: '2027-01-27',
        fallbackNights: 4,
        travelers: 2,
        maxStops: 1,
        storage,
        nowMs: nowMs + FLEXIBLE_CACHE_TTL_MS + 1000,
        todayIso: '2026-12-24',
      }).cachedScan,
    ).toBeNull();
  });

  it('guards against exhausted/partial weekly quota, stops immediately on mid-scan 429, and handles offline/unconfigured states gracefully', async () => {
    const storage = createMemoryStorage();
    const nowMs = Date.UTC(2026, 11, 24, 15, 0, 0);
    let networkCalls = 0;

    const failIfCalledFetch: typeof fetch = async () => {
      networkCalls += 1;
      throw new Error('Should not have been called');
    };

    // 1. Pre-flight weekly quota exhausted -> 0 network calls
    const exhaustedResult = await runFlexibleFlightScan({
      originIata: 'SAV',
      destIata: 'ABE',
      baseStartDate: '2027-01-23',
      baseEndDate: '2027-01-27',
      fallbackNights: 4,
      travelers: 2,
      maxStops: 1,
      quotaStatus: makeQuotaStatus({
        used: 55,
        weekCeiling: 55,
        remainingThisWeek: 0,
        quotaReached: true,
        nextUnlockDate: '2027-01-08',
      }),
      fetchImpl: failIfCalledFetch,
      storage,
      nowMs,
      todayIso: '2026-12-24',
    });
    expect(networkCalls).toBe(0);
    expect(exhaustedResult.creditsUsed).toBe(0);
    expect(exhaustedResult.quotaNotice?.code).toBe('WEEKLY_QUOTA_REACHED');
    expect(exhaustedResult.quotaNotice?.nextUnlockDate).toBe('2027-01-08');

    // 2. Offline -> 0 network calls
    const offlineResult = await runFlexibleFlightScan({
      originIata: 'SAV',
      destIata: 'ABE',
      baseStartDate: '2027-01-23',
      baseEndDate: '2027-01-27',
      fallbackNights: 4,
      travelers: 2,
      maxStops: 1,
      isOffline: true,
      fetchImpl: failIfCalledFetch,
      storage,
      nowMs,
      todayIso: '2026-12-24',
    });
    expect(networkCalls).toBe(0);
    expect(offlineResult.statusMessage).toContain('offline');

    // 3. Partial remaining quota (remainingThisWeek=2) caps live requests at 2
    let partialCalls = 0;
    const partialFetch: typeof fetch = async (input) => {
      partialCalls += 1;
      const parsed = new URL(String(input), 'http://localhost');
      return new Response(
        JSON.stringify(
          makeFlightsResponse({
            outboundDate: parsed.searchParams.get('outbound_date') ?? '',
            returnDate: parsed.searchParams.get('return_date') ?? '',
          }),
        ),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };
    const baseline = makeFlightsResponse({
      outboundDate: '2027-01-23',
      returnDate: '2027-01-27',
    });
    const partialRes = await runFlexibleFlightScan({
      originIata: 'SAV',
      destIata: 'ABE',
      baseStartDate: '2027-01-23',
      baseEndDate: '2027-01-27',
      fallbackNights: 4,
      travelers: 2,
      maxStops: 1,
      baselineResponse: baseline,
      quotaStatus: makeQuotaStatus({ used: 53, weekCeiling: 55, remainingThisWeek: 2 }),
      fetchImpl: partialFetch,
      storage: createMemoryStorage(),
      nowMs,
      todayIso: '2026-12-24',
    });
    expect(partialCalls).toBe(2);
    expect(partialRes.creditsUsed).toBe(2);
    expect(partialRes.windows.filter((w) => w.status === 'quota_reached')).toHaveLength(2);

    // 4. Mid-scan HTTP 429 stops immediately without firing remaining shifted calls
    let midScanCalls = 0;
    const midScan429Fetch: typeof fetch = async (input) => {
      midScanCalls += 1;
      const parsed = new URL(String(input), 'http://localhost');
      const outboundDate = parsed.searchParams.get('outbound_date') ?? '';
      const returnDate = parsed.searchParams.get('return_date') ?? '';
      if (midScanCalls === 2) {
        return new Response(
          JSON.stringify(
            makeFlightsResponse({
              outboundDate,
              returnDate,
              status: 'quota_reached',
              code: 'WEEKLY_QUOTA_REACHED',
              nextUnlockDate: '2026-12-08',
              itineraries: [],
            }),
          ),
          { status: 429, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify(makeFlightsResponse({ outboundDate, returnDate })),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const partialQuotaStorage = createMemoryStorage();
    const midScanResult = await runFlexibleFlightScan({
      originIata: 'SAV',
      destIata: 'ABE',
      baseStartDate: '2027-01-23',
      baseEndDate: '2027-01-27',
      fallbackNights: 4,
      travelers: 2,
      maxStops: 1,
      baselineResponse: baseline,
      fetchImpl: midScan429Fetch,
      storage: partialQuotaStorage,
      nowMs,
      todayIso: '2026-12-24',
    });
    expect(midScanCalls).toBe(2); // 1st ok, 2nd 429 -> immediately stops (never calls 3rd or 4th)
    expect(midScanResult.creditsUsed).toBe(1);
    expect(midScanResult.quotaNotice?.code).toBe('WEEKLY_QUOTA_REACHED');
    expect(midScanResult.windows.find((w) => w.offsetDays === -7)?.status).toBe('ok');
    expect(midScanResult.windows.find((w) => w.offsetDays === -3)?.status).toBe('quota_reached');
    expect(midScanResult.windows.find((w) => w.offsetDays === 3)?.status).toBe('quota_reached');
    expect(midScanResult.windows.find((w) => w.offsetDays === 7)?.status).toBe('quota_reached');

    // Partial quota-truncated scan must NOT poison the flexible scan cache
    const cacheKey = buildFlexibleScanCacheKey({
      originIata: 'SAV',
      destIata: 'ABE',
      baseStartDate: '2027-01-23',
      baseEndDate: '2027-01-27',
      tripLengthDays: 4,
      travelers: 2,
      maxStops: 1,
    });
    expect(
      readFlexibleScanCache({ cacheKey, maxStops: 1, storage: partialQuotaStorage }),
    ).toBeNull();

    // 5. Unconfigured proxy stops after 1 probe instead of fanning out
    let unconfigCalls = 0;
    const unconfigFetch: typeof fetch = async (input) => {
      unconfigCalls += 1;
      const parsed = new URL(String(input), 'http://localhost');
      return new Response(
        JSON.stringify(
          makeFlightsResponse({
            outboundDate: parsed.searchParams.get('outbound_date') ?? '',
            returnDate: parsed.searchParams.get('return_date') ?? '',
            status: 'unconfigured',
            itineraries: [],
            message: 'SERPAPI_KEY is not configured.',
          }),
        ),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };
    const unconfigRes = await runFlexibleFlightScan({
      originIata: 'SAV',
      destIata: 'ABE',
      baseStartDate: '2027-01-23',
      baseEndDate: '2027-01-27',
      fallbackNights: 4,
      travelers: 2,
      maxStops: 1,
      fetchImpl: unconfigFetch,
      storage: createMemoryStorage(),
      nowMs,
      todayIso: '2026-12-24',
    });
    expect(unconfigCalls).toBe(1);
    expect(unconfigRes.creditsUsed).toBe(0);
    expect(unconfigRes.statusMessage).toContain('SERPAPI_KEY');
  });

  it('enforces maxStops and 900-minute duration caps on live selection and localStorage cache sanitization', () => {
    const resp = makeFlightsResponse({
      outboundDate: '2027-02-10',
      returnDate: '2027-02-14',
      itineraries: [
        makeItinerary({
          id: 'three_stop',
          stops: 3,
          stopsLabel: '3 stops',
          oneWayDurationMinutes: 420,
          totalPartyFareUsd: 180,
          farePerPersonUsd: 90,
        }),
        makeItinerary({
          id: 'overnight_960m',
          stops: 1,
          stopsLabel: '1 stop',
          oneWayDurationMinutes: 960,
          totalPartyFareUsd: 210,
          farePerPersonUsd: 105,
        }),
        makeItinerary({
          id: 'two_stop_valid',
          stops: 2,
          stopsLabel: '2 stops',
          oneWayDurationMinutes: 450,
          totalPartyFareUsd: 310,
          farePerPersonUsd: 155,
        }),
        makeItinerary({
          id: 'one_stop_valid',
          stops: 1,
          stopsLabel: '1 stop',
          oneWayDurationMinutes: 260,
          totalPartyFareUsd: 390,
          farePerPersonUsd: 195,
        }),
        makeItinerary({
          id: 'nonstop_valid',
          stops: 0,
          stopsLabel: 'Nonstop',
          oneWayDurationMinutes: 125,
          totalPartyFareUsd: 520,
          farePerPersonUsd: 260,
        }),
      ],
    });

    expect(pickBestEligibleItinerary(resp, 0, 900)?.id).toBe('nonstop_valid');
    expect(pickBestEligibleItinerary(resp, 1, 900)?.id).toBe('one_stop_valid');
    expect(pickBestEligibleItinerary(resp, 2, 900)?.id).toBe('two_stop_valid');

    // Cache sanitization strips any persisted itinerary that exceeds maxStops or 900 min
    const storage = createMemoryStorage();
    const nowMs = Date.UTC(2026, 11, 24, 15, 0, 0);
    const cacheKey = buildFlexibleScanCacheKey({
      originIata: 'SAV',
      destIata: 'ABE',
      baseStartDate: '2027-02-10',
      baseEndDate: '2027-02-14',
      tripLengthDays: 4,
      travelers: 2,
      maxStops: 1,
    });
    storage.setItem(
      `${FLEXIBLE_CACHE_PREFIX}${cacheKey}`,
      JSON.stringify({
        savedAt: nowMs,
        data: {
          cacheKey,
          originIata: 'SAV',
          destIata: 'ABE',
          baseStartDate: '2027-02-10',
          baseEndDate: '2027-02-14',
          tripLengthDays: 4,
          travelers: 2,
          maxStops: 1,
          maxDurationMinutes: 900,
          checkedAt: new Date(nowMs).toISOString(),
          fromCache: false,
          creditsUsed: 4,
          quotaNotice: null,
          statusMessage: null,
          windows: [
            {
              offsetDays: -7,
              label: '-7 days',
              outboundDate: '2027-02-03',
              returnDate: '2027-02-07',
              tripLengthDays: 4,
              status: 'ok',
              source: 'live',
              fetchedAt: new Date(nowMs).toISOString(),
              bestItinerary: makeItinerary({
                id: 'bad_duration',
                stops: 1,
                oneWayDurationMinutes: 950,
                totalPartyFareUsd: 220,
              }),
              estimatedTotalFareUsd: 220,
              estimatedFarePerPersonUsd: 110,
              stopsLabel: '1 stop',
              oneWayDurationMinutes: 950,
              airlineName: 'Spirit',
              priceInsights: null,
              message: null,
            },
            {
              offsetDays: 3,
              label: '+3 days',
              outboundDate: '2027-02-13',
              returnDate: '2027-02-17',
              tripLengthDays: 4,
              status: 'ok',
              source: 'live',
              fetchedAt: new Date(nowMs).toISOString(),
              bestItinerary: makeItinerary({
                id: 'good_one_stop',
                stops: 1,
                oneWayDurationMinutes: 210,
                totalPartyFareUsd: 420,
              }),
              estimatedTotalFareUsd: 420,
              estimatedFarePerPersonUsd: 210,
              stopsLabel: '1 stop',
              oneWayDurationMinutes: 210,
              airlineName: 'American Airlines',
              priceInsights: null,
              message: null,
            },
          ],
        },
      }),
    );

    const sanitized = readFlexibleScanCache({
      cacheKey,
      maxStops: 1,
      maxDurationMinutes: 900,
      storage,
      nowMs: nowMs + 10_000,
    });
    expect(sanitized).not.toBeNull();
    expect(sanitized!.windows[0].status).toBe('empty');
    expect(sanitized!.windows[0].bestItinerary).toBeNull();
    expect(sanitized!.windows[0].estimatedTotalFareUsd).toBeNull();
    expect(sanitized!.windows[1].status).toBe('ok');
    expect(sanitized!.windows[1].estimatedTotalFareUsd).toBe(420);
  });

  it('preserves airports, shifted dates, and 1- vs 2-traveler counts in Google Flights tracking deep links', () => {
    const soloUrl = buildGoogleFlightsUrl({
      originIata: 'SAV',
      destIata: 'ABE',
      startDate: '2027-01-20',
      endDate: '2027-01-24',
      nights: 4,
      travelers: 1,
    });
    expect(soloUrl).toContain('SAV');
    expect(soloUrl).toContain('ABE');
    expect(soloUrl).toContain('2027-01-20');
    expect(soloUrl).toContain('2027-01-24');
    expect(soloUrl).toContain('1+adult');
    expect(soloUrl).not.toContain('2+adults');

    const pairUrl = buildGoogleFlightsUrl({
      originIata: 'SAV',
      destIata: 'ABE',
      startDate: '2027-01-20',
      endDate: '2027-01-24',
      nights: 4,
      travelers: 2,
    });
    expect(pairUrl).toContain('2+adults');
  });

  it('validates maxDurationMinutes, travelClass, and stop tier strictly in matchesBaselineResponse', () => {
    const valid = makeFlightsResponse({
      outboundDate: '2027-01-23',
      returnDate: '2027-01-27',
      stops: 2,
    });
    expect(
      matchesBaselineResponse({
        baselineResponse: valid,
        originIata: 'SAV',
        destIata: 'ABE',
        outboundDate: '2027-01-23',
        returnDate: '2027-01-27',
        travelers: 2,
        maxStops: 1,
        maxDurationMinutes: 900,
      }),
    ).not.toBeNull();

    // Rejects mismatched or undefined maxDurationMinutes
    expect(
      matchesBaselineResponse({
        baselineResponse: { ...valid, maxDurationMinutes: 360 },
        originIata: 'SAV',
        destIata: 'ABE',
        outboundDate: '2027-01-23',
        returnDate: '2027-01-27',
        travelers: 2,
        maxStops: 1,
        maxDurationMinutes: 900,
      }),
    ).toBeNull();
    expect(
      matchesBaselineResponse({
        baselineResponse: { ...valid, maxDurationMinutes: undefined },
        originIata: 'SAV',
        destIata: 'ABE',
        outboundDate: '2027-01-23',
        returnDate: '2027-01-27',
        travelers: 2,
        maxStops: 1,
        maxDurationMinutes: 900,
      }),
    ).toBeNull();

    // Rejects mismatched travelClass
    expect(
      matchesBaselineResponse({
        baselineResponse: { ...valid, travelClass: 3 },
        originIata: 'SAV',
        destIata: 'ABE',
        outboundDate: '2027-01-23',
        returnDate: '2027-01-27',
        travelers: 2,
        maxStops: 1,
        maxDurationMinutes: 900,
      }),
    ).toBeNull();

    // Rejects looser stops=3 when maxStops=1
    expect(
      matchesBaselineResponse({
        baselineResponse: { ...valid, stops: 3 },
        originIata: 'SAV',
        destIata: 'ABE',
        outboundDate: '2027-01-23',
        returnDate: '2027-01-27',
        travelers: 2,
        maxStops: 1,
        maxDurationMinutes: 900,
      }),
    ).toBeNull();
  });

  it('prunes expired and excess flex cache entries, clears flex cache on Refresh Live Data, and uses local date for todayIso', () => {
    // Local date helper formats local calendar fields (not UTC rollover)
    const localEvening = new Date(2026, 11, 24, 22, 30, 0);
    expect(formatIsoDateLocal(localEvening)).toBe('2026-12-24');

    const storage = createMemoryStorage();
    const baseNow = Date.UTC(2026, 11, 24, 15, 0, 0);

    // Seed an expired entry
    storage.setItem(
      `${FLEXIBLE_CACHE_PREFIX}EXPIRED:KEY`,
      JSON.stringify({
        savedAt: baseNow - FLEXIBLE_CACHE_TTL_MS - 10_000,
        data: { cacheKey: 'EXPIRED:KEY', windows: [] },
      }),
    );

    // Write MAX_FLEXIBLE_CACHE_ENTRIES + 3 valid entries -> expired removed + capped to MAX_FLEXIBLE_CACHE_ENTRIES
    for (let i = 0; i < MAX_FLEXIBLE_CACHE_ENTRIES + 3; i += 1) {
      const key = `SAV->ABE:2027-02-${String(i + 1).padStart(2, '0')}:2027-02-${String(i + 5).padStart(2, '0')}:4d:2a:s1:d900`;
      writeFlexibleScanCache(
        {
          cacheKey: key,
          originIata: 'SAV',
          destIata: 'ABE',
          baseStartDate: `2027-02-${String(i + 1).padStart(2, '0')}`,
          baseEndDate: `2027-02-${String(i + 5).padStart(2, '0')}`,
          tripLengthDays: 4,
          travelers: 2,
          maxStops: 1,
          maxDurationMinutes: 900,
          checkedAt: new Date(baseNow + i * 1000).toISOString(),
          fromCache: false,
          creditsUsed: 4,
          windows: [],
          quotaNotice: null,
          statusMessage: null,
        },
        storage,
        baseNow + i * 1000,
      );
    }

    expect(storage.getItem(`${FLEXIBLE_CACHE_PREFIX}EXPIRED:KEY`)).toBeNull();
    let flexCount = 0;
    for (let i = 0; i < storage.length; i += 1) {
      if (storage.key(i)?.startsWith(FLEXIBLE_CACHE_PREFIX)) flexCount += 1;
    }
    expect(flexCount).toBe(MAX_FLEXIBLE_CACHE_ENTRIES);

    // clearLiveBrowserCache (used by Refresh Live Data) also clears flex cache entries
    clearLiveBrowserCache(storage);
    let remainingAfterClear = 0;
    for (let i = 0; i < storage.length; i += 1) {
      if (storage.key(i)?.startsWith(FLEXIBLE_CACHE_PREFIX)) remainingAfterClear += 1;
    }
    expect(remainingAfterClear).toBe(0);
    clearFlexibleScanCache(storage);
  });

  it('supports forceRefresh, keeps server-cached hits out of effectiveLiveBudget, and rehydrates partial 429 windows with 0 calls', async () => {
    const storage = createMemoryStorage();
    const nowMs = Date.UTC(2026, 11, 24, 15, 0, 0);
    const baseline = makeFlightsResponse({
      outboundDate: '2027-01-23',
      returnDate: '2027-01-27',
    });

    // Server returns cached=true for first 2 windows and live for next 2 with remainingThisWeek=2 -> all 4 succeed
    let calls = 0;
    const mixedServerCacheFetch: typeof fetch = async (input) => {
      calls += 1;
      const parsed = new URL(String(input), 'http://localhost');
      const outboundDate = parsed.searchParams.get('outbound_date') ?? '';
      const returnDate = parsed.searchParams.get('return_date') ?? '';
      return new Response(
        JSON.stringify(
          makeFlightsResponse({
            outboundDate,
            returnDate,
            cached: calls <= 2,
          }),
        ),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const res = await runFlexibleFlightScan({
      originIata: 'SAV',
      destIata: 'ABE',
      baseStartDate: '2027-01-23',
      baseEndDate: '2027-01-27',
      fallbackNights: 4,
      travelers: 2,
      maxStops: 1,
      baselineResponse: baseline,
      quotaStatus: makeQuotaStatus({ used: 53, weekCeiling: 55, remainingThisWeek: 2 }),
      fetchImpl: mixedServerCacheFetch,
      storage,
      nowMs,
      todayIso: '2026-12-24',
    });
    expect(calls).toBe(4);
    expect(res.creditsUsed).toBe(2);
    expect(res.windows.filter((w) => w.status === 'ok')).toHaveLength(5);

    // forceRefresh bypasses both flex cache and per-date cache while still respecting remainingThisWeek=1
    let forceCalls = 0;
    const forceFetch: typeof fetch = async (input) => {
      forceCalls += 1;
      const parsed = new URL(String(input), 'http://localhost');
      return new Response(
        JSON.stringify(
          makeFlightsResponse({
            outboundDate: parsed.searchParams.get('outbound_date') ?? '',
            returnDate: parsed.searchParams.get('return_date') ?? '',
            cached: false,
          }),
        ),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };
    const forcedRes = await runFlexibleFlightScan({
      originIata: 'SAV',
      destIata: 'ABE',
      baseStartDate: '2027-01-23',
      baseEndDate: '2027-01-27',
      fallbackNights: 4,
      travelers: 2,
      maxStops: 1,
      baselineResponse: baseline,
      quotaStatus: makeQuotaStatus({ used: 54, weekCeiling: 55, remainingThisWeek: 1 }),
      forceRefresh: true,
      fetchImpl: forceFetch,
      storage,
      nowMs: nowMs + 60_000,
      todayIso: '2026-12-24',
    });
    expect(forceCalls).toBe(1);
    expect(forcedRes.creditsUsed).toBe(1);
    expect(forcedRes.quotaNotice?.code).toBe('WEEKLY_QUOTA_REACHED');

    // Partial 429 windows saved in live_cache_v3 rehydrate at 0 calls + preserve uncachedWindowCount under exhausted quota
    const partialStorage = createMemoryStorage();
    let seq = 0;
    const partial429Fetch: typeof fetch = async (input) => {
      seq += 1;
      const parsed = new URL(String(input), 'http://localhost');
      const outboundDate = parsed.searchParams.get('outbound_date') ?? '';
      const returnDate = parsed.searchParams.get('return_date') ?? '';
      if (seq === 2) {
        return new Response(
          JSON.stringify(
            makeFlightsResponse({
              outboundDate,
              returnDate,
              status: 'quota_reached',
              code: 'WEEKLY_QUOTA_REACHED',
              nextUnlockDate: '2027-01-08',
              itineraries: [],
            }),
          ),
          { status: 429, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify(makeFlightsResponse({ outboundDate, returnDate })),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    await runFlexibleFlightScan({
      originIata: 'SAV',
      destIata: 'ABE',
      baseStartDate: '2027-01-23',
      baseEndDate: '2027-01-27',
      fallbackNights: 4,
      travelers: 2,
      maxStops: 1,
      baselineResponse: baseline,
      fetchImpl: partial429Fetch,
      storage: partialStorage,
      nowMs,
      todayIso: '2026-12-24',
    });

    // Already-fetched -7d window is retrievable directly from per-date cache for 0-credit Use These Dates handoff
    expect(
      getCachedLiveFlights({
        departureId: 'SAV',
        arrivalId: 'ABE',
        outboundDate: '2027-01-16',
        returnDate: '2027-01-20',
        adults: 2,
        stops: 2,
        maxDurationMinutes: 900,
        storage: partialStorage,
        nowMs: nowMs + 5000,
      })?.status,
    ).toBe('ok');

    const exhaustedQuota = makeQuotaStatus({
      used: 55,
      weekCeiling: 55,
      remainingThisWeek: 0,
      quotaReached: true,
    });
    const planAfterPartial = estimateFlexibleScanPlan({
      originIata: 'SAV',
      destIata: 'ABE',
      baseStartDate: '2027-01-23',
      baseEndDate: '2027-01-27',
      fallbackNights: 4,
      travelers: 2,
      maxStops: 1,
      baselineResponse: baseline,
      quotaStatus: exhaustedQuota,
      storage: partialStorage,
      nowMs: nowMs + 5000,
      todayIso: '2026-12-24',
    });
    expect(planAfterPartial.cachedShiftedWindowCount).toBe(1);
    expect(planAfterPartial.uncachedWindowCount).toBe(3);
    expect(planAfterPartial.estimatedCredits).toBe(0);
    expect(planAfterPartial.quotaExhausted).toBe(true);

    const rehydrated = rehydratePartialFlexibleScan({
      originIata: 'SAV',
      destIata: 'ABE',
      baseStartDate: '2027-01-23',
      baseEndDate: '2027-01-27',
      fallbackNights: 4,
      travelers: 2,
      maxStops: 1,
      baselineResponse: baseline,
      quotaStatus: exhaustedQuota,
      storage: partialStorage,
      nowMs: nowMs + 5000,
      todayIso: '2026-12-24',
    });
    expect(rehydrated).not.toBeNull();
    expect(rehydrated!.creditsUsed).toBe(0);
    expect(rehydrated!.windows.find((w) => w.offsetDays === -7)?.status).toBe('ok');
    expect(rehydrated!.windows.find((w) => w.offsetDays === -3)?.status).toBe('quota_reached');
  });
});
