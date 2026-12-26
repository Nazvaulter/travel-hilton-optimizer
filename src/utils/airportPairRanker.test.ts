import { describe, expect, it } from 'vitest';
import { createDefaultOptimizerState } from '../constants/presets';
import type { NearestAirportMatch } from '../data/usAirports';
import type { LiveFlightItinerary } from '../types/optimizer';
import {
  computePerMileGroundRateUsd,
  correlateCityToNearbyAirports,
  formatMinutesCompact,
  rankAirportPairs,
} from './airportPairRanker';

function makeAirportMatch(iata: string, drivingMiles: number): NearestAirportMatch {
  return {
    airport: {
      iata,
      name: `${iata} Airport`,
      city: iata,
      state: 'SC',
      lat: 32.0,
      lng: -81.0,
    },
    straightLineMiles: Math.round(drivingMiles / 1.18),
    drivingMiles,
  };
}

function makeItinerary(overrides: Partial<LiveFlightItinerary>): LiveFlightItinerary {
  const oneWayMins = overrides.oneWayDurationMinutes ?? 210;
  return {
    id: overrides.id ?? 'it-1',
    bucket: overrides.bucket ?? 'standard',
    airlineName: overrides.airlineName ?? 'American',
    carrierId: overrides.carrierId ?? 'american',
    flightNumbers: overrides.flightNumbers ?? ['AA 100'],
    stops: overrides.stops ?? 1,
    stopsLabel: overrides.stopsLabel ?? '1 stop',
    oneWayDurationMinutes: oneWayMins,
    roundTripDurationHours: overrides.roundTripDurationHours ?? Number(((oneWayMins * 2) / 60).toFixed(2)),
    roundTripAirHours: overrides.roundTripAirHours ?? Number(((oneWayMins * 2) / 60).toFixed(2)),
    roundTripLayoverHours: overrides.roundTripLayoverHours ?? 0,
    farePerPersonUsd: overrides.farePerPersonUsd ?? 250,
    totalPartyFareUsd: overrides.totalPartyFareUsd ?? 500,
    isUlcc: overrides.isUlcc ?? false,
    isBasicEconomy: overrides.isBasicEconomy ?? false,
    extensions: overrides.extensions ?? [],
    departureAirportId: overrides.departureAirportId ?? 'HHH',
    arrivalAirportId: overrides.arrivalAirportId ?? 'ABE',
  };
}

