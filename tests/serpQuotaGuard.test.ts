import type { IncomingMessage, ServerResponse } from 'node:http';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  ACCOUNT_CACHE_TTL_MS,
  checkSerpApiQuota,
  computeWeeklyCeiling,
  resolveCycleWindow,
} from '../api/_lib/serpQuotaGuard.ts';
import { clearServerCache } from '../api/_lib/serverCache.ts';
import flightsHandler, { queryFlightsProxy } from '../api/flights.ts';
import hotelsHandler, { queryHotelsProxy } from '../api/hotels.ts';
import { queryQuotaProxy } from '../api/quota.ts';

function createMockHttpResponse(): {
  res: ServerResponse;
  getStatus: () => number;
  getBody: () => Record<string, unknown>;
} {
  let status = 200;
  let bodyText = '';
  const headers = new Map<string, string>();
  const res = {
    get statusCode() {
      return status;
    },
    set statusCode(code: number) {
      status = code;
    },
    setHeader(name: string, value: string) {
      headers.set(name.toLowerCase(), value);
    },
    end(chunk?: string) {
      if (chunk) bodyText += chunk;
    },
  } as unknown as ServerResponse;

  return {
    res,
    getStatus: () => status,
    getBody: () => JSON.parse(bodyText || '{}') as Record<string, unknown>,
  };
}

