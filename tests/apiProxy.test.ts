import { beforeEach, describe, expect, it } from 'vitest';
import { clearServerCache } from '../api/_lib/serverCache.ts';
import { queryFlightsProxy } from '../api/flights.ts';
import { queryGasProxy } from '../api/gas.ts';
import { queryHotelsProxy } from '../api/hotels.ts';

describe('Server Proxy Handlers (/api/flights, /api/hotels, /api/gas)', () => {
  beforeEach(() => {
    clearServerCache();
  });

  it('handles unconfigured keys gracefully without inventing fake live prices', async () => {
    const flights = await queryFlightsProxy({
      departureId: 'SAV',
      arrivalId: 'ABE',
      outboundDate: '2026-07-16',
      returnDate: '2026-07-20',
      adults: 2,
      apiKey: '',
    });
    expect(flights.configured).toBe(false);
    expect(flights.status).toBe('unconfigured');
    expect(flights.budgetItineraries).toEqual([]);
    expect(flights.standardItineraries).toEqual([]);

    const hotels = await queryHotelsProxy({
      destination: 'Allentown, PA',
      checkInDate: '2026-07-16',
      checkOutDate: '2026-07-20',
      adults: 2,
      apiKey: '',
    });
    expect(hotels.configured).toBe(false);
    expect(hotels.status).toBe('unconfigured');
    expect(hotels.properties).toEqual([]);

    const gas = await queryGasProxy({
      originState: 'SC',
      destState: 'PA',
      fuelGrade: 'regular',
      apiKey: '',
    });
    expect(gas.configured).toBe(false);
    expect(gas.source).toBe('regional_estimate');
    expect(gas.provenanceLabel).toBe('REGIONAL BASELINE (SET EIA KEY FOR LIVE)');
  });

  it('parses SerpApi Google Flights itineraries, divides multi-adult fare per person, classifies ULCC vs Legacy, and caches 6 hours', async () => {
    let fetchCount = 0;
    const mockFetch: typeof fetch = async () => {
      fetchCount += 1;
      return new Response(
        JSON.stringify({
          price_insights: {
            lowest_price: 298,
            price_level: 'low',
            typical_price_range: [340, 560],
          },
          best_flights: [
            {
              price: 656, // Total party fare for 2 adults -> $328/person
              total_duration: 210,
              flights: [
                { airline: 'American', flight_number: 'AA 1842', duration: 95 },
                { airline: 'American', flight_number: 'AA 5120', duration: 60 },
              ],
              layovers: [{ duration: 55, id: 'CLT', name: 'Charlotte' }],
            },
          ],
          other_flights: [
            {
              price: 298, // Total party fare for 2 adults -> $149/person
              total_duration: 120,
              flights: [{ airline: 'Allegiant', flight_number: 'G4 412', duration: 120 }],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const res1 = await queryFlightsProxy({
      departureId: 'SAV',
      arrivalId: 'ABE',
      outboundDate: '2026-07-16',
      returnDate: '2026-07-20',
      adults: 2,
      apiKey: 'serp-test-key',
      fetchImpl: mockFetch,
      nowMs: 1_000_000,
    });

    expect(fetchCount).toBe(1);
    expect(res1.status).toBe('ok');
    expect(res1.cached).toBe(false);
    expect(res1.priceInsights?.priceLevel).toBe('low');

    expect(res1.budgetItineraries[0].carrierId).toBe('allegiant');
    expect(res1.budgetItineraries[0].isUlcc).toBe(true);
    expect(res1.budgetItineraries[0].totalPartyFareUsd).toBe(298);
    expect(res1.budgetItineraries[0].farePerPersonUsd).toBe(149);
    expect(res1.budgetItineraries[0].stopsLabel).toBe('Nonstop');

    expect(res1.standardItineraries[0].carrierId).toBe('american');
    expect(res1.standardItineraries[0].isUlcc).toBe(false);
    expect(res1.standardItineraries[0].totalPartyFareUsd).toBe(656);
    expect(res1.standardItineraries[0].farePerPersonUsd).toBe(328);
    expect(res1.standardItineraries[0].stopsLabel).toBe('1 stop');

    // Cached call within 6h skips upstream fetch
    const res2 = await queryFlightsProxy({
      departureId: 'SAV',
      arrivalId: 'ABE',
      outboundDate: '2026-07-16',
      returnDate: '2026-07-20',
      adults: 2,
      apiKey: 'serp-test-key',
      fetchImpl: mockFetch,
      nowMs: 1_000_000 + 60_000,
    });
    expect(fetchCount).toBe(1);
    expect(res2.cached).toBe(true);

    // Explicit refresh bypasses cache
    await queryFlightsProxy({
      departureId: 'SAV',
      arrivalId: 'ABE',
      outboundDate: '2026-07-16',
      returnDate: '2026-07-20',
      adults: 2,
      refresh: true,
      apiKey: 'serp-test-key',
      fetchImpl: mockFetch,
      nowMs: 1_000_000 + 120_000,
    });
    expect(fetchCount).toBe(2);
  });

  it('filters Google Hotels results to Hilton properties and auto-detects 10x vs 5x 2026 earn tiers', async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          properties: [
            {
              name: 'Hilton Garden Inn Allentown Bethlehem Airport',
              overall_rating: 4.3,
              reviews: 820,
              rate_per_night: { extracted_before_taxes_fees: 168, extracted_lowest: 187 },
              total_rate: { extracted_lowest: 748 },
            },
            {
              name: 'Homewood Suites by Hilton Allentown-West/Fogelsville',
              overall_rating: 4.5,
              reviews: 512,
              rate_per_night: { extracted_before_taxes_fees: 182 },
              total_rate: { extracted_lowest: 810 },
            },
            {
              name: 'Marriott Allentown Valley',
              overall_rating: 4.2,
              reviews: 300,
              rate_per_night: { extracted_before_taxes_fees: 199 },
            },
            {
              name: 'Spark by Hilton Bethlehem',
              overall_rating: 4.0,
              reviews: 140,
              rate_per_night: { extracted_before_taxes_fees: 124 },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );

    const res = await queryHotelsProxy({
      destination: 'Allentown, PA',
      checkInDate: '2026-07-16',
      checkOutDate: '2026-07-20',
      adults: 2,
      apiKey: 'serp-test-key',
      fetchImpl: mockFetch,
    });

    expect(res.status).toBe('ok');
    expect(res.properties).toHaveLength(3); // Marriott excluded
    expect(res.properties[0].brandId).toBe('hilton_garden_inn');
    expect(res.properties[0].basePointsPerDollar).toBe(10);
    expect(res.properties[1].brandId).toBe('homewood_suites');
    expect(res.properties[1].basePointsPerDollar).toBe(5);
    expect(res.properties[2].brandId).toBe('spark');
    expect(res.properties[2].basePointsPerDollar).toBe(5);
  });

  it('queries EIA weekly prices on /api/gas, cites period date, and caches 6 hours', async () => {
    let calls = 0;
    const mockFetch: typeof fetch = async () => {
      calls += 1;
      return new Response(
        JSON.stringify({
          response: {
            data: [
              { period: '2026-12-07', duoarea: 'R1Z', value: '2.96' },
              { period: '2026-12-07', duoarea: 'R1Y', value: '3.40' },
              { period: '2026-12-07', duoarea: 'NUS', value: '3.20' },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const g1 = await queryGasProxy({
      originState: 'SC',
      destState: 'PA',
      fuelGrade: 'regular',
      apiKey: 'eia-test-key',
      fetchImpl: mockFetch,
      nowMs: 5_000_000,
    });

    expect(calls).toBe(1);
    expect(g1.configured).toBe(true);
    expect(g1.source).toBe('eia_live');
    expect(g1.pricePerGallon).toBe(3.18);
    expect(g1.provenanceLabel).toBe('LIVE · EIA WEEKLY (DEC 2026) · PADD 1C/1B');

    const g2 = await queryGasProxy({
      originState: 'SC',
      destState: 'PA',
      fuelGrade: 'premium',
      apiKey: 'eia-test-key',
      fetchImpl: mockFetch,
      nowMs: 5_500_000,
    });
    expect(calls).toBe(1);
    expect(g2.cached).toBe(true);
    expect(g2.pricePerGallon).toBe(Number((3.18 * 1.22).toFixed(2)));
  });
});
