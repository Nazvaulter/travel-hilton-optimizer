import { describe, expect, it } from 'vitest';
import { createDefaultOptimizerState } from '../constants/presets';
import {
  applyFlyGroundPatch,
  applyTripPatch,
  buildCsvExport,
  buildTextSummary,
  getActiveFlyColumn,
  getBudgetVsStandardHint,
  mergeWithDefaultState,
  swapTripRoute,
} from '../state/useOptimizerState';
import {
  RETURN_FLIGHT_TIMES_FALLBACK,
  formatFlightItineraryScheduleLine,
  formatFlightSlotScheduleLine,
  formatSerpApiLocalTime,
} from '../utils/flightItinerary';
import { buildAnalyticalTakeaways } from '../utils/summaryTakeaways';
import { sanitizeSnapshotStateForLoad } from '../utils/tripSnapshots';
import { calculateOptimizerResults } from './calculator';

describe('P0 Fixes: Airport Reset, Shared Ground, Outbound Times, Split Receipt & 2-Column Compare', () => {

  it('(a) TTN -> HHH airport switch clears stale live_serpapi fares/carrier/times and shows unpriced state without "Flying saves $X" math', () => {
    const state = createDefaultOptimizerState();
    state.trip.originAirportIata = 'PHL';
    state.trip.destAirportIata = 'SAV';
    state.flightFareTier = 'standard';
    state.flyStandard = {
      ...state.flyStandard,
      carrierId: 'american',
      carrierLabel: 'American',
      flightNumbersLabel: 'AA 1234',
      stopsLabel: 'Nonstop',
      stopsCount: 0,
      oneWayDurationMinutes: 130,
      outboundDepartureTime: '2026-10-12 08:15',
      outboundArrivalTime: '2026-10-12 10:25',
      departureAirportIata: 'PHL',
      arrivalAirportIata: 'SAV',
      layoverAirportIds: undefined,
      departureToken: 'dep_tok_abc',
      fareSource: 'live_serpapi',
      selectedItineraryId: 'PHL-SAV_american_0',
      roundTripFarePerPerson: 245,
    };
    state.flyBudget = {
      ...state.flyBudget,
      carrierId: 'frontier',
      carrierLabel: 'Frontier',
      flightNumbersLabel: 'F9 404',
      stopsLabel: 'Nonstop',
      stopsCount: 0,
      oneWayDurationMinutes: 125,
      outboundDepartureTime: '2026-10-12 06:40',
      outboundArrivalTime: '2026-10-12 08:45',
      departureAirportIata: 'PHL',
      arrivalAirportIata: 'SAV',
      layoverAirportIds: undefined,
      departureToken: 'dep_tok_f9',
      fareSource: 'live_serpapi',
      selectedItineraryId: 'PHL-SAV_frontier_1',
      roundTripFarePerPerson: 118,
    };

    // Switch airport pair to TTN -> HHH
    const switched = applyTripPatch(state, {
      originAirportIata: 'TTN',
      destAirportIata: 'HHH',
    });

    // Both live_serpapi slots must be reset cleanly to manual / $0 with cleared metadata
    expect(switched.flyStandard.fareSource).toBe('manual');
    expect(switched.flyStandard.roundTripFarePerPerson).toBe(0);
    expect(switched.flyStandard.selectedItineraryId).toBeNull();
    expect(switched.flyStandard.flightNumbersLabel).toBeUndefined();
    expect(switched.flyStandard.outboundDepartureTime).toBeUndefined();
    expect(switched.flyStandard.outboundArrivalTime).toBeUndefined();
    expect(switched.flyStandard.departureAirportIata).toBeUndefined();
    expect(switched.flyStandard.arrivalAirportIata).toBeUndefined();
    expect(switched.flyStandard.layoverAirportIds).toBeUndefined();
    expect(switched.flyStandard.departureToken).toBeUndefined();

    expect(switched.flyBudget.fareSource).toBe('manual');
    expect(switched.flyBudget.roundTripFarePerPerson).toBe(0);
    expect(switched.flyBudget.selectedItineraryId).toBeNull();
    expect(switched.flyBudget.outboundDepartureTime).toBeUndefined();
    expect(switched.flyBudget.departureToken).toBeUndefined();

    const res = calculateOptimizerResults(switched);
    const activeFly = getActiveFlyColumn(switched, res);
    expect(activeFly.isUnpricedFlight).toBe(true);
    expect(activeFly.carrierSummaryLabel).toBe('Enter airfare or refresh');
    expect(activeFly.fareProvenanceLabel).toBe('Manual fare');
    expect(activeFly.itineraryScheduleLine).toBeNull();
    expect(activeFly.costPerHourSavedVsDrive).toBeNull();

    // Takeaways and text summary pause Fly-vs-Drive dollar diff & hourly callout rather than saying "Flying saves $X"
    const takeaways = buildAnalyticalTakeaways(switched, res);
    expect(takeaways.totalTripCostText).toContain('enter airfare or refresh');
    expect(takeaways.timeTradeoffMainLine).toContain('enter airfare or refresh');
    expect(takeaways.timeTradeoffMainLine).not.toMatch(/saves \$/i);
    expect(takeaways.timeTradeoffGutCheckLine).toBeNull();
    expect(takeaways.combinedCostPerHourUsd).toBeNull();
    expect(takeaways.perPersonCostPerHourUsd).toBeNull();

    const summaryText = buildTextSummary(switched, res);
    expect(summaryText).toContain('Fly (Standard): Enter airfare or refresh');
    expect(summaryText).not.toContain('AA 1234');
    expect(summaryText).not.toContain('PHL 8:15 AM');
  });

  it('(b) shared flyGround binds Step 1 <-> Step 2 bidirectionally (dropoff, family_pickup, rideshare, rental), migrates legacy state, and survives swapTripRoute', () => {
    // 1) Legacy state migration using previously effective values
    const legacyRaw = {
      version: 2,
      chosenMode: 'fly_standard',
      trip: {
        origin: 'Bluffton, SC',
        destination: 'Allentown, PA',
        roundTripMiles: 1536,
        nights: 4,
        travelers: 2,
        startDate: '2027-06-10',
        endDate: '2027-06-14',
        quartersSpanned: 1,
        lodgingMode: 'hotel',
        destinationTransport: 'rental_car',
        airportParkingMode: 'dropoff',
        originAirportIata: 'SAV',
        destAirportIata: 'ABE',
      },
      flyStandard: {
        carrierId: 'american',
        fareSource: 'manual',
        roundTripFarePerPerson: 280,
        homeAccessMode: 'parking', // legacy trip.airportParkingMode: 'dropoff' overrode parking
        airportParkingDays: 5,
        airportDailyParkingRate: 18,
        homeAirportRideshareRT: 105,
        destGroundMode: 'family_pickup', // legacy trip.destinationTransport: 'rental_car' overrode family_pickup
        destRideshareTotal: 140,
        dailyRentalRate: 62,
        useNationalExecutive: true,
        rentalTaxesFees: 75,
        rentalFuelUsd: 30,
        destHotelDailyParking: 15,
      },
    };

    const migrated = mergeWithDefaultState(legacyRaw);
    expect(migrated.flyGround.homeAccessMode).toBe('dropoff');
    expect(migrated.flyGround.destGroundMode).toBe('rental');
    expect(migrated.flyGround.dailyRentalRate).toBe(62);
    expect(migrated.flyGround.rentalTaxesFees).toBe(75);
    expect(migrated.flyGround.destHotelDailyParking).toBe(15);
    expect('destinationTransport' in migrated.trip).toBe(false);
    expect('airportParkingMode' in migrated.trip).toBe(false);

    // 2) Bidirectional single-source-of-truth updates affect both Budget and Standard identically
    let state = createDefaultOptimizerState();
    state.trip.nights = 4;
    state.flyBudget.roundTripFarePerPerson = 150;
    state.flyStandard.roundTripFarePerPerson = 250;

    state = applyFlyGroundPatch(state, {
      homeAccessMode: 'dropoff',
      destGroundMode: 'family_pickup',
    });
    let res = calculateOptimizerResults(state);
    expect(res.columns.fly_budget.groundAndParkingUsd).toBe(0);
    expect(res.columns.fly_standard.groundAndParkingUsd).toBe(0);

    state = applyFlyGroundPatch(state, {
      homeAccessMode: 'rideshare',
      homeAirportRideshareRT: 85,
      destGroundMode: 'rideshare',
      destRideshareTotal: 120,
    });
    res = calculateOptimizerResults(state);
    expect(res.columns.fly_budget.groundAndParkingUsd).toBe(205);
    expect(res.columns.fly_standard.groundAndParkingUsd).toBe(205);

    // 3) swapTripRoute preserves flyGround completely intact
    const swapped = swapTripRoute(state);
    expect(swapped.flyGround).toEqual(state.flyGround);
    expect(swapped.flyGround.homeAccessMode).toBe('rideshare');
    expect(swapped.flyGround.homeAirportRideshareRT).toBe(85);
    expect(swapped.flyGround.destGroundMode).toBe('rideshare');
    expect(swapped.flyGround.destRideshareTotal).toBe(120);
  });

  it('(c) formats outbound flight times, flight numbers & layoverAirportIds via pure-string local AM/PM (zero timezone drift), tolerates legacy caches, and includes schedule in Copy Summary', () => {
    // Pure string local-clock AM/PM formatting
    expect(formatSerpApiLocalTime('2026-10-12 08:15')).toBe('8:15 AM');
    expect(formatSerpApiLocalTime('2026-10-12 10:25')).toBe('10:25 AM');
    expect(formatSerpApiLocalTime('2026-10-12 00:05')).toBe('12:05 AM');
    expect(formatSerpApiLocalTime('2026-10-12 12:00')).toBe('12:00 PM');
    expect(formatSerpApiLocalTime('2026-10-12 22:45')).toBe('10:45 PM');
    expect(formatSerpApiLocalTime('')).toBeNull();
    expect(formatSerpApiLocalTime(undefined)).toBeNull();

    // Nonstop formatted line
    expect(
      formatFlightItineraryScheduleLine({
        carrierName: 'American',
        flightNumbers: ['AA 1234'],
        departureAirportIata: 'PHL',
        arrivalAirportIata: 'SAV',
        outboundDepartureTime: '2026-10-12 08:15',
        outboundArrivalTime: '2026-10-12 10:25',
        oneWayDurationMinutes: 130,
        stopsLabel: 'Nonstop',
      }),
    ).toBe('American AA 1234 · PHL 8:15 AM → SAV 10:25 AM (2h 10m, Nonstop)');

    // 1-stop formatted line with via CLT
    expect(
      formatFlightItineraryScheduleLine({
        carrierName: 'American',
        flightNumbers: ['AA 1234', 'AA 5678'],
        departureAirportIata: 'PHL',
        arrivalAirportIata: 'SAV',
        outboundDepartureTime: '2026-10-12 08:15',
        outboundArrivalTime: '2026-10-12 12:40',
        oneWayDurationMinutes: 265,
        stopsLabel: '1 stop',
        layoverAirportIds: ['CLT'],
      }),
    ).toBe('American AA 1234 / AA 5678 · PHL 8:15 AM → SAV 12:40 PM (4h 25m, via CLT)');

    // Legacy cached itinerary (no outboundDepartureTime / outboundArrivalTime) omits gracefully
    const legacySlot = createDefaultOptimizerState().flyStandard;
    legacySlot.fareSource = 'live_serpapi';
    legacySlot.roundTripFarePerPerson = 250;
    expect(formatFlightSlotScheduleLine(legacySlot, 'PHL', 'SAV')).toBeNull();

    // Verify Copy Summary includes formatted itinerary line + muted return fallback
    const stateWithFlight = createDefaultOptimizerState();
    stateWithFlight.trip.originAirportIata = 'PHL';
    stateWithFlight.trip.destAirportIata = 'SAV';
    stateWithFlight.flyStandard = {
      ...stateWithFlight.flyStandard,
      carrierId: 'american',
      carrierLabel: 'American',
      flightNumbersLabel: 'AA 1234',
      stopsLabel: 'Nonstop',
      stopsCount: 0,
      oneWayDurationMinutes: 130,
      outboundDepartureTime: '2026-10-12 08:15',
      outboundArrivalTime: '2026-10-12 10:25',
      departureAirportIata: 'PHL',
      arrivalAirportIata: 'SAV',
      fareSource: 'live_serpapi',
      roundTripFarePerPerson: 260,
    };
    const resWithFlight = calculateOptimizerResults(stateWithFlight);
    const copyText = buildTextSummary(stateWithFlight, resWithFlight);
    expect(copyText).toContain(
      'Outbound Flight: American AA 1234 · PHL 8:15 AM → SAV 10:25 AM (2h 10m, Nonstop)',
    );
    expect(copyText).toContain(RETURN_FLIGHT_TIMES_FALLBACK);
  });

  it('(d) separates Transport vs. Lodging receipts: MyWay F&B never reduces Transport cash, points redeemed reconcile with Step 3 CPP, and family mode keeps Drive overnight stop intact', () => {
    // 1) Points Stay: 270,000 pts @ 0.40c/pt = $1,080, MyWay F&B = $80 (2 adults * $10 * 4n)
    const pointsState = createDefaultOptimizerState();
    pointsState.trip.nights = 4;
    pointsState.trip.travelers = 2;
    pointsState.trip.lodgingMode = 'hotel';
    pointsState.assumptions.pointValuationUsd = 0.004;
    pointsState.hilton.bookingMode = 'points';
    pointsState.hilton.pointsPerNight = 67500; // 270,000 pts total -> $1,080 @ 0.40c
    pointsState.hilton.awardIncidentalsUsd = 0;
    pointsState.hilton.fnbEnabled = true;
    pointsState.hilton.dailyFnbValuePerPerson = 10; // $80 total F&B perk
    pointsState.flyStandard.roundTripFarePerPerson = 250;

    const pointsRes = calculateOptimizerResults(pointsState);
    const drivePoints = pointsRes.columns.drive;
    const flyPoints = pointsRes.columns.fly_standard;

    // MyWay F&B NEVER reduces Cash Out-of-Pocket or Transport Subtotal!
    expect(drivePoints.fnbCashOffsetAppliedUsd).toBe(0);
    expect(drivePoints.fnbCreditValueUsd).toBe(80);
    expect(drivePoints.postCreditCashOutOfPocketUsd).toBeCloseTo(
      drivePoints.transportSubtotalUsd,
      6,
    );
    expect(flyPoints.fnbCashOffsetAppliedUsd).toBe(0);
    expect(flyPoints.postCreditCashOutOfPocketUsd).toBeCloseTo(
      flyPoints.transportSubtotalUsd,
      6,
    );

    // Points Redeemed ($1,080) is included in Effective Trip Cost, reconciling strictly with Step 3!
    expect(pointsRes.hotel.activeStay.totalPointsRedeemed).toBe(270000);
    expect(pointsRes.hotel.activeStay.pointsRedeemedValueUsd).toBeCloseTo(1080, 6);
    expect(drivePoints.pointsRedeemedValueUsd).toBeCloseTo(1080, 6);
    expect(drivePoints.netEffectiveCostUsd).toBeCloseTo(
      drivePoints.postCreditCashOutOfPocketUsd +
        1080 -
        drivePoints.totalPointsEarnedValueUsd -
        80,
      6,
    );
    expect(drivePoints.netEffectiveCostUsd).toBeCloseTo(
      drivePoints.transportSubtotalUsd -
        drivePoints.transportPointsValueUsd +
        pointsRes.hotel.activeStay.netEffectiveHotelCostUsd,
      6,
    );

    // Cash vs Points Effective Trip Cost delta on Step 2 equals Step 3's cashVsPointsNetDeltaUsd exactly!
    const cashState = structuredClone(pointsState);
    cashState.hilton.bookingMode = 'cash';
    const cashRes = calculateOptimizerResults(cashState);
    const step2Delta =
      cashRes.columns.drive.netEffectiveCostUsd - pointsRes.columns.drive.netEffectiveCostUsd;
    expect(step2Delta).toBeCloseTo(cashRes.hotel.cashVsPointsNetDeltaUsd, 6);

    // 2) Family stay keeps Drive's +1 overnight stop each way intact in Transport
    const familyState = structuredClone(pointsState);
    familyState.trip.lodgingMode = 'family';
    familyState.drive.includeEnRouteStop = true;
    familyState.drive.enRouteHotelUsd = 140;
    familyState.drive.enRouteMealsUsd = 60;
    const familyRes = calculateOptimizerResults(familyState);
    expect(familyRes.columns.drive.hotelGrossCashUsd).toBe(0);
    expect(familyRes.columns.drive.fnbCreditValueUsd).toBe(0);
    expect(familyRes.columns.drive.pointsRedeemedValueUsd).toBe(0);
    expect(familyRes.columns.drive.ancillaryFeesUsd).toBe(
      familyState.drive.tollsUsd + 140 * 2 + 60 * 2,
    );
    expect(familyRes.columns.drive.postCreditCashOutOfPocketUsd).toBeCloseTo(
      familyRes.columns.drive.transportSubtotalUsd,
      6,
    );
  });

  it('(e) supports 2-column DRIVE | FLY, flightFareTier toggle with 1-line comparison hint, and legacy chosenMode snapshot migration', () => {
    const state = createDefaultOptimizerState();
    state.trip.travelers = 2;
    state.flightFareTier = 'standard';
    state.chosenMode = 'fly';
    state.flyStandard.carrierId = 'american'; // $0 bag with AA card
    state.flyStandard.roundTripFarePerPerson = 260; // $520 total
    state.flyBudget.carrierId = 'allegiant'; // $268 carry-on + seats
    state.flyBudget.roundTripFarePerPerson = 150; // $300 + $268 = $568 -> $48 more than Standard

    const res = calculateOptimizerResults(state);
    expect(getActiveFlyColumn(state, res).mode).toBe('fly_standard');
    expect(getBudgetVsStandardHint(res)).toBe('Basic Economy is $48 more after bags/seats');

    // CSV export and Copy Summary collapse cleanly to 2 columns: Drive & Fly (Standard)
    const csvStd = buildCsvExport(state, res);
    expect(csvStd.split('\n')[0]).toBe('"Metric","Drive","Fly (Standard)"');
    expect(csvStd).not.toContain('Fly Budget');

    const textStd = buildTextSummary(state, res);
    expect(textStd).toContain('Selection: Fly (Standard)');
    expect(textStd).toContain('Fly (Standard)');
    expect(textStd).not.toContain('Fly Budget');

    // Toggling flightFareTier to 'budget' switches active Fly column cleanly
    const budgetState = structuredClone(state);
    budgetState.flightFareTier = 'budget';
    budgetState.flyBudget.roundTripFarePerPerson = 95; // $190 + $268 = $458 -> saves $62 vs Standard ($520)
    const budgetRes = calculateOptimizerResults(budgetState);
    expect(getActiveFlyColumn(budgetState, budgetRes).mode).toBe('fly_budget');
    expect(getBudgetVsStandardHint(budgetRes)).toBe('Basic Economy saves $62 after bags/seats');
    expect(buildCsvExport(budgetState, budgetRes).split('\n')[0]).toBe(
      '"Metric","Drive","Fly (Basic Economy)"',
    );

    // Legacy chosenMode snapshot migrations ('fly_budget' & 'fly_standard')
    const legacyBudgetSnap = sanitizeSnapshotStateForLoad({
      id: 'snap_legacy_budget',
      name: 'Legacy Budget',
      savedAt: '2026-10-01T00:00:00.000Z',
      summary: 'Legacy',
      state: {
        ...createDefaultOptimizerState(),
        chosenMode: 'fly_budget' as unknown as 'fly',
        flightFareTier: undefined as unknown as 'standard',
      },
    });
    expect(legacyBudgetSnap.chosenMode).toBe('fly');
    expect(legacyBudgetSnap.flightFareTier).toBe('budget');

    const legacyStandardSnap = sanitizeSnapshotStateForLoad({
      id: 'snap_legacy_standard',
      name: 'Legacy Standard',
      savedAt: '2026-10-01T00:00:00.000Z',
      summary: 'Legacy',
      state: {
        ...createDefaultOptimizerState(),
        chosenMode: 'fly_standard' as unknown as 'fly',
        flightFareTier: undefined as unknown as 'standard',
      },
    });
    expect(legacyStandardSnap.chosenMode).toBe('fly');
    expect(legacyStandardSnap.flightFareTier).toBe('standard');
  });

  it('(f) uses parent-friendly plain-English provenance & labels (Estimated highway route, Rental Gas, cents per point, zero OSRM/ULCC jargon)', () => {
    const state = createDefaultOptimizerState();
    state.trip.routeMeasureSource = 'live_route';
    state.flyGround.destGroundMode = 'rental';
    state.flyGround.rentalFuelUsd = 32;
    state.flyStandard.fareSource = 'live_serpapi';
    state.flyStandard.stopsCount = 0;
    state.flyStandard.stopsLabel = 'Nonstop';
    state.flyStandard.roundTripFarePerPerson = 240;

    const res = calculateOptimizerResults(state);
    expect(res.columns.drive.fareProvenanceLabel).toBe('Estimated highway route');
    expect(res.columns.drive.fareProvenanceLabel).not.toContain('OSRM');

    expect(res.columns.fly_standard.fareProvenanceLabel).toBe('Live · Google Flights');
    const rentalGasLine = res.columns.fly_standard.lines.find((l) => l.key === 'dest_rental_fuel');
    expect(rentalGasLine?.label).toBe('Rental Gas');

    expect(state.flyBudget.stopsLabel).toBe('Nonstop · Budget airline');
    expect(state.flyBudget.stopsLabel).not.toContain('ULCC');

    const copyText = buildTextSummary(state, res);
    expect(copyText).toContain('cents per point');
    expect(copyText).not.toMatch(/\b(OSRM|ULCC|SERPAPI)\b/i);

    const takeaways = buildAnalyticalTakeaways(state, res);
    expect(takeaways.totalTripCostText).not.toMatch(/\b(OSRM|ULCC|SERPAPI)\b/i);
    expect(takeaways.timeTradeoffMainLine).not.toMatch(/\b(OSRM|ULCC|SERPAPI)\b/i);
  });
});
