import { describe, expect, it } from 'vitest';
import { createDefaultOptimizerState } from '../constants/presets';
import { refreshLiveTripData } from '../services/liveDataClient';
import {
  MAX_SAVED_SNAPSHOTS,
  TRIP_SNAPSHOTS_STORAGE_KEY,
  deleteTripSnapshot,
  loadTripSnapshots,
  sanitizeSnapshotStateForLoad,
  saveTripSnapshot,
} from './tripSnapshots';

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

describe('Saved Trip Snapshots & Decoupled Refresh Live Data', () => {
  it('saves, reloads, caps, deletes snapshots under versioned storage key and sanitizes stale 3-stop / >900m flights on load', () => {
    const storage = createMemoryStorage();
    const state = createDefaultOptimizerState();
    state.drive.includeEnRouteStop = true;
    state.drive.enRouteHotelUsd = 150;
    state.drive.enRouteMealsUsd = 70;
    state.trip.maxStops = 1;

    const saved = saveTripSnapshot({
      name: 'Drive + Stopover Scenario',
      state,
      storage,
      nowMs: 1_000_000,
    });
    expect(saved).toHaveLength(1);
    expect(saved[0].name).toBe('Drive + Stopover Scenario');
    expect(saved[0].summary).toContain('+1 overnight/way');
    expect(storage.getItem(TRIP_SNAPSHOTS_STORAGE_KEY)).not.toBeNull();

    // Inject a raw snapshot with a stale 3-stop / 43h 08m (>900m/leg) live flight into storage
    const staleState = createDefaultOptimizerState();
    staleState.trip.maxStops = 0; // Nonstop
    staleState.flyBudget.fareSource = 'live_serpapi';
    staleState.flyBudget.stopsLabel = '3 stops';
    staleState.flyBudget.roundTripFarePerPerson = 430;
    staleState.flyBudget.flightHoursRT = 16;
    staleState.flyBudget.layoverHoursRT = 22.4;
    staleState.flyStandard.fareSource = 'live_serpapi';
    staleState.flyStandard.stopsLabel = '3 stops';
    staleState.flyStandard.roundTripFarePerPerson = 430;
    staleState.flyStandard.flightHoursRT = 16;
    staleState.flyStandard.connectionHoursRT = 22.4;

    storage.setItem(
      TRIP_SNAPSHOTS_STORAGE_KEY,
      JSON.stringify([
        {
          id: 'snap_stale',
          name: 'Pre-Filter Snapshot',
          savedAt: '2026-12-01T00:00:00.000Z',
          summary: 'Stale test',
          state: staleState,
        },
        ...saved,
      ]),
    );

    const loaded = loadTripSnapshots(storage);
    expect(loaded).toHaveLength(2);
    const sanitized = sanitizeSnapshotStateForLoad(loaded[0]);
    expect(sanitized.flyBudget.fareSource).toBe('manual');
    expect(sanitized.flyBudget.roundTripFarePerPerson).toBe(0);
    expect(sanitized.flyBudget.stopsLabel).not.toContain('3 stops');
    expect(sanitized.flyStandard.fareSource).toBe('manual');
    expect(sanitized.flyStandard.roundTripFarePerPerson).toBe(0);
    // Drive stopover settings in the second snapshot remain intact
    expect(loaded[1].state.drive.includeEnRouteStop).toBe(true);
    expect(loaded[1].state.drive.enRouteHotelUsd).toBe(150);

    // Enforces MAX_SAVED_SNAPSHOTS cap and supports delete
    for (let i = 0; i < MAX_SAVED_SNAPSHOTS + 3; i += 1) {
      saveTripSnapshot({ name: `Scenario ${i}`, state, storage, nowMs: 2_000_000 + i });
    }
    const capped = loadTripSnapshots(storage);
    expect(capped).toHaveLength(MAX_SAVED_SNAPSHOTS);

    const afterDelete = deleteTripSnapshot(capped[0].id, storage);
    expect(afterDelete).toHaveLength(MAX_SAVED_SNAPSHOTS - 1);

    // Past-date snapshot rolled forward to future dates must downgrade live_serpapi sources to manual
    const pastLiveState = createDefaultOptimizerState();
    pastLiveState.trip.startDate = '2020-05-01';
    pastLiveState.trip.endDate = '2020-05-05';
    pastLiveState.flyBudget.fareSource = 'live_serpapi';
    pastLiveState.flyBudget.roundTripFarePerPerson = 149;
    pastLiveState.flyBudget.stopsLabel = '1 stop';
    pastLiveState.flyStandard.fareSource = 'live_serpapi';
    pastLiveState.flyStandard.roundTripFarePerPerson = 299;
    pastLiveState.flyStandard.stopsLabel = 'Nonstop';
    pastLiveState.hilton.rateSource = 'live_serpapi';
    pastLiveState.hilton.nightlyCashRate = 185;

    const rolled = sanitizeSnapshotStateForLoad({
      id: 'snap_past_live',
      name: 'Old Live Snapshot',
      savedAt: '2020-04-01T00:00:00.000Z',
      summary: 'Old',
      state: pastLiveState,
    });
    expect(rolled.trip.startDate > '2020-05-01').toBe(true);
    expect(rolled.flyBudget.fareSource).toBe('manual');
    expect(rolled.flyStandard.fareSource).toBe('manual');
    expect(rolled.hilton.rateSource).toBe('manual');
  });

  it('Refresh Live Data refreshes route, gas, and flights while strictly skipping /api/hotels', async () => {
    const requestedPaths: string[] = [];
    const storage = createMemoryStorage();

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      requestedPaths.push(url);
      if (url.startsWith('/api/route')) {
        return new Response(
          JSON.stringify({
            source: 'live_route',
            fetchedAt: '2026-12-20T12:00:00.000Z',
            origin: {
              query: 'Bluffton, SC',
              formattedName: 'Bluffton, SC',
              city: 'Bluffton',
              stateCode: 'SC',
              lat: 32.2371,
              lng: -80.8604,
            },
            destination: {
              query: 'Allentown, PA',
              formattedName: 'Allentown, PA',
              city: 'Allentown',
              stateCode: 'PA',
              lat: 40.6023,
              lng: -75.4714,
            },
            oneWayMiles: 768,
            roundTripMiles: 1536,
            oneWayDriveHours: 11.8,
            roundTripDriveHours: 23.6,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.startsWith('/api/gas')) {
        return new Response(
          JSON.stringify({
            configured: true,
            source: 'eia_live',
            fetchedAt: '2026-12-20T12:00:00.000Z',
            pricePerGallon: 3.15,
            regularPricePerGallon: 3.15,
            fuelGrade: 'regular',
            originState: 'SC',
            destState: 'PA',
            provenanceLabel: 'LIVE · EIA WEEKLY',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.startsWith('/api/flights')) {
        return new Response(
          JSON.stringify({
            configured: true,
            status: 'ok',
            fetchedAt: '2026-12-20T12:00:00.000Z',
            departureId: 'SAV',
            arrivalId: 'ABE',
            outboundDate: '2027-01-19',
            returnDate: '2027-01-23',
            adults: 2,
            travelClass: 1,
            stops: 2,
            maxDurationMinutes: 900,
            priceInsights: null,
            budgetItineraries: [],
            standardItineraries: [],
            allItineraries: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected endpoint called during refresh: ${url}`);
    };

    const res = await refreshLiveTripData({
      origin: 'Bluffton, SC',
      destination: 'Allentown, PA',
      originState: 'SC',
      destState: 'PA',
      fuelGrade: 'regular',
      originAirportIata: 'SAV',
      destAirportIata: 'ABE',
      startDate: '2027-01-19',
      endDate: '2027-01-23',
      travelers: 2,
      maxStops: 1,
      forceRefresh: true,
      fetchImpl: mockFetch,
      storage,
      nowMs: 5_000_000,
    });

    expect(res.routeRes?.roundTripMiles).toBe(1536);
    expect(res.gasRes.pricePerGallon).toBe(3.15);
    expect(res.flightsRes?.status).toBe('ok');
    expect(requestedPaths.some((p) => p.startsWith('/api/flights'))).toBe(true);
    expect(requestedPaths.some((p) => p.startsWith('/api/hotels'))).toBe(false);
  });
});