describe('SerpApi Weekly Quota Pacing Guard (/api/flights, /api/hotels, /api/quota)', () => {
  beforeEach(() => {
    clearServerCache();
  });

  it('calculates 7-day cycle buckets accurately with plan_renewal_date present and when plan_renewal_date is null', () => {
    // 1) plan_renewal_date = null with default cycleStartDay = 1
    const dec1 = resolveCycleWindow({
      nowMs: Date.UTC(2026, 11, 1, 12, 0, 0),
      planRenewalDate: null,
      cycleStartDay: 1,
    });
    expect(dec1.cycleDay).toBe(1);
    expect(dec1.week).toBe(1);
    expect(dec1.nextUnlockDate).toBe('2026-12-08');

    const dec7 = resolveCycleWindow({
      nowMs: Date.UTC(2026, 11, 7, 23, 0, 0),
      planRenewalDate: null,
      cycleStartDay: 1,
    });
    expect(dec7.cycleDay).toBe(7);
    expect(dec7.week).toBe(1);
    expect(dec7.nextUnlockDate).toBe('2026-12-08');

    const dec8 = resolveCycleWindow({
      nowMs: Date.UTC(2026, 11, 8, 1, 0, 0),
      planRenewalDate: null,
      cycleStartDay: 1,
    });
    expect(dec8.cycleDay).toBe(8);
    expect(dec8.week).toBe(2);
    expect(dec8.nextUnlockDate).toBe('2026-12-15');

    const dec22 = resolveCycleWindow({
      nowMs: Date.UTC(2026, 11, 22, 12, 0, 0),
      planRenewalDate: null,
      cycleStartDay: 1,
    });
    expect(dec22.cycleDay).toBe(22);
    expect(dec22.week).toBe(4);
    expect(dec22.nextUnlockDate).toBe('2026-12-29');

    const dec29 = resolveCycleWindow({
      nowMs: Date.UTC(2026, 11, 29, 12, 0, 0),
      planRenewalDate: null,
      cycleStartDay: 1,
    });
    expect(dec29.cycleDay).toBe(29);
    expect(dec29.week).toBe('reserve');
    expect(dec29.nextUnlockDate).toBe('2027-01-01');

    // 2) plan_renewal_date = null with custom SERPAPI_CYCLE_START_DAY = 15
    const dec10Custom = resolveCycleWindow({
      nowMs: Date.UTC(2026, 11, 10, 12, 0, 0),
      planRenewalDate: null,
      cycleStartDay: 15,
    });
    expect(dec10Custom.cycleStartDate).toBe('2026-11-15');
    expect(dec10Custom.cycleDay).toBe(26);
    expect(dec10Custom.week).toBe(4);
    expect(dec10Custom.nextUnlockDate).toBe('2026-12-13');

    // 3) plan_renewal_date provided by SerpApi
    const withRenewal = resolveCycleWindow({
      nowMs: Date.UTC(2026, 11, 20, 12, 0, 0),
      planRenewalDate: '2027-01-10 00:00:00 UTC',
    });
    expect(withRenewal.cycleStartDate).toBe('2026-12-10');
    expect(withRenewal.cycleDay).toBe(11);
    expect(withRenewal.week).toBe(2);
    expect(withRenewal.nextUnlockDate).toBe('2026-12-24');
  });

  it('enforces cumulative rollover (Week 1 unused carries into Week 2), scales to searches_per_month, and protects the reserve buffer on days 1-28', () => {
    // 250/mo defaults: 55 / 110 / 165 / 220 / 250
    expect(computeWeeklyCeiling({ week: 1, monthlyLimit: 250 }).weekCeiling).toBe(55);
    expect(computeWeeklyCeiling({ week: 2, monthlyLimit: 250 }).weekCeiling).toBe(110);
    expect(computeWeeklyCeiling({ week: 3, monthlyLimit: 250 }).weekCeiling).toBe(165);
    expect(computeWeeklyCeiling({ week: 4, monthlyLimit: 250 }).weekCeiling).toBe(220);
    expect(computeWeeklyCeiling({ week: 'reserve', monthlyLimit: 250 }).weekCeiling).toBe(250);

    // Scales cleanly to larger plans (500/mo -> 110 / 220 / 330 / 440 / 500)
    expect(computeWeeklyCeiling({ week: 1, monthlyLimit: 500 }).weekCeiling).toBe(110);
    expect(computeWeeklyCeiling({ week: 2, monthlyLimit: 500 }).weekCeiling).toBe(220);
    expect(computeWeeklyCeiling({ week: 4, monthlyLimit: 500 }).weekCeiling).toBe(440);
    expect(computeWeeklyCeiling({ week: 'reserve', monthlyLimit: 500 }).weekCeiling).toBe(500);

    // Reserve buffer protection: even with a higher weekly override (60/wk), Week 4 caps at 250 - 30 = 220
    const protectedW4 = computeWeeklyCeiling({
      week: 4,
      monthlyLimit: 250,
      weeklyLimitOverride: 60,
      reserveBufferOverride: 30,
      allowReserve: false,
    });
    expect(protectedW4.weekCeiling).toBe(220);

    // Explicit allowReserve override unlocks the reserve bank up to monthlyLimit
    const overrideW4 = computeWeeklyCeiling({
      week: 4,
      monthlyLimit: 250,
      weeklyLimitOverride: 60,
      reserveBufferOverride: 30,
      allowReserve: true,
    });
    expect(overrideW4.weekCeiling).toBe(250);
  });

  it('rolls unused Week 1 quota into Week 2, blocks at weekCeiling, and blocks touching the reserve bank on days 1-28', async () => {
    // Week 2 (Dec 10, cycleStartDay=1): 12 used in Week 1 + 90 more in Week 2 = 102 < 110 -> ALLOWED
    const week2Allowed = await checkSerpApiQuota({
      apiKey: 'quota-rollover-key-1',
      nowMs: Date.UTC(2026, 11, 10, 12, 0, 0),
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            this_month_usage: 102,
            searches_per_month: 250,
            plan_renewal_date: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    });
    expect(week2Allowed.allowed).toBe(true);
    expect(week2Allowed.status?.week).toBe(2);
    expect(week2Allowed.status?.weekCeiling).toBe(110);
    expect(week2Allowed.status?.remainingThisWeek).toBe(8);

    // Week 4 (Dec 24): 220 used hits reserve boundary (250 - 30 = 220) -> BLOCKED
    const week4ReserveBlocked = await checkSerpApiQuota({
      apiKey: 'quota-reserve-key-2',
      nowMs: Date.UTC(2026, 11, 24, 12, 0, 0),
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            this_month_usage: 220,
            searches_per_month: 250,
            plan_renewal_date: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    });
    expect(week4ReserveBlocked.allowed).toBe(false);
    expect(week4ReserveBlocked.quotaExceeded).toMatchObject({
      code: 'WEEKLY_QUOTA_REACHED',
      week: 4,
      used: 220,
      weekCeiling: 220,
      monthlyUsed: 220,
      monthlyLimit: 250,
      nextUnlockDate: '2026-12-29',
    });

    // Same 220 usage on Day 29 (Dec 29, reserve bucket) -> ALLOWED
    const day29Allowed = await checkSerpApiQuota({
      apiKey: 'quota-reserve-key-3',
      nowMs: Date.UTC(2026, 11, 29, 12, 0, 0),
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            this_month_usage: 220,
            searches_per_month: 250,
            plan_renewal_date: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    });
    expect(day29Allowed.allowed).toBe(true);
    expect(day29Allowed.status?.week).toBe('reserve');
    expect(day29Allowed.status?.weekCeiling).toBe(250);
  });

  it('skips upstream search.json and returns HTTP 429 WEEKLY_QUOTA_REACHED JSON on both /api/flights and /api/hotels', async () => {
    const originalKey = process.env.SERPAPI_KEY;
    const originalFetch = globalThis.fetch;
    let searchCalls = 0;

    const mockExhaustedFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('serpapi.com/account.json')) {
        return new Response(
          JSON.stringify({
            this_month_usage: 55,
            searches_per_month: 250,
            plan_renewal_date: '2027-01-01 00:00:00 UTC',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      searchCalls += 1;
      return new Response(JSON.stringify({ best_flights: [], properties: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    try {
      // 1) Direct proxy check for flights in Week 1 (Dec 3) at 55/55
      const flightBlocked = await queryFlightsProxy({
        departureId: 'SAV',
        arrivalId: 'ABE',
        outboundDate: '2027-01-19',
        returnDate: '2027-01-23',
        adults: 2,
        apiKey: 'exhausted-key',
        fetchImpl: mockExhaustedFetch,
        nowMs: Date.UTC(2026, 11, 3, 12, 0, 0),
      });
      expect(searchCalls).toBe(0);
      expect(flightBlocked.status).toBe('quota_reached');
      expect(flightBlocked.code).toBe('WEEKLY_QUOTA_REACHED');
      expect(flightBlocked.week).toBe(1);
      expect(flightBlocked.used).toBe(55);
      expect(flightBlocked.weekCeiling).toBe(55);
      expect(flightBlocked.monthlyUsed).toBe(55);
      expect(flightBlocked.monthlyLimit).toBe(250);
      expect(flightBlocked.nextUnlockDate).toBe('2026-12-08');

      // 2) Direct proxy check for hotels in Week 1 at 55/55
      const hotelBlocked = await queryHotelsProxy({
        destination: 'Allentown, PA',
        checkInDate: '2027-01-19',
        checkOutDate: '2027-01-23',
        adults: 2,
        apiKey: 'exhausted-key',
        fetchImpl: mockExhaustedFetch,
        nowMs: Date.UTC(2026, 11, 3, 12, 0, 10),
      });
      expect(searchCalls).toBe(0);
      expect(hotelBlocked.status).toBe('quota_reached');
      expect(hotelBlocked.code).toBe('WEEKLY_QUOTA_REACHED');
      expect(hotelBlocked.weekCeiling).toBe(55);
      expect(hotelBlocked.nextUnlockDate).toBe('2026-12-08');

      // 3) HTTP handler status code verification (HTTP 429) for BOTH flightsHandler and hotelsHandler
      clearServerCache();
      process.env.SERPAPI_KEY = 'handler-exhausted-key';
      globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.includes('serpapi.com/account.json')) {
          return new Response(
            JSON.stringify({
              this_month_usage: 250,
              searches_per_month: 250,
              plan_renewal_date: null,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        searchCalls += 1;
        return new Response(JSON.stringify({}), { status: 200 });
      };

      const flightHttp = createMockHttpResponse();
      await flightsHandler(
        {
          url: '/api/flights?departure_id=SAV&arrival_id=ABE&outbound_date=2027-01-19&return_date=2027-01-23&adults=2',
        } as IncomingMessage,
        flightHttp.res,
      );
      expect(flightHttp.getStatus()).toBe(429);
      expect(flightHttp.getBody()).toMatchObject({
        code: 'WEEKLY_QUOTA_REACHED',
        monthlyUsed: 250,
        monthlyLimit: 250,
      });

      const hotelHttp = createMockHttpResponse();
      await hotelsHandler(
        {
          url: '/api/hotels?destination=Allentown%2C%20PA&check_in_date=2027-01-19&check_out_date=2027-01-23&adults=2',
        } as IncomingMessage,
        hotelHttp.res,
      );
      expect(hotelHttp.getStatus()).toBe(429);
      expect(hotelHttp.getBody()).toMatchObject({
        code: 'WEEKLY_QUOTA_REACHED',
        monthlyUsed: 250,
        monthlyLimit: 250,
      });
      expect(searchCalls).toBe(0);
    } finally {
      process.env.SERPAPI_KEY = originalKey;
      globalThis.fetch = originalFetch;
    }
  });

  it('caches /account.json for ~60s, supports fail-open vs strict fail-closed, never sends no_cache, and serves read-only /api/quota', async () => {
    let accountCalls = 0;
    const searchUrls: string[] = [];

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('serpapi.com/account.json')) {
        accountCalls += 1;
        return new Response(
          JSON.stringify({
            this_month_usage: 18,
            searches_per_month: 250,
            plan_renewal_date: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      searchUrls.push(url);
      return new Response(
        JSON.stringify({
          best_flights: [
            {
              price: 420,
              total_duration: 180,
              flights: [{ airline: 'Delta', flight_number: 'DL 100', duration: 180 }],
            },
          ],
          properties: [
            {
              name: 'Hilton Garden Inn Allentown',
              rate_per_night: { extracted_before_taxes_fees: 165 },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const t0 = Date.UTC(2026, 11, 5, 12, 0, 0);

    // 1) Read-only /api/quota lookup calls /account.json once and caches for 60s
    const q1 = await queryQuotaProxy({ apiKey: 'cache-key', fetchImpl: mockFetch, nowMs: t0 });
    expect(q1.status).toBe('ok');
    expect(q1.used).toBe(18);
    expect(q1.weekCeiling).toBe(55);
    expect(q1.monthlyLimit).toBe(250);
    expect(accountCalls).toBe(1);

    const q2 = await queryQuotaProxy({
      apiKey: 'cache-key',
      fetchImpl: mockFetch,
      nowMs: t0 + 30_000,
    });
    expect(q2.cached).toBe(true);
    expect(accountCalls).toBe(1);

    // 2) Both flights and hotels with refresh=true NEVER send no_cache to SerpApi
    await queryFlightsProxy({
      departureId: 'SAV',
      arrivalId: 'ABE',
      outboundDate: '2027-01-19',
      returnDate: '2027-01-23',
      adults: 2,
      refresh: true,
      apiKey: 'cache-key',
      fetchImpl: mockFetch,
      nowMs: t0 + 35_000,
    });
    await queryHotelsProxy({
      destination: 'Allentown, PA',
      checkInDate: '2027-01-19',
      checkOutDate: '2027-01-23',
      adults: 2,
      refresh: true,
      apiKey: 'cache-key',
      fetchImpl: mockFetch,
      nowMs: t0 + 40_000,
    });

    // Account readout stayed cached within the 60s window across both upstream calls
    expect(accountCalls).toBe(1);
    expect(searchUrls).toHaveLength(2);
    for (const url of searchUrls) {
      expect(url).not.toContain('no_cache');
    }

    // After 60s TTL expires, /account.json is fetched again
    await queryQuotaProxy({
      apiKey: 'cache-key',
      fetchImpl: mockFetch,
      nowMs: t0 + ACCOUNT_CACHE_TTL_MS + 1000,
    });
    expect(accountCalls).toBe(2);

    // 3) Network error on /account.json: default fails open, strictQuota=true fails closed
    const failingAccountFetch: typeof fetch = async () => {
      throw new Error('Account timeout');
    };
    const failOpen = await checkSerpApiQuota({
      apiKey: 'err-key-open',
      fetchImpl: failingAccountFetch,
      nowMs: t0,
      policy: { strictQuota: false },
    });
    expect(failOpen.allowed).toBe(true);

    const failClosed = await checkSerpApiQuota({
      apiKey: 'err-key-strict',
      fetchImpl: failingAccountFetch,
      nowMs: t0,
      policy: { strictQuota: true },
    });
    expect(failClosed.allowed).toBe(false);
    expect(failClosed.quotaExceeded?.code).toBe('WEEKLY_QUOTA_REACHED');
  });
});
