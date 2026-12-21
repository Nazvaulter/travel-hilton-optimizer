import { describe, expect, it } from 'vitest';
import {
  HILTON_2026_POLICY_FLAGS,
  detectHiltonBrandFromPropertyName,
} from '../constants/hilton2026';
import { DEFAULT_OPTIMIZER_STATE } from '../constants/presets';
import type { OptimizerState } from '../types/optimizer';
import {
  calculateHotelStayEvaluation,
  calculateOptimizerResults,
  getHiltonPerDollarMultipliers,
} from './calculator';

function cloneDefaultState(): OptimizerState {
  return structuredClone(DEFAULT_OPTIMIZER_STATE);
}

describe('2026 Hilton, Card Wallet & Neutral Travel Cost Engine', () => {
  it('defaults to Bluffton SC -> Allentown PA for 2 adult travelers, 4 nights, manual unconfigured airfares, and zero auto-winner bias', () => {
    const state = cloneDefaultState();
    expect(state.trip.origin).toBe('Bluffton, SC');
    expect(state.trip.destination).toBe('Allentown, PA');
    expect(state.trip.travelers).toBe(2);
    expect(state.trip.nights).toBe(4);
    expect(state.chosenMode).toBeNull();
    expect(state.flyBudget.fareSource).toBe('manual');
    expect(state.flyBudget.roundTripFarePerPerson).toBe(0);
    expect(state.flyStandard.fareSource).toBe('manual');
    expect(state.flyStandard.roundTripFarePerPerson).toBe(0);
    expect(state.wallet.hiltonHonorsDiamond).toBe(true);
    expect(state.wallet.amexHiltonSurpass).toBe(true);
    expect(state.wallet.americanAirlinesCard).toBe(true);
    expect(state.wallet.unitedAirlinesCard).toBe(true);
    expect(HILTON_2026_POLICY_FLAGS.defaultIrsMileageRate2026Usd).toBe(0.76);
  });

  it('maintains Net Effective Cost <= Post-Credit Cash <= Gross Cash Out-of-Pocket across all modes and stays with zero time-value pollution', () => {
    const scenarios = [
      (s: OptimizerState) => {
        s.flyBudget.roundTripFarePerPerson = 158;
        s.flyStandard.roundTripFarePerPerson = 328;
        s.assumptions.includeTimeValue = true;
        s.assumptions.valueOfTimePerHour = 120; // Must NEVER leak into Net Effective Cost
      },
      (s: OptimizerState) => {
        s.trip.nights = 5;
        s.hilton.bookingMode = 'points';
        s.hilton.pointsPerNight = 50000;
        s.flyBudget.roundTripFarePerPerson = 180;
        s.flyStandard.roundTripFarePerPerson = 310;
      },
      (s: OptimizerState) => {
        s.trip.travelers = 1;
        s.hilton.bookingMode = 'cash';
        s.hilton.unusedQuarterlyCreditsCount = 2;
        s.hilton.nightlyCashRate = 60;
      },
    ];

    for (const configure of scenarios) {
      const state = cloneDefaultState();
      configure(state);
      const res = calculateOptimizerResults(state);
      for (const col of res.columnOrder) {
        expect(col.netEffectiveCostUsd).toBeLessThanOrEqual(col.postCreditCashOutOfPocketUsd + 1e-9);
        expect(col.postCreditCashOutOfPocketUsd).toBeLessThanOrEqual(
          col.grossCashOutOfPocketUsd + 1e-9,
        );
      }

      // Turning time-value on/off must not alter Net Effective Cost by even a cent
      const toggled = structuredClone(state);
      toggled.assumptions.includeTimeValue = !state.assumptions.includeTimeValue;
      toggled.assumptions.valueOfTimePerHour = 250;
      const res2 = calculateOptimizerResults(toggled);
      expect(res2.columns.drive.netEffectiveCostUsd).toBeCloseTo(
        res.columns.drive.netEffectiveCostUsd,
        6,
      );
      expect(res2.columns.fly_budget.netEffectiveCostUsd).toBeCloseTo(
        res.columns.fly_budget.netEffectiveCostUsd,
        6,
      );
      expect(res2.columns.fly_standard.netEffectiveCostUsd).toBeCloseTo(
        res.columns.fly_standard.netEffectiveCostUsd,
        6,
      );
    }
  });

  it('enforces 1 or 2 adult travelers across airfare, checked bags, and Hilton MyWay F&B credits', () => {
    const solo = cloneDefaultState();
    solo.trip.travelers = 1;
    solo.trip.nights = 4;
    solo.flyBudget.roundTripFarePerPerson = 150;
    solo.flyBudget.includeCarryOn = true;
    solo.flyBudget.carrierId = 'allegiant'; // $90 RT carry-on, $44 RT seat
    solo.flyStandard.carrierId = 'delta';
    solo.flyStandard.roundTripFarePerPerson = 300;
    solo.flyStandard.includeCheckedBags = true; // $70 RT checked bag on Delta
    solo.hilton.dailyFnbValuePerPerson = 15;
    solo.hilton.fnbEnabled = true;

    const soloRes = calculateOptimizerResults(solo);
    expect(soloRes.columns.fly_budget.baseTransportUsd).toBe(150);
    expect(soloRes.columns.fly_budget.ancillaryFeesUsd).toBe(134); // 90 + 44
    expect(soloRes.columns.fly_standard.ancillaryFeesUsd).toBe(70); // 1 * 70
    expect(soloRes.hotel.activeStay.fnbEligibleGuests).toBe(1);
    expect(soloRes.hotel.activeStay.fnbCreditValueUsd).toBe(60); // 1 * $15 * 4n

    const duo = structuredClone(solo);
    duo.trip.travelers = 2;
    const duoRes = calculateOptimizerResults(duo);
    expect(duoRes.columns.fly_budget.baseTransportUsd).toBe(300);
    expect(duoRes.columns.fly_budget.ancillaryFeesUsd).toBe(268); // 2 * (90 + 44)
    expect(duoRes.columns.fly_standard.ancillaryFeesUsd).toBe(140); // 2 * 70
    expect(duoRes.hotel.activeStay.fnbEligibleGuests).toBe(2);
    expect(duoRes.hotel.activeStay.fnbCreditValueUsd).toBe(120); // 2 * $15 * 4n

    // Out-of-bounds runtime input (>2 travelers) strictly clamps to 2
    const clamped = structuredClone(duo);
    (clamped.trip as { travelers: number }).travelers = 4;
    const clampedRes = calculateOptimizerResults(clamped);
    expect(clampedRes.columns.fly_budget.baseTransportUsd).toBe(300);
    expect(clampedRes.hotel.activeStay.fnbEligibleGuests).toBe(2);
  });

  it('auto-waives 1st checked bag on American & United flights when matching credit cards are enabled in wallet', () => {
    const state = cloneDefaultState();
    state.trip.travelers = 2;
    state.flyStandard.carrierId = 'american';
    state.flyStandard.includeCheckedBags = true;
    state.flyStandard.useCarrierDefaultBags = true;
    state.wallet.americanAirlinesCard = true;
    state.wallet.unitedAirlinesCard = true;

    const aaWaived = calculateOptimizerResults(state).columns.fly_standard;
    expect(aaWaived.ancillaryFeesUsd).toBe(0);
    expect(aaWaived.checkedBagWaiverLabel).toBe('$0 · AA Card Perk');

    // Removing AA card charges standard $70/person ($140 for 2 adults)
    state.wallet.americanAirlinesCard = false;
    const aaPaid = calculateOptimizerResults(state).columns.fly_standard;
    expect(aaPaid.ancillaryFeesUsd).toBe(140);
    expect(aaPaid.checkedBagWaiverLabel).toBeNull();

    // Switching to United with United card enabled waives checked bags
    state.flyStandard.carrierId = 'united';
    const uaWaived = calculateOptimizerResults(state).columns.fly_standard;
    expect(uaWaived.ancillaryFeesUsd).toBe(0);
    expect(uaWaived.checkedBagWaiverLabel).toBe('$0 · United Card Perk');

    // Switching to Delta charges $70/person ($140 for 2 adults)
    state.flyStandard.carrierId = 'delta';
    const deltaPaid = calculateOptimizerResults(state).columns.fly_standard;
    expect(deltaPaid.ancillaryFeesUsd).toBe(140);
    expect(deltaPaid.checkedBagWaiverLabel).toBeNull();
  });

  it('auto-detects 2026 Hilton 10x vs 5x brand tiers accurately including Homewood Suites and Spark at 5x', () => {
    expect(detectHiltonBrandFromPropertyName('Homewood Suites by Hilton Allentown')?.id).toBe(
      'homewood_suites',
    );
    expect(
      detectHiltonBrandFromPropertyName('Homewood Suites by Hilton Allentown')?.basePointsPerDollar,
    ).toBe(5);
    expect(detectHiltonBrandFromPropertyName('Spark by Hilton Bluffton')?.id).toBe('spark');
    expect(detectHiltonBrandFromPropertyName('Spark by Hilton Bluffton')?.basePointsPerDollar).toBe(
      5,
    );
    expect(detectHiltonBrandFromPropertyName('Home2 Suites by Hilton')?.basePointsPerDollar).toBe(5);
    expect(detectHiltonBrandFromPropertyName('Tru by Hilton Easton')?.basePointsPerDollar).toBe(5);

    expect(
      detectHiltonBrandFromPropertyName('Hilton Garden Inn Allentown Airport')?.basePointsPerDollar,
    ).toBe(10);
    expect(detectHiltonBrandFromPropertyName('Hampton Inn Bluffton')?.basePointsPerDollar).toBe(
      10,
    );
    expect(
      detectHiltonBrandFromPropertyName('Hilton Philadelphia City Avenue')?.basePointsPerDollar,
    ).toBe(10);
    expect(detectHiltonBrandFromPropertyName('Marriott Downtown Hotel')).toBeNull();

    const hiltonDiamond = getHiltonPerDollarMultipliers('hilton', 'diamond', true);
    expect(hiltonDiamond.totalPerDollar).toBe(32);
    const homewoodDiamond = getHiltonPerDollarMultipliers('homewood_suites', 'diamond', true);
    expect(homewoodDiamond.totalPerDollar).toBe(22);
    const sparkDiamond = getHiltonPerDollarMultipliers('spark', 'diamond', true);
    expect(sparkDiamond.totalPerDollar).toBe(22);
  });

  it('applies 5th Night Free and zeroes resort fees on 5-night all-points stays for Silver+', () => {
    const state = cloneDefaultState();
    state.trip.nights = 5;
    state.hilton.bookingMode = 'points';
    state.hilton.pointsPerNight = 60000;
    state.hilton.includeResortFee = true;
    state.hilton.dailyResortFee = 45;
    state.hilton.selectedTier = 'diamond';
    state.hilton.awardIncidentalsUsd = 0;

    const hotel = calculateHotelStayEvaluation(state);
    expect(hotel.cashStay.resortFeesUsd).toBe(225);
    expect(hotel.pointsStay.freeNightsApplied).toBe(1);
    expect(hotel.pointsStay.paidPointNights).toBe(4);
    expect(hotel.pointsStay.totalPointsRedeemed).toBe(240000);
    expect(hotel.pointsStay.resortFeesUsd).toBe(0);
    expect(hotel.resortFeeSavingsOnPointsUsd).toBe(225);
    expect(hotel.fifthNightFreePointSavings).toBe(60000);

    // Member without Surpass does NOT get 5th Night Free
    state.hilton.hasSurpassCard = false;
    state.wallet.amexHiltonSurpass = false;
    state.hilton.selectedTier = 'member';
    const memberHotel = calculateHotelStayEvaluation(state);
    expect(memberHotel.pointsStay.freeNightsApplied).toBe(0);
    expect(memberHotel.pointsStay.totalPointsRedeemed).toBe(300000);
  });

  it('uses official 2026 IRS $0.76/mi (IR-2026-29) without double-counting separate fuel or wear-and-tear', () => {
    const state = cloneDefaultState();
    state.trip.roundTripMiles = 1000;
    state.assumptions.gasPricePerGallon = 3.2;
    state.assumptions.vehicleMpg = 25;
    state.assumptions.includeWearAndTear = true;
    state.assumptions.perMileMaintenanceRate = 0.2;
    state.assumptions.useIrsStandardRate = false;
    state.assumptions.irsPerMileRate = HILTON_2026_POLICY_FLAGS.defaultIrsMileageRate2026Usd; // 0.76
    state.drive.tollsUsd = 0;
    state.drive.includeEnRouteStop = false;
    state.drive.dailyDestinationParkingUsd = 0;

    const standardDrive = calculateOptimizerResults(state).columns.drive;
    // Fuel: (1000 / 25) * 3.20 = $128; Wear & tear: 1000 * 0.20 = $200 -> $328
    expect(standardDrive.baseTransportUsd).toBeCloseTo(328, 5);

    state.assumptions.useIrsStandardRate = true;
    const irsDrive = calculateOptimizerResults(state).columns.drive;
    // 1000 * 0.76 = $760 with zero separate fuel or maintenance lines
    expect(irsDrive.baseTransportUsd).toBeCloseTo(760, 5);
    expect(irsDrive.transportSubtotalUsd).toBeCloseTo(760, 5);
    expect(irsDrive.lines.find((line) => line.key === 'fuel')).toBeUndefined();
    expect(irsDrive.lines.find((line) => line.key === 'wear_and_tear')).toBeUndefined();
  });

  it('caps quarterly Surpass credit at $50 per unused quarter and enforces 2026 Diamond Reserve dual-gate', () => {
    const state = cloneDefaultState();
    state.trip.nights = 5;
    state.hilton.bookingMode = 'cash';
    state.hilton.nightlyCashRate = 200;
    state.hilton.includeResortFee = false;
    state.hilton.selectedTier = 'member';
    state.hilton.hasSurpassCard = true;
    state.wallet.amexHiltonSurpass = true;
    state.hilton.unusedQuarterlyCreditsCount = 2;

    state.ytd.ytdNights = 75;
    state.ytd.ytdStays = 30;
    state.ytd.ytdEligibleHiltonSpend = 9000;
    state.ytd.ytdSurpassSpend = 39000;

    const lowSpendRes = calculateOptimizerResults(state);
    expect(lowSpendRes.hotel.cashStay.surpassCreditAppliedUsd).toBe(100);
    const reserveLow = lowSpendRes.tiersAndMilestones.tierChecks.find(
      (c) => c.tier.id === 'diamond_reserve',
    )!;
    expect(reserveLow.qualifiedAfterTrip).toBe(false);
    expect(lowSpendRes.tiersAndMilestones.rolloverNightsTo2027).toBe(0);
    expect(lowSpendRes.tiersAndMilestones.highestEarnedTierAfter.id).toBe('diamond');

    state.ytd.ytdEligibleHiltonSpend = 17500;
    const qualifiedRes = calculateOptimizerResults(state);
    expect(
      qualifiedRes.tiersAndMilestones.tierChecks.find((c) => c.tier.id === 'diamond_reserve')!
        .qualifiedAfterTrip,
    ).toBe(true);
  });

  it('solves exact break-even round-trip fare matching Drive net effective cost', () => {
    const state = cloneDefaultState();
    state.trip.travelers = 1;
    state.trip.roundTripMiles = 1400;
    state.flyBudget.roundTripFarePerPerson = 0;
    state.flyBudget.destGroundMode = 'rideshare';
    state.flyBudget.destRideshareTotal = 80;

    const initial = calculateOptimizerResults(state);
    const breakEven = initial.breakEven.flyBudgetMaxRoundTripFarePerPerson!;
    expect(breakEven).toBeGreaterThan(0);

    state.flyBudget.roundTripFarePerPerson = breakEven;
    const check = calculateOptimizerResults(state);
    expect(check.columns.fly_budget.netEffectiveCostUsd).toBeCloseTo(
      check.columns.drive.netEffectiveCostUsd,
      1,
    );
  });

  it('attributes only actual Surpass charges: excludes on-folio MyWay F&B credits, keeps $50/qtr statement credit, and toggles airfare card without altering gross/net cost math', () => {
    const state = cloneDefaultState();
    state.trip.startDate = '2026-11-10';
    state.trip.endDate = '2026-11-14';
    state.trip.nights = 4;
    state.trip.travelers = 2;
    state.hilton.bookingMode = 'cash';
    state.hilton.nightlyCashRate = 175;
    state.hilton.taxRatePct = 11;
    state.hilton.includeResortFee = false;
    state.hilton.fnbEnabled = true;
    state.hilton.dailyFnbValuePerPerson = 10; // $80 total on-folio MyWay F&B credit
    state.hilton.unusedQuarterlyCreditsCount = 1; // $50 Amex statement credit
    state.hilton.airfarePaymentCard = 'aa_card';
    state.chosenMode = 'fly_standard';
    state.flyStandard.carrierId = 'american';
    state.flyStandard.roundTripFarePerPerson = 300; // $600 airfare
    state.flyStandard.includeCheckedBags = true; // waived via AA card
    state.flyStandard.preferredSeatUpgradePerPerson = 25; // $50 seat upgrade
    state.flyBudget.roundTripFarePerPerson = 150; // $300 airfare

    const aaCardRes = calculateOptimizerResults(state);
    // Hotel gross = 4 * 175 * 1.11 = $777; on-folio F&B credit = $80; $50 Amex statement credit stays in card charge
    const expectedHotelCardCharge = 777 - 80; // $697
    const stdGround = aaCardRes.columns.fly_standard.groundAndParkingUsd;
    expect(aaCardRes.columns.fly_standard.totalCardSpendUsd).toBeCloseTo(
      stdGround + expectedHotelCardCharge,
      4,
    );
    // Verify changing unusedQuarterlyCreditsCount (0 vs 2 quarters) does NOT reduce Surpass card spend
    const stateZeroCredit = structuredClone(state);
    stateZeroCredit.hilton.unusedQuarterlyCreditsCount = 0;
    const zeroCreditRes = calculateOptimizerResults(stateZeroCredit);
    expect(zeroCreditRes.columns.fly_standard.totalCardSpendUsd).toBeCloseTo(
      aaCardRes.columns.fly_standard.totalCardSpendUsd,
      4,
    );

    // Toggling airfarePaymentCard to Surpass adds airfare + airline ancillaries ($600 + $50) to Surpass spend
    const surpassAirfareState = structuredClone(state);
    surpassAirfareState.hilton.airfarePaymentCard = 'surpass';
    const surpassAirfareRes = calculateOptimizerResults(surpassAirfareState);
    expect(surpassAirfareRes.columns.fly_standard.totalCardSpendUsd).toBeCloseTo(
      aaCardRes.columns.fly_standard.totalCardSpendUsd + 650,
      4,
    );
    expect(surpassAirfareRes.columns.fly_budget.totalCardSpendUsd).toBeCloseTo(
      aaCardRes.columns.fly_budget.totalCardSpendUsd +
        surpassAirfareRes.columns.fly_budget.baseTransportUsd +
        surpassAirfareRes.columns.fly_budget.ancillaryFeesUsd,
      4,
    );

    // Gross, post-credit, and net effective cost math must remain completely unchanged across all modes
    for (const mode of ['drive', 'fly_budget', 'fly_standard'] as const) {
      expect(surpassAirfareRes.columns[mode].grossCashOutOfPocketUsd).toBeCloseTo(
        aaCardRes.columns[mode].grossCashOutOfPocketUsd,
        6,
      );
      expect(surpassAirfareRes.columns[mode].postCreditCashOutOfPocketUsd).toBeCloseTo(
        aaCardRes.columns[mode].postCreditCashOutOfPocketUsd,
        6,
      );
      expect(surpassAirfareRes.columns[mode].netEffectiveCostUsd).toBeCloseTo(
        aaCardRes.columns[mode].netEffectiveCostUsd,
        6,
      );
    }

    // On an all-points stay with $0 incidentals, on-folio F&B credit must clamp hotel card charge at $0 (never negative)
    const pointsState = structuredClone(state);
    pointsState.hilton.bookingMode = 'points';
    pointsState.hilton.awardIncidentalsUsd = 0;
    const pointsRes = calculateOptimizerResults(pointsState);
    expect(pointsRes.columns.fly_standard.totalCardSpendUsd).toBeCloseTo(stdGround, 4);
  });

  it('resets Surpass spend milestones to $0 YTD with "Resets Jan 1, 2027 ($0 YTD)" when a 2027 trip is evaluated against 2026 YTD spend', () => {
    const state = cloneDefaultState();
    state.chosenMode = 'drive';
    state.ytd.ytdSpendYear = 2026;
    state.ytd.ytdSurpassSpend = 14500;
    state.trip.startDate = '2027-01-19';
    state.trip.endDate = '2027-01-23';

    const res2027 = calculateOptimizerResults(state);
    const tm2027 = res2027.tiersAndMilestones;
    expect(tm2027.tripDepartureYear).toBe(2027);
    expect(tm2027.ytdSpendYear).toBe(2026);
    expect(tm2027.surpassCalendarYearReset).toBe(true);
    expect(tm2027.surpassResetLabel).toBe('Resets Jan 1, 2027 ($0 YTD)');
    expect(tm2027.beforeSurpassSpend).toBe(0);
    expect(tm2027.afterSurpassSpend).toBeCloseTo(res2027.columns.drive.totalCardSpendUsd, 4);
    expect(tm2027.fnrMilestone.beforePct).toBe(0);
    expect(tm2027.fnrMilestone.unlockedBefore).toBe(false);
    expect(tm2027.fnrMilestone.unlockedAfter).toBe(false);
    expect(tm2027.fnrMilestone.remainingAfterUsd).toBeCloseTo(
      15000 - res2027.columns.drive.totalCardSpendUsd,
      4,
    );

    // Same-year trip (2026 departure vs 2026 YTD) adds 2026 trip charges to 2026 YTD and unlocks $15,000 FNR
    const state2026 = structuredClone(state);
    state2026.trip.startDate = '2026-12-26';
    state2026.trip.endDate = '2026-12-30';
    const res2026 = calculateOptimizerResults(state2026);
    const tm2026 = res2026.tiersAndMilestones;
    expect(tm2026.surpassCalendarYearReset).toBe(false);
    expect(tm2026.surpassResetLabel).toBeNull();
    expect(tm2026.beforeSurpassSpend).toBe(14500);
    expect(tm2026.afterSurpassSpend).toBeCloseTo(
      14500 + res2026.columns.drive.totalCardSpendUsd,
      4,
    );
    expect(tm2026.fnrMilestone.unlockedAfter).toBe(true);
    expect(tm2026.fnrMilestone.remainingAfterUsd).toBe(0);

    // Calendar-year reset does not alter gross/net cost math
    expect(res2027.columns.drive.grossCashOutOfPocketUsd).toBeCloseTo(
      res2026.columns.drive.grossCashOutOfPocketUsd,
      6,
    );
    expect(res2027.columns.drive.netEffectiveCostUsd).toBeCloseTo(
      res2026.columns.drive.netEffectiveCostUsd,
      6,
    );
  });

  it('adds "+1 overnight stop each way" (2 nights lodging + 2 meal stops RT) to Drive cash, net cost, Surpass spend, and break-even fares', () => {
    const baseState = cloneDefaultState();
    baseState.drive.includeEnRouteStop = false;
    baseState.drive.enRouteHotelUsd = 140;
    baseState.drive.enRouteMealsUsd = 60;
    baseState.assumptions.pointValuationUsd = 0.005;

    const withoutStop = calculateOptimizerResults(baseState);

    const stopoverState = structuredClone(baseState);
    stopoverState.drive.includeEnRouteStop = true;
    const withStop = calculateOptimizerResults(stopoverState);

    // 2 nights RT: 2 * $140 = $280 lodging + 2 * $60 = $120 meals -> +$400 cash & card spend
    expect(withStop.columns.drive.grossCashOutOfPocketUsd).toBeCloseTo(
      withoutStop.columns.drive.grossCashOutOfPocketUsd + 400,
      4,
    );
    expect(withStop.columns.drive.postCreditCashOutOfPocketUsd).toBeCloseTo(
      withoutStop.columns.drive.postCreditCashOutOfPocketUsd + 400,
      4,
    );
    expect(withStop.columns.drive.totalCardSpendUsd).toBeCloseTo(
      withoutStop.columns.drive.totalCardSpendUsd + 400,
      4,
    );

    // Surpass points earned on stopover: 280 * 3x (840) + 120 * 6x (720) = +1,560 pts ($7.80 @ 0.5c)
    expect(withStop.columns.drive.totalPointsEarned).toBe(
      withoutStop.columns.drive.totalPointsEarned + 1560,
    );
    expect(withStop.columns.drive.netEffectiveCostUsd).toBeCloseTo(
      withoutStop.columns.drive.netEffectiveCostUsd + 400 - 1560 * 0.005,
      4,
    );

    // Break-even airfare increases because Drive became more expensive
    expect(withStop.breakEven.flyStandardMaxRoundTripFarePerPerson!).toBeGreaterThan(
      withoutStop.breakEven.flyStandardMaxRoundTripFarePerPerson!,
    );
  });
});
