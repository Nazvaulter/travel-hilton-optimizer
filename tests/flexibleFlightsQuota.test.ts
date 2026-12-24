import { beforeEach, describe, expect, it } from 'vitest';
import { clearServerCache } from '../api/_lib/serverCache.ts';
import { queryFlightsProxy } from '../api/flights.ts';

describe('Flexible Date Windows Server Quota Guard Integration', () => {
  beforeEach(() => {
    clearServerCache();
  });

  it('paces sequential shifted date queries through serpQuotaGuard and blocks the moment weekly ceiling is reached', async () => {
    let upstreamSearches = 0;
    const mockSerpFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('serpapi.com/account.json')) {
        return new Response(
          JSON.stringify({
            this_month_usage: 54,
            searches_per_month: 250,
            plan_renewal_date: '2027-01-01 00:00:00 UTC',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      upstreamSearches += 1;
      return new Response(
        JSON.stringify({
          best_flights: [
            {
              price: 420,
              total_duration: 185,
              flights: [{ airline: 'Delta', flight_number: 'DL 200', duration: 185 }],
            },
            {
              // Exceeds 900 min per leg -> must be filtered out
              price: 190,
              total_duration: 940,
              flights: [{ airline: 'Spirit', flight_number: 'NK 900', duration: 940 }],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const t0 = Date.UTC(2026, 11, 3, 12, 0, 0);

    // Shifted window 1 (-7d) consumes the 55th credit of Week 1 and enforces 900-min cap
    const w1 = await queryFlightsProxy({
      departureId: 'SAV',
      arrivalId: 'ABE',
      outboundDate: '2027-01-16',
      returnDate: '2027-01-20',
      adults: 2,
      stops: 2,
      maxDurationMinutes: 900,
      apiKey: 'flex-server-quota-key',
      fetchImpl: mockSerpFetch,
      nowMs: t0,
    });
    expect(w1.status).toBe('ok');
    expect(w1.allItineraries).toHaveLength(1);
    expect(w1.allItineraries?.[0].carrierId).toBe('delta');
    expect(upstreamSearches).toBe(1);

    // Shifted window 2 (-3d) hits the 55/55 Week 1 ceiling immediately (0 upstream calls)
    const w2 = await queryFlightsProxy({
      departureId: 'SAV',
      arrivalId: 'ABE',
      outboundDate: '2027-01-20',
      returnDate: '2027-01-24',
      adults: 2,
      stops: 2,
      maxDurationMinutes: 900,
      apiKey: 'flex-server-quota-key',
      fetchImpl: mockSerpFetch,
      nowMs: t0 + 1000,
    });
    expect(w2.status).toBe('quota_reached');
    expect(w2.code).toBe('WEEKLY_QUOTA_REACHED');
    expect(w2.used).toBe(55);
    expect(w2.weekCeiling).toBe(55);
    expect(upstreamSearches).toBe(1);
  });
});
