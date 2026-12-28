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
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('serpapi.com/account.json')) {
        return new Response(
          JSON.stringify({
            this_month_usage: 5,
            searches_per_month: 250,
            plan_renewal_date: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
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

  it('supports comma-separated multi-airport departure_id and arrival_id in a single SerpApi call and caches by class', async () => {
    const requestedUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('serpapi.com/account.json')) {
        return new Response(
          JSON.stringify({
            this_month_usage: 5,
            searches_per_month: 250,
            plan_renewal_date: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      requestedUrls.push(url);
      return new Response(
        JSON.stringify({
          best_flights: [
            {
              price: 520,
              total_duration: 195,
              flights: [
                {
                  airline: 'American',
                  flight_number: 'AA 101',
                  duration: 95,
                  departure_airport: { id: 'SAV' },
                  arrival_airport: { id: 'CLT' },
                },
                {
                  airline: 'American',
                  flight_number: 'AA 202',
                  duration: 55,
                  departure_airport: { id: 'CLT' },
                  arrival_airport: { id: 'ABE' },
                },
              ],
            },
          ],
          other_flights: [
            {
              price: 380,
              total_duration: 120,
              flights: [
                {
                  airline: 'Frontier',
                  flight_number: 'F9 404',
                  duration: 120,
                  departure_airport: { id: 'SAV' },
                  arrival_airport: { id: 'PHL' },
                },
              ],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const res = await queryFlightsProxy({
      departureId: 'hhh, sav, chs',
      arrivalId: 'abe, ttn, phl',
      outboundDate: '2026-07-16',
      returnDate: '2026-07-20',
      adults: 2,
      travelClass: 1,
      apiKey: 'serp-test-key',
      fetchImpl: mockFetch,
      nowMs: 2_000_000,
    });

    expect(requestedUrls).toHaveLength(1);
    expect(requestedUrls[0]).toContain('departure_id=HHH%2CSAV%2CCHS');
    expect(requestedUrls[0]).toContain('arrival_id=ABE%2CTTN%2CPHL');
    expect(requestedUrls[0]).toContain('travel_class=1');
    expect(res.departureId).toBe('HHH,SAV,CHS');
    expect(res.arrivalId).toBe('ABE,TTN,PHL');
    expect(res.allItineraries).toHaveLength(2);
    expect(res.allItineraries?.[0].departureAirportId).toBe('SAV');
    expect(res.allItineraries?.[0].arrivalAirportId).toBe('ABE');
    expect(res.allItineraries?.[1].departureAirportId).toBe('SAV');
    expect(res.allItineraries?.[1].arrivalAirportId).toBe('PHL');

    // Same airports/dates/travelers/class hits cache
    const cached = await queryFlightsProxy({
      departureId: 'HHH,SAV,CHS',
      arrivalId: 'ABE,TTN,PHL',
      outboundDate: '2026-07-16',
      returnDate: '2026-07-20',
      adults: 2,
      travelClass: 1,
      apiKey: 'serp-test-key',
      fetchImpl: mockFetch,
      nowMs: 2_060_000,
    });
    expect(requestedUrls).toHaveLength(1);
    expect(cached.cached).toBe(true);

    // Different travelClass uses distinct cache key
    await queryFlightsProxy({
      departureId: 'HHH,SAV,CHS',
      arrivalId: 'ABE,TTN,PHL',
      outboundDate: '2026-07-16',
      returnDate: '2026-07-20',
      adults: 2,
      travelClass: 3,
      apiKey: 'serp-test-key',
      fetchImpl: mockFetch,
      nowMs: 2_060_000,
    });
    expect(requestedUrls).toHaveLength(2);
  });

  it('defaults SerpApi flights to stops=2 & max_duration=900, caches by stops+max_duration, rejects 3-stop flights, and prevents silent duplicates', async () => {
    const requestedUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('serpapi.com/account.json')) {
        return new Response(
          JSON.stringify({
            this_month_usage: 5,
            searches_per_month: 250,
            plan_renewal_date: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      requestedUrls.push(url);
      return new Response(
        JSON.stringify({
          best_flights: [
            {
              price: 520,
              total_duration: 210,
              flights: [
                { airline: 'American', flight_number: 'AA 101', duration: 95 },
                { airline: 'American', flight_number: 'AA 202', duration: 60 },
              ],
              layovers: [{ duration: 55, id: 'CLT', name: 'Charlotte' }],
            },
            {
              price: 680,
              total_duration: 125,
              flights: [{ airline: 'Delta', flight_number: 'DL 900', duration: 125 }],
            },
          ],
          other_flights: [
            {
              // 3-stop flight (4 legs) — MUST always be hard-rejected
              price: 210,
              total_duration: 480,
              flights: [
                { airline: 'Frontier', flight_number: 'F9 1', duration: 60 },
                { airline: 'Frontier', flight_number: 'F9 2', duration: 60 },
                { airline: 'Frontier', flight_number: 'F9 3', duration: 60 },
                { airline: 'Frontier', flight_number: 'F9 4', duration: 60 },
              ],
              layovers: [{ duration: 80 }, { duration: 80 }, { duration: 80 }],
            },
            {
              // Overnight layover exceeding 900 min — MUST be rejected at default max_duration=900
              price: 240,
              total_duration: 1050,
              flights: [
                { airline: 'Spirit', flight_number: 'NK 10', duration: 90 },
                { airline: 'Spirit', flight_number: 'NK 20', duration: 90 },
              ],
              layovers: [{ duration: 870 }],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    // Default call sends stops=2 (never 0) and max_duration=900
    const resDefault = await queryFlightsProxy({
      departureId: 'SAV',
      arrivalId: 'ABE',
      outboundDate: '2027-01-19',
      returnDate: '2027-01-23',
      adults: 2,
      apiKey: 'serp-test-key',
      fetchImpl: mockFetch,
      nowMs: 3_000_000,
    });

    expect(requestedUrls).toHaveLength(1);
    expect(requestedUrls[0]).toContain('stops=2');
    expect(requestedUrls[0]).toContain('max_duration=900');
    expect(resDefault.stops).toBe(2);
    expect(resDefault.maxDurationMinutes).toBe(900);
    // 3-stop Frontier & overnight Spirit rejected; no ULCC remains at <=1 stop
    expect(resDefault.allItineraries?.map((i) => i.carrierId)).toEqual(['american', 'delta']);
    // Distinct nonstop Delta preferred for Fly Standard while Fly Budget gets AA 1-stop with notice
    expect(resDefault.budgetItineraries[0].carrierId).toBe('american');
    expect(resDefault.standardItineraries[0].carrierId).toBe('delta');
    expect(resDefault.standardItineraries[0].stops).toBe(0);
    expect(resDefault.budgetSlotNotice).toBe('No budget airline at 1 stop max — showing next lowest');

    // Passing stops=0 normalizes to stops=2 and hits cache (never sends stops=0)
    const resZeroNormalized = await queryFlightsProxy({
      departureId: 'SAV',
      arrivalId: 'ABE',
      outboundDate: '2027-01-19',
      returnDate: '2027-01-23',
      adults: 2,
      stops: 0,
      apiKey: 'serp-test-key',
      fetchImpl: mockFetch,
      nowMs: 3_005_000,
    });
    expect(requestedUrls).toHaveLength(1);
    expect(resZeroNormalized.cached).toBe(true);
    expect(resZeroNormalized.stops).toBe(2);

    // Switching up to stops=3 (<=2 stops) uses a distinct cache key and still hard-rejects 3-stop Frontier
    const resTwoStops = await queryFlightsProxy({
      departureId: 'SAV',
      arrivalId: 'ABE',
      outboundDate: '2027-01-19',
      returnDate: '2027-01-23',
      adults: 2,
      stops: 3,
      apiKey: 'serp-test-key',
      fetchImpl: mockFetch,
      nowMs: 3_010_000,
    });
    expect(requestedUrls).toHaveLength(2);
    expect(requestedUrls[1]).toContain('stops=3');
    expect(resTwoStops.allItineraries?.every((i) => i.stops <= 2)).toBe(true);

    // Switching to stops=1 (Nonstop only) filters down to Delta nonstop only and uses separate cache key
    const resNonstop = await queryFlightsProxy({
      departureId: 'SAV',
      arrivalId: 'ABE',
      outboundDate: '2027-01-19',
      returnDate: '2027-01-23',
      adults: 2,
      stops: 1,
      apiKey: 'serp-test-key',
      fetchImpl: mockFetch,
      nowMs: 3_015_000,
    });
    expect(requestedUrls).toHaveLength(3);
    expect(requestedUrls[2]).toContain('stops=1');
    expect(resNonstop.allItineraries).toHaveLength(1);
    expect(resNonstop.allItineraries?.[0].carrierId).toBe('delta');
    expect(resNonstop.budgetSlotNotice).toBe('Same flight · no budget airline (Nonstop)');

    // Different maxDurationMinutes uses a separate cache key
    await queryFlightsProxy({
      departureId: 'SAV',
      arrivalId: 'ABE',
      outboundDate: '2027-01-19',
      returnDate: '2027-01-23',
      adults: 2,
      stops: 2,
      maxDurationMinutes: 600,
      apiKey: 'serp-test-key',
      fetchImpl: mockFetch,
      nowMs: 3_020_000,
    });
    expect(requestedUrls).toHaveLength(4);
    expect(requestedUrls[3]).toContain('max_duration=600');
  });

  it('parses google_flights price_insights levels (low/typical/high) and ignores invalid zero ranges', async () => {
    const cases: Array<{
      rawLevel: string;
      expectedLevel: 'low' | 'typical' | 'high';
      rawRange: [number, number];
      expectedRange: [number, number] | null;
      dep: string;
    }> = [
      { rawLevel: 'low', expectedLevel: 'low', rawRange: [340, 560], expectedRange: [340, 560], dep: 'SAV' },
      { rawLevel: 'typical', expectedLevel: 'typical', rawRange: [410, 620], expectedRange: [410, 620], dep: 'CHS' },
      { rawLevel: 'high', expectedLevel: 'high', rawRange: [0, 0], expectedRange: null, dep: 'HHH' },
    ];

    for (const c of cases) {
      const mockFetch: typeof fetch = async (input) => {
        if (String(input).includes('serpapi.com/account.json')) {
          return new Response(
            JSON.stringify({ this_month_usage: 2, searches_per_month: 250, plan_renewal_date: null }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            price_insights: {
              lowest_price: 380,
              price_level: c.rawLevel,
              typical_price_range: c.rawRange,
            },
            best_flights: [
              {
                price: 380,
                total_duration: 130,
                flights: [{ airline: 'Delta', flight_number: 'DL 100', duration: 130 }],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      };

      const res = await queryFlightsProxy({
        departureId: c.dep,
        arrivalId: 'ABE',
        outboundDate: '2027-02-10',
        returnDate: '2027-02-14',
        adults: 2,
        apiKey: 'insights-key',
        fetchImpl: mockFetch,
        nowMs: 4_000_000,
      });

      expect(res.priceInsights?.priceLevel).toBe(c.expectedLevel);
      expect(res.priceInsights?.lowestPriceTotalUsd).toBe(380);
      expect(res.priceInsights?.typicalPriceRangeTotalUsd).toEqual(c.expectedRange);
    }
  });

  it('filters Google Hotels results to Hilton properties and auto-detects 10x vs 5x 2026 earn tiers', async () => {
    const mockFetch: typeof fetch = async (input) => {
      if (String(input).includes('serpapi.com/account.json')) {
        return new Response(
          JSON.stringify({
            this_month_usage: 5,
            searches_per_month: 250,
            plan_renewal_date: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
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
    };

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

  it('filters out non-Hilton Hilton Head vacation rentals, condos, and competitor resorts from /api/hotels while keeping real Hilton properties', async () => {
    const mockFetch: typeof fetch = async (input) => {
      if (String(input).includes('serpapi.com/account.json')) {
        return new Response(
          JSON.stringify({
            this_month_usage: 5,
            searches_per_month: 250,
            plan_renewal_date: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          properties: [
            {
              name: 'Hilton Head Beach & Tennis Resort',
              type: 'hotel',
              rate_per_night: { extracted_before_taxes_fees: 185 },
            },
            {
              name: 'Spacious 3BR Oceanview Condo in Hilton Head Island',
              type: 'vacation rental',
              rate_per_night: { extracted_before_taxes_fees: 210 },
            },
            {
              name: 'The Westin Hilton Head Island Resort & Spa',
              type: 'hotel',
              rate_per_night: { extracted_before_taxes_fees: 299 },
            },
            {
              name: 'Omni Hilton Head Oceanfront Resort',
              type: 'hotel',
              rate_per_night: { extracted_before_taxes_fees: 320 },
            },
            {
              name: 'Cozy Beach House near Hilton Garden Inn',
              type: 'vacation rental',
              rate_per_night: { extracted_before_taxes_fees: 195 },
            },
            {
              name: 'Hilton Beachfront Resort & Spa Hilton Head Island',
              type: 'hotel',
              rate_per_night: { extracted_before_taxes_fees: 279 },
            },
            {
              name: 'Hilton Garden Inn Hilton Head',
              type: 'hotel',
              rate_per_night: { extracted_before_taxes_fees: 174 },
            },
            {
              name: 'Home2 Suites by Hilton Hilton Head',
              type: 'hotel',
              rate_per_night: { extracted_before_taxes_fees: 162 },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const res = await queryHotelsProxy({
      destination: 'Hilton Head Island, SC',
      checkInDate: '2026-08-10',
      checkOutDate: '2026-08-14',
      adults: 2,
      apiKey: 'serp-hhi-test-key',
      fetchImpl: mockFetch,
    });

    expect(res.status).toBe('ok');
    expect(res.properties.map((p) => p.name)).toEqual([
      'Hilton Beachfront Resort & Spa Hilton Head Island',
      'Hilton Garden Inn Hilton Head',
      'Home2 Suites by Hilton Hilton Head',
    ]);
    expect(res.properties.map((p) => p.brandId)).toEqual([
      'hilton',
      'hilton_garden_inn',
      'home2_suites',
    ]);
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

  it('extracts outboundDepartureTime, outboundArrivalTime, departureAirportIata, arrivalAirportIata, layoverAirportIds, and departureToken from /api/flights with 0 extra SerpApi credits', async () => {
    let fetchCount = 0;
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('serpapi.com/account.json')) {
        return new Response(
          JSON.stringify({ this_month_usage: 1, searches_per_month: 250, plan_renewal_date: null }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      fetchCount += 1;
      return new Response(
        JSON.stringify({
          best_flights: [
            {
              price: 520,
              total_duration: 130,
              departure_token: 'tok_nonstop_123',
              flights: [
                {
                  airline: 'American',
                  flight_number: 'AA 1234',
                  duration: 130,
                  departure_airport: { id: 'PHL', time: '2026-10-12 08:15' },
                  arrival_airport: { id: 'SAV', time: '2026-10-12 10:25' },
                },
              ],
            },
            {
              price: 490,
              total_duration: 245,
              departure_token: 'tok_clt_456',
              flights: [
                {
                  airline: 'American',
                  flight_number: 'AA 201',
                  duration: 100,
                  departure_airport: { id: 'PHL', time: '2026-10-12 07:30' },
                  arrival_airport: { id: 'CLT', time: '2026-10-12 09:10' },
                },
                {
                  airline: 'American',
                  flight_number: 'AA 809',
                  duration: 75,
                  departure_airport: { id: 'CLT', time: '2026-10-12 10:20' },
                  arrival_airport: { id: 'SAV', time: '2026-10-12 11:35' },
                },
              ],
              layovers: [{ duration: 70, id: 'CLT', name: 'Charlotte Douglas' }],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const res = await queryFlightsProxy({
      departureId: 'PHL',
      arrivalId: 'SAV',
      outboundDate: '2026-10-12',
      returnDate: '2026-10-16',
      adults: 2,
      apiKey: 'test-key',
      fetchImpl: mockFetch,
      nowMs: 10_000_000,
    });

    expect(fetchCount).toBe(1);
    const all = res.allItineraries ?? [];
    const nonstopIt = all.find((i) => i.stops === 0);
    expect(nonstopIt).toBeDefined();
    expect(nonstopIt?.outboundDepartureTime).toBe('2026-10-12 08:15');
    expect(nonstopIt?.outboundArrivalTime).toBe('2026-10-12 10:25');
    expect(nonstopIt?.departureAirportIata).toBe('PHL');
    expect(nonstopIt?.arrivalAirportIata).toBe('SAV');
    expect(nonstopIt?.layoverAirportIds).toBeUndefined();
    expect(nonstopIt?.departureToken).toBe('tok_nonstop_123');

    const oneStopIt = all.find((i) => i.stops === 1);
    expect(oneStopIt).toBeDefined();
    expect(oneStopIt?.outboundDepartureTime).toBe('2026-10-12 07:30');
    expect(oneStopIt?.outboundArrivalTime).toBe('2026-10-12 11:35');
    expect(oneStopIt?.layoverAirportIds).toEqual(['CLT']);
    expect(oneStopIt?.departureToken).toBe('tok_clt_456');
  });
});
