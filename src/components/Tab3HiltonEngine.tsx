import { useMemo, useState } from 'react';
import {
  AMEX_SURPASS_2026,
  HILTON_2026_BRANDS,
  HILTON_2026_TIER_ORDER,
  HILTON_2026_TIERS,
  HILTON_HOTEL_TIER_ORDER,
  HILTON_HOTEL_TIERS,
  HILTON_POINTS_PERK_COPY,
  HILTON_POINT_VALUATION_PRESET_ORDER,
  HILTON_POINT_VALUATION_PRESETS,
  getHiltonHotelTierForBrand,
  matchPointsValuationPresetByUsd,
  resolvePointsValuationLabel,
} from '../constants/hilton2026';
import { buildHiltonSearchUrl } from '../services/deepLinks';
import type {
  GlobalAssumptions,
  HiltonHotelTierId,
  HiltonStayInputs,
  HiltonTierId,
  HotelsApiResponse,
  LiveHotelProperty,
  NearbyHiltonProperty,
  NearbyHiltonsApiResponse,
  OptimizerResults,
  OptimizerState,
  SerpQuotaExceededPayload,
  TabId,
  TripBasics,
  YtdStatusInputs,
} from '../types/optimizer';
import { formatCpp, formatPlaceDisplay, formatPoints, formatUsd } from '../utils/formatters';
import {
  matchHiltonProperty,
  shouldShowTierEstimateSanityHint,
} from '../utils/hiltonPropertyMatcher';
import { NumericInput } from './NumericInput';
import { StepNavFooter } from './StepNavFooter';

interface Tab3HiltonEngineProps {
  state: OptimizerState;
  results: OptimizerResults;
  hotelsData: HotelsApiResponse | null;
  hotelsLoading: boolean;
  nearbyHiltonsData: NearbyHiltonsApiResponse | null;
  nearbyHiltonsLoading: boolean;
  quotaNotice?: SerpQuotaExceededPayload | null;
  onFindNearbyHiltons: (forceRefresh?: boolean) => Promise<void>;
  onCheckHotelRates: () => Promise<void>;
  onUpdateHilton: (patch: Partial<HiltonStayInputs>) => void;
  onApplyNearbyHilton: (property: NearbyHiltonProperty) => void;
  onApplyTierQuickEstimate: (tierId: HiltonHotelTierId) => void;
  onApplyHotelProperty: (property: LiveHotelProperty) => void;
  onUpdateTrip: (patch: Partial<TripBasics>) => void;
  onUpdateAssumptions: (patch: Partial<GlobalAssumptions>) => void;
  onUpdateYtd: (patch: Partial<YtdStatusInputs>) => void;
  onGoToTab: (tab: TabId) => void;
}

const STANDARD_10X_BRANDS = HILTON_2026_BRANDS.filter((b) => b.basePointsPerDollar === 10);
const REDUCED_5X_BRANDS = HILTON_2026_BRANDS.filter((b) => b.basePointsPerDollar === 5);
const EXTENDED_3X_BRANDS = HILTON_2026_BRANDS.filter((b) => b.basePointsPerDollar === 3);

function computeGaugePointerPct(
  trueNetCppUsd: number,
  payCashBelowUsd: number,
  usePointsAtOrAboveUsd: number,
): number {
  const span = Math.max(0.0005, usePointsAtOrAboveUsd - payCashBelowUsd);
  const minUsd = payCashBelowUsd - span;
  const maxUsd = usePointsAtOrAboveUsd + span;
  if (trueNetCppUsd <= minUsd) return 2;
  if (trueNetCppUsd >= maxUsd) return 98;

  let pct: number;
  if (trueNetCppUsd < payCashBelowUsd) {
    pct = ((trueNetCppUsd - minUsd) / (payCashBelowUsd - minUsd)) * (100 / 3);
  } else if (trueNetCppUsd < usePointsAtOrAboveUsd) {
    pct =
      100 / 3 +
      ((trueNetCppUsd - payCashBelowUsd) / (usePointsAtOrAboveUsd - payCashBelowUsd)) * (100 / 3);
  } else {
    pct =
      200 / 3 +
      ((trueNetCppUsd - usePointsAtOrAboveUsd) / (maxUsd - usePointsAtOrAboveUsd)) * (100 / 3);
  }
  return Math.max(2, Math.min(98, pct));
}

