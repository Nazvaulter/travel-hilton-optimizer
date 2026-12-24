import { describe, expect, it } from 'vitest';
import {
  US_AIRPORTS,
  findNearestAirports,
  haversineMiles,
  resolveLocalPlaceFallback,
} from '../data/usAirports';
import {
  buildAaaGasPricesUrl,
  buildGoogleFlightsUrl,
  buildGoogleMapsRouteUrl,
  buildHiltonSearchUrl,
} from './deepLinks';
import {
  FUEL_GRADE_MULTIPLIERS,
  computeRegionalFallbackGasPrice,
  getStateGasProfile,
  resolveRouteGasPrice,
} from './gasPriceService';
import {
  MAX_NEARBY_HILTONS_ENTRIES,
  NEARBY_HILTONS_CACHE_PREFIX,
  NEARBY_HILTONS_TTL_MS,
  estimateAirportGroundTransferHoursRT,
  fetchNearbyHiltons,
  getCachedNearbyHiltons,
} from './liveDataClient';
import {
  calculateRouteBetweenPlaces,
  extractUsStateCode,
  reverseGeocodeCoordinates,
} from './locationRouteService';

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

describe('Live Location, Airports, Gas Pricing & Deep-Link Services', () => {
  it('bundles ~100+ U.S. airports and resolves Bluffton SC and Allentown PA nearest airports accurately', () => {
    expect(US_AIRPORTS.length).toBeGreaterThanOrEqual(100);
    for (const code of ['PHL', 'ABE', 'EWR', 'SAV', 'HHH', 'CHS', 'CLT', 'JAX', 'BWI', 'DCA', 'IAD']) {
      expect(US_AIRPORTS.some((a) => a.iata === code)).toBe(true);
    }

    const bluffton = resolveLocalPlaceFallback('Bluffton, SC');
    expect(bluffton).not.toBeNull();
    const blufftonAirports = findNearestAirports(bluffton!.lat, bluffton!.lng, 3);
    expect(blufftonAirports.map((m) => m.airport.iata)).toEqual(['HHH', 'SAV', 'CHS']);

    const allentown = resolveLocalPlaceFallback('Allentown, PA');
    expect(allentown).not.toBeNull();
    const allentownAirports = findNearestAirports(allentown!.lat, allentown!.lng, 4);
    expect(allentownAirports.slice(0, 3).map((m) => m.airport.iata)).toEqual(['ABE', 'TTN', 'PHL']);
    expect(allentownAirports.map((m) => m.airport.iata)).toEqual(['ABE', 'TTN', 'PHL', 'EWR']);

    // Switching from SAV->ABE (~25 mi total) to CHS->EWR (~160 mi total) increases ground transfer hours
    const transferClose = estimateAirportGroundTransferHoursRT(
      bluffton!.lat,
      bluffton!.lng,
      'SAV',
      allentown!.lat,
      allentown!.lng,
      'ABE',
    );
    const transferFar = estimateAirportGroundTransferHoursRT(
      bluffton!.lat,
      bluffton!.lng,
      'CHS',
      allentown!.lat,
      allentown!.lng,
      'EWR',
    );
    expect(transferFar).toBeGreaterThan(transferClose + 4);

    // Distance between ATL and CHS is ~259 straight miles
    const straight = haversineMiles(33.749, -84.388, 32.7765, -79.9311);
    expect(straight).toBeGreaterThan(245);
    expect(straight).toBeLessThan(275);
  });

  it('maps states to PADD regions, averages multi-state gas prices, and applies fuel grade multipliers', () => {
    expect(getStateGasProfile('PA')?.paddLabel).toBe('PADD 1B');
    expect(getStateGasProfile('PA')?.eiaPaddDuoarea).toBe('R1Y');
    expect(getStateGasProfile('SC')?.paddLabel).toBe('PADD 1C');
    expect(getStateGasProfile('SC')?.eiaPaddDuoarea).toBe('R1Z');

    const paScRegular = computeRegionalFallbackGasPrice('PA', 'SC', 'regular');
    const paBase = getStateGasProfile('PA')!.baselineRegularUsd;
    const scBase = getStateGasProfile('SC')!.baselineRegularUsd;
    const expectedAvg = Number(((paBase + scBase) / 2).toFixed(2));

    expect(paScRegular.source).toBe('regional_estimate');
    expect(paScRegular.pricePerGallon).toBe(expectedAvg);
    expect(paScRegular.provenanceLabel).toBe('REGIONAL BASELINE (SET EIA KEY FOR LIVE)');

    const paScPremium = computeRegionalFallbackGasPrice('PA', 'SC', 'premium');
    expect(paScPremium.pricePerGallon).toBe(
      Number((((paBase + scBase) / 2) * FUEL_GRADE_MULTIPLIERS.premium).toFixed(2)),
    );
    expect(paScPremium.provenanceLabel).toBe(
      'REGIONAL BASELINE (SET EIA KEY FOR LIVE) · PREMIUM',
    );
  });

  it('uses EIA Open Data API v2 with 6h caching when key is provided and falls back cleanly on network failure', async () => {
    const memoryStorage = createMemoryStorage();
    let fetchCalls = 0;

    const mockEiaFetch: typeof fetch = async () => {
      fetchCalls += 1;
      return new Response(
        JSON.stringify({
          response: {
            data: [
              { period: '2026-12-07', duoarea: 'R1Y', value: '3.40' },
              { period: '2026-12-07', duoarea: 'R1Z', value: '3.00' },
              { period: '2026-12-07', duoarea: 'NUS', value: '3.20' },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const liveRes = await resolveRouteGasPrice({
      originState: 'PA',
      destState: 'SC',
      fuelGrade: 'regular',
      apiKeyOverride: 'test-eia-key',
      fetchImpl: mockEiaFetch,
      storage: memoryStorage,
      nowMs: 1_000_000,
    });

    expect(fetchCalls).toBe(1);
    expect(liveRes.source).toBe('eia_live');
    expect(liveRes.pricePerGallon).toBe(3.2);
    expect(liveRes.provenanceLabel).toBe('LIVE · EIA WEEKLY (DEC 2026) · PADD 1B/1C');

    // Second call within 6h must hit local cache without calling fetch again
    const cachedMidgrade = await resolveRouteGasPrice({
      originState: 'PA',
      destState: 'SC',
      fuelGrade: 'midgrade',
      apiKeyOverride: 'test-eia-key',
      fetchImpl: mockEiaFetch,
      storage: memoryStorage,
      nowMs: 2_000_000,
    });
    expect(fetchCalls).toBe(1);
    expect(cachedMidgrade.pricePerGallon).toBe(
      Number((3.2 * FUEL_GRADE_MULTIPLIERS.midgrade).toFixed(2)),
    );

    // Failed EIA network call falls back silently to regional baseline
    const failingFetch: typeof fetch = async () => {
      throw new Error('Network error');
    };
    const fallbackRes = await resolveRouteGasPrice({
      originState: 'GA',
      destState: 'SC',
      fuelGrade: 'regular',
      apiKeyOverride: 'test-eia-key',
      bypassCache: true,
      fetchImpl: failingFetch,
      storage: createMemoryStorage(),
    });
    expect(fallbackRes.source).toBe('regional_estimate');
    expect(fallbackRes.provenanceLabel).toBe('REGIONAL BASELINE (SET EIA KEY FOR LIVE)');
  });

  it('falls back gracefully to 1.18x Haversine @ 60 mph when Nominatim or OSRM fails', async () => {
    const failingFetch: typeof fetch = async () => {
      throw new Error('Timeout');
    };

    const route = await calculateRouteBetweenPlaces({
      originQuery: 'Bluffton, SC',
      destQuery: 'Allentown, PA',
      fetchImpl: failingFetch,
    });

    expect(route).not.toBeNull();
    expect(route!.source).toBe('estimated');
    expect(route!.roundTripMiles).toBeGreaterThan(1400);
    expect(route!.roundTripMiles).toBeLessThan(1700);
    expect(route!.recommendedOriginIata).toBe('HHH');
    expect(route!.recommendedDestIata).toBe('ABE');

    // Reverse geocode fallback resolves nearest city/state
    const rev = await reverseGeocodeCoordinates(39.9526, -75.1652, failingFetch);
    expect(rev.stateCode).toBe('PA');
    expect(rev.formattedName).toContain('PA');
    expect(extractUsStateCode('Savannah, Georgia')).toBe('GA');
    expect(resolveLocalPlaceFallback('PHL')?.stateCode).toBe('PA');
  });

  it('builds pre-filled Google Flights, Google Maps, AAA Gas, and Hilton deep links cleanly', () => {
    const flightsUrl = buildGoogleFlightsUrl({
      originIata: 'SAV',
      destIata: 'ABE',
      startDate: '2026-07-16',
      endDate: '2026-07-20',
      nights: 4,
      travelers: 2,
    });
    expect(flightsUrl).toContain('https://www.google.com/travel/flights');
    expect(flightsUrl).toContain('SAV');
    expect(flightsUrl).toContain('ABE');
    expect(flightsUrl).toContain('2026-07-16');
    expect(flightsUrl).toContain('2026-07-20');
    expect(flightsUrl).toContain('2+adults');

    const mapsUrl = buildGoogleMapsRouteUrl({
      origin: 'Bluffton, SC',
      destination: 'Allentown, PA',
    });
    expect(mapsUrl).toContain('https://www.google.com/maps/dir/');
    expect(mapsUrl).toContain('Bluffton%2C+SC');
    expect(mapsUrl).toContain('Allentown%2C+PA');

    expect(buildAaaGasPricesUrl()).toBe('https://gasprices.aaa.com/state-gas-price-averages/');

    const hiltonPointsUrl = buildHiltonSearchUrl({
      destination: 'Allentown, PA',
      startDate: '2026-07-16',
      endDate: '2026-07-20',
      nights: 4,
      travelers: 2,
      bookingMode: 'points',
    });
    expect(hiltonPointsUrl).toContain('https://www.hilton.com/en/search/');
    expect(hiltonPointsUrl).toContain('arrivalDate=2026-07-16');
    expect(hiltonPointsUrl).toContain('departureDate=2026-07-20');
    expect(hiltonPointsUrl).toContain('numAdults=2');
    expect(hiltonPointsUrl).toContain('redeemPoints=true');
  });

  it('caches client-side Nearby Hiltons in localStorage with 7-day TTL and auto-prunes beyond 15 cities', async () => {
    const storage = createMemoryStorage();
    let fetchCalls = 0;

    const mockFetch: typeof fetch = async (input) => {
      fetchCalls += 1;
      const parsed = new URL(String(input), 'http://localhost');
      const lat = Number(parsed.searchParams.get('lat'));
      const lng = Number(parsed.searchParams.get('lng'));
      return new Response(
        JSON.stringify({
          status: 'ok',
          source: 'curated',
          configured: false,
          fetchedAt: new Date(1_000_000).toISOString(),
          city: parsed.searchParams.get('city') ?? '',
          lat,
          lng,
          radiusMeters: 28000,
          properties: [
            {
              id: `prop_${lat.toFixed(2)}`,
              name: 'Hilton Garden Inn Test',
              brandId: 'hilton_garden_inn',
              brandName: 'Hilton Garden Inn',
              basePointsPerDollar: 10,
              hotelTierId: 'midscale',
              hotelTierLabel: 'Midscale / Extended',
              estimatedCashUsd: 190,
              estimatedPointsPerNight: 45000,
              pointsRangeLabel: '35,000–55,000 pts/nt',
              lat,
              lng,
              distanceMiles: 1.2,
              source: 'curated',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const t0 = 50_000_000;

    const first = await fetchNearbyHiltons({
      lat: 40.6023,
      lng: -75.4714,
      city: 'Allentown, PA',
      fetchImpl: mockFetch,
      storage,
      nowMs: t0,
    });
    expect(fetchCalls).toBe(1);
    expect(first.properties).toHaveLength(1);

    // Slightly shifted coordinates within same 2-decimal cell hit 7-day localStorage cache (0 calls)
    const second = await fetchNearbyHiltons({
      lat: 40.604,
      lng: -75.473,
      city: 'Allentown, PA',
      fetchImpl: mockFetch,
      storage,
      nowMs: t0 + 3 * 24 * 60 * 60 * 1000,
    });
    expect(fetchCalls).toBe(1);
    expect(second.cached).toBe(true);

    // Expires after 7 days
    const expired = getCachedNearbyHiltons({
      lat: 40.6023,
      lng: -75.4714,
      storage,
      nowMs: t0 + NEARBY_HILTONS_TTL_MS + 1000,
    });
    expect(expired).toBeNull();

    // Auto-prunes oldest cities beyond 15 entries
    for (let i = 0; i < MAX_NEARBY_HILTONS_ENTRIES + 4; i += 1) {
      await fetchNearbyHiltons({
        lat: 30 + i * 0.5,
        lng: -90 - i * 0.5,
        city: `City ${i}`,
        fetchImpl: mockFetch,
        storage,
        nowMs: t0 + (i + 1) * 10_000,
      });
    }

    let nearbyKeys = 0;
    for (let i = 0; i < storage.length; i += 1) {
      if (storage.key(i)?.startsWith(NEARBY_HILTONS_CACHE_PREFIX)) {
        nearbyKeys += 1;
      }
    }
    expect(nearbyKeys).toBe(MAX_NEARBY_HILTONS_ENTRIES);
  });
});
