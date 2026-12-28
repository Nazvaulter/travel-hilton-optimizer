import {
  AMEX_SURPASS_2026,
  HILTON_2026_POLICY_FLAGS,
  HILTON_2026_TIER_ORDER,
  HILTON_2026_TIERS,
  HILTON_POINT_VALUATION_PRESETS,
  getHiltonBrandById,
  matchPointsValuationPresetByUsd,
  normalizePointsValuationPreset,
} from '../constants/hilton2026';
import { resolveCarrierBagAndSeatFees } from '../data/airlineFees';
import type {
  AirportAccessMode,
  BookingMode,
  BreakEvenAnalysis,
  ColumnBreakdownLine,
  DestGroundMode,
  HiltonTierId,
  HiltonTierRule,
  HotelEvaluationSummary,
  HotelStayValuation,
  MultiplierBreakdown,
  OptimizerResults,
  OptimizerState,
  PointsValuationPresetId,
  PointsVerdict,
  TierAndMilestoneSummary,
  TierStatusCheck,
  TravelModeId,
  TravelModeResult,
} from '../types/optimizer';
import { formatFlightSlotScheduleLine } from '../utils/flightItinerary';
import { formatCpp, formatPoints, formatUsd } from '../utils/formatters';
import {
  DEFAULT_MAX_DURATION_MINUTES,
  evaluateFlightSlotCap,
  formatMaxStopsLabel,
  normalizeMaxStops,
  resolveBudgetSlotNotice,
} from '../utils/flightStopFilter';