function formatShortTimestamp(iso?: string | null): string | null {
  if (!iso) return null;
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return null;
  return new Date(parsed).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatNearbySourceBadge(data: NearbyHiltonsApiResponse | null): string {
  if (!data) return '0 SerpApi credits';
  const base =
    data.source === 'google_places'
      ? 'GOOGLE PLACES'
      : data.source === 'overpass'
        ? 'OPENSTREETMAP'
        : 'CURATED LOCAL';
  return data.cached ? `CACHED · ${base}` : base;
}

export function Tab3HiltonEngine({
  state,
  results,
  hotelsData,
  hotelsLoading,
  nearbyHiltonsData,
  nearbyHiltonsLoading,
  quotaNotice,
  onFindNearbyHiltons,
  onCheckHotelRates,
  onUpdateHilton,
  onApplyNearbyHilton,
  onApplyTierQuickEstimate,
  onApplyHotelProperty,
  onUpdateTrip,
  onUpdateAssumptions,
  onUpdateYtd,
  onGoToTab,
}: Tab3HiltonEngineProps) {
  const [showStayTuning, setShowStayTuning] = useState(false);
  const [showCardAndYtd, setShowCardAndYtd] = useState(false);
  const [showCppMathDrawer, setShowCppMathDrawer] = useState(false);

  const { trip, assumptions, hilton, ytd, wallet, chosenMode } = state;
  const { hotel, tiersAndMilestones } = results;
  const { cashStay, pointsStay, multipliers, effectiveTier } = hotel;

  const matchedPresetByUsd = matchPointsValuationPresetByUsd(assumptions.pointValuationUsd);
  const activePreset = matchedPresetByUsd
    ? HILTON_POINT_VALUATION_PRESETS[matchedPresetByUsd]
    : null;
  const valuationLabel = resolvePointsValuationLabel(assumptions.pointValuationUsd);
  const isCustomValuation = activePreset === null;
  const { payCashBelowUsd, usePointsAtOrAboveUsd } = hotel.pointsVerdictThresholds;
  const gaugePointerPct = computeGaugePointerPct(
    hotel.trueNetCppUsd,
    payCashBelowUsd,
    usePointsAtOrAboveUsd,
  );
  const lowCentsLabel = (payCashBelowUsd * 100).toFixed(2);
  const fairHighCentsLabel = (Math.max(payCashBelowUsd, usePointsAtOrAboveUsd - 0.0001) * 100).toFixed(2);
  const highCentsLabel = (usePointsAtOrAboveUsd * 100).toFixed(2);
  const hasAnyPointsPerkNudge =
    hotel.showFifthNightNudge ||
    pointsStay.freeNightsApplied > 0 ||
    hotel.resortFeeWaiverSavingsUsd > 0;

  const destinationDisplay = formatPlaceDisplay(trip.destination) || trip.destination;
  const activeHotelTier = getHiltonHotelTierForBrand(hotel.brand.id);
  const nonHiltonPropertyWarning = useMemo(() => {
    const rawName = hilton.selectedPropertyName?.trim();
    if (!rawName || hilton.selectedPropertySource === 'tier_preset') return null;
    const check = matchHiltonProperty({ name: rawName });
    if (check.isHilton) return null;
    return `Note: "${rawName}" does not appear to be a participating Hilton Honors hotel${
      check.reason ? ` (${check.reason.replace(/\.$/, '')})` : ''
    }. Your rate is kept as entered, but Hilton points and status apply only to participating Hilton properties.`;
  }, [hilton.selectedPropertyName, hilton.selectedPropertySource]);
  const showTierEstimateSanityHint = shouldShowTierEstimateSanityHint({
    pointsPerNight: hilton.pointsPerNight,
    impliedCppUsd: hotel.trueNetCppUsd,
    nightlyCashRate: hilton.nightlyCashRate,
  });
  const nearbyProperties = useMemo(
    () => nearbyHiltonsData?.properties ?? [],
    [nearbyHiltonsData],
  );

  const activeDropdownValue = useMemo(() => {
    if (hilton.selectedPropertyId?.startsWith('tier_preset:')) {
      return hilton.selectedPropertyId;
    }
    if (
      hilton.selectedPropertyId &&
      nearbyProperties.some((p) => p.id === hilton.selectedPropertyId)
    ) {
      return hilton.selectedPropertyId;
    }
    if (hilton.selectedPropertyName) {
      const byName = nearbyProperties.find(
        (p) => p.name.toLowerCase() === hilton.selectedPropertyName?.toLowerCase(),
      );
      if (byName) return byName.id;
    }
    return '';
  }, [hilton.selectedPropertyId, hilton.selectedPropertyName, nearbyProperties]);

  const rateSourceBadgeLabel =
    hilton.rateSource === 'live_serpapi'
      ? 'Live · Google Hotels'
      : hilton.rateSource === 'brand_tier_estimate'
        ? 'Estimated · Brand Avg'
        : 'Manual';

  const handleNearbySelectionChange = (val: string) => {
    if (!val) return;
    if (val.startsWith('tier_preset:')) {
      const tierId = val.replace('tier_preset:', '') as HiltonHotelTierId;
      onApplyTierQuickEstimate(tierId);
      return;
    }
    const found = nearbyProperties.find((p) => p.id === val);
    if (found) {
      onApplyNearbyHilton(found);
    }
  };
  const hasSurpassActive = hilton.hasSurpassCard && wallet.amexHiltonSurpass;
  const spendBasisColumn =
    chosenMode === 'fly'
      ? results.columns[state.flightFareTier === 'budget' ? 'fly_budget' : 'fly_standard']
      : results.columns.drive;
  const airfarePaymentCard = hilton.airfarePaymentCard ?? 'aa_card';
  const activeAirfareChargesUsd =
    spendBasisColumn.mode === 'drive'
      ? 0
      : spendBasisColumn.baseTransportUsd + spendBasisColumn.ancillaryFeesUsd;
  const hotelsDatesMismatch = Boolean(
    hotelsData?.status === 'ok' &&
      (hotelsData.checkInDate !== trip.startDate || hotelsData.checkOutDate !== trip.endDate),
  );
  const hotelsFetchedLabel = formatShortTimestamp(hotelsData?.fetchedAt);
  const hotelBaseAndElitePoints =
    hotel.activeStay.basePointsEarned + hotel.activeStay.eliteBonusPointsEarned;
  const pointsDeltaAbs = Math.abs(hotel.cashVsPointsNetDeltaUsd);
  const pointsWins = hotel.cashVsPointsNetDeltaUsd >= 0;

  const hiltonRatesUrl = useMemo(
    () =>
      buildHiltonSearchUrl({
        destination: trip.destination,
        startDate: trip.startDate,
        endDate: trip.endDate,
        nights: trip.nights,
        travelers: trip.travelers,
        bookingMode: hilton.bookingMode,
      }),
    [trip.destination, trip.startDate, trip.endDate, trip.nights, trip.travelers, hilton.bookingMode],
  );

  if (trip.lodgingMode === 'family') {
    return (
      <div className="container-medium editorial-stack">
        <div className="section-head">
          <div>
            <span className="section-eyebrow">Step 3 of 4 · Skipped</span>
            <h2 className="section-title">Hilton &amp; Surpass (Skipped)</h2>
          </div>
        </div>

        <section id="hilton-skipped-card" className="paper-panel skipped-hotel-card">
          <p className="skipped-hotel-text">
            Staying with Family — Destination hotel costs, Hilton points, and dining/card credits
            are set to $0.
          </p>
          <button
            id="btn-need-hotel-instead"
            type="button"
            className="btn btn-primary step-nav-btn"
            onClick={() => onUpdateTrip({ lodgingMode: 'hotel' })}
          >
            Need a hotel instead?
          </button>
        </section>

        <StepNavFooter
          currentTab="hilton"
          lodgingMode={trip.lodgingMode}
          onGoToTab={onGoToTab}
        />
      </div>
    );
  }

  return (
    <div className="container-medium editorial-stack">
      <div className="section-head">
        <div>
          <span className="section-eyebrow">Step 3 of 4</span>
          <h2 className="section-title">2026 Hilton Honors &amp; Amex Surpass</h2>
          <p className="section-deck">
            Compare paying cash vs. redeeming points using 2026 Hilton earn rates (10x, 5x, and 3x),
            5th Night Free, waived resort fees, and separate status vs. card spend tracking.
          </p>
        </div>
        <div className="tabular-nums" style={{ fontSize: '0.875rem', textAlign: 'right' }}>
          <div style={{ color: 'var(--ink-secondary)' }}>
            Effective Status:{' '}
            <strong style={{ color: 'var(--ink-primary)' }}>{effectiveTier.name}</strong>
          </div>
          <div className="text-champagne" style={{ fontWeight: 600 }}>
            Cash Earn: {multipliers.totalPerDollar}x per $1
          </div>
        </div>
      </div>

      {/* Core Stay Inputs */}
      <section className="sub-section">
        <div className="sub-section-head">
          <h3 className="sub-section-title">Stay Configuration</h3>
          <div className="segmented" role="group" aria-label="Booking mode">
            <button
              id="btn-mode-cash"
              type="button"
              className={`seg-btn ${hilton.bookingMode === 'cash' ? 'active' : ''}`}
              onClick={() => onUpdateHilton({ bookingMode: 'cash' })}
            >
              Cash Stay
            </button>
            <button
              id="btn-mode-points"
              type="button"
              className={`seg-btn ${hilton.bookingMode === 'points' ? 'active' : ''}`}
              onClick={() => onUpdateHilton({ bookingMode: 'points' })}
            >
              Points Stay
            </button>
          </div>
        </div>

        <div className="grid-2">
          <div className="field">
            <label className="field-label" htmlFor="select-hilton-brand">
              Hilton Brand
              <span className="field-hint">{hotel.brand.basePointsPerDollar}x Base</span>
            </label>
            <select
              id="select-hilton-brand"
              className="select-control"
              value={hilton.brandId}
              onChange={(e) => onUpdateHilton({ brandId: e.target.value })}
            >
              <optgroup label="10 Base Pts / $1 — Standard Brands">
                {STANDARD_10X_BRANDS.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} (10x)
                  </option>
                ))}
              </optgroup>
              <optgroup label="5 Base Pts / $1 — Reduced-Earn Brands (2026)">
                {REDUCED_5X_BRANDS.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} (5x)
                  </option>
                ))}
              </optgroup>
              <optgroup label="3 Base Pts / $1 — Extended-Stay Brands (2026)">
                {EXTENDED_3X_BRANDS.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} (3x)
                  </option>
                ))}
              </optgroup>
            </select>
            <span className="field-hint">{hotel.brand.ruleNote}</span>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="select-hilton-tier">
              Current Hilton Status
              <span className="field-hint">
                +{(effectiveTier.eliteBonusRate * 100).toFixed(0)}% Elite Bonus
              </span>
            </label>
            <select
              id="select-hilton-tier"
              className="select-control"
              value={hilton.selectedTier}
              onChange={(e) =>
                onUpdateHilton({ selectedTier: e.target.value as HiltonTierId })
              }
            >
              {HILTON_2026_TIER_ORDER.map((id) => {
                const t = HILTON_2026_TIERS[id];
                return (
                  <option key={id} value={id}>
                    {t.name} (+{(t.eliteBonusRate * 100).toFixed(0)}% bonus)
                  </option>
                );
              })}
            </select>
            {hotel.tierUpgradedReason ? (
              <span className="field-hint text-savings">{hotel.tierUpgradedReason}</span>
            ) : null}
          </div>

          <div className="field">
            <label className="field-label" htmlFor="input-hotel-rate">
              <span>Nightly Cash Rate</span>
              <span
                id="hilton-rate-source-badge"
                className={`provenance-tag ${
                  hilton.rateSource === 'brand_tier_estimate' ? 'tier-estimate-badge' : ''
                }`}
              >
                {rateSourceBadgeLabel}
              </span>
            </label>
            <NumericInput
              id="input-hotel-rate"
              value={hilton.nightlyCashRate}
              prefix="$"
              suffix="/nt"
              onChange={(val) =>
                onUpdateHilton({ nightlyCashRate: val, rateSource: 'manual' })
              }
            />
            <span className="field-hint tabular-nums">
              Before {hilton.taxRatePct.toFixed(1)}% tax · {activeHotelTier.label} avg ~
              {formatUsd(activeHotelTier.midpointCashUsd, 0)}/nt
            </span>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="input-points-per-night">
              <span>Standard Award Rate</span>
              <span className="field-hint">
                {pointsStay.freeNightsApplied > 0
                  ? `${pointsStay.paidPointNights} paid of ${trip.nights} nights`
                  : `${trip.nights} nights`}
              </span>
            </label>
            <NumericInput
              id="input-points-per-night"
              value={hilton.pointsPerNight}
              decimals={0}
              suffix="pts/nt"
              onChange={(val) =>
                onUpdateHilton({
                  pointsPerNight: val,
                  rateSource: hilton.rateSource === 'live_serpapi' ? 'live_serpapi' : 'manual',
                })
              }
            />
            <span
              id="points-breakeven-helper"
              className="points-breakeven-helper tabular-nums"
            >
              {hotel.breakEvenPointsTotal > 0
                ? `Cash wins unless points are ≤ ${hotel.breakEvenPointsTotal.toLocaleString('en-US')} total (~${hotel.breakEvenPointsPerNight.toLocaleString('en-US')}/night)`
                : 'Cash wins at any positive points rate (0 pts break-even)'}
            </span>
            <span className="field-hint tabular-nums">
              Typical {activeHotelTier.label} range: {activeHotelTier.pointsRangeLabel}
            </span>
            {showTierEstimateSanityHint ? (
              <span
                id="tier-estimate-sanity-hint"
                className="field-hint text-champagne"
              >
                Tier estimate — check the Hilton app for the exact nightly points rate.
              </span>
            ) : null}
          </div>

          <div className="field" style={{ gridColumn: '1 / -1' }}>
            <label className="field-label" htmlFor="select-surpass-quarters">
              Unused Amex Surpass Quarterly Hilton Credits ($50/quarter)
              <span className="field-hint tabular-nums">
                Applied: {formatUsd(hotel.activeStay.surpassCreditAppliedUsd, 2)}
              </span>
            </label>
            <select
              id="select-surpass-quarters"
              className="select-control"
              disabled={!hasSurpassActive || !hilton.payWithSurpassCard}
              value={hilton.unusedQuarterlyCreditsCount}
              onChange={(e) =>
                onUpdateHilton({
                  unusedQuarterlyCreditsCount: Number(e.target.value) as 0 | 1 | 2,
                })
              }
            >
              <option value={0}>0 Unused Quarters ($0 remaining credit)</option>
              <option value={1}>1 Unused Quarter ($50 max statement credit)</option>
              <option value={2}>2 Unused Quarters / Split Deposit ($100 max statement credit)</option>
            </select>
            {trip.quartersSpanned === 2 ? (
              <span id="hilton-two-quarter-guidance" className="field-hint text-savings">
                Your trip dates span 2 calendar quarters — up to two $50 Surpass credits ($100
                total) may apply if charges post in each quarter.
              </span>
            ) : null}
          </div>
        </div>
      </section>

      {/* Core Answer First: Cash Stay vs. Points Stay Card */}
      <section className="sub-section" id="cash-vs-points-card">
        <div className="sub-section-head">
          <div>
            <h3 className="sub-section-title">Cash Stay vs. Points Stay</h3>
            <span className="sub-section-caption tabular-nums">
              Benchmark: {formatCpp(assumptions.pointValuationUsd)} ({valuationLabel})
            </span>
          </div>

          <div className="tabular-nums" style={{ fontSize: '0.875rem', color: 'var(--ink-secondary)' }}>
            Net Spread:{' '}
            <strong style={{ color: 'var(--ink-primary)' }}>
              {pointsDeltaAbs < 0.5
                ? 'Tied'
                : pointsWins
                  ? `Points lower by ${formatUsd(pointsDeltaAbs, 2)}`
                  : `Cash lower by ${formatUsd(pointsDeltaAbs, 2)}`}
            </strong>
          </div>
        </div>

        {/* Plain-English Verdict Badge, 3-Zone Gauge & Active Smart Nudges */}
        <div className="paper-panel verdict-card tabular-nums">
          <div className="verdict-card-head">
            <span
              id="hilton-points-verdict-badge"
              className={`verdict-badge verdict-badge--${hotel.pointsVerdict}`}
            >
              {hotel.pointsVerdictLabel}
            </span>
            <p id="hilton-points-verdict-reason" className="verdict-reason">
              {hotel.pointsVerdictReason}
            </p>
          </div>

          {/* 3-Zone Horizontal Gauge Bar */}
          <div
            id="hilton-points-gauge"
            className="points-gauge"
            role="img"
            aria-label={`Points value gauge: ${hotel.pointsVerdictLabel} at ${formatCpp(hotel.trueNetCppUsd)} true net value per point. Below ${lowCentsLabel} cents pay cash, ${lowCentsLabel} to ${fairHighCentsLabel} cents fair, ${highCentsLabel} cents and above use points.`}
          >
            <div className="points-gauge-track">
              <div className="points-gauge-zone points-gauge-zone--pay_cash" />
              <div className="points-gauge-zone points-gauge-zone--fair_tossup" />
              <div className="points-gauge-zone points-gauge-zone--use_points" />
              <span
                id="hilton-points-gauge-pointer"
                className={`points-gauge-pointer points-gauge-pointer--${hotel.pointsVerdict}`}
                style={{ left: `${gaugePointerPct.toFixed(1)}%` }}
                title={`True Net CPP: ${formatCpp(hotel.trueNetCppUsd)}`}
              />
            </div>
            <div className="points-gauge-labels">
              <span
                className={`points-gauge-label points-gauge-label--left ${
                  hotel.pointsVerdict === 'pay_cash' ? 'active' : ''
                }`}
              >
                &lt;{lowCentsLabel}¢ Pay Cash
              </span>
              <span
                className={`points-gauge-label points-gauge-label--center ${
                  hotel.pointsVerdict === 'fair_tossup' ? 'active' : ''
                }`}
              >
                {lowCentsLabel}¢–{fairHighCentsLabel}¢ OK / Fair
              </span>
              <span
                className={`points-gauge-label points-gauge-label--right ${
                  hotel.pointsVerdict === 'use_points' ? 'active' : ''
                }`}
              >
                {highCentsLabel}¢+ Use Points
              </span>
            </div>
          </div>

          {/* Contextual 1-Line Smart Nudges (rendered only when active) */}
          {hasAnyPointsPerkNudge ? (
            <ul className="smart-nudges-list" aria-label="Points booking tips">
              {pointsStay.freeNightsApplied > 0 ? (
                <li id="fifth-night-free-banner" className="smart-nudge-item text-savings">
                  <strong>{HILTON_POINTS_PERK_COPY.fifthNightActiveHeading}</strong>{' '}
                  {pointsStay.freeNightsApplied} free award{' '}
                  {pointsStay.freeNightsApplied === 1 ? 'night' : 'nights'} on your {trip.nights}
                  -night stay saves {formatPoints(hotel.fifthNightFreePointSavings)} (your
                  lowest-point night is free).
                </li>
              ) : null}
              {hotel.showFifthNightNudge ? (
                <li id="nudge-fifth-night" className="smart-nudge-item">
                  <strong>4-night trip tip:</strong> {HILTON_POINTS_PERK_COPY.fifthNightFourNightTip}
                </li>
              ) : null}
              {hotel.resortFeeWaiverSavingsUsd > 0 ? (
                <li id="nudge-resort-fee" className="smart-nudge-item text-savings">
                  <strong>Resort fee waived on points:</strong> Paying 100% points saves{' '}
                  {formatUsd(hotel.resortFeeWaiverSavingsUsd, 0)} (
                  {formatUsd(hilton.dailyResortFee, 0)}/nt × {trip.nights} nights).
                </li>
              ) : null}
              <li id="nudge-standard-room-rule" className="smart-nudge-item smart-nudge-muted">
                <strong>Standard Room rule:</strong>{' '}
                {HILTON_POINTS_PERK_COPY.standardRoomAndResortFeeRule}
              </li>
            </ul>
          ) : null}

          {/* Secondary Subtitle & Collapsible "Show the math" Drawer for Raw CPP */}
          <div className="verdict-math-bar">
            <button
              id="btn-toggle-tab3-cpp-math"
              type="button"
              className="disclosure-btn math-drawer-toggle"
              aria-expanded={showCppMathDrawer}
              onClick={() => setShowCppMathDrawer((prev) => !prev)}
            >
              {showCppMathDrawer ? '- Hide the math' : '+ Show the math'}
            </button>
            <span id="live-total-multiplier" className="field-hint">
              Cash Earn: {multipliers.totalPerDollar}x ({multipliers.basePerDollar}x base +{' '}
              {multipliers.eliteBonusPerDollar}x {effectiveTier.shortName} +{' '}
              {multipliers.surpassPerDollar}x Surpass)
            </span>
          </div>

          {showCppMathDrawer ? (
            <div id="tab3-cpp-math-drawer" className="verdict-math-drawer">
              <div className="verdict-math-metrics">
                <span>
                  Headline CPP: <strong>{formatCpp(hotel.headlineCppUsd)}</strong>
                </span>
                <span className="provenance-sep">|</span>
                <span>
                  True Net CPP:{' '}
                  <strong id="hilton-true-net-cpp">{formatCpp(hotel.trueNetCppUsd)}</strong>
                </span>
                <span className="provenance-sep">|</span>
                <span>
                  Break-even:{' '}
                  <strong>
                    {hotel.breakEvenPointsTotal.toLocaleString('en-US')} pts (~
                    {hotel.breakEvenPointsPerNight.toLocaleString('en-US')}/nt)
                  </strong>
                </span>
              </div>
              <p className="field-hint" style={{ margin: '0.25rem 0 0' }}>
                True Net CPP compares your cash outlay after credits and forgone points earned
                against the points required (valuing points at{' '}
                {formatCpp(assumptions.pointValuationUsd)}).
              </p>
            </div>
          ) : null}
        </div>

        <div className="table-wrap">
          <table className="nyt-table tabular-nums">
            <thead>
              <tr>
                <th>Lodging Valuation Item</th>
                <th className="num">Cash Stay {hilton.bookingMode === 'cash' ? '(Active)' : ''}</th>
                <th className="num">Points Stay {hilton.bookingMode === 'points' ? '(Active)' : ''}</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Room Rate / Points Required ({trip.nights} nights)</td>
                <td className="num">{formatUsd(cashStay.roomSubtotalUsd, 2)}</td>
                <td className="num">
                  {formatPoints(pointsStay.totalPointsRedeemed)}
                  {pointsStay.freeNightsApplied > 0
                    ? ` (${pointsStay.paidPointNights} paid + ${pointsStay.freeNightsApplied} free)`
                    : ''}
                </td>
              </tr>
              <tr>
                <td>Lodging Taxes ({hilton.taxRatePct.toFixed(1)}%)</td>
                <td className="num">{formatUsd(cashStay.taxesUsd, 2)}</td>
                <td className="num">$0.00</td>
              </tr>
              <tr>
                <td>Property Resort / Destination Fees</td>
                <td className="num">{formatUsd(cashStay.resortFeesUsd, 2)}</td>
                <td className="num text-savings">$0.00 (Waived)</td>
              </tr>
              {pointsStay.grossHotelCashUsd > 0 ? (
                <tr>
                  <td>Award Stay Room Charges (Dining / Folio, excl. taxes)</td>
                  <td className="num">$0.00</td>
                  <td className="num">{formatUsd(pointsStay.grossHotelCashUsd, 2)}</td>
                </tr>
              ) : null}
              <tr>
                <td>Surpass Quarterly Statement Credit</td>
                <td className="num text-savings">-{formatUsd(cashStay.surpassCreditAppliedUsd, 2)}</td>
                <td className="num text-savings">-{formatUsd(pointsStay.surpassCreditAppliedUsd, 2)}</td>
              </tr>
              <tr className="subtotal-row">
                <td>Hotel Cash Out-of-Pocket After Credits</td>
                <td className="num">{formatUsd(cashStay.hotelCashAfterCreditUsd, 2)}</td>
                <td className="num">{formatUsd(pointsStay.hotelCashAfterCreditUsd, 2)}</td>
              </tr>
              <tr>
                <td>Redeemable Points Earned (Value @ {formatCpp(assumptions.pointValuationUsd)})</td>
                <td className="num text-champagne">
                  {formatPoints(cashStay.totalHotelPointsEarned)} (-
                  {formatUsd(cashStay.hotelPointsEarnedValueUsd, 2)})
                </td>
                <td className="num text-champagne">
                  {formatPoints(pointsStay.totalHotelPointsEarned)} (-
                  {formatUsd(pointsStay.hotelPointsEarnedValueUsd, 2)})
                </td>
              </tr>
              <tr>
                <td>Points Redeemed Value (@ {formatCpp(assumptions.pointValuationUsd)})</td>
                <td className="num">$0.00</td>
                <td className="num">+{formatUsd(pointsStay.pointsRedeemedValueUsd, 2)}</td>
              </tr>
              <tr>
                <td>MyWay Daily F&amp;B / Breakfast Value</td>
                <td className="num text-savings">-{formatUsd(cashStay.fnbCreditValueUsd, 2)}</td>
                <td className="num text-savings">-{formatUsd(pointsStay.fnbCreditValueUsd, 2)}</td>
              </tr>
              <tr className="total-row">
                <td>Total Lodging Cost (Cash + Points Value)</td>
                <td className="num">{formatUsd(cashStay.netEffectiveHotelCostUsd, 2)}</td>
                <td className="num">{formatUsd(pointsStay.netEffectiveHotelCostUsd, 2)}</td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* 3 Separate Buckets Reference Strip */}
        <div className="bucket-legend-grid tabular-nums" aria-label="Three Separate Tracking Buckets">
          <div className="bucket-legend-card">
            <span className="bucket-legend-eyebrow">1. Hilton Eligible Spend</span>
            <strong className="bucket-legend-val">
              {formatUsd(hotel.activeStay.eligibleBaseSpendUsd, 2)}
            </strong>
            <span className="bucket-legend-desc">
              Pre-tax room + qualifying folio only (excl. taxes &amp; resort fees). Counts toward
              Hilton status.
            </span>
          </div>
          <div className="bucket-legend-card">
            <span className="bucket-legend-eyebrow">2. Amex Surpass Card Spend</span>
            <strong className="bucket-legend-val">
              {formatUsd(tiersAndMilestones.tripSurpassSpendUsd, 2)}
            </strong>
            <span className="bucket-legend-desc">
              Total charged to Surpass incl. taxes &amp; fees ({spendBasisColumn.label}). Counts
              toward $15K Free Night / $40K Diamond.
            </span>
          </div>
          <div className="bucket-legend-card">
            <span className="bucket-legend-eyebrow">3. Redeemable Points Earned</span>
            <strong className="bucket-legend-val text-champagne">
              {formatPoints(spendBasisColumn.totalPointsEarned)}
            </strong>
            <span className="bucket-legend-desc">
              Base + Elite on pre-tax eligible stay; Surpass 12x on total hotel card charge.
              Redeemable currency only — does not qualify for status.
            </span>
          </div>
        </div>
      </section>

      {/* Proximity-Sorted Nearby Hiltons Dropdown (0 SerpApi credits) + On-Demand Live Rate Check */}
      <section className="sub-section" id="nearby-hiltons-section">
        <div className="sub-section-head">
          <div>
            <h3 className="sub-section-title">Nearby Hiltons ({destinationDisplay})</h3>
            <span className="sub-section-caption tabular-nums">
              Proximity-sorted directory &amp; 4-tier brand averages (0 SerpApi credits) ·{' '}
              <span className="provenance-tag">{formatNearbySourceBadge(nearbyHiltonsData)}</span>
            </span>
          </div>
          <div className="nearby-actions-head">
            <button
              id="btn-find-nearby-hiltons"
              type="button"
              className="btn btn-sm"
              disabled={nearbyHiltonsLoading || !trip.destination.trim()}
              onClick={() => void onFindNearbyHiltons(true)}
            >
              {nearbyHiltonsLoading ? 'Finding Hiltons...' : 'Find Nearby Hiltons'}
            </button>
            <button
              id="btn-check-hotel-rate"
              type="button"
              className="btn btn-sm btn-primary"
              disabled={hotelsLoading || !trip.destination.trim()}
              onClick={() => void onCheckHotelRates()}
            >
              {hotelsLoading ? 'Checking Live Rate...' : 'Check Live Rate (1 search)'}
            </button>
          </div>
        </div>

        <div className="field">
          <label className="field-label" htmlFor="select-nearby-hilton">
            <span>Select a Nearby Hilton Property or Offline Tier Average</span>
            <span className="field-hint tabular-nums">
              {nearbyProperties.length > 0
                ? `${nearbyProperties.length} nearby properties sorted closest first`
                : '4 offline tier estimates ready'}
            </span>
          </label>
          <select
            id="select-nearby-hilton"
            className="select-control nearby-hilton-select tabular-nums"
            value={activeDropdownValue}
            onChange={(e) => handleNearbySelectionChange(e.target.value)}
          >
            <option value="">
              {nearbyProperties.length > 0
                ? `Choose from ${nearbyProperties.length} nearby Hiltons or select a tier average...`
                : 'Choose a Tier Quick-Estimate / Custom Hilton...'}
            </option>
            {nearbyProperties.length > 0 ? (
              <optgroup label={`Nearby Hiltons near ${destinationDisplay} (Closest First)`}>
                {nearbyProperties.map((prop) => (
                  <option key={prop.id} value={prop.id}>
                    {prop.name} — {prop.distanceMiles.toFixed(1)} mi · {prop.basePointsPerDollar}x ·{' '}
                    {prop.hotelTierLabel} (~{formatUsd(prop.estimatedCashUsd, 0)}/nt)
                  </option>
                ))}
              </optgroup>
            ) : null}
            <optgroup label="Tier Quick-Estimate / Custom Hilton (Offline · 0 credits)">
              {HILTON_HOTEL_TIER_ORDER.map((tierId) => {
                const tier = HILTON_HOTEL_TIERS[tierId];
                return (
                  <option key={tierId} value={`tier_preset:${tierId}`}>
                    Tier Quick-Estimate: {tier.label} — ~{formatUsd(tier.midpointCashUsd, 0)}/nt ·{' '}
                    {tier.midpointPoints.toLocaleString()} pts/nt ({tier.pointsRangeLabel})
                  </option>
                );
              })}
            </optgroup>
          </select>
        </div>

        {/* Selected Property / Tier Rich Details Card */}
        <div className="paper-panel nearby-property-card tabular-nums" id="selected-hilton-card">
          <div className="nearby-property-head">
            <div className="nearby-property-title-group">
              <strong className="nearby-property-name">
                {hilton.selectedPropertyName || hotel.brand.name}
              </strong>
              <div className="nearby-property-badges">
                <span className="provenance-tag">
                  {hotel.brand.basePointsPerDollar}X BASE · {hotel.brand.name}
                </span>
                <span className="provenance-tag">{activeHotelTier.label}</span>
                <span
                  className={`provenance-tag ${
                    hilton.rateSource === 'brand_tier_estimate'
                      ? 'tier-estimate-badge'
                      : hilton.rateSource === 'live_serpapi'
                        ? 'text-savings'
                        : ''
                  }`}
                >
                  {rateSourceBadgeLabel}
                </span>
              </div>
            </div>

            <div className="nearby-property-rates">
              <strong className="text-navy" style={{ fontSize: '1.05rem' }}>
                {formatUsd(hilton.nightlyCashRate, 0)}/nt
              </strong>
              <span className="field-hint">
                {hilton.pointsPerNight.toLocaleString()} pts/nt ({activeHotelTier.pointsRangeLabel})
              </span>
            </div>
          </div>

          <div className="nearby-property-meta">
            {typeof hilton.selectedPropertyDistanceMiles === 'number' ? (
              <span>
                {hilton.selectedPropertyDistanceMiles.toFixed(1)} mi from {destinationDisplay}
              </span>
            ) : null}
            {hilton.selectedPropertyAddress ? <span>{hilton.selectedPropertyAddress}</span> : null}
            {typeof hilton.selectedPropertyRating === 'number' ? (
              <span>
                {hilton.selectedPropertyRating.toFixed(1)} rating
                {typeof hilton.selectedPropertyReviewCount === 'number'
                  ? ` (${hilton.selectedPropertyReviewCount.toLocaleString()} reviews)`
                  : ''}
              </span>
            ) : null}
          </div>

          {hilton.selectedPropertyEditorialSummary ? (
            <p className="nearby-property-summary">{hilton.selectedPropertyEditorialSummary}</p>
          ) : null}

          {nonHiltonPropertyWarning ? (
            <div
              id="tab3-non-hilton-warning"
              className="editorial-note champagne"
              style={{ padding: '0.55rem 0.85rem' }}
            >
              {nonHiltonPropertyWarning}
            </div>
          ) : null}

          <div className="nearby-property-links">
            {hilton.selectedPropertyWebsiteUri ? (
              <a
                id="link-selected-hotel-website"
                className="external-rate-link nearby-link-btn"
                href={hilton.selectedPropertyWebsiteUri}
                target="_blank"
                rel="noopener noreferrer"
              >
                Hotel Website →
              </a>
            ) : null}
            {hilton.selectedPropertyGoogleMapsUri ? (
              <a
                id="link-selected-hotel-maps"
                className="external-rate-link nearby-link-btn"
                href={hilton.selectedPropertyGoogleMapsUri}
                target="_blank"
                rel="noopener noreferrer"
              >
                Google Maps →
              </a>
            ) : null}
            <a
              id="link-hilton-rates"
              className="external-rate-link nearby-link-btn"
              href={hiltonRatesUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Check Points &amp; Member Rate on Hilton.com →
            </a>
          </div>
        </div>

        {nearbyHiltonsData?.message && nearbyProperties.length === 0 ? (
          <p className="field-hint" style={{ margin: 0 }}>
            {nearbyHiltonsData.message}
          </p>
        ) : null}

        {hotelsLoading ? (
          <div className="editorial-note">
            Querying live Google Hotels rates near {destinationDisplay}...
          </div>
        ) : hotelsData?.status === 'ok' && hotelsData.properties.length > 0 ? (
          <>
            {hotelsDatesMismatch ? (
              <div
                id="hilton-stale-hotels-banner"
                className="editorial-note champagne tabular-nums"
                style={{ marginBottom: '0.65rem' }}
              >
                <strong>
                  STALE · PRIOR DATES ({hotelsData.checkInDate} to {hotelsData.checkOutDate})
                </strong>{' '}
                — Your trip dates are now {trip.startDate} to {trip.endDate}. Click Check Live Rate
                (1 search) above to refresh Hilton rates for the current dates.
              </div>
            ) : (
              <div className="field-hint tabular-nums" style={{ marginBottom: '0.45rem' }}>
                {hotelsData.cached ? 'CACHED' : 'LIVE'} · GOOGLE HOTELS
                {hotelsFetchedLabel ? ` · ${hotelsFetchedLabel}` : ''}
              </div>
            )}
            {quotaNotice ? (
              <div className="editorial-note champagne" style={{ marginBottom: '0.65rem' }}>
                Weekly live search limit reached ({quotaNotice.used}/{quotaNotice.weekCeiling}) —
                showing cached Hilton properties; next allotment unlocks {quotaNotice.nextUnlockDate}.
              </div>
            ) : null}
            <div className="hotel-picker-grid tabular-nums">
              {hotelsData.properties.map((prop) => {
                const isSelected = hilton.selectedPropertyName === prop.name;
                return (
                  <button
                    key={prop.id}
                    type="button"
                    className={`hotel-property-card ${isSelected ? 'active' : ''}`}
                    onClick={() => onApplyHotelProperty(prop)}
                  >
                    <div className="hotel-card-top">
                      <span className="provenance-tag">
                        {prop.basePointsPerDollar}X BASE · {prop.brandName}
                      </span>
                      <strong className="text-navy">{formatUsd(prop.nightlyRateUsd)}/nt</strong>
                    </div>
                    <div className="hotel-card-name">{prop.name}</div>
                    <div className="hotel-card-meta">
                      {prop.overallRating ? `${prop.overallRating.toFixed(1)} rating` : 'Hilton portfolio'}
                      {prop.reviews ? ` (${prop.reviews.toLocaleString()} reviews)` : ''}
                      {prop.totalStayUsd ? ` · ${formatUsd(prop.totalStayUsd)} stay est.` : ''}
                    </div>
                  </button>
                );
              })}
            </div>
          </>
        ) : hotelsData?.status === 'quota_reached' || quotaNotice ? (
          <div className="editorial-note champagne">
            <strong>
              Weekly live search quota reached ({hotelsData?.used ?? quotaNotice?.used ?? 0}/
              {hotelsData?.weekCeiling ?? quotaNotice?.weekCeiling ?? 55})
            </strong>
            <p className="field-hint" style={{ margin: '0.2rem 0 0' }}>
              Next weekly allotment unlocks{' '}
              {hotelsData?.nextUnlockDate ?? quotaNotice?.nextUnlockDate ?? 'next week'}. Select
              any property or tier average above (0 credits) or enter your exact rate from
              Hilton.com.
            </p>
          </div>
        ) : (
          <p className="field-hint" style={{ margin: 0 }}>
            Selecting any nearby property or tier above uses 0 SerpApi credits. Click Check Live
            Rate (1 search) only when you want live date-specific Google Hotels pricing.
          </p>
        )}
      </section>

      {/* Status Progress & Surpass Card Spend Milestones */}
      <div className="grid-2">
        <section className="sub-section">
          <div className="sub-section-head">
            <h3 className="sub-section-title">
              {tiersAndMilestones.tripCheckoutYear} Hilton Honors Qualification
            </h3>
            <span className="sub-section-caption">
              After Trip: <strong>{tiersAndMilestones.highestEarnedTierAfter.name}</strong>
            </span>
          </div>

          {tiersAndMilestones.hiltonCalendarYearReset && tiersAndMilestones.hiltonResetLabel ? (
            <div
              id="hilton-calendar-reset-banner"
              className="editorial-note champagne tabular-nums"
              style={{ padding: '0.6rem 0.85rem' }}
            >
              <strong>{tiersAndMilestones.hiltonResetLabel}</strong>
              <p className="field-hint" style={{ margin: '0.2rem 0 0' }}>
                Trip checks out in {tiersAndMilestones.tripCheckoutYear} while your baseline is{' '}
                {tiersAndMilestones.ytdSpendYear} ({tiersAndMilestones.recordedYtdNights}n /{' '}
                {tiersAndMilestones.recordedYtdStays}s /{' '}
                {formatUsd(tiersAndMilestones.recordedYtdEligibleSpend)} Hilton eligible spend).
                Hilton resets nights, stays, and Hilton eligible spend to 0 on Jan 1,{' '}
                {tiersAndMilestones.tripCheckoutYear} with 0 rollover nights.
              </p>
            </div>
          ) : null}

          <div className="field-hint tabular-nums">
            After trip stay activity: {tiersAndMilestones.afterNights} nights ·{' '}
            {tiersAndMilestones.afterStays} stays ·{' '}
            {formatUsd(tiersAndMilestones.afterEligibleSpend)} Hilton eligible spend
          </div>

          <div>
            {tiersAndMilestones.tierChecks.map((check) => (
              <div key={check.tier.id} className="hairline-progress-item">
                <div className="hairline-progress-head tabular-nums">
                  <span>
                    <strong>{check.tier.name}</strong>{' '}
                    <span style={{ color: 'var(--ink-secondary)', fontSize: '0.8125rem' }}>
                      ({check.tier.nightsRequired}n{' '}
                      {check.tier.requiresBothActivityAndSpend ? 'or' : '/'}{' '}
                      {check.tier.staysRequired}s{' '}
                      {check.tier.requiresBothActivityAndSpend ? 'AND' : 'or'}{' '}
                      {formatUsd(check.tier.eligibleSpendRequired)} Hilton eligible spend)
                    </span>
                  </span>
                  {check.surpassBadge ? (
                    <span className="tier-status-badge">{check.surpassBadge}</span>
                  ) : (
                    <span
                      className={check.qualifiedAfterTrip ? 'text-savings' : ''}
                      style={{
                        fontWeight: check.qualifiedAfterTrip ? 600 : 400,
                        color: check.qualifiedAfterTrip ? undefined : 'var(--ink-secondary)',
                        textAlign: 'right',
                      }}
                    >
                      {check.remainingText}
                    </span>
                  )}
                </div>
                <div className="hairline-progress-track">
                  <div
                    className={`hairline-progress-fill ${
                      check.qualifiedAfterTrip ? 'savings' : ''
                    }`}
                    style={{ width: `${check.overallProgressPct.toFixed(1)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>

          <p className="field-hint" style={{ margin: 0 }}>
            Effective Jan 1, 2026: Hilton Eligible Spend counts pre-tax room + qualifying folio
            only (excludes taxes and resort fees). Redeemable points do not qualify for status; 0
            nights roll into 2027. Diamond Reserve requires both nights/stays AND $18,000 Hilton
            eligible spend with no credit card shortcut.
          </p>
        </section>

        <section className="sub-section">
          <div className="sub-section-head">
            <h3 className="sub-section-title">Amex Surpass Card Spend Milestones</h3>
            <span className="sub-section-caption tabular-nums">
              {spendBasisColumn.label} Card Spend: +
              {formatUsd(tiersAndMilestones.tripSurpassSpendUsd)}
            </span>
          </div>

          {tiersAndMilestones.surpassCalendarYearReset && tiersAndMilestones.surpassResetLabel ? (
            <div
              id="surpass-calendar-reset-banner"
              className="editorial-note champagne tabular-nums"
              style={{ padding: '0.6rem 0.85rem' }}
            >
              <strong>{tiersAndMilestones.surpassResetLabel}</strong>
              <p className="field-hint" style={{ margin: '0.2rem 0 0' }}>
                Trip departs in {tiersAndMilestones.tripDepartureYear} while YTD card spend
                reflects {tiersAndMilestones.ytdSpendYear} (
                {formatUsd(tiersAndMilestones.recordedYtdSurpassSpendUsd)}). Calendar-year card
                spend resets Jan 1, {tiersAndMilestones.tripDepartureYear}, starting from $0 YTD.
              </p>
            </div>
          ) : null}

          <div>
            <div className="hairline-progress-item">
              <div className="hairline-progress-head tabular-nums">
                <strong>$15,000 Free Night Reward</strong>
                <span className={tiersAndMilestones.fnrMilestone.unlockedAfter ? 'text-savings' : ''}>
                  {tiersAndMilestones.fnrMilestone.unlockedAfter
                    ? 'Unlocked'
                    : `${formatUsd(tiersAndMilestones.fnrMilestone.remainingAfterUsd)} remaining`}
                </span>
              </div>
              <div className="hairline-progress-track">
                <div
                  className="hairline-progress-fill champagne"
                  style={{ width: `${tiersAndMilestones.fnrMilestone.afterPct.toFixed(1)}%` }}
                />
                <div
                  className="hairline-progress-fill before champagne"
                  style={{ width: `${tiersAndMilestones.fnrMilestone.beforePct.toFixed(1)}%` }}
                />
              </div>
              <span className="field-hint tabular-nums">
                {tiersAndMilestones.surpassCalendarYearReset &&
                tiersAndMilestones.surpassResetLabel ? (
                  <>
                    {tiersAndMilestones.surpassResetLabel} →{' '}
                    {formatUsd(tiersAndMilestones.afterSurpassSpend)} Amex Surpass card spend after
                    trip ({spendBasisColumn.label})
                  </>
                ) : (
                  <>
                    {formatUsd(tiersAndMilestones.beforeSurpassSpend)} YTD (
                    {tiersAndMilestones.ytdSpendYear}) →{' '}
                    {formatUsd(tiersAndMilestones.afterSurpassSpend)} Amex Surpass card spend after
                    trip ({spendBasisColumn.label})
                  </>
                )}
              </span>
            </div>

            <div className="hairline-progress-item">
              <div className="hairline-progress-head tabular-nums">
                <strong>$40,000 Diamond Status Upgrade</strong>
                <span
                  className={
                    tiersAndMilestones.diamondSpendMilestone.unlockedAfter ? 'text-savings' : ''
                  }
                >
                  {tiersAndMilestones.diamondSpendMilestone.unlockedAfter
                    ? 'Unlocked through next year'
                    : `${formatUsd(tiersAndMilestones.diamondSpendMilestone.remainingAfterUsd)} remaining`}
                </span>
              </div>
              <div className="hairline-progress-track">
                <div
                  className="hairline-progress-fill"
                  style={{
                    width: `${tiersAndMilestones.diamondSpendMilestone.afterPct.toFixed(1)}%`,
                  }}
                />
                <div
                  className="hairline-progress-fill before"
                  style={{
                    width: `${tiersAndMilestones.diamondSpendMilestone.beforePct.toFixed(1)}%`,
                  }}
                />
              </div>
              <span className="field-hint">
                Counts total charged to Surpass (incl. taxes &amp; fees). Upgrades to Diamond
                through the end of the next calendar year.
              </span>
            </div>
          </div>

          <div className="paper-panel tabular-nums" style={{ padding: '0.85rem 1rem' }}>
            <div
              style={{
                fontSize: '0.78rem',
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.06em',
                color: 'var(--ink-secondary)',
                marginBottom: '0.45rem',
              }}
            >
              Redeemable Points Earned ({spendBasisColumn.label} +{' '}
              {hilton.bookingMode === 'points' ? 'Points' : 'Cash'})
            </div>
            <div className="foot-line">
              <span>Hotel Base + Elite (pre-tax eligible stay)</span>
              <span className="val">{formatPoints(hotelBaseAndElitePoints)}</span>
            </div>
            {hotel.activeStay.brandBonusPointsEarned > 0 ? (
              <div className="foot-line">
                <span>LivSmart 10-Night Stay Bonus</span>
                <span className="val">{formatPoints(hotel.activeStay.brandBonusPointsEarned)}</span>
              </div>
            ) : null}
            <div className="foot-line">
              <span>Hotel Surpass 12x (total hotel card charge)</span>
              <span className="val">{formatPoints(hotel.activeStay.surpassCardPointsEarned)}</span>
            </div>
            <div className="foot-line">
              <span>
                Transport &amp; Ground Surpass Points
                {spendBasisColumn.mode !== 'drive' && airfarePaymentCard === 'aa_card'
                  ? ' (0 pts on AA Card airfare)'
                  : ''}
              </span>
              <span className="val">{formatPoints(spendBasisColumn.transportPointsEarned)}</span>
            </div>
            <div className="foot-line total">
              <span>Total Redeemable Points Earned</span>
              <span className="val text-champagne">
                {formatPoints(spendBasisColumn.totalPointsEarned)} (
                {formatUsd(spendBasisColumn.totalPointsEarnedValueUsd, 2)})
              </span>
            </div>
            <p className="field-hint" style={{ margin: '0.5rem 0 0' }}>
              Base + Elite apply to pre-tax Hilton eligible stay charges; Surpass 12x applies to
              the total hotel card charge (incl. taxes &amp; resort fees). Total points are
              redeemable currency only and do not qualify for status.
            </p>
          </div>
        </section>
      </div>

      {/* Collapsible Advanced Tuning Disclosures (Grouped Cleanly Below Core Answer) */}
      <section className="sub-section" style={{ gap: '0' }}>
        <div className="disclosure-bar">
          <button
            id="btn-toggle-tab3-stay-tuning"
            type="button"
            className="disclosure-btn"
            aria-expanded={showStayTuning}
            onClick={() => setShowStayTuning((prev) => !prev)}
          >
            {showStayTuning
              ? '- Hide Stay Details, Folio & Point Value'
              : '+ Stay Details, Folio & Point Value'}
          </button>
          <span className="disclosure-summary tabular-nums">
            Tax: {hilton.taxRatePct.toFixed(1)}% | Resort Fee:{' '}
            {hilton.includeResortFee ? `${formatUsd(hilton.dailyResortFee)}/nt` : 'None'} | MyWay
            F&amp;B: {hilton.fnbEnabled ? `${formatUsd(hilton.dailyFnbValuePerPerson)}/guest` : 'Off'}{' '}
            | Point Value: {formatCpp(assumptions.pointValuationUsd)} ({valuationLabel})
          </span>
        </div>

        {showStayTuning ? (
          <div className="paper-panel editorial-stack" style={{ gap: '1.35rem' }}>
            <div className="grid-2">
              <div className="field">
                <label className="field-label" htmlFor="input-hotel-tax">
                  Lodging Tax Rate
                </label>
                <NumericInput
                  id="input-hotel-tax"
                  value={hilton.taxRatePct}
                  decimals={1}
                  suffix="%"
                  onChange={(val) => onUpdateHilton({ taxRatePct: val })}
                />
              </div>

              <div className="field">
                <label className="field-label" htmlFor="input-award-incidentals">
                  Award Stay Room Charges (Dining / Folio, excl. taxes)
                </label>
                <NumericInput
                  id="input-award-incidentals"
                  value={hilton.awardIncidentalsUsd}
                  prefix="$"
                  onChange={(val) => onUpdateHilton({ awardIncidentalsUsd: val })}
                />
                <span className="field-hint">
                  Earns Hilton Base + Elite points &amp; Hilton eligible spend (except SLH), plus
                  12x on Surpass.
                </span>
              </div>

              <div className="field">
                <div className="toggle-row" style={{ paddingTop: 0 }}>
                  <div className="toggle-label-group">
                    <span className="toggle-title">Property Resort Fee</span>
                    <span className="toggle-desc">
                      Excluded from Hilton eligible spend &amp; Base/Elite points; $0 on points stays
                    </span>
                  </div>
                  <button
                    id="toggle-resort-fee"
                    type="button"
                    role="switch"
                    aria-checked={hilton.includeResortFee}
                    className={`switch-btn ${hilton.includeResortFee ? 'on' : ''}`}
                    onClick={() => onUpdateHilton({ includeResortFee: !hilton.includeResortFee })}
                  >
                    <span className="switch-thumb" />
                  </button>
                </div>
                <NumericInput
                  id="input-resort-fee"
                  ariaLabel="Daily resort fee"
                  value={hilton.dailyResortFee}
                  prefix="$"
                  suffix="/nt"
                  disabled={!hilton.includeResortFee}
                  onChange={(val) => onUpdateHilton({ dailyResortFee: val })}
                />
              </div>

              <div className="field">
                <div className="toggle-row" style={{ paddingTop: 0 }}>
                  <div className="toggle-label-group">
                    <span className="toggle-title">MyWay Daily F&amp;B / Breakfast</span>
                    <span className="toggle-desc">
                      Gold+, {hotel.activeStay.fnbEligibleGuests} eligible{' '}
                      {hotel.activeStay.fnbEligibleGuests === 1 ? 'guest' : 'guests'} (
                      {formatUsd(hotel.activeStay.fnbCreditValueUsd)})
                    </span>
                  </div>
                  <button
                    id="toggle-fnb-credit"
                    type="button"
                    role="switch"
                    aria-checked={hilton.fnbEnabled}
                    className={`switch-btn ${hilton.fnbEnabled ? 'on' : ''}`}
                    onClick={() => onUpdateHilton({ fnbEnabled: !hilton.fnbEnabled })}
                  >
                    <span className="switch-thumb" />
                  </button>
                </div>
                <NumericInput
                  id="input-fnb-daily"
                  ariaLabel="Daily F&B value per guest"
                  value={hilton.dailyFnbValuePerPerson}
                  prefix="$"
                  suffix="/guest/nt"
                  disabled={!hilton.fnbEnabled}
                  onChange={(val) => onUpdateHilton({ dailyFnbValuePerPerson: val })}
                />
              </div>

              <div className="field" style={{ gridColumn: '1 / -1' }}>
                <label className="field-label" htmlFor="input-tab3-cpp-valuation">
                  <span>Hilton Point Valuation &amp; Verdict Mode</span>
                  <span className="field-hint tabular-nums">
                    {formatCpp(assumptions.pointValuationUsd)} ·{' '}
                    {isCustomValuation ? 'Custom override' : valuationLabel} · synced with Trip
                    Setup
                  </span>
                </label>
                <div className="valuation-preset-row">
                  <div
                    className="segmented"
                    role="group"
                    aria-label="Hilton point valuation threshold preset"
                  >
                    {HILTON_POINT_VALUATION_PRESET_ORDER.map((presetId) => {
                      const preset = HILTON_POINT_VALUATION_PRESETS[presetId];
                      const isActive = matchedPresetByUsd === presetId;
                      return (
                        <button
                          key={presetId}
                          id={`btn-tab3-preset-${presetId}`}
                          type="button"
                          className={`seg-btn ${isActive ? 'active' : ''}`}
                          onClick={() =>
                            onUpdateAssumptions({
                              pointsValuationPreset: presetId,
                              pointValuationUsd: preset.pointValuationUsd,
                            })
                          }
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                  <div style={{ flex: '1 1 140px', maxWidth: '200px' }}>
                    <NumericInput
                      id="input-tab3-cpp-valuation"
                      value={assumptions.pointValuationUsd}
                      min={0}
                      max={0.05}
                      decimals={4}
                      prefix="$"
                      suffix="/pt"
                      onChange={(val) => onUpdateAssumptions({ pointValuationUsd: val })}
                    />
                  </div>
                </div>
                <span className="field-hint tabular-nums">
                  {activePreset === null
                    ? `Custom threshold bands: Pay Cash <${lowCentsLabel}¢ · Fair ${lowCentsLabel}¢–${fairHighCentsLabel}¢ · Use Points ${highCentsLabel}¢+`
                    : activePreset.description}
                </span>
              </div>
            </div>
          </div>
        ) : null}

        <div className="disclosure-bar" style={{ borderTop: showStayTuning ? undefined : 'none' }}>
          <button
            id="btn-toggle-tab3-advanced"
            type="button"
            className="disclosure-btn"
            aria-expanded={showCardAndYtd}
            onClick={() => setShowCardAndYtd((prev) => !prev)}
          >
            {showCardAndYtd
              ? '- Hide Card Spend Assumptions & YTD Overrides'
              : '+ Card Spend Assumptions & YTD Overrides'}
          </button>
          <span className="disclosure-summary tabular-nums">
            Airfare Card: {airfarePaymentCard === 'aa_card' ? 'AA Card (0x Surpass)' : 'Surpass (3x)'}{' '}
            | {tiersAndMilestones.ytdSpendYear} YTD: {ytd.ytdNights}n /{' '}
            {formatUsd(ytd.ytdEligibleHiltonSpend)} Hilton / {formatUsd(ytd.ytdSurpassSpend)} Surpass
          </span>
        </div>

        {showCardAndYtd ? (
          <div className="paper-panel editorial-stack" style={{ gap: '1.4rem' }}>
            <div className="grid-2">
              <div>
                <div className="toggle-row" style={{ paddingTop: 0 }}>
                  <div className="toggle-label-group">
                    <span className="toggle-title">Hold Amex Surpass Card</span>
                    <span className="toggle-desc">
                      Synced with Setup wallet — Gold, National Executive, $50/qtr credit
                    </span>
                  </div>
                  <button
                    id="toggle-has-surpass"
                    type="button"
                    role="switch"
                    aria-checked={hasSurpassActive}
                    className={`switch-btn ${hasSurpassActive ? 'on' : ''}`}
                    onClick={() => onUpdateHilton({ hasSurpassCard: !hasSurpassActive })}
                  >
                    <span className="switch-thumb" />
                  </button>
                </div>

                {hasSurpassActive ? (
                  <div className="toggle-row">
                    <div className="toggle-label-group">
                      <span className="toggle-title">Pay Trip &amp; Hotel on Surpass</span>
                      <span className="toggle-desc">12x Hilton, 6x U.S. gas/dining, 3x other</span>
                    </div>
                    <button
                      id="toggle-pay-surpass"
                      type="button"
                      role="switch"
                      aria-checked={hilton.payWithSurpassCard}
                      className={`switch-btn ${hilton.payWithSurpassCard ? 'on' : ''}`}
                      onClick={() =>
                        onUpdateHilton({ payWithSurpassCard: !hilton.payWithSurpassCard })
                      }
                    >
                      <span className="switch-thumb" />
                    </button>
                  </div>
                ) : null}
              </div>

              <div className="field">
                <div className="toggle-row" style={{ paddingTop: 0 }}>
                  <div className="toggle-label-group">
                    <span className="toggle-title">
                      Amortize ${AMEX_SURPASS_2026.annualFeeUsd} Annual Fee
                    </span>
                    <span className="toggle-desc">Splits annual fee across annual trips</span>
                  </div>
                  <button
                    id="toggle-amortize-fee"
                    type="button"
                    role="switch"
                    aria-checked={hilton.amortizeAnnualFee}
                    disabled={!hasSurpassActive}
                    className={`switch-btn ${hilton.amortizeAnnualFee ? 'on' : ''}`}
                    onClick={() =>
                      onUpdateHilton({ amortizeAnnualFee: !hilton.amortizeAnnualFee })
                    }
                  >
                    <span className="switch-thumb" />
                  </button>
                </div>
                <NumericInput
                  id="input-trips-per-year"
                  ariaLabel="Trips per year for fee amortization"
                  value={hilton.tripsPerYearForFee}
                  min={1}
                  decimals={0}
                  suffix="trips/yr"
                  disabled={!hasSurpassActive || !hilton.amortizeAnnualFee}
                  onChange={(val) =>
                    onUpdateHilton({ tripsPerYearForFee: Math.max(1, Math.round(val)) })
                  }
                />
              </div>
            </div>

            {/* Airfare Payment Card */}
            <div
              className="tabular-nums"
              style={{
                borderTop: '1px solid var(--rule-hairline)',
                paddingTop: '1rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.45rem',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '0.5rem',
                }}
              >
                <span style={{ fontSize: '0.875rem', fontWeight: 600, color: 'var(--ink-primary)' }}>
                  Airfare Payment Card
                </span>
                <div className="segmented" role="group" aria-label="Airfare payment card">
                  <button
                    id="btn-airfare-card-aa"
                    type="button"
                    disabled={!hasSurpassActive || !hilton.payWithSurpassCard}
                    className={`seg-btn ${airfarePaymentCard === 'aa_card' ? 'active' : ''}`}
                    onClick={() => onUpdateHilton({ airfarePaymentCard: 'aa_card' })}
                  >
                    AA Card
                  </button>
                  <button
                    id="btn-airfare-card-surpass"
                    type="button"
                    disabled={!hasSurpassActive || !hilton.payWithSurpassCard}
                    className={`seg-btn ${airfarePaymentCard === 'surpass' ? 'active' : ''}`}
                    onClick={() => onUpdateHilton({ airfarePaymentCard: 'surpass' })}
                  >
                    Surpass
                  </button>
                </div>
              </div>
              <p className="field-hint" style={{ margin: 0 }}>
                Full hotel bill (room + taxes + resort fees, before any $50/qtr statement credit)
                counts toward Amex Surpass card spend and 12x points.{' '}
                {spendBasisColumn.mode === 'drive'
                  ? 'Drive mode has no airfare; this setting applies when a flight mode is active.'
                  : airfarePaymentCard === 'aa_card'
                    ? `Airfare and airline bag/seat fees${activeAirfareChargesUsd > 0 ? ` (${formatUsd(activeAirfareChargesUsd)})` : ''} are billed to the AA card: 0 Surpass points earned and excluded from Surpass spend milestones.`
                    : `Airfare and airline bag/seat fees${activeAirfareChargesUsd > 0 ? ` (${formatUsd(activeAirfareChargesUsd)})` : ''} are billed to Surpass: 3x Surpass points earned and counted toward Surpass spend milestones.`}
              </p>
            </div>

            {/* YTD Overrides */}
            <div style={{ borderTop: '1px solid var(--rule-hairline)', paddingTop: '1rem' }}>
              <div className="field-label" style={{ marginBottom: '0.6rem' }}>
                <span>{tiersAndMilestones.ytdSpendYear} Year-to-Date Baseline (Before This Trip)</span>
                <span className="field-hint">
                  Resets to 0 automatically on {tiersAndMilestones.ytdSpendYear + 1} trips
                </span>
              </div>
              <div className="grid-2" style={{ gap: '0.85rem' }}>
                <div className="field">
                  <label className="field-label" htmlFor="input-ytd-nights">
                    YTD Nights
                  </label>
                  <NumericInput
                    id="input-ytd-nights"
                    value={ytd.ytdNights}
                    decimals={0}
                    onChange={(val) => onUpdateYtd({ ytdNights: Math.round(val) })}
                  />
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="input-ytd-stays">
                    YTD Stays
                  </label>
                  <NumericInput
                    id="input-ytd-stays"
                    value={ytd.ytdStays}
                    decimals={0}
                    onChange={(val) => onUpdateYtd({ ytdStays: Math.round(val) })}
                  />
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="input-ytd-hilton-spend">
                    YTD Hilton Eligible Spend
                  </label>
                  <NumericInput
                    id="input-ytd-hilton-spend"
                    value={ytd.ytdEligibleHiltonSpend}
                    prefix="$"
                    onChange={(val) => onUpdateYtd({ ytdEligibleHiltonSpend: val })}
                  />
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="input-ytd-surpass-spend">
                    <span>YTD Amex Surpass Card Spend</span>
                    <select
                      id="select-ytd-spend-year"
                      aria-label="YTD spend year"
                      className="select-control"
                      style={{ width: 'auto', padding: '0.15rem 0.45rem', fontSize: '0.78rem' }}
                      value={tiersAndMilestones.ytdSpendYear}
                      onChange={(e) => onUpdateYtd({ ytdSpendYear: Number(e.target.value) })}
                    >
                      <option value={2026}>2026 YTD</option>
                      <option value={2027}>2027 YTD</option>
                    </select>
                  </label>
                  <NumericInput
                    id="input-ytd-surpass-spend"
                    value={ytd.ytdSurpassSpend}
                    prefix="$"
                    onChange={(val) => onUpdateYtd({ ytdSurpassSpend: val })}
                  />
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </section>

      <StepNavFooter
        currentTab="hilton"
        lodgingMode={trip.lodgingMode}
        onGoToTab={onGoToTab}
      />
    </div>
  );
}
