import { describe, expect, it } from 'vitest';
import { createDefaultOptimizerState } from '../constants/presets';
import {
  applyTripPatch,
  buildTextSummary,
  deriveTripNightsFromDates,
  swapTripRoute,
} from '../state/useOptimizerState';
import { getNextStep, getPrevStep } from '../utils/stepNavigation';
import { buildAnalyticalTakeaways } from '../utils/summaryTakeaways';
import { calculateOptimizerResults } from './calculator';

describe('Parents UX: Family Stay Mode, Ground Transport, Auto Nights, Swap Route & Navigation', () => {
  it('(a) lodgingMode: family zeroes hotel/tax/resort/F&B/Surpass credit while keeping +1 overnight stop each way (Drive) active and omitting Hotel Verdict from summary/copy text', () => {
    const base = createDefaultOptimizerState();
    base.trip.startDate = '2026-10-10';
    base.trip.endDate = '2026-10-14';
    base.trip.nights = 4;
    base.trip.lodgingMode = 'family';
    base.hilton.bookingMode = 'cash';
    base.hilton.nightlyCashRate = 240;
    base.hilton.taxRatePct = 12;
    base.hilton.includeResortFee = true;
    base.hilton.dailyResortFee = 45;
    base.hilton.fnbEnabled = true;
    base.hilton.dailyFnbValuePerPerson = 15;
    base.hilton.unusedQuarterlyCreditsCount = 2;
    base.hilton.amortizeAnnualFee = true;
    base.hilton.pointsPerNight = 50000;
    base.flyBudget.roundTripFarePerPerson = 140;
    base.flyStandard.roundTripFarePerPerson = 280;
    base.drive.includeEnRouteStop = false;
    base.drive.enRouteHotelUsd = 150;
    base.drive.enRouteMealsUsd = 70;

    const familyRes = calculateOptimizerResults(base);

    // Destination lodging, taxes, resort fees, F&B, Surpass credits, and Hilton points are strictly $0
    expect(familyRes.hotel.activeStay.roomSubtotalUsd).toBe(0);
    expect(familyRes.hotel.activeStay.taxesUsd).toBe(0);
    expect(familyRes.hotel.activeStay.resortFeesUsd).toBe(0);
    expect(familyRes.hotel.activeStay.grossHotelCashUsd).toBe(0);
    expect(familyRes.hotel.activeStay.surpassCreditAppliedUsd).toBe(0);
    expect(familyRes.hotel.activeStay.fnbCreditValueUsd).toBe(0);
    expect(familyRes.hotel.activeStay.fnbEligibleGuests).toBe(0);
    expect(familyRes.hotel.activeStay.amortizedCardFeeUsd).toBe(0);
    expect(familyRes.hotel.activeStay.totalHotelPointsEarned).toBe(0);
    expect(familyRes.hotel.activeStay.totalPointsRedeemed).toBe(0);
    expect(familyRes.hotel.activeStay.netEffectiveHotelCostUsd).toBe(0);
    expect(familyRes.hotel.showFifthNightNudge).toBe(false);

    // Status progress adds 0 nights and 0 stays when staying with family
    expect(familyRes.tiersAndMilestones.afterNights).toBe(familyRes.tiersAndMilestones.beforeNights);
    expect(familyRes.tiersAndMilestones.afterStays).toBe(familyRes.tiersAndMilestones.beforeStays);
    expect(familyRes.tiersAndMilestones.afterEligibleSpend).toBe(
      familyRes.tiersAndMilestones.beforeEligibleSpend,
    );

    for (const col of familyRes.columnOrder) {
      expect(col.hotelGrossCashUsd).toBe(0);
      expect(col.hotelCashAfterCreditUsd).toBe(0);
      expect(col.surpassCreditAppliedUsd).toBe(0);
      expect(col.fnbCashOffsetAppliedUsd).toBe(0);
      expect(col.pointsRedeemedValueUsd).toBe(0);
    }

    // "+1 overnight stop each way (Drive)" stays completely independent in family mode
    const withStopover = structuredClone(base);
    withStopover.drive.includeEnRouteStop = true;
    const stopRes = calculateOptimizerResults(withStopover);

    // 2 nights * $150 lodging ($300) + 2 stops * $70 meals ($140) = +$440 on Drive only
    expect(stopRes.columns.drive.grossCashOutOfPocketUsd).toBeCloseTo(
      familyRes.columns.drive.grossCashOutOfPocketUsd + 440,
      4,
    );
    expect(stopRes.columns.drive.postCreditCashOutOfPocketUsd).toBeCloseTo(
      familyRes.columns.drive.postCreditCashOutOfPocketUsd + 440,
      4,
    );
    expect(stopRes.columns.drive.hotelGrossCashUsd).toBe(0);
    expect(stopRes.columns.fly_budget.grossCashOutOfPocketUsd).toBeCloseTo(
      familyRes.columns.fly_budget.grossCashOutOfPocketUsd,
      4,
    );
    expect(stopRes.columns.fly_standard.grossCashOutOfPocketUsd).toBeCloseTo(
      familyRes.columns.fly_standard.grossCashOutOfPocketUsd,
      4,
    );

    // Step 4 analytical takeaways & Copy Summary omit Hotel Verdict block cleanly
    const takeaways = buildAnalyticalTakeaways(withStopover, stopRes);
    expect(takeaways.hotelVerdictText).toBeNull();
    expect(takeaways.totalTripCostText).toContain('Drive');
    expect(takeaways.timeTradeoffMainLine.length).toBeGreaterThan(0);

    const copyText = buildTextSummary(withStopover, stopRes);
    expect(copyText).toContain('Lodging: Staying with Family ($0)');
    expect(copyText).not.toContain('Hotel Verdict');
    expect(copyText).not.toContain('Hilton Property & Tier');
    expect(copyText).toContain('1. Total Trip Cost (Drive vs. Fly — RT):');
    expect(copyText).toContain('2. Time Tradeoff (Is Flying Worth It?):');
  });

  it('(b) derives trip nights automatically from Departure/Return dates and syncs parking days & rental car days', () => {
    expect(deriveTripNightsFromDates('2026-08-10', '2026-08-16')).toBe(6);
    expect(deriveTripNightsFromDates('2026-08-10', '2026-08-10')).toBeNull();
    expect(deriveTripNightsFromDates('2026-08-16', '2026-08-10')).toBeNull();

    let state = createDefaultOptimizerState();
    state = applyTripPatch(state, {
      startDate: '2026-09-01',
      endDate: '2026-09-08',
      destinationTransport: 'rental_car',
      airportParkingMode: 'park',
    });
    state.flyBudget.airportDailyParkingRate = 15;
    state.flyStandard.airportDailyParkingRate = 15;
    state.flyBudget.dailyRentalRate = 50;
    state.flyStandard.dailyRentalRate = 50;
    state.flyBudget.useNationalExecutive = false;
    state.flyStandard.useNationalExecutive = false;
    state.flyBudget.rentalTaxesFees = 0;
    state.flyStandard.rentalTaxesFees = 0;
    state.flyBudget.rentalFuelUsd = 0;
    state.flyStandard.rentalFuelUsd = 0;

    // 7 nights -> 8 airport parking days & 7 rental car nights
    expect(state.trip.nights).toBe(7);
    expect(state.flyBudget.airportParkingDays).toBe(8);
    expect(state.flyStandard.airportParkingDays).toBe(8);

    const res7 = calculateOptimizerResults(state);
    // Parking = 8 * $15 = $120; Rental = 7 * $50 = $350 -> groundAndParkingUsd = $470
    expect(res7.columns.fly_budget.groundAndParkingUsd).toBe(470);
    expect(res7.columns.fly_standard.groundAndParkingUsd).toBe(470);

    // Changing return date to 3 nights later automatically shrinks both parking days (4) and rental nights (3)
    const state3 = applyTripPatch(state, { endDate: '2026-09-04' });
    expect(state3.trip.nights).toBe(3);
    expect(state3.flyBudget.airportParkingDays).toBe(4);
    expect(state3.flyStandard.airportParkingDays).toBe(4);

    const res3 = calculateOptimizerResults(state3);
    // Parking = 4 * $15 = $60; Rental = 3 * $50 = $150 -> groundAndParkingUsd = $210
    expect(res3.columns.fly_budget.groundAndParkingUsd).toBe(210);
    expect(res3.columns.fly_standard.groundAndParkingUsd).toBe(210);

    // Moving startDate past endDate advances endDate to keep trip nights valid
    const movedForward = applyTripPatch(state3, { startDate: '2026-09-20' });
    expect(movedForward.trip.nights).toBe(3);
    expect(movedForward.trip.endDate).toBe('2026-09-23');
  });

  it('(c) computes destinationTransport (family_pickup, rental_car, rideshare) and airportParkingMode (park, dropoff) accurately and swaps route cleanly', () => {
    const base = createDefaultOptimizerState();
    base.trip.lodgingMode = 'family';
    base.trip.nights = 4;
    base.flyBudget.airportParkingDays = 5;
    base.flyStandard.airportParkingDays = 5;
    base.flyBudget.airportDailyParkingRate = 14; // $70
    base.flyStandard.airportDailyParkingRate = 14; // $70
    base.flyBudget.dailyRentalRate = 60;
    base.flyStandard.dailyRentalRate = 60;
    base.flyBudget.useNationalExecutive = false;
    base.flyStandard.useNationalExecutive = false;
    base.flyBudget.rentalTaxesFees = 40;
    base.flyStandard.rentalTaxesFees = 40;
    base.flyBudget.rentalFuelUsd = 20;
    base.flyStandard.rentalFuelUsd = 20;
    base.flyBudget.destRideshareTotal = 130;
    base.flyStandard.destRideshareTotal = 130;

    // 1) Default: family_pickup ($0) + park ($70)
    const familyPickupPark = calculateOptimizerResults(base);
    expect(base.trip.destinationTransport).toBe('family_pickup');
    expect(base.trip.airportParkingMode).toBe('park');
    expect(familyPickupPark.columns.fly_budget.groundAndParkingUsd).toBe(70);
    expect(familyPickupPark.columns.fly_standard.groundAndParkingUsd).toBe(70);
    expect(
      familyPickupPark.columns.fly_standard.lines.find((l) => l.key === 'dest_family_pickup')
        ?.amountUsd,
    ).toBe(0);

    // 2) Drop-off ($0) + family_pickup ($0) -> $0 total ground & parking
    const dropoffState = applyTripPatch(base, { airportParkingMode: 'dropoff' });
    const dropoffRes = calculateOptimizerResults(dropoffState);
    expect(dropoffRes.columns.fly_budget.groundAndParkingUsd).toBe(0);
    expect(dropoffRes.columns.fly_standard.groundAndParkingUsd).toBe(0);
    expect(
      dropoffRes.columns.fly_standard.lines.find((l) => l.key === 'home_access')?.label,
    ).toBe('Home Airport Drop-Off');

    // 3) Rental car + park -> $70 parking + (4 * $60 + $40 tax + $20 fuel = $300) = $370
    const rentalState = applyTripPatch(base, {
      destinationTransport: 'rental_car',
      airportParkingMode: 'park',
    });
    const rentalRes = calculateOptimizerResults(rentalState);
    expect(rentalRes.columns.fly_budget.groundAndParkingUsd).toBe(370);
    expect(rentalRes.columns.fly_standard.groundAndParkingUsd).toBe(370);
    // Drive column is completely unaffected by Fly-only transport/parking toggles
    expect(rentalRes.columns.drive.netEffectiveCostUsd).toBeCloseTo(
      dropoffRes.columns.drive.netEffectiveCostUsd,
      6,
    );

    // 4) Rideshare + dropoff -> $0 parking + $130 rideshare = $130
    const rideshareState = applyTripPatch(base, {
      destinationTransport: 'rideshare',
      airportParkingMode: 'dropoff',
    });
    const rideshareRes = calculateOptimizerResults(rideshareState);
    expect(rideshareRes.columns.fly_budget.groundAndParkingUsd).toBe(130);
    expect(rideshareRes.columns.fly_standard.groundAndParkingUsd).toBe(130);

    // 5) Swap Origin <-> Destination swaps cities, coords, states, airports, and preserves distance
    const preSwap = createDefaultOptimizerState();
    preSwap.flyBudget.fareSource = 'live_serpapi';
    preSwap.flyBudget.selectedItineraryId = 'it-sav-abe';
    preSwap.flyBudget.roundTripFarePerPerson = 189;
    preSwap.flyStandard.fareSource = 'manual';
    preSwap.flyStandard.roundTripFarePerPerson = 299;

    const swapped = swapTripRoute(preSwap);
    expect(swapped.trip.origin).toBe('Allentown, PA');
    expect(swapped.trip.destination).toBe('Bluffton, SC');
    expect(swapped.trip.originAirportIata).toBe('ABE');
    expect(swapped.trip.destAirportIata).toBe('SAV');
    expect(swapped.trip.originState).toBe('PA');
    expect(swapped.trip.destState).toBe('SC');
    expect(swapped.trip.originLat).toBe(preSwap.trip.destLat);
    expect(swapped.trip.destLat).toBe(preSwap.trip.originLat);
    expect(swapped.trip.tripName).toBe('Allentown to Bluffton');
    expect(swapped.trip.roundTripMiles).toBe(preSwap.trip.roundTripMiles);
    // Clears stale live itinerary for reversed pair while keeping manual entries intact
    expect(swapped.flyBudget.selectedItineraryId).toBeNull();
    expect(swapped.flyBudget.fareSource).toBe('manual');
    expect(swapped.flyStandard.roundTripFarePerPerson).toBe(299);
  });

  it('(d) Next and Back step navigation skips Step 3 (hilton) when lodgingMode is family', () => {
    // Hotel mode visits all 4 steps
    expect(getNextStep('setup', 'hotel')).toEqual({
      tab: 'compare',
      label: 'Next: Compare Costs',
    });
    expect(getNextStep('compare', 'hotel')).toEqual({
      tab: 'hilton',
      label: 'Next: Hotel & Points',
    });
    expect(getNextStep('hilton', 'hotel')).toEqual({
      tab: 'summary',
      label: 'Next: View Summary',
    });
    expect(getNextStep('summary', 'hotel')).toBeNull();
    expect(getPrevStep('summary', 'hotel')).toEqual({ tab: 'hilton', label: 'Back' });
    expect(getPrevStep('hilton', 'hotel')).toEqual({ tab: 'compare', label: 'Back' });

    // Family stay mode skips Step 3 cleanly in both directions
    expect(getNextStep('setup', 'family')).toEqual({
      tab: 'compare',
      label: 'Next: Compare Costs',
    });
    expect(getNextStep('compare', 'family')).toEqual({
      tab: 'summary',
      label: 'Next: View Summary',
    });
    expect(getNextStep('hilton', 'family')).toEqual({
      tab: 'summary',
      label: 'Next: View Summary',
    });
    expect(getNextStep('summary', 'family')).toBeNull();
    expect(getPrevStep('summary', 'family')).toEqual({ tab: 'compare', label: 'Back' });
    expect(getPrevStep('compare', 'family')).toEqual({ tab: 'setup', label: 'Back' });
    expect(getPrevStep('setup', 'family')).toBeNull();
  });
});