function clampNonNegative(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

const DEFAULT_YTD_SPEND_YEAR = 2026;

export function parseTripDepartureYear(
  startDate: string | undefined,
  fallbackYear: number = DEFAULT_YTD_SPEND_YEAR,
): number {
  if (typeof startDate === 'string') {
    const match = /^(\d{4})-\d{2}-\d{2}$/.exec(startDate.trim());
    if (match) {
      const parsed = Number(match[1]);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return fallbackYear;
}

function getHotelSurpassCardChargeUsd(activeStay: HotelStayValuation): number {
  // Full hotel charge (room + taxes + resort fees, or award folio charges) posts to Surpass
  // before any $50/qtr Amex statement credit, matching the 12x Surpass card points basis.
  return Math.max(0, activeStay.grossHotelCashUsd);
}

function isAirfarePaidOnSurpass(state: OptimizerState): boolean {
  return state.hilton.airfarePaymentCard === 'surpass';
}

export function enforceTravelerCount(rawTravelers: number): 1 | 2 {
  if (!Number.isFinite(rawTravelers) || rawTravelers < 1.5) return 1;
  return 2;
}

export function getEffectiveHiltonTier(
  selectedTier: HiltonTierId,
  hasSurpassCard: boolean,
  ytdSurpassSpendUsd: number,
): { effectiveTier: HiltonTierRule; reason: string | null } {
  const selectedRank = HILTON_2026_TIER_ORDER.indexOf(selectedTier);
  let effectiveRank = selectedRank >= 0 ? selectedRank : 0;
  let reason: string | null = null;

  if (hasSurpassCard) {
    const goldRank = HILTON_2026_TIER_ORDER.indexOf('gold');
    const diamondRank = HILTON_2026_TIER_ORDER.indexOf('diamond');

    if (
      ytdSurpassSpendUsd >= AMEX_SURPASS_2026.spendMilestones.diamondUpgradeSpendUsd &&
      effectiveRank < diamondRank
    ) {
      effectiveRank = diamondRank;
      reason = 'Upgraded to Diamond via $40,000+ Amex Surpass annual spend';
    } else if (effectiveRank < goldRank) {
      effectiveRank = goldRank;
      reason = 'Complimentary Gold status via Amex Hilton Honors Surpass';
    }
  }

  const effectiveId = HILTON_2026_TIER_ORDER[effectiveRank];
  return {
    effectiveTier: HILTON_2026_TIERS[effectiveId],
    reason,
  };
}

export function getHiltonPerDollarMultipliers(
  brandId: string,
  effectiveTierId: HiltonTierId,
  useSurpassForHotel: boolean,
): MultiplierBreakdown {
  const brand = getHiltonBrandById(brandId);
  const tier = HILTON_2026_TIERS[effectiveTierId];

  const basePerDollar = brand.basePointsPerDollar;
  const eliteBonusPerDollar = Number((basePerDollar * tier.eliteBonusRate).toFixed(2));
  const surpassPerDollar = useSurpassForHotel ? AMEX_SURPASS_2026.multipliers.hiltonDirect : 0;
  const totalPerDollar = Number(
    (basePerDollar + eliteBonusPerDollar + surpassPerDollar).toFixed(2),
  );

  return {
    basePerDollar,
    eliteBonusPerDollar,
    surpassPerDollar,
    totalPerDollar,
  };
}

function isTierFnbEligible(tierId: HiltonTierId): boolean {
  return tierId === 'gold' || tierId === 'diamond' || tierId === 'diamond_reserve';
}

function isTierFifthNightFreeEligible(tierId: HiltonTierId): boolean {
  const minRank = HILTON_2026_TIER_ORDER.indexOf(HILTON_2026_POLICY_FLAGS.fifthNightFreeMinTier);
  const tierRank = HILTON_2026_TIER_ORDER.indexOf(tierId);
  return tierRank >= minRank;
}

export function resolvePointsVerdictThresholds(
  presetId: PointsValuationPresetId | undefined,
  pointValuationUsd: number,
): { payCashBelowUsd: number; usePointsAtOrAboveUsd: number } {
  const matchedPreset = matchPointsValuationPresetByUsd(pointValuationUsd);
  if (matchedPreset !== null) {
    const preset = HILTON_POINT_VALUATION_PRESETS[matchedPreset];
    return {
      payCashBelowUsd: preset.payCashBelowUsd,
      usePointsAtOrAboveUsd: preset.usePointsAtOrAboveUsd,
    };
  }
  if (pointValuationUsd > 0) {
    const payCashBelowUsd = Math.max(0.0005, Number((pointValuationUsd - 0.0005).toFixed(5)));
    const usePointsAtOrAboveUsd = Number((pointValuationUsd + 0.001).toFixed(5));
    return { payCashBelowUsd, usePointsAtOrAboveUsd };
  }
  const fallbackPreset = HILTON_POINT_VALUATION_PRESETS[normalizePointsValuationPreset(presetId)];
  return {
    payCashBelowUsd: fallbackPreset.payCashBelowUsd,
    usePointsAtOrAboveUsd: fallbackPreset.usePointsAtOrAboveUsd,
  };
}

function getPointsVerdictLabel(verdict: PointsVerdict): string {
  if (verdict === 'use_points') return 'Use Points';
  if (verdict === 'fair_tossup') return 'Fair — OK to Use Points';
  return 'Pay Cash';
}

function buildPointsVerdictReason(params: {
  verdict: PointsVerdict;
  totalPointsRedeemed: number;
  trueNetCppUsd: number;
  cashVsPointsNetDeltaUsd: number;
  resortFeeWaiverSavingsUsd: number;
  freeNightsApplied: number;
  fifthNightFreePointSavings: number;
  cashSurpassCreditAppliedUsd: number;
  cashTotalPointsEarned: number;
}): string {
  const {
    verdict,
    totalPointsRedeemed,
    trueNetCppUsd,
    cashVsPointsNetDeltaUsd,
    resortFeeWaiverSavingsUsd,
    freeNightsApplied,
    fifthNightFreePointSavings,
    cashSurpassCreditAppliedUsd,
    cashTotalPointsEarned,
  } = params;

  if (totalPointsRedeemed <= 0) {
    return 'Enter a nightly points rate above to compare paying cash against redeeming points.';
  }

  const deltaAbs = Math.abs(cashVsPointsNetDeltaUsd);

  if (verdict === 'use_points') {
    if (freeNightsApplied > 0 && resortFeeWaiverSavingsUsd > 0) {
      return `Points save ${formatUsd(deltaAbs, 0)} net, boosted by ${freeNightsApplied} free 5th-night ${
        freeNightsApplied === 1 ? 'night' : 'nights'
      } and ${formatUsd(resortFeeWaiverSavingsUsd, 0)} in waived resort fees.`;
    }
    if (resortFeeWaiverSavingsUsd > 0 && cashVsPointsNetDeltaUsd >= 1) {
      return `Points save ${formatUsd(deltaAbs, 0)} net and waive ${formatUsd(resortFeeWaiverSavingsUsd, 0)} in resort fees.`;
    }
    if (freeNightsApplied > 0 && cashVsPointsNetDeltaUsd >= 1) {
      return `Points save ${formatUsd(deltaAbs, 0)} net, with 5th Night Free saving ${formatPoints(fifthNightFreePointSavings)}.`;
    }
    if (cashVsPointsNetDeltaUsd >= 1) {
      return `Strong redemption value: points save ${formatUsd(deltaAbs, 0)} net after accounting for taxes and forgone points.`;
    }
    return `Strong point yield at ${formatCpp(trueNetCppUsd)} net per point — a solid redemption.`;
  }

  if (verdict === 'fair_tossup') {
    if (cashVsPointsNetDeltaUsd >= 1) {
      return `Fair everyday value — points edge out cash by ${formatUsd(deltaAbs, 0)} net${
        resortFeeWaiverSavingsUsd > 0
          ? `, including ${formatUsd(resortFeeWaiverSavingsUsd, 0)} in waived resort fees`
          : ''
      }.`;
    }
    if (deltaAbs < 1) {
      return 'Essentially a tie on net value — using points is a fair trade if you prefer to keep cash.';
    }
    if (cashSurpassCreditAppliedUsd > 0) {
      return `Close call — cash edges out points by ${formatUsd(deltaAbs, 0)} net with your ${formatUsd(cashSurpassCreditAppliedUsd, 0)} Surpass credit and ${formatPoints(cashTotalPointsEarned)} earned, so burning points is still reasonable.`;
    }
    return `Close call — cash edges out points by ${formatUsd(deltaAbs, 0)} net after ${formatPoints(cashTotalPointsEarned)} earned, so burning points is still reasonable.`;
  }

  if (cashSurpassCreditAppliedUsd > 0) {
    return `Cash saves ${formatUsd(deltaAbs, 0)} net once your ${formatUsd(cashSurpassCreditAppliedUsd, 0)} Surpass credit and ${formatPoints(cashTotalPointsEarned)} earned are counted.`;
  }
  if (cashVsPointsNetDeltaUsd <= -1) {
    return `Cash saves ${formatUsd(deltaAbs, 0)} net after counting ${formatPoints(cashTotalPointsEarned)} earned on a paid stay.`;
  }
  return `Low net return on points (${formatCpp(trueNetCppUsd)}) — better to pay cash and save points for a stronger stay.`;
}

export function calculateHotelStayEvaluation(state: OptimizerState): HotelEvaluationSummary {
  const { trip, assumptions, hilton, ytd, wallet } = state;
  const nights = Math.max(1, Math.round(clampNonNegative(trip.nights)));
  const travelers = enforceTravelerCount(trip.travelers);
  const pointValuationUsd = clampNonNegative(assumptions.pointValuationUsd);
  const hasSurpassCard = hilton.hasSurpassCard && wallet.amexHiltonSurpass;

  const brand = getHiltonBrandById(hilton.brandId);
  const selectedTier = HILTON_2026_TIERS[hilton.selectedTier];
  const { effectiveTier, reason: tierUpgradedReason } = getEffectiveHiltonTier(
    hilton.selectedTier,
    hasSurpassCard,
    clampNonNegative(ytd.ytdSurpassSpend),
  );

  const useSurpassForHotel = hasSurpassCard && hilton.payWithSurpassCard;
  const multipliers = getHiltonPerDollarMultipliers(
    brand.id,
    effectiveTier.id,
    useSurpassForHotel,
  );

  // Staying with Family / No Hotel mode: zero out all destination lodging, taxes, resort fees,
  // Hilton points earned/redeemed, F&B/breakfast credits, and Surpass quarterly credits.
  if (trip.lodgingMode === 'family') {
    const buildZeroStay = (mode: BookingMode): HotelStayValuation => ({
      mode,
      nights,
      roomSubtotalUsd: 0,
      taxesUsd: 0,
      resortFeesUsd: 0,
      grossHotelCashUsd: 0,
      availableSurpassCreditUsd: 0,
      surpassCreditAppliedUsd: 0,
      hotelCashAfterCreditUsd: 0,
      amortizedCardFeeUsd: 0,
      eligibleBaseSpendUsd: 0,
      basePointsEarned: 0,
      eliteBonusPointsEarned: 0,
      brandBonusPointsEarned: 0,
      surpassCardPointsEarned: 0,
      totalHotelPointsEarned: 0,
      hotelPointsEarnedValueUsd: 0,
      freeNightsApplied: 0,
      paidPointNights: 0,
      totalPointsRedeemed: 0,
      pointsRedeemedValueUsd: 0,
      fnbEligibleGuests: 0,
      fnbCreditValueUsd: 0,
      netEffectiveHotelCostUsd: 0,
    });
    const zeroCashStay = buildZeroStay('cash');
    const zeroPointsStay = buildZeroStay('points');
    const pointsVerdictThresholds = resolvePointsVerdictThresholds(
      assumptions.pointsValuationPreset,
      pointValuationUsd,
    );
    return {
      brand,
      selectedTier,
      effectiveTier,
      tierUpgradedReason,
      multipliers,
      cashStay: zeroCashStay,
      pointsStay: zeroPointsStay,
      activeStay: zeroCashStay,
      headlineCppUsd: 0,
      trueNetCppUsd: 0,
      pointsVerdict: 'pay_cash',
      pointsVerdictLabel: 'Staying with Family',
      pointsVerdictReason: 'Lodging is set to Staying with Family ($0).',
      pointsVerdictThresholds,
      breakEvenPointsTotal: 0,
      breakEvenPointsPerNight: 0,
      resortFeeWaiverSavingsUsd: 0,
      showFifthNightNudge: false,
      recommendedBookingMode: 'cash',
      cashVsPointsNetDeltaUsd: 0,
      resortFeeSavingsOnPointsUsd: 0,
      fifthNightFreePointSavings: 0,
    };
  }

  const unusedQuarters = Math.max(0, Math.min(2, Math.round(hilton.unusedQuarterlyCreditsCount)));
  const availableSurpassCreditUsd = useSurpassForHotel
    ? unusedQuarters * AMEX_SURPASS_2026.quarterlyHiltonCreditUsd
    : 0;

  const amortizedCardFeeUsd =
    hasSurpassCard && hilton.amortizeAnnualFee
      ? AMEX_SURPASS_2026.annualFeeUsd / Math.max(1, clampNonNegative(hilton.tripsPerYearForFee))
      : 0;

  const fnbEligibleGuests = isTierFnbEligible(effectiveTier.id)
    ? Math.min(travelers, HILTON_2026_POLICY_FLAGS.myWayMaxGuestsPerRoom)
    : 0;
  const fnbCreditValueUsd = hilton.fnbEnabled
    ? fnbEligibleGuests * clampNonNegative(hilton.dailyFnbValuePerPerson) * nights
    : 0;

  const consecutiveNightBonusPoints = brand.consecutiveNightBonus
    ? Math.floor(nights / brand.consecutiveNightBonus.everyNights) *
      brand.consecutiveNightBonus.bonusPoints
    : 0;

  // 1) CASH STAY EVALUATION
  const nightlyCashRate = clampNonNegative(hilton.nightlyCashRate);
  const taxRatePct = clampNonNegative(hilton.taxRatePct);
  const dailyResortFee = hilton.includeResortFee ? clampNonNegative(hilton.dailyResortFee) : 0;

  const cashRoomSubtotal = nights * nightlyCashRate;
  const cashResortFees = nights * dailyResortFee;
  const cashTaxes = cashRoomSubtotal * (taxRatePct / 100);
  const cashGrossUsd = cashRoomSubtotal + cashResortFees + cashTaxes;

  const cashSurpassCreditApplied = Math.min(cashGrossUsd, availableSurpassCreditUsd);
  const cashAfterCreditUsd = Math.max(0, cashGrossUsd - cashSurpassCreditApplied);

  // 2026 Hilton Honors rule: resort/destination fees are excluded from Hilton Eligible Spend
  // and Hilton Base/Elite points, while remaining in cashGrossUsd for Surpass 12x and card spend.
  const cashEligibleBaseSpendUsd = cashRoomSubtotal;
  const cashBasePoints = Math.round(cashEligibleBaseSpendUsd * multipliers.basePerDollar);
  const cashElitePoints = Math.round(cashEligibleBaseSpendUsd * multipliers.eliteBonusPerDollar);
  const cashCardPoints = useSurpassForHotel
    ? Math.round(cashGrossUsd * multipliers.surpassPerDollar)
    : 0;
  const cashTotalPoints =
    cashBasePoints + cashElitePoints + consecutiveNightBonusPoints + cashCardPoints;
  const cashPointsValueUsd = cashTotalPoints * pointValuationUsd;

  const cashNetEffectiveUsd =
    cashGrossUsd +
    amortizedCardFeeUsd -
    cashSurpassCreditApplied -
    fnbCreditValueUsd -
    cashPointsValueUsd;

  const cashStay: HotelStayValuation = {
    mode: 'cash',
    nights,
    roomSubtotalUsd: cashRoomSubtotal,
    taxesUsd: cashTaxes,
    resortFeesUsd: cashResortFees,
    grossHotelCashUsd: cashGrossUsd,
    availableSurpassCreditUsd,
    surpassCreditAppliedUsd: cashSurpassCreditApplied,
    hotelCashAfterCreditUsd: cashAfterCreditUsd,
    amortizedCardFeeUsd,
    eligibleBaseSpendUsd: cashEligibleBaseSpendUsd,
    basePointsEarned: cashBasePoints,
    eliteBonusPointsEarned: cashElitePoints,
    brandBonusPointsEarned: consecutiveNightBonusPoints,
    surpassCardPointsEarned: cashCardPoints,
    totalHotelPointsEarned: cashTotalPoints,
    hotelPointsEarnedValueUsd: cashPointsValueUsd,
    freeNightsApplied: 0,
    paidPointNights: 0,
    totalPointsRedeemed: 0,
    pointsRedeemedValueUsd: 0,
    fnbEligibleGuests,
    fnbCreditValueUsd,
    netEffectiveHotelCostUsd: cashNetEffectiveUsd,
  };

  // 2) ALL-POINTS STAY EVALUATION (2026 rules: 5th Night Free for Silver+, $0 resort fees)
  const pointsPerNight = clampNonNegative(hilton.pointsPerNight);
  const freeNightsApplied = isTierFifthNightFreeEligible(effectiveTier.id)
    ? Math.floor(nights / HILTON_2026_POLICY_FLAGS.fifthNightFreeBlockSize)
    : 0;
  const paidPointNights = Math.max(0, nights - freeNightsApplied);
  const totalPointsRedeemed = paidPointNights * pointsPerNight;
  const pointsRedeemedValueUsd = totalPointsRedeemed * pointValuationUsd;

  const isSlhProperty =
    brand.id === 'slh' ||
    brand.excludesAwardFolioEarn === true ||
    /\b(?:slh|small\s+luxury\s+hotels)\b/i.test(hilton.selectedPropertyName ?? '');

  const awardGrossUsd = clampNonNegative(hilton.awardIncidentalsUsd);
  const awardSurpassCreditApplied = Math.min(awardGrossUsd, availableSurpassCreditUsd);
  const awardAfterCreditUsd = Math.max(0, awardGrossUsd - awardSurpassCreditApplied);
  const awardEligibleBaseSpendUsd = isSlhProperty ? 0 : awardGrossUsd;
  const awardBasePoints = Math.round(awardEligibleBaseSpendUsd * multipliers.basePerDollar);
  const awardElitePoints = Math.round(
    awardEligibleBaseSpendUsd * multipliers.eliteBonusPerDollar,
  );
  const awardCardPoints = useSurpassForHotel
    ? Math.round(awardGrossUsd * multipliers.surpassPerDollar)
    : 0;
  const awardTotalPoints =
    awardBasePoints + awardElitePoints + consecutiveNightBonusPoints + awardCardPoints;
  const awardPointsEarnedValueUsd = awardTotalPoints * pointValuationUsd;

  const awardNetEffectiveUsd =
    awardGrossUsd +
    amortizedCardFeeUsd -
    awardSurpassCreditApplied +
    pointsRedeemedValueUsd -
    fnbCreditValueUsd -
    awardPointsEarnedValueUsd;

  const pointsStay: HotelStayValuation = {
    mode: 'points',
    nights,
    roomSubtotalUsd: 0,
    taxesUsd: 0,
    resortFeesUsd: HILTON_2026_POLICY_FLAGS.awardStayResortFeeUsd,
    grossHotelCashUsd: awardGrossUsd,
    availableSurpassCreditUsd,
    surpassCreditAppliedUsd: awardSurpassCreditApplied,
    hotelCashAfterCreditUsd: awardAfterCreditUsd,
    amortizedCardFeeUsd,
    eligibleBaseSpendUsd: awardEligibleBaseSpendUsd,
    basePointsEarned: awardBasePoints,
    eliteBonusPointsEarned: awardElitePoints,
    brandBonusPointsEarned: consecutiveNightBonusPoints,
    surpassCardPointsEarned: awardCardPoints,
    totalHotelPointsEarned: awardTotalPoints,
    hotelPointsEarnedValueUsd: awardPointsEarnedValueUsd,
    freeNightsApplied,
    paidPointNights,
    totalPointsRedeemed,
    pointsRedeemedValueUsd,
    fnbEligibleGuests,
    fnbCreditValueUsd,
    netEffectiveHotelCostUsd: awardNetEffectiveUsd,
  };

  const activeStay = hilton.bookingMode === 'points' ? pointsStay : cashStay;

  const headlineCppUsd =
    totalPointsRedeemed > 0
      ? Math.max(0, cashStay.grossHotelCashUsd - pointsStay.grossHotelCashUsd) /
        totalPointsRedeemed
      : 0;

  const cashOutlayNetOfEarnedPoints =
    cashStay.hotelCashAfterCreditUsd - cashStay.hotelPointsEarnedValueUsd;
  const awardOutlayNetOfEarnedPoints =
    pointsStay.hotelCashAfterCreditUsd - pointsStay.hotelPointsEarnedValueUsd;

  const netCashAdvantageUsd = Math.max(
    0,
    cashOutlayNetOfEarnedPoints - awardOutlayNetOfEarnedPoints,
  );

  const trueNetCppUsd =
    totalPointsRedeemed > 0 ? netCashAdvantageUsd / totalPointsRedeemed : 0;

  const pointsVerdictThresholds = resolvePointsVerdictThresholds(
    assumptions.pointsValuationPreset,
    pointValuationUsd,
  );

  const EPS = 1e-9;
  let pointsVerdict: PointsVerdict;
  if (totalPointsRedeemed <= 0) {
    pointsVerdict = 'pay_cash';
  } else if (trueNetCppUsd + EPS >= pointsVerdictThresholds.usePointsAtOrAboveUsd) {
    pointsVerdict = 'use_points';
  } else if (trueNetCppUsd + EPS >= pointsVerdictThresholds.payCashBelowUsd) {
    pointsVerdict = 'fair_tossup';
  } else {
    pointsVerdict = 'pay_cash';
  }

  const breakEvenPointsTotal =
    pointValuationUsd > 0 && netCashAdvantageUsd > 0
      ? Math.floor(netCashAdvantageUsd / pointValuationUsd)
      : 0;
  const breakEvenPointsPerNight =
    breakEvenPointsTotal > 0
      ? Math.floor(breakEvenPointsTotal / Math.max(1, paidPointNights))
      : 0;

  const resortFeeWaiverSavingsUsd = cashResortFees > 0 ? cashResortFees : 0;
  const showFifthNightNudge =
    nights === 4 && isTierFifthNightFreeEligible(effectiveTier.id);

  const recommendedBookingMode: BookingMode =
    pointsStay.netEffectiveHotelCostUsd < cashStay.netEffectiveHotelCostUsd ? 'points' : 'cash';

  const cashVsPointsNetDeltaUsd =
    cashStay.netEffectiveHotelCostUsd - pointsStay.netEffectiveHotelCostUsd;

  const fifthNightFreePointSavings = freeNightsApplied * pointsPerNight;
  const pointsVerdictLabel = getPointsVerdictLabel(pointsVerdict);
  const pointsVerdictReason = buildPointsVerdictReason({
    verdict: pointsVerdict,
    totalPointsRedeemed,
    trueNetCppUsd,
    cashVsPointsNetDeltaUsd,
    resortFeeWaiverSavingsUsd,
    freeNightsApplied,
    fifthNightFreePointSavings,
    cashSurpassCreditAppliedUsd: cashStay.surpassCreditAppliedUsd,
    cashTotalPointsEarned: cashStay.totalHotelPointsEarned,
  });

  return {
    brand,
    selectedTier,
    effectiveTier,
    tierUpgradedReason,
    multipliers,
    cashStay,
    pointsStay,
    activeStay,
    headlineCppUsd,
    trueNetCppUsd,
    pointsVerdict,
    pointsVerdictLabel,
    pointsVerdictReason,
    pointsVerdictThresholds,
    breakEvenPointsTotal,
    breakEvenPointsPerNight,
    resortFeeWaiverSavingsUsd,
    showFifthNightNudge,
    recommendedBookingMode,
    cashVsPointsNetDeltaUsd,
    resortFeeSavingsOnPointsUsd: cashResortFees,
    fifthNightFreePointSavings,
  };
}

interface FlightGroundCalculation {
  homeAccessUsd: number;
  destGroundUsd: number;
  rentalFuelUsd: number;
  destParkingUsd: number;
  nationalExecutiveSavingsUsd: number;
  lines: ColumnBreakdownLine[];
  pointsEarned: number;
  cardSpendUsd: number;
}

function calculateFlightGroundAndAccess(params: {
  nights: number;
  homeAccessMode: AirportAccessMode;
  airportParkingDays: number;
  airportDailyParkingRate: number;
  homeAirportRideshareRT: number;
  destGroundMode: DestGroundMode;
  destRideshareTotal: number;
  dailyRentalRate: number;
  useNationalExecutive: boolean;
  rentalTaxesFees: number;
  rentalFuelUsd: number;
  destHotelDailyParking: number;
  useSurpassCard: boolean;
}): FlightGroundCalculation {
  const {
    nights,
    homeAccessMode,
    airportParkingDays,
    airportDailyParkingRate,
    homeAirportRideshareRT,
    destGroundMode,
    destRideshareTotal,
    dailyRentalRate,
    useNationalExecutive,
    rentalTaxesFees,
    rentalFuelUsd,
    destHotelDailyParking,
    useSurpassCard,
  } = params;

  const parkingDays = Math.max(0, clampNonNegative(airportParkingDays));
  const homeAccessUsd =
    homeAccessMode === 'dropoff'
      ? 0
      : homeAccessMode === 'parking'
        ? parkingDays * clampNonNegative(airportDailyParkingRate)
        : clampNonNegative(homeAirportRideshareRT);

  const homeAccessPoints =
    useSurpassCard && homeAccessUsd > 0
      ? Math.round(homeAccessUsd * AMEX_SURPASS_2026.multipliers.otherEligible)
      : 0;

  const lines: ColumnBreakdownLine[] = [
    {
      key: 'home_access',
      label:
        homeAccessMode === 'dropoff'
          ? 'Home Airport Drop-Off'
          : homeAccessMode === 'parking'
            ? `Home Airport Parking (${parkingDays}d)`
            : 'Home Airport Rideshare / Transit',
      amountUsd: homeAccessUsd,
      pointsEarned: homeAccessPoints,
      surpassMultiplierLabel: useSurpassCard && homeAccessUsd > 0 ? '3x' : undefined,
      note: homeAccessMode === 'dropoff' ? 'Drop-Off ($0)' : undefined,
    },
  ];

  let destGroundUsd = 0;
  let rentalFuelCost = 0;
  let destParkingUsd = 0;
  let nationalExecutiveSavingsUsd = 0;
  let destPoints = 0;
  let cardSpendUsd = homeAccessUsd;

  if (destGroundMode === 'family_pickup') {
    lines.push({
      key: 'dest_family_pickup',
      label: 'Destination Transport (Family Pickup / Borrow Car)',
      amountUsd: 0,
      pointsEarned: 0,
      note: 'Included ($0)',
    });
  } else if (destGroundMode === 'rideshare') {
    destGroundUsd = clampNonNegative(destRideshareTotal);
    destPoints = useSurpassCard
      ? Math.round(destGroundUsd * AMEX_SURPASS_2026.multipliers.otherEligible)
      : 0;
    cardSpendUsd += destGroundUsd;

    lines.push({
      key: 'dest_rideshare',
      label: 'Destination Rideshare / Transit',
      amountUsd: destGroundUsd,
      pointsEarned: destPoints,
      surpassMultiplierLabel: useSurpassCard ? '3x' : undefined,
    });
  } else {
    const baseRentalSubtotal = nights * clampNonNegative(dailyRentalRate);
    nationalExecutiveSavingsUsd = useNationalExecutive
      ? baseRentalSubtotal * AMEX_SURPASS_2026.nationalExecutiveDefaultDiscountRate
      : 0;
    const discountedRentalBase = Math.max(0, baseRentalSubtotal - nationalExecutiveSavingsUsd);
    const taxesFees = clampNonNegative(rentalTaxesFees);
    const rentalTotal = discountedRentalBase + taxesFees;
    rentalFuelCost = clampNonNegative(rentalFuelUsd);
    destParkingUsd = nights * clampNonNegative(destHotelDailyParking);
    destGroundUsd = rentalTotal;

    const rentalPts = useSurpassCard
      ? Math.round(rentalTotal * AMEX_SURPASS_2026.multipliers.otherEligible)
      : 0;
    const fuelPts = useSurpassCard
      ? Math.round(rentalFuelCost * AMEX_SURPASS_2026.multipliers.usGas)
      : 0;
    const parkingPts = useSurpassCard
      ? Math.round(destParkingUsd * AMEX_SURPASS_2026.multipliers.otherEligible)
      : 0;

    destPoints = rentalPts + fuelPts + parkingPts;
    cardSpendUsd += rentalTotal + rentalFuelCost + destParkingUsd;

    lines.push({
      key: 'dest_rental',
      label: useNationalExecutive
        ? 'Rental Car (National Executive -12%)'
        : 'Rental Car + Taxes/Fees',
      amountUsd: rentalTotal,
      pointsEarned: rentalPts,
      surpassMultiplierLabel: useSurpassCard ? '3x' : undefined,
      note: useNationalExecutive
        ? `Saved $${nationalExecutiveSavingsUsd.toFixed(0)} via Emerald Club Executive`
        : undefined,
    });
    lines.push({
      key: 'dest_rental_fuel',
      label: 'Rental Fuel',
      amountUsd: rentalFuelCost,
      pointsEarned: fuelPts,
      surpassMultiplierLabel: useSurpassCard ? '6x U.S. Gas' : undefined,
    });
    lines.push({
      key: 'dest_hotel_parking',
      label: `Hotel / City Parking (${nights}n)`,
      amountUsd: destParkingUsd,
      pointsEarned: parkingPts,
      surpassMultiplierLabel: useSurpassCard ? '3x' : undefined,
    });
  }

  return {
    homeAccessUsd,
    destGroundUsd: destGroundUsd + rentalFuelCost + destParkingUsd,
    rentalFuelUsd: rentalFuelCost,
    destParkingUsd,
    nationalExecutiveSavingsUsd,
    lines,
    pointsEarned: homeAccessPoints + destPoints,
    cardSpendUsd,
  };
}

function finalizeStrictAccounting(params: {
  transportSubtotalUsd: number;
  transportPointsEarned: number;
  activeStay: HotelStayValuation;
  pointValuationUsd: number;
}): {
  grossCashOutOfPocketUsd: number;
  postCreditCashOutOfPocketUsd: number;
  fnbCashOffsetAppliedUsd: number;
  totalPointsEarned: number;
  totalPointsEarnedValueUsd: number;
  netEffectiveCostUsd: number;
} {
  const { transportSubtotalUsd, transportPointsEarned, activeStay, pointValuationUsd } = params;

  // Cash Out-of-Pocket strictly sums Transport + Hotel Cash (after Surpass hotel statement credit) + amortized fee.
  // MyWay F&B dining perk is strictly a lodging offset in Effective Trip Cost and NEVER reduces Transport cash.
  const grossCashOutOfPocketUsd =
    transportSubtotalUsd + activeStay.grossHotelCashUsd + activeStay.amortizedCardFeeUsd;
  const postCreditCashOutOfPocketUsd = Math.max(
    0,
    grossCashOutOfPocketUsd - activeStay.surpassCreditAppliedUsd,
  );
  const fnbCashOffsetAppliedUsd = 0;

  const totalPointsEarned = transportPointsEarned + activeStay.totalHotelPointsEarned;
  const totalPointsEarnedValueUsd = totalPointsEarned * pointValuationUsd;

  // Effective Trip Cost reconciles strictly with Step 3's hotel valuation math:
  // = (Transport - Transport Points Earned) + activeStay.netEffectiveHotelCostUsd
  // = Cash Out-of-Pocket + Points Redeemed Value - Total Points Earned Value - MyWay F&B Dining Perk
  // Time value is NEVER added into dollar totals.
  const netEffectiveCostUsd =
    postCreditCashOutOfPocketUsd +
    activeStay.pointsRedeemedValueUsd -
    totalPointsEarnedValueUsd -
    activeStay.fnbCreditValueUsd;

  return {
    grossCashOutOfPocketUsd,
    postCreditCashOutOfPocketUsd,
    fnbCashOffsetAppliedUsd,
    totalPointsEarned,
    totalPointsEarnedValueUsd,
    netEffectiveCostUsd,
  };
}

function buildDriveColumn(
  state: OptimizerState,
  hotel: HotelEvaluationSummary,
): TravelModeResult {
  const { trip, assumptions, drive, hilton, wallet } = state;
  const nights = Math.max(1, Math.round(clampNonNegative(trip.nights)));
  const miles = clampNonNegative(trip.roundTripMiles);
  const mpg = Math.max(1, clampNonNegative(assumptions.vehicleMpg));
  const gasPrice = clampNonNegative(assumptions.gasPricePerGallon);
  const pointValuationUsd = clampNonNegative(assumptions.pointValuationUsd);
  const hasSurpassCard = hilton.hasSurpassCard && wallet.amexHiltonSurpass;
  const useSurpassCard = hasSurpassCard && hilton.payWithSurpassCard;

  const pumpFuelUsd = (miles / mpg) * gasPrice;

  // Anti-double-counting rule: IRS 2026 standard rate ($0.76/mi, IR-2026-29) includes fuel + wear-and-tear.
  const fuelCashUsd = assumptions.useIrsStandardRate ? 0 : pumpFuelUsd;
  const wearAndTearUsd = assumptions.useIrsStandardRate
    ? 0
    : assumptions.includeWearAndTear
      ? miles * clampNonNegative(assumptions.perMileMaintenanceRate)
      : 0;
  const irsMileageUsd = assumptions.useIrsStandardRate
    ? miles * clampNonNegative(assumptions.irsPerMileRate)
    : 0;

  const tollsUsd = clampNonNegative(drive.tollsUsd);
  // "+1 overnight stop each way" = 2 overnight stops round-trip (outbound + return)
  const enRouteHotelUsd = drive.includeEnRouteStop ? clampNonNegative(drive.enRouteHotelUsd) * 2 : 0;
  const enRouteMealsUsd = drive.includeEnRouteStop ? clampNonNegative(drive.enRouteMealsUsd) * 2 : 0;
  const destParkingUsd = nights * clampNonNegative(drive.dailyDestinationParkingUsd);

  const gasPoints = useSurpassCard
    ? Math.round(pumpFuelUsd * AMEX_SURPASS_2026.multipliers.usGas)
    : 0;
  const tollsPoints = useSurpassCard
    ? Math.round(tollsUsd * AMEX_SURPASS_2026.multipliers.otherEligible)
    : 0;
  const enRouteHotelPoints = useSurpassCard
    ? Math.round(enRouteHotelUsd * AMEX_SURPASS_2026.multipliers.otherEligible)
    : 0;
  const enRouteMealsPoints = useSurpassCard
    ? Math.round(enRouteMealsUsd * AMEX_SURPASS_2026.multipliers.usRestaurants)
    : 0;
  const destParkingPoints = useSurpassCard
    ? Math.round(destParkingUsd * AMEX_SURPASS_2026.multipliers.otherEligible)
    : 0;

  const lines: ColumnBreakdownLine[] = assumptions.useIrsStandardRate
    ? [
        {
          key: 'irs_mileage',
          label: `IRS Mileage Allowance (${miles.toLocaleString()} mi @ $${assumptions.irsPerMileRate.toFixed(2)}/mi)`,
          amountUsd: irsMileageUsd,
          pointsEarned: gasPoints,
          surpassMultiplierLabel: useSurpassCard ? '6x Gas Pump Pts' : undefined,
          note: `Includes fuel ($${pumpFuelUsd.toFixed(2)} est. at pump) & depreciation (IRS IR-2026-29)`,
        },
      ]
    : [
        {
          key: 'fuel',
          label: `Fuel (${miles.toLocaleString()} mi / ${mpg} MPG)`,
          amountUsd: fuelCashUsd,
          pointsEarned: gasPoints,
          surpassMultiplierLabel: useSurpassCard ? '6x U.S. Gas' : undefined,
        },
        {
          key: 'wear_and_tear',
          label: assumptions.includeWearAndTear
            ? `Wear & Tear ($${assumptions.perMileMaintenanceRate.toFixed(2)}/mi)`
            : 'Wear & Tear (Disabled)',
          amountUsd: wearAndTearUsd,
          pointsEarned: 0,
        },
      ];

  lines.push({
    key: 'tolls',
    label: 'Tolls & Road Fees',
    amountUsd: tollsUsd,
    pointsEarned: tollsPoints,
    surpassMultiplierLabel: useSurpassCard ? '3x' : undefined,
  });

  if (drive.includeEnRouteStop) {
    lines.push({
      key: 'en_route_hotel',
      label: 'En-Route Overnight Lodging (2 nights RT · 1 each way)',
      amountUsd: enRouteHotelUsd,
      pointsEarned: enRouteHotelPoints,
      surpassMultiplierLabel: useSurpassCard ? '3x' : undefined,
      note: `2 × $${clampNonNegative(drive.enRouteHotelUsd).toFixed(0)}/night`,
    });
    lines.push({
      key: 'en_route_meals',
      label: 'En-Route Road Meals (2 stops RT · 1 each way)',
      amountUsd: enRouteMealsUsd,
      pointsEarned: enRouteMealsPoints,
      surpassMultiplierLabel: useSurpassCard ? '6x Dining' : undefined,
      note: `2 × $${clampNonNegative(drive.enRouteMealsUsd).toFixed(0)}/stop`,
    });
  }

  lines.push({
    key: 'dest_parking',
    label: `Destination Parking (${nights}n)`,
    amountUsd: destParkingUsd,
    pointsEarned: destParkingPoints,
    surpassMultiplierLabel: useSurpassCard ? '3x' : undefined,
  });

  const baseTransportUsd = fuelCashUsd + wearAndTearUsd + irsMileageUsd;
  const ancillaryFeesUsd = tollsUsd + enRouteHotelUsd + enRouteMealsUsd;
  const groundAndParkingUsd = destParkingUsd;
  const transportSubtotalUsd = baseTransportUsd + ancillaryFeesUsd + groundAndParkingUsd;

  const transportPointsEarned =
    gasPoints + tollsPoints + enRouteHotelPoints + enRouteMealsPoints + destParkingPoints;
  const transportPointsValueUsd = transportPointsEarned * pointValuationUsd;

  const drivingHours = drive.autoCalcHoursFromSpeed
    ? miles / Math.max(10, clampNonNegative(drive.avgSpeedMph))
    : clampNonNegative(drive.manualDrivingHoursRT);
  const restHours = drive.autoRestStops
    ? (drivingHours / 3) * (clampNonNegative(drive.restStopMinutesPer3Hours) / 60)
    : clampNonNegative(drive.restStopHoursRT);
  const totalTravelHours = drivingHours + restHours;

  const totalDriveMinutes = Math.round(totalTravelHours * 60);
  const driveHighwayMinutes = Math.round(drivingHours * 60);
  const driveBufferMinutes = Math.max(0, totalDriveMinutes - driveHighwayMinutes);
  const driveHighwayMinutesPerWay = Math.round(driveHighwayMinutes / 2);
  const driveBufferMinutesPerWay = Math.round(driveBufferMinutes / 2);

  const activeStay = hotel.activeStay;
  const accounting = finalizeStrictAccounting({
    transportSubtotalUsd,
    transportPointsEarned,
    activeStay,
    pointValuationUsd,
  });

  const hotelSurpassChargeUsd = getHotelSurpassCardChargeUsd(activeStay);
  const totalCardSpendUsd = useSurpassCard
    ? pumpFuelUsd +
      tollsUsd +
      enRouteHotelUsd +
      enRouteMealsUsd +
      destParkingUsd +
      hotelSurpassChargeUsd
    : 0;

  const routeSourceLabel =
    trip.routeMeasureSource === 'live_route'
      ? 'LIVE · OSRM'
      : trip.routeMeasureSource === 'manual'
        ? 'MANUAL ROUTE'
        : 'ESTIMATED ROUTE';

  return {
    mode: 'drive',
    label: 'Drive',
    subtitle: `${miles.toLocaleString()} mi round-trip · Personal Vehicle`,
    carrierSummaryLabel: `${miles.toLocaleString()} mi RT highway`,
    fareProvenanceLabel: assumptions.useIrsStandardRate
      ? `${routeSourceLabel} · IRS IR-2026-29`
      : routeSourceLabel,
    checkedBagWaiverLabel: null,
    carryOnWaiverLabel: null,
    lines,
    baseTransportUsd,
    ancillaryFeesUsd,
    groundAndParkingUsd,
    transportSubtotalUsd,
    transportPointsEarned,
    transportPointsValueUsd,
    hotelGrossCashUsd: activeStay.grossHotelCashUsd,
    hotelCashAfterCreditUsd: activeStay.hotelCashAfterCreditUsd,
    surpassCreditAppliedUsd: activeStay.surpassCreditAppliedUsd,
    fnbCashOffsetAppliedUsd: accounting.fnbCashOffsetAppliedUsd,
    amortizedCardFeeUsd: activeStay.amortizedCardFeeUsd,
    fnbCreditValueUsd: activeStay.fnbCreditValueUsd,
    grossCashOutOfPocketUsd: accounting.grossCashOutOfPocketUsd,
    postCreditCashOutOfPocketUsd: accounting.postCreditCashOutOfPocketUsd,
    totalPointsEarned: accounting.totalPointsEarned,
    totalPointsEarnedValueUsd: accounting.totalPointsEarnedValueUsd,
    pointsRedeemedValueUsd: activeStay.pointsRedeemedValueUsd,
    netEffectiveCostUsd: accounting.netEffectiveCostUsd,
    totalTravelHours,
    driveHighwayMinutes,
    driveBufferMinutes,
    driveHighwayMinutesPerWay,
    driveBufferMinutesPerWay,
    hoursSavedVsDrive: 0,
    costPerHourSavedVsDrive: null,
    totalCardSpendUsd,
    nationalExecutiveSavingsUsd: 0,
  };
}

function buildFlyBudgetColumn(
  state: OptimizerState,
  hotel: HotelEvaluationSummary,
  driveResult: TravelModeResult,
): TravelModeResult {
  const { trip, assumptions, flyGround, flyBudget, hilton, wallet } = state;
  const nights = Math.max(1, Math.round(clampNonNegative(trip.nights)));
  const travelers = enforceTravelerCount(trip.travelers);
  const pointValuationUsd = clampNonNegative(assumptions.pointValuationUsd);
  const hasSurpassCard = hilton.hasSurpassCard && wallet.amexHiltonSurpass;
  const useSurpassCard = hasSurpassCard && hilton.payWithSurpassCard;

  const resolvedFees = resolveCarrierBagAndSeatFees({
    carrierId: flyBudget.carrierId,
    bucket: 'budget',
    includeCarryOn: flyBudget.includeCarryOn,
    includeCheckedBags: flyBudget.includeCheckedBags,
    includeSeatSelection: flyBudget.includeSeatSelection,
    wallet,
    useCarrierDefaultBags: flyBudget.useCarrierDefaultBags,
    manualCarryOnPerPersonUsd: flyBudget.roundTripCarryOnFeePerPerson,
    manualCheckedBagPerPersonUsd: flyBudget.roundTripCheckedBagFeePerPerson,
    manualSeatFeePerPersonUsd: flyBudget.roundTripSeatFeePerPerson,
  });

  const baseAirfareUsd = travelers * clampNonNegative(flyBudget.roundTripFarePerPerson);
  const carryOnFeesUsd = travelers * resolvedFees.carryOnPerPersonUsd;
  const checkedBagFeesUsd = travelers * resolvedFees.checkedBagPerPersonUsd;
  const seatFeesUsd = travelers * resolvedFees.seatFeePerPersonUsd;

  const payAirfareOnSurpass = useSurpassCard && isAirfarePaidOnSurpass(state);
  const airfarePts = payAirfareOnSurpass
    ? Math.round(baseAirfareUsd * AMEX_SURPASS_2026.multipliers.otherEligible)
    : 0;
  const carryOnPts = payAirfareOnSurpass
    ? Math.round(carryOnFeesUsd * AMEX_SURPASS_2026.multipliers.otherEligible)
    : 0;
  const checkedBagPts = payAirfareOnSurpass
    ? Math.round(checkedBagFeesUsd * AMEX_SURPASS_2026.multipliers.otherEligible)
    : 0;
  const seatPts = payAirfareOnSurpass
    ? Math.round(seatFeesUsd * AMEX_SURPASS_2026.multipliers.otherEligible)
    : 0;
  const ancillaryFeesUsd = carryOnFeesUsd + checkedBagFeesUsd + seatFeesUsd;
  const ancillaryPts = carryOnPts + checkedBagPts + seatPts;

  const ground = calculateFlightGroundAndAccess({
    nights,
    homeAccessMode: flyGround.homeAccessMode,
    airportParkingDays: flyGround.airportParkingDays,
    airportDailyParkingRate: flyGround.airportDailyParkingRate,
    homeAirportRideshareRT: flyGround.homeAirportRideshareRT,
    destGroundMode: flyGround.destGroundMode,
    destRideshareTotal: flyGround.destRideshareTotal,
    dailyRentalRate: flyGround.dailyRentalRate,
    useNationalExecutive: flyGround.useNationalExecutive && hasSurpassCard,
    rentalTaxesFees: flyGround.rentalTaxesFees,
    rentalFuelUsd: flyGround.rentalFuelUsd,
    destHotelDailyParking: flyGround.destHotelDailyParking,
    useSurpassCard,
  });

  const lines: ColumnBreakdownLine[] = [
    {
      key: 'base_airfare',
      label: `Base Airfare (${travelers} × $${flyBudget.roundTripFarePerPerson.toFixed(0)})`,
      amountUsd: baseAirfareUsd,
      pointsEarned: airfarePts,
      surpassMultiplierLabel: payAirfareOnSurpass ? '3x' : undefined,
      note:
        flyBudget.fareSource === 'live_serpapi'
          ? 'LIVE · GOOGLE FLIGHTS'
          : 'MANUAL · ENTER LIVE FARE',
    },
    {
      key: 'personal_item',
      label: 'Personal Item (Underseat)',
      amountUsd: 0,
      pointsEarned: 0,
      note: 'Included ($0)',
    },
    {
      key: 'carry_on',
      label: `Carry-On Bags (${travelers} × $${resolvedFees.carryOnPerPersonUsd.toFixed(0)})`,
      amountUsd: carryOnFeesUsd,
      pointsEarned: carryOnPts,
      surpassMultiplierLabel: payAirfareOnSurpass && carryOnFeesUsd > 0 ? '3x' : undefined,
      note: resolvedFees.carryOnWaiverLabel ?? undefined,
    },
    {
      key: 'checked_bag',
      label: `1st Checked Bag (${travelers} × $${resolvedFees.checkedBagPerPersonUsd.toFixed(0)})`,
      amountUsd: checkedBagFeesUsd,
      pointsEarned: checkedBagPts,
      surpassMultiplierLabel: payAirfareOnSurpass && checkedBagFeesUsd > 0 ? '3x' : undefined,
      note:
        resolvedFees.checkedBagWaiverLabel ??
        (!flyBudget.includeCheckedBags ? 'Not selected' : undefined),
    },
    {
      key: 'seat_fees',
      label: `Seat Selection (${travelers} × $${resolvedFees.seatFeePerPersonUsd.toFixed(0)})`,
      amountUsd: seatFeesUsd,
      pointsEarned: seatPts,
      surpassMultiplierLabel: payAirfareOnSurpass && seatFeesUsd > 0 ? '3x' : undefined,
    },
    ...ground.lines,
  ];

  const baseTransportUsd = baseAirfareUsd;
  const groundAndParkingUsd = ground.homeAccessUsd + ground.destGroundUsd;
  const transportSubtotalUsd = baseTransportUsd + ancillaryFeesUsd + groundAndParkingUsd;

  const transportPointsEarned = airfarePts + ancillaryPts + ground.pointsEarned;
  const transportPointsValueUsd = transportPointsEarned * pointValuationUsd;

  const totalTravelHours =
    clampNonNegative(flyBudget.airportBufferHoursRT) +
    clampNonNegative(flyBudget.flightHoursRT) +
    clampNonNegative(flyBudget.layoverHoursRT) +
    clampNonNegative(flyBudget.groundTransferHoursRT);

  const activeStay = hotel.activeStay;
  const accounting = finalizeStrictAccounting({
    transportSubtotalUsd,
    transportPointsEarned,
    activeStay,
    pointValuationUsd,
  });

  const carrierDisplay = flyBudget.carrierLabel || resolvedFees.profile.name;
  const stopsPart = flyBudget.stopsLabel || 'ULCC / Basic';
  const activeMaxStops = normalizeMaxStops(trip.maxStops);
  const capCheck = evaluateFlightSlotCap(flyBudget, activeMaxStops, DEFAULT_MAX_DURATION_MINUTES);
  const isUnpricedFlight =
    !capCheck.violated && clampNonNegative(flyBudget.roundTripFarePerPerson) <= 0;
  const itineraryScheduleLine =
    capCheck.violated || isUnpricedFlight
      ? null
      : formatFlightSlotScheduleLine(flyBudget, trip.originAirportIata, trip.destAirportIata);
  const budgetSlotNotice =
    capCheck.violated || isUnpricedFlight
      ? null
      : resolveBudgetSlotNotice(flyBudget, state.flyStandard, activeMaxStops);

  const hoursSavedVsDrive = driveResult.totalTravelHours - totalTravelHours;
  const costPerHourSavedVsDrive =
    !isUnpricedFlight && !capCheck.violated && hoursSavedVsDrive > 0
      ? (accounting.netEffectiveCostUsd - driveResult.netEffectiveCostUsd) / hoursSavedVsDrive
      : null;

  const hotelSurpassChargeUsd = getHotelSurpassCardChargeUsd(activeStay);
  const totalCardSpendUsd = useSurpassCard
    ? (payAirfareOnSurpass ? baseAirfareUsd + ancillaryFeesUsd : 0) +
      ground.cardSpendUsd +
      hotelSurpassChargeUsd
    : 0;

  return {
    mode: 'fly_budget',
    label: 'Fly Budget',
    subtitle:
      capCheck.reason ||
      (isUnpricedFlight ? 'Enter airfare or refresh' : budgetSlotNotice) ||
      `${carrierDisplay} · Explicit Ancillaries`,
    carrierSummaryLabel:
      capCheck.reason ??
      (isUnpricedFlight ? 'Enter airfare or refresh' : `${carrierDisplay} · ${stopsPart}`),
    fareProvenanceLabel: capCheck.violated
      ? `${formatMaxStopsLabel(activeMaxStops).toUpperCase()} CAP`
      : flyBudget.fareSource === 'live_serpapi' && !isUnpricedFlight
        ? 'LIVE · GOOGLE FLIGHTS'
        : 'MANUAL · ENTER LIVE FARE',
    isUnpricedFlight,
    itineraryScheduleLine,
    noMatchingFlightsLabel: capCheck.reason,
    budgetSlotNotice,
    checkedBagWaiverLabel: capCheck.violated ? null : resolvedFees.checkedBagWaiverLabel,
    carryOnWaiverLabel: capCheck.violated ? null : resolvedFees.carryOnWaiverLabel,
    lines,
    baseTransportUsd,
    ancillaryFeesUsd,
    groundAndParkingUsd,
    transportSubtotalUsd,
    transportPointsEarned,
    transportPointsValueUsd,
    hotelGrossCashUsd: activeStay.grossHotelCashUsd,
    hotelCashAfterCreditUsd: activeStay.hotelCashAfterCreditUsd,
    surpassCreditAppliedUsd: activeStay.surpassCreditAppliedUsd,
    fnbCashOffsetAppliedUsd: accounting.fnbCashOffsetAppliedUsd,
    amortizedCardFeeUsd: activeStay.amortizedCardFeeUsd,
    fnbCreditValueUsd: activeStay.fnbCreditValueUsd,
    grossCashOutOfPocketUsd: accounting.grossCashOutOfPocketUsd,
    postCreditCashOutOfPocketUsd: accounting.postCreditCashOutOfPocketUsd,
    totalPointsEarned: accounting.totalPointsEarned,
    totalPointsEarnedValueUsd: accounting.totalPointsEarnedValueUsd,
    pointsRedeemedValueUsd: activeStay.pointsRedeemedValueUsd,
    netEffectiveCostUsd: accounting.netEffectiveCostUsd,
    totalTravelHours,
    hoursSavedVsDrive,
    costPerHourSavedVsDrive,
    totalCardSpendUsd,
    nationalExecutiveSavingsUsd: ground.nationalExecutiveSavingsUsd,
  };
}

function buildFlyStandardColumn(
  state: OptimizerState,
  hotel: HotelEvaluationSummary,
  driveResult: TravelModeResult,
): TravelModeResult {
  const { trip, assumptions, flyGround, flyStandard, hilton, wallet } = state;
  const nights = Math.max(1, Math.round(clampNonNegative(trip.nights)));
  const travelers = enforceTravelerCount(trip.travelers);
  const pointValuationUsd = clampNonNegative(assumptions.pointValuationUsd);
  const hasSurpassCard = hilton.hasSurpassCard && wallet.amexHiltonSurpass;
  const useSurpassCard = hasSurpassCard && hilton.payWithSurpassCard;

  const resolvedFees = resolveCarrierBagAndSeatFees({
    carrierId: flyStandard.carrierId,
    bucket: 'standard',
    includeCarryOn: true,
    includeCheckedBags: flyStandard.includeCheckedBags,
    includeSeatSelection: flyStandard.preferredSeatUpgradePerPerson > 0,
    wallet,
    useCarrierDefaultBags: flyStandard.useCarrierDefaultBags,
    manualCheckedBagPerPersonUsd: flyStandard.roundTripCheckedBagFeePerPerson,
    manualSeatFeePerPersonUsd: flyStandard.preferredSeatUpgradePerPerson,
  });

  const baseAirfareUsd = travelers * clampNonNegative(flyStandard.roundTripFarePerPerson);
  const checkedBagFeesUsd = travelers * resolvedFees.checkedBagPerPersonUsd;
  const seatFeesUsd = travelers * clampNonNegative(flyStandard.preferredSeatUpgradePerPerson);
  const ancillaryFeesUsd = checkedBagFeesUsd + seatFeesUsd;

  const payAirfareOnSurpass = useSurpassCard && isAirfarePaidOnSurpass(state);
  const airfarePts = payAirfareOnSurpass
    ? Math.round(baseAirfareUsd * AMEX_SURPASS_2026.multipliers.otherEligible)
    : 0;
  const checkedBagPts = payAirfareOnSurpass
    ? Math.round(checkedBagFeesUsd * AMEX_SURPASS_2026.multipliers.otherEligible)
    : 0;
  const seatPts = payAirfareOnSurpass
    ? Math.round(seatFeesUsd * AMEX_SURPASS_2026.multipliers.otherEligible)
    : 0;
  const ancillaryPts = checkedBagPts + seatPts;

  const ground = calculateFlightGroundAndAccess({
    nights,
    homeAccessMode: flyGround.homeAccessMode,
    airportParkingDays: flyGround.airportParkingDays,
    airportDailyParkingRate: flyGround.airportDailyParkingRate,
    homeAirportRideshareRT: flyGround.homeAirportRideshareRT,
    destGroundMode: flyGround.destGroundMode,
    destRideshareTotal: flyGround.destRideshareTotal,
    dailyRentalRate: flyGround.dailyRentalRate,
    useNationalExecutive: flyGround.useNationalExecutive && hasSurpassCard,
    rentalTaxesFees: flyGround.rentalTaxesFees,
    rentalFuelUsd: flyGround.rentalFuelUsd,
    destHotelDailyParking: flyGround.destHotelDailyParking,
    useSurpassCard,
  });

  const lines: ColumnBreakdownLine[] = [
    {
      key: 'base_airfare',
      label: `Main Cabin Airfare (${travelers} × $${flyStandard.roundTripFarePerPerson.toFixed(0)})`,
      amountUsd: baseAirfareUsd,
      pointsEarned: airfarePts,
      surpassMultiplierLabel: payAirfareOnSurpass ? '3x' : undefined,
      note:
        flyStandard.fareSource === 'live_serpapi'
          ? 'LIVE · GOOGLE FLIGHTS'
          : 'MANUAL · ENTER LIVE FARE',
    },
    {
      key: 'included_carryon_seat',
      label: 'Carry-On & Standard Seat',
      amountUsd: 0,
      pointsEarned: 0,
      note: 'Included ($0)',
    },
    {
      key: 'checked_bag',
      label: flyStandard.includeCheckedBags
        ? `1st Checked Bag (${travelers} × $${resolvedFees.checkedBagPerPersonUsd.toFixed(0)})`
        : 'Checked Bags (Not Added)',
      amountUsd: checkedBagFeesUsd,
      pointsEarned: checkedBagPts,
      surpassMultiplierLabel: payAirfareOnSurpass && checkedBagFeesUsd > 0 ? '3x' : undefined,
      note: resolvedFees.checkedBagWaiverLabel ?? undefined,
    },
    ...(seatFeesUsd > 0
      ? [
          {
            key: 'preferred_seat',
            label: `Seat Upgrade (${travelers} × $${flyStandard.preferredSeatUpgradePerPerson.toFixed(0)})`,
            amountUsd: seatFeesUsd,
            pointsEarned: seatPts,
            surpassMultiplierLabel: payAirfareOnSurpass ? '3x' : undefined,
          },
        ]
      : []),
    ...ground.lines,
  ];

  const baseTransportUsd = baseAirfareUsd;
  const groundAndParkingUsd = ground.homeAccessUsd + ground.destGroundUsd;
  const transportSubtotalUsd = baseTransportUsd + ancillaryFeesUsd + groundAndParkingUsd;

  const transportPointsEarned = airfarePts + ancillaryPts + ground.pointsEarned;
  const transportPointsValueUsd = transportPointsEarned * pointValuationUsd;

  const totalTravelHours =
    clampNonNegative(flyStandard.airportBufferHoursRT) +
    clampNonNegative(flyStandard.flightHoursRT) +
    clampNonNegative(flyStandard.connectionHoursRT) +
    clampNonNegative(flyStandard.groundTransferHoursRT);

  const activeStay = hotel.activeStay;
  const accounting = finalizeStrictAccounting({
    transportSubtotalUsd,
    transportPointsEarned,
    activeStay,
    pointValuationUsd,
  });

  const carrierDisplay = flyStandard.carrierLabel || resolvedFees.profile.name;
  const stopsPart = flyStandard.stopsLabel || 'Main Cabin';
  const activeMaxStops = normalizeMaxStops(trip.maxStops);
  const capCheck = evaluateFlightSlotCap(flyStandard, activeMaxStops, DEFAULT_MAX_DURATION_MINUTES);
  const isUnpricedFlight =
    !capCheck.violated && clampNonNegative(flyStandard.roundTripFarePerPerson) <= 0;
  const itineraryScheduleLine =
    capCheck.violated || isUnpricedFlight
      ? null
      : formatFlightSlotScheduleLine(flyStandard, trip.originAirportIata, trip.destAirportIata);

  const hoursSavedVsDrive = driveResult.totalTravelHours - totalTravelHours;
  const costPerHourSavedVsDrive =
    !isUnpricedFlight && !capCheck.violated && hoursSavedVsDrive > 0
      ? (accounting.netEffectiveCostUsd - driveResult.netEffectiveCostUsd) / hoursSavedVsDrive
      : null;

  const hotelSurpassChargeUsd = getHotelSurpassCardChargeUsd(activeStay);
  const totalCardSpendUsd = useSurpassCard
    ? (payAirfareOnSurpass ? baseAirfareUsd + ancillaryFeesUsd : 0) +
      ground.cardSpendUsd +
      hotelSurpassChargeUsd
    : 0;

  return {
    mode: 'fly_standard',
    label: 'Fly Standard',
    subtitle:
      capCheck.reason ||
      (isUnpricedFlight ? 'Enter airfare or refresh' : `${carrierDisplay} · Main Cabin`),
    carrierSummaryLabel:
      capCheck.reason ??
      (isUnpricedFlight ? 'Enter airfare or refresh' : `${carrierDisplay} · ${stopsPart}`),
    fareProvenanceLabel: capCheck.violated
      ? `${formatMaxStopsLabel(activeMaxStops).toUpperCase()} CAP`
      : flyStandard.fareSource === 'live_serpapi' && !isUnpricedFlight
        ? 'LIVE · GOOGLE FLIGHTS'
        : 'MANUAL · ENTER LIVE FARE',
    isUnpricedFlight,
    itineraryScheduleLine,
    noMatchingFlightsLabel: capCheck.reason,
    budgetSlotNotice: null,
    checkedBagWaiverLabel: capCheck.violated ? null : resolvedFees.checkedBagWaiverLabel,
    carryOnWaiverLabel: capCheck.violated ? null : resolvedFees.carryOnWaiverLabel,
    lines,
    baseTransportUsd,
    ancillaryFeesUsd,
    groundAndParkingUsd,
    transportSubtotalUsd,
    transportPointsEarned,
    transportPointsValueUsd,
    hotelGrossCashUsd: activeStay.grossHotelCashUsd,
    hotelCashAfterCreditUsd: activeStay.hotelCashAfterCreditUsd,
    surpassCreditAppliedUsd: activeStay.surpassCreditAppliedUsd,
    fnbCashOffsetAppliedUsd: accounting.fnbCashOffsetAppliedUsd,
    amortizedCardFeeUsd: activeStay.amortizedCardFeeUsd,
    fnbCreditValueUsd: activeStay.fnbCreditValueUsd,
    grossCashOutOfPocketUsd: accounting.grossCashOutOfPocketUsd,
    postCreditCashOutOfPocketUsd: accounting.postCreditCashOutOfPocketUsd,
    totalPointsEarned: accounting.totalPointsEarned,
    totalPointsEarnedValueUsd: accounting.totalPointsEarnedValueUsd,
    pointsRedeemedValueUsd: activeStay.pointsRedeemedValueUsd,
    netEffectiveCostUsd: accounting.netEffectiveCostUsd,
    totalTravelHours,
    hoursSavedVsDrive,
    costPerHourSavedVsDrive,
    totalCardSpendUsd,
    nationalExecutiveSavingsUsd: ground.nationalExecutiveSavingsUsd,
  };
}

function check2026TierQualified(params: {
  tier: HiltonTierRule;
  nights: number;
  stays: number;
  eligibleSpend: number;
  hasSurpassCard: boolean;
  surpassSpend: number;
}): boolean {
  const { tier, nights, stays, eligibleSpend, hasSurpassCard, surpassSpend } = params;
  if (tier.id === 'member') return true;
  if (tier.id === 'gold' && hasSurpassCard) return true;
  if (
    tier.id === 'diamond' &&
    hasSurpassCard &&
    surpassSpend >= AMEX_SURPASS_2026.spendMilestones.diamondUpgradeSpendUsd
  ) {
    return true;
  }

  if (tier.requiresBothActivityAndSpend) {
    const activityMet = nights >= tier.nightsRequired || stays >= tier.staysRequired;
    const spendMet = eligibleSpend >= tier.eligibleSpendRequired;
    return activityMet && spendMet;
  }

  return (
    nights >= tier.nightsRequired ||
    stays >= tier.staysRequired ||
    eligibleSpend >= tier.eligibleSpendRequired
  );
}

export function calculateTierAndMilestoneProgress(
  state: OptimizerState,
  hotel: HotelEvaluationSummary,
  projectedCardSpendUsd: number,
): TierAndMilestoneSummary {
  const { trip, ytd, hilton, wallet } = state;
  const hasSurpassCard = hilton.hasSurpassCard && wallet.amexHiltonSurpass;
  const isFamilyStay = trip.lodgingMode === 'family';
  const nightsAdded = isFamilyStay ? 0 : Math.max(1, Math.round(clampNonNegative(trip.nights)));
  const staysAdded = isFamilyStay ? 0 : 1;

  const ytdSpendYear =
    typeof ytd.ytdSpendYear === 'number' && Number.isFinite(ytd.ytdSpendYear)
      ? Math.round(ytd.ytdSpendYear)
      : DEFAULT_YTD_SPEND_YEAR;
  const tripDepartureYear = parseTripDepartureYear(trip.startDate, ytdSpendYear);
  const tripCheckoutYear = parseTripDepartureYear(trip.endDate, tripDepartureYear);

  const hiltonCalendarYearReset = tripCheckoutYear > ytdSpendYear;
  const hiltonResetLabel = hiltonCalendarYearReset
    ? `Resets Jan 1, ${tripCheckoutYear} (0 nights / 0 stays / $0 YTD)`
    : null;

  const recordedYtdNights = Math.round(clampNonNegative(ytd.ytdNights));
  const recordedYtdStays = Math.round(clampNonNegative(ytd.ytdStays));
  const recordedYtdEligibleSpend = clampNonNegative(ytd.ytdEligibleHiltonSpend);

  const beforeNights = hiltonCalendarYearReset ? 0 : recordedYtdNights;
  const afterNights = beforeNights + nightsAdded;

  const beforeStays = hiltonCalendarYearReset ? 0 : recordedYtdStays;
  const afterStays = beforeStays + staysAdded;

  const beforeEligibleSpend = hiltonCalendarYearReset ? 0 : recordedYtdEligibleSpend;
  const afterEligibleSpend = beforeEligibleSpend + hotel.activeStay.eligibleBaseSpendUsd;

  const surpassCalendarYearReset = tripDepartureYear > ytdSpendYear;
  const surpassResetLabel = surpassCalendarYearReset
    ? `Resets Jan 1, ${tripDepartureYear} ($0 YTD)`
    : null;

  const recordedYtdSurpassSpendUsd = clampNonNegative(ytd.ytdSurpassSpend);
  const tripSurpassSpendUsd =
    hasSurpassCard && hilton.payWithSurpassCard ? clampNonNegative(projectedCardSpendUsd) : 0;

  const beforeSurpassSpend = surpassCalendarYearReset ? 0 : recordedYtdSurpassSpendUsd;
  const afterSurpassSpend = surpassCalendarYearReset
    ? tripSurpassSpendUsd
    : tripDepartureYear === ytdSpendYear
      ? beforeSurpassSpend + tripSurpassSpendUsd
      : beforeSurpassSpend;

  // Spending $40K on Surpass in ytdSpendYear grants Diamond through the end of the next calendar year.
  const priorYearDiamondViaSurpass =
    hasSurpassCard &&
    tripCheckoutYear <= ytdSpendYear + 1 &&
    recordedYtdSurpassSpendUsd >= AMEX_SURPASS_2026.spendMilestones.diamondUpgradeSpendUsd;

  const tierBeforeSurpassSpend = surpassCalendarYearReset
    ? priorYearDiamondViaSurpass
      ? recordedYtdSurpassSpendUsd
      : 0
    : recordedYtdSurpassSpendUsd;
  const tierAfterSurpassSpend = surpassCalendarYearReset
    ? priorYearDiamondViaSurpass
      ? Math.max(recordedYtdSurpassSpendUsd, afterSurpassSpend)
      : afterSurpassSpend
    : tripDepartureYear === ytdSpendYear
      ? recordedYtdSurpassSpendUsd + tripSurpassSpendUsd
      : recordedYtdSurpassSpendUsd;

  const tierChecks: TierStatusCheck[] = HILTON_2026_TIER_ORDER.filter((id) => id !== 'member').map(
    (id) => {
      const tier = HILTON_2026_TIERS[id];
      const qualifiedBeforeTrip = check2026TierQualified({
        tier,
        nights: beforeNights,
        stays: beforeStays,
        eligibleSpend: beforeEligibleSpend,
        hasSurpassCard,
        surpassSpend: tierBeforeSurpassSpend,
      });
      const qualifiedAfterTrip = check2026TierQualified({
        tier,
        nights: afterNights,
        stays: afterStays,
        eligibleSpend: afterEligibleSpend,
        hasSurpassCard,
        surpassSpend: tierAfterSurpassSpend,
      });

      const qualifiedByStayActivityAfter = tier.requiresBothActivityAndSpend
        ? (afterNights >= tier.nightsRequired || afterStays >= tier.staysRequired) &&
          afterEligibleSpend >= tier.eligibleSpendRequired
        : afterNights >= tier.nightsRequired ||
          afterStays >= tier.staysRequired ||
          afterEligibleSpend >= tier.eligibleSpendRequired;

      const nightsProgressPct = Math.min(100, (afterNights / tier.nightsRequired) * 100);
      const staysProgressPct = Math.min(100, (afterStays / tier.staysRequired) * 100);
      const spendProgressPct = Math.min(100, (afterEligibleSpend / tier.eligibleSpendRequired) * 100);

      const rawOverallProgressPct = tier.requiresBothActivityAndSpend
        ? Math.min(Math.max(nightsProgressPct, staysProgressPct), spendProgressPct)
        : Math.max(nightsProgressPct, staysProgressPct, spendProgressPct);
      const overallProgressPct = qualifiedAfterTrip ? 100 : rawOverallProgressPct;

      let surpassBadge: string | null = null;
      if (id === 'gold' && hasSurpassCard) {
        surpassBadge = 'Included via Amex Surpass';
      } else if (
        id === 'diamond' &&
        hasSurpassCard &&
        tierAfterSurpassSpend >= AMEX_SURPASS_2026.spendMilestones.diamondUpgradeSpendUsd &&
        !qualifiedByStayActivityAfter
      ) {
        surpassBadge = 'Unlocked via $40K Surpass spend';
      }

      let remainingText = 'Qualified';
      if (!qualifiedAfterTrip) {
        if (tier.requiresBothActivityAndSpend) {
          const nRem = Math.max(0, tier.nightsRequired - afterNights);
          const sRem = Math.max(0, tier.staysRequired - afterStays);
          const spRem = Math.max(0, tier.eligibleSpendRequired - afterEligibleSpend);
          const activityPart =
            nRem === 0 || sRem === 0
              ? 'Activity met'
              : `${nRem} nights (or ${sRem} stays)`;
          const spendPart =
            spRem === 0
              ? 'Hilton eligible spend met'
              : `$${spRem.toLocaleString()} Hilton eligible spend`;
          remainingText = `Need ${activityPart} + ${spendPart}`;
        } else {
          const nRem = Math.max(0, tier.nightsRequired - afterNights);
          const sRem = Math.max(0, tier.staysRequired - afterStays);
          const spRem = Math.max(0, tier.eligibleSpendRequired - afterEligibleSpend);
          remainingText = `${nRem} nights OR ${sRem} stays OR $${spRem.toLocaleString()} Hilton eligible spend`;
        }
      } else if (surpassBadge) {
        remainingText = surpassBadge;
      } else if (!qualifiedBeforeTrip && qualifiedAfterTrip) {
        remainingText = 'Unlocked on this trip';
      }

      return {
        tier,
        qualifiedBeforeTrip,
        qualifiedAfterTrip,
        nightsProgressPct,
        staysProgressPct,
        spendProgressPct,
        overallProgressPct,
        surpassBadge,
        remainingText,
      };
    },
  );

  let highestBefore: HiltonTierRule = HILTON_2026_TIERS.member;
  let highestAfter: HiltonTierRule = HILTON_2026_TIERS.member;
  for (const check of tierChecks) {
    if (check.qualifiedBeforeTrip) highestBefore = check.tier;
    if (check.qualifiedAfterTrip) highestAfter = check.tier;
  }

  const fnrTarget = AMEX_SURPASS_2026.spendMilestones.freeNightRewardSpendUsd;
  const diamondTarget = AMEX_SURPASS_2026.spendMilestones.diamondUpgradeSpendUsd;

  return {
    beforeNights,
    afterNights,
    beforeStays,
    afterStays,
    beforeEligibleSpend,
    afterEligibleSpend,
    recordedYtdNights,
    recordedYtdStays,
    recordedYtdEligibleSpend,
    tripCheckoutYear,
    hiltonCalendarYearReset,
    hiltonResetLabel,
    beforeSurpassSpend,
    afterSurpassSpend,
    tripSurpassSpendUsd,
    recordedYtdSurpassSpendUsd,
    tripDepartureYear,
    ytdSpendYear,
    surpassCalendarYearReset,
    surpassResetLabel,
    rolloverNightsTo2027: HILTON_2026_POLICY_FLAGS.rolloverNights2026To2027,
    highestEarnedTierBefore: highestBefore,
    highestEarnedTierAfter: highestAfter,
    tierChecks,
    fnrMilestone: {
      targetUsd: fnrTarget,
      beforePct: Math.min(100, (beforeSurpassSpend / fnrTarget) * 100),
      afterPct: Math.min(100, (afterSurpassSpend / fnrTarget) * 100),
      unlockedBefore: hasSurpassCard && beforeSurpassSpend >= fnrTarget,
      unlockedAfter: hasSurpassCard && afterSurpassSpend >= fnrTarget,
      remainingAfterUsd: Math.max(0, fnrTarget - afterSurpassSpend),
    },
    diamondSpendMilestone: {
      targetUsd: diamondTarget,
      beforePct: Math.min(100, (beforeSurpassSpend / diamondTarget) * 100),
      afterPct: Math.min(100, (afterSurpassSpend / diamondTarget) * 100),
      unlockedBefore: hasSurpassCard && beforeSurpassSpend >= diamondTarget,
      unlockedAfter: hasSurpassCard && afterSurpassSpend >= diamondTarget,
      remainingAfterUsd: Math.max(0, diamondTarget - afterSurpassSpend),
    },
  };
}

function solveBreakEvenFarePerPerson(params: {
  driveNetCost: number;
  flyNetCost: number;
  currentFarePerPerson: number;
  travelers: 1 | 2;
  useSurpassCard: boolean;
  pointValuationUsd: number;
}): number | null {
  const {
    driveNetCost,
    flyNetCost,
    currentFarePerPerson,
    travelers,
    useSurpassCard,
    pointValuationUsd,
  } = params;

  const marginalNetFactor =
    travelers * (1 - (useSurpassCard ? AMEX_SURPASS_2026.multipliers.otherEligible * pointValuationUsd : 0));
  if (marginalNetFactor <= 0) return null;

  const currentFareContributionNet = currentFarePerPerson * marginalNetFactor;
  const nonFareFlyNetCost = flyNetCost - currentFareContributionNet;
  const solved = (driveNetCost - nonFareFlyNetCost) / marginalNetFactor;
  return solved >= 0 ? solved : null;
}

export function calculateOptimizerResults(state: OptimizerState): OptimizerResults {
  const hotel = calculateHotelStayEvaluation(state);
  const drive = buildDriveColumn(state, hotel);
  const flyBudget = buildFlyBudgetColumn(state, hotel, drive);
  const flyStandard = buildFlyStandardColumn(state, hotel, drive);

  const columnOrder = [drive, flyBudget, flyStandard];
  const columns: Record<TravelModeId, TravelModeResult> = {
    drive,
    fly_budget: flyBudget,
    fly_standard: flyStandard,
  };

  const rawChosen = state.chosenMode as string | null;
  const activeSpendColumn =
    rawChosen === 'fly'
      ? columns[state.flightFareTier === 'budget' ? 'fly_budget' : 'fly_standard']
      : rawChosen === 'fly_budget'
        ? flyBudget
        : rawChosen === 'fly_standard'
          ? flyStandard
          : drive;
  const tiersAndMilestones = calculateTierAndMilestoneProgress(
    state,
    hotel,
    activeSpendColumn.totalCardSpendUsd,
  );

  const travelers = enforceTravelerCount(state.trip.travelers);
  const hasSurpassCard = state.hilton.hasSurpassCard && state.wallet.amexHiltonSurpass;
  const useSurpassCard = hasSurpassCard && state.hilton.payWithSurpassCard;
  const payAirfareOnSurpass = useSurpassCard && isAirfarePaidOnSurpass(state);
  const pointValuationUsd = clampNonNegative(state.assumptions.pointValuationUsd);

  const flyBudgetMaxRoundTripFarePerPerson = solveBreakEvenFarePerPerson({
    driveNetCost: drive.netEffectiveCostUsd,
    flyNetCost: flyBudget.netEffectiveCostUsd,
    currentFarePerPerson: clampNonNegative(state.flyBudget.roundTripFarePerPerson),
    travelers,
    useSurpassCard: payAirfareOnSurpass,
    pointValuationUsd,
  });

  const flyStandardMaxRoundTripFarePerPerson = solveBreakEvenFarePerPerson({
    driveNetCost: drive.netEffectiveCostUsd,
    flyNetCost: flyStandard.netEffectiveCostUsd,
    currentFarePerPerson: clampNonNegative(state.flyStandard.roundTripFarePerPerson),
    travelers,
    useSurpassCard: payAirfareOnSurpass,
    pointValuationUsd,
  });

  const breakEven: BreakEvenAnalysis = {
    flyBudgetMaxRoundTripFarePerPerson,
    flyStandardMaxRoundTripFarePerPerson,
    pointsBreakEvenCppUsd: hotel.pointsStay.totalPointsRedeemed > 0 ? hotel.trueNetCppUsd : null,
  };

  return {
    hotel,
    columns,
    columnOrder,
    tiersAndMilestones,
    breakEven,
  };
}