describe('airportPairRanker', () => {
  it('computes per-mile ground rate from MPG + fuel + wear or IRS standard rate', () => {
    const state = createDefaultOptimizerState();
    state.assumptions.useIrsStandardRate = false;
    state.assumptions.gasPricePerGallon = 3.0;
    state.assumptions.vehicleMpg = 30;
    state.assumptions.includeWearAndTear = true;
    state.assumptions.perMileMaintenanceRate = 0.2;

    expect(computePerMileGroundRateUsd(state.assumptions)).toBeCloseTo(0.3, 4);

    state.assumptions.includeWearAndTear = false;
    expect(computePerMileGroundRateUsd(state.assumptions)).toBeCloseTo(0.1, 4);

    state.assumptions.useIrsStandardRate = true;
    state.assumptions.irsPerMileRate = 0.76;
    expect(computePerMileGroundRateUsd(state.assumptions)).toBeCloseTo(0.76, 4);
  });

  it('scores Est. Door-to-Door Total with wallet airline bag waivers and extra airport drive cost', () => {
    const state = createDefaultOptimizerState();
    state.trip.travelers = 2;
    state.trip.maxStops = 1;
    state.assumptions.useIrsStandardRate = false;
    state.assumptions.gasPricePerGallon = 3.0;
    state.assumptions.vehicleMpg = 30; // $0.10/mi
    state.assumptions.includeWearAndTear = true;
    state.assumptions.perMileMaintenanceRate = 0.2; // total $0.30/mi
    state.wallet.americanAirlinesCard = true;
    state.flyStandard.includeCheckedBags = true;

    const origins = [
      makeAirportMatch('HHH', 10),
      makeAirportMatch('SAV', 30), // +20 mi each way -> 40 mi RT * $0.30 = +$12 drive
      makeAirportMatch('CHS', 90),
    ];
    const dests = [
      makeAirportMatch('ABE', 5),
      makeAirportMatch('PHL', 55), // +50 mi each way -> 100 mi RT * $0.30 = +$30 drive
      makeAirportMatch('EWR', 75),
    ];

    const itineraries: LiveFlightItinerary[] = [
      // HHH -> ABE (closest, AA $0 bag with AA card): $620 + $0 + $0 = $620, 210 + 20 = 230m
      makeItinerary({
        id: 'hhh-abe-aa',
        departureAirportId: 'HHH',
        arrivalAirportId: 'ABE',
        carrierId: 'american',
        airlineName: 'American',
        totalPartyFareUsd: 620,
        farePerPersonUsd: 310,
        stops: 1,
        stopsLabel: '1 stop',
        oneWayDurationMinutes: 210,
      }),
      // SAV -> PHL (nonstop Delta, paid checked bags $70/person * 2 = $140, +70 extra mi = +$42 drive)
      makeItinerary({
        id: 'sav-phl-dl',
        departureAirportId: 'SAV',
        arrivalAirportId: 'PHL',
        carrierId: 'delta',
        airlineName: 'Delta',
        totalPartyFareUsd: 460,
        farePerPersonUsd: 230,
        stops: 0,
        stopsLabel: 'Nonstop',
        oneWayDurationMinutes: 120,
      }),
      // SAV -> ABE (AA 1-stop, $0 bag with AA card, +20 extra mi = +$12 drive): $480 + $0 + $12 = $492
      makeItinerary({
        id: 'sav-abe-aa',
        departureAirportId: 'SAV',
        arrivalAirportId: 'ABE',
        carrierId: 'american',
        airlineName: 'American',
        totalPartyFareUsd: 480,
        farePerPersonUsd: 240,
        stops: 1,
        stopsLabel: '1 stop',
        oneWayDurationMinutes: 205,
      }),
    ];

    const res = rankAirportPairs({
      originMatches: origins,
      destMatches: dests,
      itineraries,
      state,
    });

    expect(res.pricedPairCount).toBe(3);
    expect(res.missingPairCount).toBe(6);

    const savAbe = res.allRows.find((r) => r.pairKey === 'SAV->ABE');
    expect(savAbe?.estBagSeatFeesUsd).toBe(0); // AA card waives 1st checked bag
    expect(savAbe?.extraGroundCostUsd).toBe(12);
    expect(savAbe?.extraDriveTag).toBe('+$12 drive');
    expect(savAbe?.estDoorToDoorTotalUsd).toBe(492);

    const savPhl = res.allRows.find((r) => r.pairKey === 'SAV->PHL');
    expect(savPhl?.estBagSeatFeesUsd).toBe(140); // Delta $70 RT * 2 adults
    expect(savPhl?.extraGroundCostUsd).toBe(42); // (20 + 50) * 2 * $0.30
    expect(savPhl?.estDoorToDoorTotalUsd).toBe(642);
    // One-way airport drive: (30 + 55) / 45 * 60 = 113m; 120 + 113 = 233m
    expect(savPhl?.totalEachWayMinutes).toBe(233);
    expect(savPhl?.eachWayTimeLabel).toBe('3h 53m/way');

    // Max 3 top rows by default, includes Lowest Total, Fastest, and guarantees Closest
    expect(res.topRows.length).toBeLessThanOrEqual(3);
    expect(res.topRows[0].pairKey).toBe('SAV->ABE');
    expect(res.topRows[0].winnerBadge).toBe('Lowest Total');
    expect(res.topRows.some((r) => r.pairKey === 'HHH->ABE')).toBe(true);
  });

  it('merges Lowest & Fastest badge when the same pair wins both and adds Best Nonstop', () => {
    const state = createDefaultOptimizerState();
    state.trip.travelers = 1;
    state.trip.maxStops = 1;
    state.flyStandard.includeCheckedBags = false;

    const origins = [makeAirportMatch('HHH', 10), makeAirportMatch('SAV', 30)];
    const dests = [makeAirportMatch('ABE', 5), makeAirportMatch('PHL', 50)];

    const itineraries: LiveFlightItinerary[] = [
      // HHH -> ABE wins both Lowest Total and Fastest
      makeItinerary({
        id: 'hhh-abe',
        departureAirportId: 'HHH',
        arrivalAirportId: 'ABE',
        totalPartyFareUsd: 260,
        farePerPersonUsd: 260,
        stops: 1,
        stopsLabel: '1 stop',
        oneWayDurationMinutes: 170,
      }),
      // SAV -> PHL is Best Nonstop
      makeItinerary({
        id: 'sav-phl',
        departureAirportId: 'SAV',
        arrivalAirportId: 'PHL',
        totalPartyFareUsd: 340,
        farePerPersonUsd: 340,
        stops: 0,
        stopsLabel: 'Nonstop',
        oneWayDurationMinutes: 120,
      }),
    ];

    const res = rankAirportPairs({
      originMatches: origins,
      destMatches: dests,
      itineraries,
      state,
    });

    expect(res.topRows).toHaveLength(2);
    expect(res.topRows[0].pairKey).toBe('HHH->ABE');
    expect(res.topRows[0].winnerBadge).toBe('Lowest & Fastest');
    expect(res.topRows[1].pairKey).toBe('SAV->PHL');
    expect(res.topRows[1].winnerBadge).toBe('Best Nonstop');
    expect(formatMinutesCompact(185)).toBe('3h 05m');
  });

  it('enforces maxStops cap and hard-rejects 3+ stop itineraries in Top Airport Pairs', () => {
    const state = createDefaultOptimizerState();
    const origins = [makeAirportMatch('SAV', 20)];
    const dests = [makeAirportMatch('ABE', 10)];

    const itineraries: LiveFlightItinerary[] = [
      makeItinerary({
        id: 'sav-abe-3stop',
        departureAirportId: 'SAV',
        arrivalAirportId: 'ABE',
        totalPartyFareUsd: 180,
        farePerPersonUsd: 90,
        stops: 3,
        stopsLabel: '3 stops',
      }),
      makeItinerary({
        id: 'sav-abe-2stop',
        departureAirportId: 'SAV',
        arrivalAirportId: 'ABE',
        totalPartyFareUsd: 260,
        farePerPersonUsd: 130,
        stops: 2,
        stopsLabel: '2 stops',
      }),
      makeItinerary({
        id: 'sav-abe-1stop',
        departureAirportId: 'SAV',
        arrivalAirportId: 'ABE',
        totalPartyFareUsd: 420,
        farePerPersonUsd: 210,
        stops: 1,
        stopsLabel: '1 stop',
      }),
    ];

    // Default <=1 stop ignores 2-stop and 3-stop options
    const res1 = rankAirportPairs({ originMatches: origins, destMatches: dests, itineraries, state, maxStops: 1 });
    expect(res1.allRows[0].bestItinerary?.id).toBe('sav-abe-1stop');

    // Nonstop (0) returns unpriced rather than falling back to 1-stop or 3-stop
    const res0 = rankAirportPairs({ originMatches: origins, destMatches: dests, itineraries, state, maxStops: 0 });
    expect(res0.pricedPairCount).toBe(0);
    expect(res0.allRows[0].bestItinerary).toBeNull();

    // <=2 stops picks the 2-stop flight but still hard-rejects the cheaper 3-stop flight
    const res2 = rankAirportPairs({ originMatches: origins, destMatches: dests, itineraries, state, maxStops: 2 });
    expect(res2.allRows[0].bestItinerary?.id).toBe('sav-abe-2stop');
  });

  it('correlates any U.S. city to its 3 nearest commercial airports (0 API credits) while preserving Bluffton SAV and Allentown ABE defaults', () => {
    // Preserves Bluffton -> SAV default because SAV is within Bluffton's top-3 (HHH, SAV, CHS)
    const bluffton = correlateCityToNearbyAirports({
      query: 'Bluffton, SC',
      lat: 32.2371,
      lng: -80.8604,
      preferredIata: 'SAV',
    });
    expect(bluffton.nearestAirports.map((m) => m.airport.iata)).toEqual(['HHH', 'SAV', 'CHS']);
    expect(bluffton.selectedIata).toBe('SAV');
    expect(bluffton.nearestAirports.every((m) => m.drivingMiles > 0)).toBe(true);

    // Preserves Allentown -> ABE default
    const allentown = correlateCityToNearbyAirports({
      query: 'Allentown, PA',
      lat: 40.6023,
      lng: -75.4714,
      preferredIata: 'ABE',
    });
    expect(allentown.nearestAirports.map((m) => m.airport.iata)).toEqual(['ABE', 'TTN', 'PHL']);
    expect(allentown.selectedIata).toBe('ABE');

    // Changing city from Bluffton (SAV) to Chicago automatically recalculates top-3 and replaces stale SAV
    const chicago = correlateCityToNearbyAirports({
      query: 'Chicago, IL',
      preferredIata: 'SAV',
    });
    expect(chicago.nearestAirports).toHaveLength(3);
    expect(chicago.nearestAirports.map((m) => m.airport.iata)).toContain('ORD');
    expect(chicago.nearestAirports.map((m) => m.airport.iata)).toContain('MDW');
    expect(chicago.selectedIata).not.toBe('SAV');

    // Expanded regional coverage across the U.S. (e.g., Naples FL, Bozeman MT, Key West FL, Kailua-Kona HI)
    const naples = correlateCityToNearbyAirports({ query: 'Naples, FL' });
    expect(naples.nearestAirports).toHaveLength(3);
    expect(naples.nearestAirports[0].airport.iata).toBe('RSW');

    const bozeman = correlateCityToNearbyAirports({ query: 'Bozeman, MT' });
    expect(bozeman.nearestAirports).toHaveLength(3);
    expect(bozeman.nearestAirports[0].airport.iata).toBe('BZN');

    const keyWest = correlateCityToNearbyAirports({ query: 'Key West, FL' });
    expect(keyWest.nearestAirports[0].airport.iata).toBe('EYW');

    const kona = correlateCityToNearbyAirports({ query: 'Kailua-Kona, HI' });
    expect(kona.nearestAirports[0].airport.iata).toBe('KOA');
  });

  it('demotes unflyable airport pairs (e.g. TTN -> HHH) underneath flyable pairs while keeping them accessible in allRows', () => {
    const state = createDefaultOptimizerState();
    state.trip.travelers = 2;
    state.trip.maxStops = 0;

    // Closest pair is TTN -> HHH (0 matching flights), while PHL -> SAV and EWR -> SAV have nonstop flights
    const origins = [
      makeAirportMatch('TTN', 12),
      makeAirportMatch('PHL', 35),
      makeAirportMatch('EWR', 55),
    ];
    const dests = [
      makeAirportMatch('HHH', 10),
      makeAirportMatch('SAV', 32),
      makeAirportMatch('CHS', 90),
    ];

    const itineraries: LiveFlightItinerary[] = [
      makeItinerary({
        id: 'phl-sav-ns',
        departureAirportId: 'PHL',
        arrivalAirportId: 'SAV',
        stops: 0,
        stopsLabel: 'Nonstop',
        oneWayDurationMinutes: 120,
        totalPartyFareUsd: 480,
        farePerPersonUsd: 240,
      }),
      makeItinerary({
        id: 'ewr-sav-ns',
        departureAirportId: 'EWR',
        arrivalAirportId: 'SAV',
        stops: 0,
        stopsLabel: 'Nonstop',
        oneWayDurationMinutes: 130,
        totalPartyFareUsd: 520,
        farePerPersonUsd: 260,
      }),
      makeItinerary({
        id: 'phl-chs-ns',
        departureAirportId: 'PHL',
        arrivalAirportId: 'CHS',
        stops: 0,
        stopsLabel: 'Nonstop',
        oneWayDurationMinutes: 115,
        totalPartyFareUsd: 560,
        farePerPersonUsd: 280,
      }),
    ];

    const ranked = rankAirportPairs({
      originMatches: origins,
      destMatches: dests,
      itineraries,
      state,
      maxStops: 0,
      checkedEmptyPairs: ['TTN->HHH'],
    });

    // topRows must contain ONLY flyable pairs — unflyable TTN->HHH is demoted out of topRows
    expect(ranked.topRows).toHaveLength(3);
    expect(ranked.topRows.every((r) => r.estDoorToDoorTotalUsd !== null)).toBe(true);
    expect(ranked.topRows.some((r) => r.pairKey === 'TTN->HHH')).toBe(false);

    // allRows keeps all 9 pairs accessible, with flyable pairs sorted strictly ahead of unflyable pairs
    expect(ranked.allRows).toHaveLength(9);
    const firstUnpricedIdx = ranked.allRows.findIndex((r) => r.estDoorToDoorTotalUsd === null);
    expect(firstUnpricedIdx).toBe(3);
    expect(ranked.allRows.some((r) => r.pairKey === 'TTN->HHH')).toBe(true);
    // Confirmed-empty TTN->HHH is demoted to the bottom underneath unchecked pairs
    expect(ranked.allRows[ranked.allRows.length - 1].pairKey).toBe('TTN->HHH');
  });
});
