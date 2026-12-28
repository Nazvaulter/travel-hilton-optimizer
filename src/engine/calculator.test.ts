import { describe, expect, it } from 'vitest';
import {
  HILTON_2026_POLICY_FLAGS,
  HILTON_POINTS_PERK_COPY,
  detectHiltonBrandFromPropertyName,
  resolvePointsValuationLabel,
} from '../constants/hilton2026';
import { DEFAULT_OPTIMIZER_STATE } from '../constants/presets';
import type { OptimizerState } from '../types/optimizer';
import { formatPlaceDisplay } from '../utils/formatters';
import {
  calculateHotelStayEvaluation,
  calculateOptimizerResults,
  getHiltonPerDollarMultipliers,
  resolvePointsVerdictThresholds,
} from './calculator';
import { buildAnalyticalTakeaways } from '../utils/summaryTakeaways';
import { formatDriveBreakdownLine } from '../utils/timeContext';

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
    expect(HILTON_2026_POLICY_FLAGS.defaultPointValuationUsd).toBe(0.004);
    expect(HILTON_2026_POLICY_FLAGS.defaultPointValuationPreset).toBe('balanced');
    expect(state.assumptions.pointValuationUsd).toBe(0.004);
    expect(state.assumptions.pointsValuationPreset).toBe('balanced');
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
        // Post-Credit Cash Out-of-Pocket <= Gross Cash Out-of-Pocket (Surpass hotel credit only; never F&B subtracted from Transport)
        expect(col.postCreditCashOutOfPocketUsd).toBeLessThanOrEqual(
          col.grossCashOutOfPocketUsd + 1e-9,
        );
        // Effective Trip Cost strictly reconciles with Transport effective + Step 3 activeStay.netEffectiveHotelCostUsd
        expect(col.netEffectiveCostUsd).toBeCloseTo(
          col.transportSubtotalUsd -
            col.transportPointsValueUsd +
            res.hotel.activeStay.netEffectiveHotelCostUsd,
          6,
        );
        if (col.pointsRedeemedValueUsd === 0) {
          expect(col.netEffectiveCostUsd).toBeLessThanOrEqual(
            col.postCreditCashOutOfPocketUsd + 1e-9,
          );
        }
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
    state.ytd.ytdSpendYear = 2026;
    state.trip.startDate = '2026-11-10';
    state.trip.endDate = '2026-11-15';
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
    state.flyGround.destGroundMode = 'rideshare';
    state.flyGround.destRideshareTotal = 80;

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

  it('attributes full gross hotel bill to Surpass spend (without subtracting F&B credit) and gates airfare/ancillary Surpass 3x points on airfarePaymentCard', () => {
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
    state.hilton.dailyFnbValuePerPerson = 10; // $80 total MyWay F&B credit
    state.hilton.unusedQuarterlyCreditsCount = 1; // $50 Amex statement credit
    state.hilton.airfarePaymentCard = 'aa_card';
    state.chosenMode = 'fly';
    state.flightFareTier = 'standard';
    state.flyStandard.carrierId = 'american';
    state.flyStandard.roundTripFarePerPerson = 300; // $600 airfare
    state.flyStandard.includeCheckedBags = true; // waived via AA card
    state.flyStandard.preferredSeatUpgradePerPerson = 25; // $50 seat upgrade
    state.flyBudget.roundTripFarePerPerson = 150; // $300 airfare

    const aaCardRes = calculateOptimizerResults(state);
    // Hotel gross = 4 * 175 * 1.11 = $777; full gross hotel charge posts to Surpass (aligned with 12x points)
    const expectedHotelCardCharge = 777;
    const stdGround = aaCardRes.columns.fly_standard.groundAndParkingUsd;
    expect(aaCardRes.columns.fly_standard.totalCardSpendUsd).toBeCloseTo(
      stdGround + expectedHotelCardCharge,
      4,
    );

    // Selecting aa_card earns 0 Surpass points on airfare and airline ancillaries
    const stdAirfareLine = aaCardRes.columns.fly_standard.lines.find((l) => l.key === 'base_airfare')!;
    const stdSeatLine = aaCardRes.columns.fly_standard.lines.find((l) => l.key === 'preferred_seat')!;
    expect(stdAirfareLine.pointsEarned).toBe(0);
    expect(stdSeatLine.pointsEarned).toBe(0);
    const budgetAirfareLine = aaCardRes.columns.fly_budget.lines.find((l) => l.key === 'base_airfare')!;
    const budgetCarryOnLine = aaCardRes.columns.fly_budget.lines.find((l) => l.key === 'carry_on')!;
    expect(budgetAirfareLine.pointsEarned).toBe(0);
    expect(budgetCarryOnLine.pointsEarned).toBe(0);

    // Changing unusedQuarterlyCreditsCount or fnbEnabled does NOT reduce Surpass hotel card spend
    const stateZeroCredit = structuredClone(state);
    stateZeroCredit.hilton.unusedQuarterlyCreditsCount = 0;
    stateZeroCredit.hilton.fnbEnabled = false;
    const zeroCreditRes = calculateOptimizerResults(stateZeroCredit);
    expect(zeroCreditRes.columns.fly_standard.totalCardSpendUsd).toBeCloseTo(
      aaCardRes.columns.fly_standard.totalCardSpendUsd,
      4,
    );

    // Toggling airfarePaymentCard to Surpass adds airfare + airline ancillaries ($600 + $50) to Surpass spend and 3x points
    const surpassAirfareState = structuredClone(state);
    surpassAirfareState.hilton.airfarePaymentCard = 'surpass';
    const surpassAirfareRes = calculateOptimizerResults(surpassAirfareState);
    expect(surpassAirfareRes.columns.fly_standard.totalCardSpendUsd).toBeCloseTo(
      aaCardRes.columns.fly_standard.totalCardSpendUsd + 650,
      4,
    );
    expect(surpassAirfareRes.columns.fly_standard.totalPointsEarned).toBe(
      aaCardRes.columns.fly_standard.totalPointsEarned + Math.round(600 * 3) + Math.round(50 * 3),
    );
    expect(surpassAirfareRes.columns.fly_budget.totalCardSpendUsd).toBeCloseTo(
      aaCardRes.columns.fly_budget.totalCardSpendUsd +
        surpassAirfareRes.columns.fly_budget.baseTransportUsd +
        surpassAirfareRes.columns.fly_budget.ancillaryFeesUsd,
      4,
    );

    // Gross and post-credit cash stay identical; Drive net stays identical; Fly net decreases by the 3x points value
    for (const mode of ['drive', 'fly_budget', 'fly_standard'] as const) {
      expect(surpassAirfareRes.columns[mode].grossCashOutOfPocketUsd).toBeCloseTo(
        aaCardRes.columns[mode].grossCashOutOfPocketUsd,
        6,
      );
      expect(surpassAirfareRes.columns[mode].postCreditCashOutOfPocketUsd).toBeCloseTo(
        aaCardRes.columns[mode].postCreditCashOutOfPocketUsd,
        6,
      );
    }
    expect(surpassAirfareRes.columns.drive.netEffectiveCostUsd).toBeCloseTo(
      aaCardRes.columns.drive.netEffectiveCostUsd,
      6,
    );
    expect(surpassAirfareRes.columns.fly_standard.netEffectiveCostUsd).toBeCloseTo(
      aaCardRes.columns.fly_standard.netEffectiveCostUsd - 1950 * state.assumptions.pointValuationUsd,
      6,
    );

    // Break-even fare solver matches Drive net cost accurately for both aa_card and surpass
    const beAa = aaCardRes.breakEven.flyStandardMaxRoundTripFarePerPerson!;
    const checkAa = structuredClone(state);
    checkAa.flyStandard.roundTripFarePerPerson = beAa;
    const resCheckAa = calculateOptimizerResults(checkAa);
    expect(resCheckAa.columns.fly_standard.netEffectiveCostUsd).toBeCloseTo(
      resCheckAa.columns.drive.netEffectiveCostUsd,
      1,
    );

    const beSurpass = surpassAirfareRes.breakEven.flyStandardMaxRoundTripFarePerPerson!;
    const checkSurpass = structuredClone(surpassAirfareState);
    checkSurpass.flyStandard.roundTripFarePerPerson = beSurpass;
    const resCheckSurpass = calculateOptimizerResults(checkSurpass);
    expect(resCheckSurpass.columns.fly_standard.netEffectiveCostUsd).toBeCloseTo(
      resCheckSurpass.columns.drive.netEffectiveCostUsd,
      1,
    );
    expect(beSurpass).toBeGreaterThan(beAa);

    // On an all-points stay with $0 room charges, hotel card charge is $0
    const pointsState = structuredClone(state);
    pointsState.hilton.bookingMode = 'points';
    pointsState.hilton.awardIncidentalsUsd = 0;
    const pointsRes = calculateOptimizerResults(pointsState);
    expect(pointsRes.columns.fly_standard.totalCardSpendUsd).toBeCloseTo(stdGround, 4);
  });

  it('excludes resort fees from Hilton eligible spend and Base/Elite points while keeping them in Surpass 12x and card spend', () => {
    const state = cloneDefaultState();
    state.trip.nights = 4;
    state.hilton.brandId = 'hilton';
    state.hilton.selectedTier = 'diamond';
    state.hilton.bookingMode = 'cash';
    state.hilton.nightlyCashRate = 200; // $800 room subtotal
    state.hilton.taxRatePct = 10; // $80 taxes
    state.hilton.includeResortFee = true;
    state.hilton.dailyResortFee = 50; // $200 resort fees -> $1,080 gross
    state.ytd.ytdSpendYear = 2026;
    state.trip.startDate = '2026-10-10';
    state.trip.endDate = '2026-10-14';
    state.ytd.ytdEligibleHiltonSpend = 1000;

    const res = calculateOptimizerResults(state);
    expect(res.hotel.cashStay.roomSubtotalUsd).toBe(800);
    expect(res.hotel.cashStay.resortFeesUsd).toBe(200);
    expect(res.hotel.cashStay.grossHotelCashUsd).toBe(1080);

    // Hilton eligible base spend excludes $200 resort fees
    expect(res.hotel.cashStay.eligibleBaseSpendUsd).toBe(800);
    expect(res.hotel.cashStay.basePointsEarned).toBe(8000); // 10x * $800
    expect(res.hotel.cashStay.eliteBonusPointsEarned).toBe(8000); // 10x * $800
    // Surpass 12x includes full $1,080 gross (room + tax + resort fees)
    expect(res.hotel.cashStay.surpassCardPointsEarned).toBe(12960); // 12x * $1,080
    expect(res.hotel.cashStay.totalHotelPointsEarned).toBe(28960);
    // Hilton status eligible spend only adds $800, NOT $1,000
    expect(res.tiersAndMilestones.afterEligibleSpend).toBe(1800);
  });

  it('awards Hilton Base + Elite points and Hilton Eligible Spend on award stay room charges (except SLH)', () => {
    const state = cloneDefaultState();
    state.trip.startDate = '2026-10-10';
    state.trip.endDate = '2026-10-14';
    state.trip.nights = 4;
    state.hilton.brandId = 'hilton';
    state.hilton.selectedTier = 'diamond';
    state.hilton.bookingMode = 'points';
    state.hilton.awardIncidentalsUsd = 200;
    state.ytd.ytdSpendYear = 2026;
    state.ytd.ytdEligibleHiltonSpend = 500;

    const res = calculateOptimizerResults(state);
    expect(res.hotel.pointsStay.eligibleBaseSpendUsd).toBe(200);
    expect(res.hotel.pointsStay.basePointsEarned).toBe(2000); // 10x * $200
    expect(res.hotel.pointsStay.eliteBonusPointsEarned).toBe(2000); // 10x * $200
    expect(res.hotel.pointsStay.surpassCardPointsEarned).toBe(2400); // 12x * $200
    expect(res.hotel.pointsStay.totalHotelPointsEarned).toBe(6400);
    expect(res.tiersAndMilestones.afterEligibleSpend).toBe(700);

    // SLH properties do NOT earn Hilton Base/Elite points or Hilton Eligible Spend on award folio
    const slhState = structuredClone(state);
    slhState.hilton.selectedPropertyName = 'Small Luxury Hotels - The Lindis (SLH)';
    const slhRes = calculateOptimizerResults(slhState);
    expect(slhRes.hotel.pointsStay.eligibleBaseSpendUsd).toBe(0);
    expect(slhRes.hotel.pointsStay.basePointsEarned).toBe(0);
    expect(slhRes.hotel.pointsStay.eliteBonusPointsEarned).toBe(0);
    expect(slhRes.hotel.pointsStay.surpassCardPointsEarned).toBe(2400);
    expect(slhRes.hotel.pointsStay.totalHotelPointsEarned).toBe(2400);
    expect(slhRes.tiersAndMilestones.afterEligibleSpend).toBe(500);
  });

  it('models LivSmart Studios at 3x base points plus 3,000 bonus points per 10 consecutive nights and detects it by name', () => {
    const detected = detectHiltonBrandFromPropertyName('LivSmart Studios by Hilton Kokomo');
    expect(detected?.id).toBe('livsmart_studios');
    expect(detected?.basePointsPerDollar).toBe(3);

    const mult = getHiltonPerDollarMultipliers('livsmart_studios', 'diamond', true);
    expect(mult.basePerDollar).toBe(3);
    expect(mult.eliteBonusPerDollar).toBe(3);
    expect(mult.surpassPerDollar).toBe(12);
    expect(mult.totalPerDollar).toBe(18);

    // 9 nights -> 0 consecutive-night bonus
    const stay9 = cloneDefaultState();
    stay9.trip.nights = 9;
    stay9.hilton.brandId = 'livsmart_studios';
    stay9.hilton.selectedTier = 'diamond';
    stay9.hilton.nightlyCashRate = 100;
    stay9.hilton.taxRatePct = 0;
    stay9.hilton.includeResortFee = false;
    const eval9 = calculateHotelStayEvaluation(stay9);
    expect(eval9.cashStay.brandBonusPointsEarned).toBe(0);
    expect(eval9.cashStay.basePointsEarned).toBe(2700); // 900 * 3
    expect(eval9.cashStay.eliteBonusPointsEarned).toBe(2700); // 900 * 3
    expect(eval9.cashStay.surpassCardPointsEarned).toBe(10800); // 900 * 12
    expect(eval9.cashStay.totalHotelPointsEarned).toBe(16200);

    // 10 nights -> +3,000 bonus points
    const stay10 = structuredClone(stay9);
    stay10.trip.nights = 10;
    const eval10 = calculateHotelStayEvaluation(stay10);
    expect(eval10.cashStay.brandBonusPointsEarned).toBe(3000);
    expect(eval10.cashStay.totalHotelPointsEarned).toBe(3000 + 3000 + 3000 + 12000);

    // 20 nights -> +6,000 bonus points
    const stay20 = structuredClone(stay9);
    stay20.trip.nights = 20;
    const eval20 = calculateHotelStayEvaluation(stay20);
    expect(eval20.cashStay.brandBonusPointsEarned).toBe(6000);
  });

  it('resets both Hilton YTD (nights/stays/eligible spend) and Surpass YTD spend to 0 on 2027 checkout and renders Surpass-unlocked tiers at 100%', () => {
    const state = cloneDefaultState();
    state.chosenMode = 'drive';
    state.ytd.ytdSpendYear = 2026;
    state.ytd.ytdNights = 28;
    state.ytd.ytdStays = 12;
    state.ytd.ytdEligibleHiltonSpend = 5400;
    state.ytd.ytdSurpassSpend = 14500;
    state.trip.nights = 4;
    state.trip.startDate = '2027-01-19';
    state.trip.endDate = '2027-01-23';

    const res2027 = calculateOptimizerResults(state);
    const tm2027 = res2027.tiersAndMilestones;
    expect(tm2027.tripDepartureYear).toBe(2027);
    expect(tm2027.tripCheckoutYear).toBe(2027);
    expect(tm2027.ytdSpendYear).toBe(2026);
    expect(tm2027.hiltonCalendarYearReset).toBe(true);
    expect(tm2027.beforeNights).toBe(0);
    expect(tm2027.afterNights).toBe(4);
    expect(tm2027.beforeStays).toBe(0);
    expect(tm2027.afterStays).toBe(1);
    expect(tm2027.beforeEligibleSpend).toBe(0);
    expect(tm2027.afterEligibleSpend).toBe(res2027.hotel.activeStay.eligibleBaseSpendUsd);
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

    // Gold is unlocked via Amex Surpass -> 100% progress bar + explicit badge even with 4 nights
    const goldCheck = tm2027.tierChecks.find((c) => c.tier.id === 'gold')!;
    expect(goldCheck.qualifiedAfterTrip).toBe(true);
    expect(goldCheck.overallProgressPct).toBe(100);
    expect(goldCheck.surpassBadge).toBe('Included via Amex Surpass');

    // $40K Surpass spend in 2026 unlocks Diamond through 2027 -> 100% progress bar + explicit badge
    const diamondViaSurpassState = structuredClone(state);
    diamondViaSurpassState.ytd.ytdSurpassSpend = 41000;
    const diamondViaSurpassRes = calculateOptimizerResults(diamondViaSurpassState);
    const diamondCheck = diamondViaSurpassRes.tiersAndMilestones.tierChecks.find(
      (c) => c.tier.id === 'diamond',
    )!;
    expect(diamondCheck.qualifiedAfterTrip).toBe(true);
    expect(diamondCheck.overallProgressPct).toBe(100);
    expect(diamondCheck.surpassBadge).toBe('Unlocked via $40K Surpass spend');

    // Dec 2026 check-in with Jan 2027 checkout resets Hilton YTD (credited by checkout year)
    const crossoverState = structuredClone(state);
    crossoverState.trip.startDate = '2026-12-30';
    crossoverState.trip.endDate = '2027-01-03';
    const crossoverRes = calculateOptimizerResults(crossoverState);
    expect(crossoverRes.tiersAndMilestones.hiltonCalendarYearReset).toBe(true);
    expect(crossoverRes.tiersAndMilestones.beforeNights).toBe(0);
    expect(crossoverRes.tiersAndMilestones.afterNights).toBe(4);

    // Same-year trip (2026 departure & checkout vs 2026 YTD) preserves 2026 YTD and unlocks $15,000 FNR
    const state2026 = structuredClone(state);
    state2026.trip.startDate = '2026-12-26';
    state2026.trip.endDate = '2026-12-30';
    const res2026 = calculateOptimizerResults(state2026);
    const tm2026 = res2026.tiersAndMilestones;
    expect(tm2026.hiltonCalendarYearReset).toBe(false);
    expect(tm2026.beforeNights).toBe(28);
    expect(tm2026.afterNights).toBe(32);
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

  it('title-cases place display strings while keeping 2-letter U.S. state abbreviations uppercase', () => {
    expect(formatPlaceDisplay('bluffton, south carolina')).toBe('Bluffton, South Carolina');
    expect(formatPlaceDisplay('allentown, pa')).toBe('Allentown, PA');
    expect(formatPlaceDisplay('winston-salem, nc')).toBe('Winston-Salem, NC');
    expect(formatPlaceDisplay('Bluffton, SC')).toBe('Bluffton, SC');
    expect(formatPlaceDisplay('29910')).toBe('29910');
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

  it('classifies pointsVerdict bands across balanced (0.40c), saver (0.50c), and burn (0.35c) modes', () => {
    // Clean stay: 4 nights @ $200/nt, 0% tax, no resort fee, no Surpass, member -> $800 cash, 8,000 base pts earned
    // At 0.40c/pt, forgone points = 8,000 * 0.004 = $32 -> netCashAdvantageUsd = $768
    const makeStay = (pointsPerNight: number, preset: 'saver' | 'balanced' | 'burn', cpp: number) => {
      const s = cloneDefaultState();
      s.trip.nights = 4;
      s.hilton.brandId = 'hilton';
      s.hilton.selectedTier = 'member';
      s.hilton.hasSurpassCard = false;
      s.wallet.amexHiltonSurpass = false;
      s.hilton.nightlyCashRate = 200;
      s.hilton.taxRatePct = 0;
      s.hilton.includeResortFee = false;
      s.hilton.dailyResortFee = 0;
      s.hilton.unusedQuarterlyCreditsCount = 0;
      s.hilton.awardIncidentalsUsd = 0;
      s.hilton.pointsPerNight = pointsPerNight;
      s.assumptions.pointsValuationPreset = preset;
      s.assumptions.pointValuationUsd = cpp;
      return calculateHotelStayEvaluation(s);
    };

    // Balanced (0.40c): <0.35c = pay_cash, 0.35c-0.49c = fair_tossup, >=0.50c = use_points
    // 60,000/nt (240k total) -> 768 / 240,000 = 0.0032 (0.32c) -> pay_cash
    const balPayCash = makeStay(60000, 'balanced', 0.004);
    expect(balPayCash.trueNetCppUsd).toBeCloseTo(0.0032, 6);
    expect(balPayCash.pointsVerdict).toBe('pay_cash');
    expect(balPayCash.pointsVerdictLabel).toBe('Pay Cash');

    // 48,000/nt (192k total) -> 768 / 192,000 = 0.0040 (0.40c) -> fair_tossup
    const balFair = makeStay(48000, 'balanced', 0.004);
    expect(balFair.trueNetCppUsd).toBeCloseTo(0.004, 6);
    expect(balFair.pointsVerdict).toBe('fair_tossup');
    expect(balFair.pointsVerdictLabel).toBe('Fair — OK to Use Points');

    // 38,400/nt (153.6k total) -> 768 / 153,600 = 0.0050 (0.50c) -> use_points
    const balUsePoints = makeStay(38400, 'balanced', 0.004);
    expect(balUsePoints.trueNetCppUsd).toBeCloseTo(0.005, 6);
    expect(balUsePoints.pointsVerdict).toBe('use_points');
    expect(balUsePoints.pointsVerdictLabel).toBe('Use Points');

    // Saver (0.50c): thresholds shift to <0.45c / 0.45c-0.59c / >=0.60c
    // Forgone pts = 8,000 * 0.005 = $40 -> netCashAdvantageUsd = $760
    // 38,000/nt (152k total) -> 760 / 152,000 = 0.0050 (0.50c) -> fair_tossup in saver (would be use_points in balanced)
    const saverFair = makeStay(38000, 'saver', 0.005);
    expect(saverFair.trueNetCppUsd).toBeCloseTo(0.005, 6);
    expect(saverFair.pointsVerdict).toBe('fair_tossup');

    // 31,000/nt (124k total) -> 760 / 124,000 = 0.006129 -> use_points in saver
    const saverUse = makeStay(31000, 'saver', 0.005);
    expect(saverUse.pointsVerdict).toBe('use_points');

    // 45,000/nt (180k total) -> 760 / 180,000 = 0.00422 -> pay_cash in saver
    const saverPayCash = makeStay(45000, 'saver', 0.005);
    expect(saverPayCash.pointsVerdict).toBe('pay_cash');

    // Burn (0.35c): thresholds shift to <0.30c / 0.30c-0.44c / >=0.45c
    // Forgone pts = 8,000 * 0.0035 = $28 -> netCashAdvantageUsd = $772
    // 42,000/nt (168k total) -> 772 / 168,000 = 0.004595 -> use_points in burn
    const burnUse = makeStay(42000, 'burn', 0.0035);
    expect(burnUse.pointsVerdict).toBe('use_points');

    // 60,000/nt (240k total) -> 772 / 240,000 = 0.003217 -> fair_tossup in burn (was pay_cash in balanced)
    const burnFair = makeStay(60000, 'burn', 0.0035);
    expect(burnFair.pointsVerdict).toBe('fair_tossup');

    // 70,000/nt (280k total) -> 772 / 280,000 = 0.002757 -> pay_cash in burn
    const burnPayCash = makeStay(70000, 'burn', 0.0035);
    expect(burnPayCash.pointsVerdict).toBe('pay_cash');
  });

  it('computes exact breakEvenPointsTotal and breakEvenPointsPerNight accounting for taxes, resort fees, Surpass credit, forgone points, and 5th Night Free', () => {
    const state = cloneDefaultState();
    state.trip.nights = 4;
    state.hilton.brandId = 'hilton';
    state.hilton.selectedTier = 'diamond';
    state.hilton.hasSurpassCard = true;
    state.wallet.amexHiltonSurpass = true;
    state.hilton.payWithSurpassCard = true;
    state.hilton.nightlyCashRate = 200; // $800 room
    state.hilton.taxRatePct = 10; // $80 tax
    state.hilton.includeResortFee = true;
    state.hilton.dailyResortFee = 40; // $160 resort fee -> $1,040 gross
    state.hilton.unusedQuarterlyCreditsCount = 1; // -$50 Surpass credit -> $990 cash after credit
    state.hilton.awardIncidentalsUsd = 0;
    state.assumptions.pointValuationUsd = 0.004;
    state.assumptions.pointsValuationPreset = 'balanced';

    // Cash points earned: 10x base (8,000) + 10x Diamond (8,000) + 12x Surpass on $1,040 (12,480) = 28,480 pts
    // Forgone points value @ 0.40c = $113.92
    // Net cash advantage = $990 - $113.92 = $876.08 -> breakEvenPointsTotal = floor(876.08 / 0.004) = 219,020 pts
    const eval4n = calculateHotelStayEvaluation(state);
    expect(eval4n.resortFeeWaiverSavingsUsd).toBe(160);
    expect(eval4n.breakEvenPointsTotal).toBe(219020);
    expect(eval4n.breakEvenPointsPerNight).toBe(Math.floor(219020 / 4)); // 54,755

    // At breakEvenPointsPerNight, Points net <= Cash net
    const atBreakEven = structuredClone(state);
    atBreakEven.hilton.pointsPerNight = eval4n.breakEvenPointsPerNight;
    const atEval = calculateHotelStayEvaluation(atBreakEven);
    expect(atEval.pointsStay.netEffectiveHotelCostUsd).toBeLessThanOrEqual(
      atEval.cashStay.netEffectiveHotelCostUsd + 1e-6,
    );

    // 1 point/night above break-even, Cash beats Points
    const aboveBreakEven = structuredClone(state);
    aboveBreakEven.hilton.pointsPerNight = eval4n.breakEvenPointsPerNight + 1;
    const aboveEval = calculateHotelStayEvaluation(aboveBreakEven);
    expect(aboveEval.cashStay.netEffectiveHotelCostUsd).toBeLessThan(
      aboveEval.pointsStay.netEffectiveHotelCostUsd,
    );

    // On a 5-night stay (Silver+), paidPointNights = 4, so breakEvenPointsPerNight divides by 4 paid nights
    const stay5n = structuredClone(state);
    stay5n.trip.nights = 5;
    const eval5n = calculateHotelStayEvaluation(stay5n);
    expect(eval5n.resortFeeWaiverSavingsUsd).toBe(200);
    expect(eval5n.pointsStay.paidPointNights).toBe(4);
    expect(eval5n.breakEvenPointsPerNight).toBe(Math.floor(eval5n.breakEvenPointsTotal / 4));

    // When resort fee is disabled, resortFeeWaiverSavingsUsd is 0
    const noResort = structuredClone(state);
    noResort.hilton.includeResortFee = false;
    expect(calculateHotelStayEvaluation(noResort).resortFeeWaiverSavingsUsd).toBe(0);
  });

  it('sets showFifthNightNudge strictly when nights === 4 and effective tier is Silver+', () => {
    // 4 nights + Diamond -> true
    const fourNightDiamond = cloneDefaultState();
    fourNightDiamond.trip.nights = 4;
    fourNightDiamond.hilton.selectedTier = 'diamond';
    expect(calculateHotelStayEvaluation(fourNightDiamond).showFifthNightNudge).toBe(true);

    // 4 nights + Silver (no Surpass) -> true
    const fourNightSilver = cloneDefaultState();
    fourNightSilver.trip.nights = 4;
    fourNightSilver.hilton.selectedTier = 'silver';
    fourNightSilver.hilton.hasSurpassCard = false;
    fourNightSilver.wallet.amexHiltonSurpass = false;
    expect(calculateHotelStayEvaluation(fourNightSilver).showFifthNightNudge).toBe(true);

    // 4 nights + Member (no Surpass) -> false
    const fourNightMember = structuredClone(fourNightSilver);
    fourNightMember.hilton.selectedTier = 'member';
    expect(calculateHotelStayEvaluation(fourNightMember).showFifthNightNudge).toBe(false);

    // 4 nights + Member WITH Surpass (effective tier upgraded to Gold) -> true
    const fourNightMemberSurpass = structuredClone(fourNightMember);
    fourNightMemberSurpass.hilton.hasSurpassCard = true;
    fourNightMemberSurpass.wallet.amexHiltonSurpass = true;
    expect(calculateHotelStayEvaluation(fourNightMemberSurpass).showFifthNightNudge).toBe(true);

    // 3 nights or 5 nights + Diamond -> false
    const threeNight = structuredClone(fourNightDiamond);
    threeNight.trip.nights = 3;
    expect(calculateHotelStayEvaluation(threeNight).showFifthNightNudge).toBe(false);

    const fiveNight = structuredClone(fourNightDiamond);
    fiveNight.trip.nights = 5;
    expect(calculateHotelStayEvaluation(fiveNight).showFifthNightNudge).toBe(false);
  });

  it('exposes driveHighwayMinutes and driveBufferMinutes (RT and per-way) and formats the 1-line highway/buffer split', () => {
    // Audit scenario: Bristol Township, PA -> Bluffton, SC (~1,453 mi RT, OSRM ~28.1h RT + 15m/3h rest = 30h 27m RT)
    const osrmState = cloneDefaultState();
    osrmState.trip.roundTripMiles = 1453;
    osrmState.drive.autoCalcHoursFromSpeed = false;
    osrmState.drive.manualDrivingHoursRT = 28.1;
    osrmState.drive.autoRestStops = true;
    osrmState.drive.restStopMinutesPer3Hours = 15;

    const osrmDrive = calculateOptimizerResults(osrmState).columns.drive;
    expect(osrmDrive.driveHighwayMinutes).toBe(1686); // 28h 06m
    expect(osrmDrive.driveBufferMinutes).toBe(141); // 2h 21m
    expect(osrmDrive.driveHighwayMinutes! + osrmDrive.driveBufferMinutes!).toBe(1827); // 30h 27m
    expect(osrmDrive.driveHighwayMinutesPerWay).toBe(843);
    expect(osrmDrive.driveBufferMinutesPerWay).toBe(71);
    expect(formatDriveBreakdownLine(osrmDrive)).toBe(
      '~28h 06m highway + ~2h 21m stops/traffic buffer · ~15h 13m each way',
    );

    // Pure highway speed mode: 1,453 mi / 65 mph = ~22h 21m highway + ~1h 52m stops/traffic buffer
    const speedState = cloneDefaultState();
    speedState.trip.roundTripMiles = 1453;
    speedState.drive.autoCalcHoursFromSpeed = true;
    speedState.drive.avgSpeedMph = 65;
    speedState.drive.autoRestStops = true;
    speedState.drive.restStopMinutesPer3Hours = 15;

    const speedDrive = calculateOptimizerResults(speedState).columns.drive;
    expect(speedDrive.driveHighwayMinutes).toBe(1341); // 22h 21m
    expect(speedDrive.driveBufferMinutes).toBe(112); // 1h 52m
    expect(speedDrive.driveHighwayMinutesPerWay).toBe(671);
    expect(speedDrive.driveBufferMinutesPerWay).toBe(56);
    expect(formatDriveBreakdownLine(speedDrive)).toBe(
      '~22h 21m highway + ~1h 52m stops/traffic buffer · ~12h 07m each way',
    );

    // Manual 0 rest buffer yields 0m buffer cleanly
    const noRestState = structuredClone(speedState);
    noRestState.drive.autoRestStops = false;
    noRestState.drive.restStopHoursRT = 0;
    const noRestDrive = calculateOptimizerResults(noRestState).columns.drive;
    expect(noRestDrive.driveBufferMinutes).toBe(0);
    expect(noRestDrive.driveBufferMinutesPerWay).toBe(0);
    expect(formatDriveBreakdownLine(noRestDrive)).toContain('+ ~0m stops/traffic buffer');
  });

  it('derives Benchmark preset label and gauge thresholds from actual numeric valuation (Balanced only at 0.40c/pt, Custom when non-preset)', () => {
    expect(resolvePointsValuationLabel(0.004)).toBe('Balanced');
    expect(resolvePointsValuationLabel(0.005)).toBe('Saver');
    expect(resolvePointsValuationLabel(0.0035)).toBe('Burn');
    expect(resolvePointsValuationLabel(0.0045)).toBe('Custom');
    expect(resolvePointsValuationLabel(0.006)).toBe('Custom');
    expect(resolvePointsValuationLabel(0.002)).toBe('Custom');
    expect(resolvePointsValuationLabel(0)).toBe('Custom');

    // Even if presetId is stale ('balanced') while valuation is 0.005, thresholds stay aligned with 0.50c Saver (<0.45c / 0.45c-0.59c / >=0.60c)
    const mismatched050 = resolvePointsVerdictThresholds('balanced', 0.005);
    expect(mismatched050.payCashBelowUsd).toBe(0.0045);
    expect(mismatched050.usePointsAtOrAboveUsd).toBe(0.006);

    // Balanced (0.40c) thresholds: <0.35c / 0.35c-0.49c / >=0.50c
    const balancedThresholds = resolvePointsVerdictThresholds('balanced', 0.004);
    expect(balancedThresholds.payCashBelowUsd).toBe(0.0035);
    expect(balancedThresholds.usePointsAtOrAboveUsd).toBe(0.005);

    // Burn (0.35c) thresholds: <0.30c / 0.30c-0.44c / >=0.45c
    const burnThresholds = resolvePointsVerdictThresholds('balanced', 0.0035);
    expect(burnThresholds.payCashBelowUsd).toBe(0.003);
    expect(burnThresholds.usePointsAtOrAboveUsd).toBe(0.0045);

    // Custom valuation (0.45c) derives custom bands around 0.45c
    const customThresholds = resolvePointsVerdictThresholds('balanced', 0.0045);
    expect(customThresholds.payCashBelowUsd).toBe(0.004);
    expect(customThresholds.usePointsAtOrAboveUsd).toBe(0.0055);
  });

  it('uses Silver+ 5th Night Free, lowest-point night is free, and updated Standard Room / resort-fee rule copy', () => {
    expect(HILTON_POINTS_PERK_COPY.fifthNightActiveHeading).toBe('Silver+ 5th Night Free active:');
    expect(HILTON_POINTS_PERK_COPY.fifthNightFourNightTip).toContain('Silver+ 5th Night Free');
    expect(HILTON_POINTS_PERK_COPY.fifthNightFourNightTip).toContain('your lowest-point night is free');
    expect(HILTON_POINTS_PERK_COPY.fifthNightFourNightTip).not.toContain('Diamond+');
    expect(HILTON_POINTS_PERK_COPY.fifthNightFourNightTip).not.toContain('costs 0 extra points');

    expect(HILTON_POINTS_PERK_COPY.standardRoomAndResortFeeRule).toBe(
      '5th Night Free applies to Standard Room Rewards booked 100% with points; $0 resort fees apply to stays booked entirely with points or Free Night Rewards (not Points & Money).',
    );

    const fourNightState = cloneDefaultState();
    fourNightState.trip.nights = 4;
    fourNightState.hilton.selectedTier = 'diamond';
    const res = calculateOptimizerResults(fourNightState);
    const takeaways = buildAnalyticalTakeaways(fourNightState, res);
    expect(takeaways.hotelVerdictText).toContain('Silver+ 5th Night Free');
    expect(takeaways.hotelVerdictText).toContain('your lowest-point night is free');
    expect(takeaways.hotelVerdictText).not.toContain('Diamond+ 5th Night Free');
    expect(takeaways.hotelVerdictText).not.toContain('costs 0 extra points');
  });
});
