import { useMemo, useState } from 'react';
import {
  AMEX_SURPASS_2026,
  HILTON_2026_BRANDS,
  HILTON_2026_TIER_ORDER,
  HILTON_2026_TIERS,
} from '../constants/hilton2026';
import { buildHiltonSearchUrl } from '../services/deepLinks';
import type {
  HiltonStayInputs,
  HiltonTierId,
  HotelsApiResponse,
  LiveHotelProperty,
  OptimizerResults,
  OptimizerState,
  SerpQuotaExceededPayload,
  YtdStatusInputs,
} from '../types/optimizer';
import { formatCpp, formatPoints, formatUsd } from '../utils/formatters';
import { NumericInput } from './NumericInput';

interface Tab3HiltonEngineProps {
  state: OptimizerState;
  results: OptimizerResults;
  hotelsData: HotelsApiResponse | null;
  hotelsLoading: boolean;
  quotaNotice?: SerpQuotaExceededPayload | null;
  onCheckHotelRates: () => Promise<void>;
  onUpdateHilton: (patch: Partial<HiltonStayInputs>) => void;
  onApplyHotelProperty: (property: LiveHotelProperty) => void;
  onUpdateYtd: (patch: Partial<YtdStatusInputs>) => void;
}

const STANDARD_10X_BRANDS = HILTON_2026_BRANDS.filter((b) => b.basePointsPerDollar === 10);
const REDUCED_5X_BRANDS = HILTON_2026_BRANDS.filter((b) => b.basePointsPerDollar === 5);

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

export function Tab3HiltonEngine({
  state,
  results,
  hotelsData,
  hotelsLoading,
  quotaNotice,
  onCheckHotelRates,
  onUpdateHilton,
  onApplyHotelProperty,
  onUpdateYtd,
}: Tab3HiltonEngineProps) {
  const [showAdvanced, setShowAdvanced] = useState(false);

  const { trip, assumptions, hilton, ytd, wallet, chosenMode } = state;
  const { hotel, tiersAndMilestones } = results;
  const { cashStay, pointsStay, multipliers, effectiveTier } = hotel;

  const hasSurpassActive = hilton.hasSurpassCard && wallet.amexHiltonSurpass;
  const spendBasisColumn = results.columns[chosenMode ?? 'drive'];
  const airfarePaymentCard = hilton.airfarePaymentCard ?? 'aa_card';
  const activeAirfareChargesUsd =
    spendBasisColumn.mode === 'drive'
      ? 0
      : spendBasisColumn.baseTransportUsd + spendBasisColumn.ancillaryFeesUsd;
  const excludedFnbFromCardUsd = Math.min(
    hotel.activeStay.grossHotelCashUsd,
    hotel.activeStay.fnbCreditValueUsd,
  );
  const hotelsDatesMismatch = Boolean(
    hotelsData?.status === 'ok' &&
      (hotelsData.checkInDate !== trip.startDate || hotelsData.checkOutDate !== trip.endDate),
  );
  const hotelsFetchedLabel = formatShortTimestamp(hotelsData?.fetchedAt);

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

  return (
    <div className="container-medium editorial-stack">
      <div className="section-head">
        <div>
          <span className="section-eyebrow">Step 3 of 4</span>
          <h2 className="section-title">2026 Hilton Honors &amp; Amex Surpass Rules</h2>
          <p className="section-deck">
            Models 2026 portfolio earn multipliers (10x vs. 5x), Diamond Reserve dual-gate
            qualification, 5th Night Free awards, waived resort fees, and quarterly Surpass credits.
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

      {/* On-Demand Google Hotels Property Selector (Manual/Catalog-First) */}
      <section className="sub-section">
        <div className="sub-section-head">
          <h3 className="sub-section-title">Local Hilton Properties ({trip.destination})</h3>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
            <button
              id="btn-check-hotel-rate"
              type="button"
              className="btn btn-sm"
              disabled={hotelsLoading || !trip.destination.trim()}
              onClick={() => void onCheckHotelRates()}
            >
              {hotelsLoading ? 'Checking Hotel Rates...' : 'Check Hotel Rate'}
            </button>
            <a
              id="link-hilton-rates"
              className="external-rate-link"
              href={hiltonRatesUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Check Points &amp; Member Rate on Hilton.com →
            </a>
          </div>
        </div>

        {hotelsLoading ? (
          <div className="editorial-note">
            Searching Hilton portfolio properties near {trip.destination}...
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
                — Your trip dates are now {trip.startDate} to {trip.endDate}. Click Check Hotel
                Rate above to refresh Hilton rates for the current dates.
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
              your Hilton brand below and enter your cash or points rate from Hilton.com.
            </p>
          </div>
        ) : (
          <div className="editorial-note">
            <span className="provenance-tag">
              {hilton.rateSource === 'live_serpapi'
                ? 'LIVE · GOOGLE HOTELS'
                : 'CATALOG / MANUAL-FIRST · SAVES LIVE SEARCHES'}
            </span>
            <p className="field-hint" style={{ margin: '0.2rem 0 0' }}>
              Live hotel lookups are on-demand so Refresh Live Data spends live searches only on
              flights. Select your Hilton brand and rate below, or click Check Hotel Rate above.
            </p>
          </div>
        )}
      </section>

      {/* Stay Configuration */}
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
              <span>
                Nightly Cash Rate (
                {hilton.rateSource === 'live_serpapi' ? 'Live' : 'Manual'})
              </span>
              <span className="field-hint">Before {hilton.taxRatePct.toFixed(1)}% tax</span>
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
          </div>

          <div className="field">
            <label className="field-label" htmlFor="input-points-per-night">
              Standard Award Rate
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
              onChange={(val) => onUpdateHilton({ pointsPerNight: val })}
            />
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
          </div>
        </div>

        <div
          className="paper-panel tabular-nums"
          style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '0.5rem',
              fontSize: '0.9rem',
            }}
          >
            <span>
              <strong>Cash Earn Stack:</strong> {multipliers.basePerDollar}x Brand Base +{' '}
              {multipliers.eliteBonusPerDollar}x {effectiveTier.shortName} +{' '}
              {multipliers.surpassPerDollar}x Surpass Direct
            </span>
            <strong id="live-total-multiplier" className="text-navy">
              {multipliers.totalPerDollar}x Total
            </strong>
          </div>

          {pointsStay.freeNightsApplied > 0 ? (
            <div id="fifth-night-free-banner" className="text-savings" style={{ fontSize: '0.875rem' }}>
              <strong>5th Night Free Active ({effectiveTier.shortName}+):</strong>{' '}
              {pointsStay.freeNightsApplied} free award{' '}
              {pointsStay.freeNightsApplied === 1 ? 'night' : 'nights'} applied on your{' '}
              {trip.nights}-night stay — saves{' '}
              <strong>{formatPoints(hotel.fifthNightFreePointSavings)}</strong>
              {hotel.resortFeeSavingsOnPointsUsd > 0
                ? ` plus ${formatUsd(hotel.resortFeeSavingsOnPointsUsd)} waived resort fees.`
                : '.'}
            </div>
          ) : (
            <div style={{ fontSize: '0.875rem', color: 'var(--ink-secondary)' }}>
              {effectiveTier.id === 'member'
                ? 'Silver or higher elite status is required for 5th Night Free on award stays.'
                : `5th Night Free activates automatically on all-points stays of 5+ nights (current stay: ${trip.nights} nights).`}
            </div>
          )}
        </div>
      </section>

      {/* Collapsible Advanced Hilton & YTD Assumptions */}
      <section className="sub-section" style={{ gap: 0 }}>
        <div className="disclosure-bar">
          <button
            id="btn-toggle-tab3-advanced"
            type="button"
            className="disclosure-btn"
            aria-expanded={showAdvanced}
            onClick={() => setShowAdvanced((prev) => !prev)}
          >
            {showAdvanced ? '- Hide Assumptions' : '+ Advanced Assumptions'}
          </button>
          <span className="disclosure-summary tabular-nums">
            Tax: {hilton.taxRatePct.toFixed(1)}% | Resort Fee:{' '}
            {hilton.includeResortFee ? `${formatUsd(hilton.dailyResortFee)}/nt` : 'None'} | MyWay
            F&amp;B: {hilton.fnbEnabled ? `${formatUsd(hilton.dailyFnbValuePerPerson)}/guest` : 'Off'}{' '}
            | YTD: {ytd.ytdNights}n / {formatUsd(ytd.ytdSurpassSpend)}
          </span>
        </div>

        {showAdvanced ? (
          <div className="paper-panel editorial-stack" style={{ gap: '1.5rem' }}>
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
                  Award Stay Incidentals / Non-Waived Taxes
                </label>
                <NumericInput
                  id="input-award-incidentals"
                  value={hilton.awardIncidentalsUsd}
                  prefix="$"
                  onChange={(val) => onUpdateHilton({ awardIncidentalsUsd: val })}
                />
              </div>

              <div className="field">
                <div className="toggle-row" style={{ paddingTop: 0 }}>
                  <div className="toggle-label-group">
                    <span className="toggle-title">Property Resort Fee</span>
                    <span className="toggle-desc">Automatically $0 on all-points stays</span>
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
            </div>

            <div className="grid-2">
              <div>
                <div className="toggle-row">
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

            <div style={{ borderTop: '1px solid var(--rule-hairline)', paddingTop: '1rem' }}>
              <div className="field-label" style={{ marginBottom: '0.6rem' }}>
                <span>{tiersAndMilestones.ytdSpendYear} Year-to-Date Baseline (Before This Trip)</span>
                <span className="field-hint">
                  Base Points do not qualify; {tiersAndMilestones.rolloverNightsTo2027} nights roll
                  into 2027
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
                    YTD Eligible Hilton Spend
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
                    <span>YTD Amex Surpass Spend</span>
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

      {/* Two-Column Cash Stay vs. Points Stay Comparison Table */}
      <section className="sub-section">
        <div className="sub-section-head">
          <div>
            <h3 className="sub-section-title">Cash Stay vs. Points Stay Net-Value Comparison</h3>
            <span className="sub-section-caption tabular-nums">
              Target: {formatCpp(assumptions.pointValuationUsd)} | Headline:{' '}
              {formatCpp(hotel.headlineCppUsd)} | True Net:{' '}
              <strong id="hilton-true-net-cpp" style={{ color: 'var(--ink-primary)' }}>
                {formatCpp(hotel.trueNetCppUsd)}
              </strong>
            </span>
          </div>

          <div className="tabular-nums" style={{ fontSize: '0.875rem', color: 'var(--ink-secondary)' }}>
            Economic Spread:{' '}
            <strong style={{ color: 'var(--ink-primary)' }}>
              {hotel.cashVsPointsNetDeltaUsd >= 0
                ? `Points lower by ${formatUsd(hotel.cashVsPointsNetDeltaUsd, 2)}`
                : `Cash lower by ${formatUsd(Math.abs(hotel.cashVsPointsNetDeltaUsd), 2)}`}
            </strong>
          </div>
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
                  <td>Award Incidentals / Non-Waived Taxes</td>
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
                <td>Post-Credit Hotel Cash Out-of-Pocket</td>
                <td className="num">{formatUsd(cashStay.hotelCashAfterCreditUsd, 2)}</td>
                <td className="num">{formatUsd(pointsStay.hotelCashAfterCreditUsd, 2)}</td>
              </tr>
              <tr>
                <td>Points Earned ({multipliers.totalPerDollar}x on Cash Stay)</td>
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
                <td>Points Redeemed Economic Value (@ {formatCpp(assumptions.pointValuationUsd)})</td>
                <td className="num">$0.00</td>
                <td className="num">+{formatUsd(pointsStay.pointsRedeemedValueUsd, 2)}</td>
              </tr>
              <tr>
                <td>MyWay Daily F&amp;B / Breakfast Value</td>
                <td className="num text-savings">-{formatUsd(cashStay.fnbCreditValueUsd, 2)}</td>
                <td className="num text-savings">-{formatUsd(pointsStay.fnbCreditValueUsd, 2)}</td>
              </tr>
              <tr className="total-row">
                <td>Economic Lodging Cost (Incl. Redeemed Pts)</td>
                <td className="num">{formatUsd(cashStay.netEffectiveHotelCostUsd, 2)}</td>
                <td className="num">{formatUsd(pointsStay.netEffectiveHotelCostUsd, 2)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* 2026 Tier Progress & Surpass Milestones */}
      <div className="grid-2">
        <section className="sub-section">
          <div className="sub-section-head">
            <h3 className="sub-section-title">2026 Hilton Honors Qualification</h3>
            <span className="sub-section-caption">
              After Trip: <strong>{tiersAndMilestones.highestEarnedTierAfter.name}</strong>
            </span>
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
                      {formatUsd(check.tier.eligibleSpendRequired)})
                    </span>
                  </span>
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
            Effective Jan 1, 2026: Base Points no longer qualify for status; rollover nights are
            disabled ({tiersAndMilestones.rolloverNightsTo2027} carry into 2027). Diamond Reserve
            requires both nights/stays AND $18,000 spend with no credit card shortcut.
          </p>
        </section>

        <section className="sub-section">
          <div className="sub-section-head">
            <h3 className="sub-section-title">Amex Surpass Spend Milestones</h3>
            <span className="sub-section-caption tabular-nums">
              {spendBasisColumn.label} Surpass Spend: +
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
                Trip departs in {tiersAndMilestones.tripDepartureYear} while YTD spend reflects{' '}
                {tiersAndMilestones.ytdSpendYear} (
                {formatUsd(tiersAndMilestones.recordedYtdSurpassSpendUsd)}). Calendar-year spend
                resets Jan 1, {tiersAndMilestones.tripDepartureYear}, so{' '}
                {tiersAndMilestones.tripDepartureYear} charges start from $0 YTD instead of adding
                to {tiersAndMilestones.ytdSpendYear} spend.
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
                    {formatUsd(tiersAndMilestones.afterSurpassSpend)} after trip (
                    {spendBasisColumn.label})
                  </>
                ) : (
                  <>
                    {formatUsd(tiersAndMilestones.beforeSurpassSpend)} YTD (
                    {tiersAndMilestones.ytdSpendYear}) →{' '}
                    {formatUsd(tiersAndMilestones.afterSurpassSpend)} after trip (
                    {spendBasisColumn.label})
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
                Upgrades to Diamond through the end of the next calendar year (100% stay bonus,
                executive lounge access, premium Wi-Fi at select properties).
              </span>
            </div>
          </div>

          <div
            className="paper-panel tabular-nums"
            style={{
              padding: '0.75rem 0.95rem',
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
              <span style={{ fontSize: '0.8125rem', fontWeight: 600, color: 'var(--ink-primary)' }}>
                Airfare Payment Card
              </span>
              <div className="segmented" role="group" aria-label="Airfare payment card">
                <button
                  id="btn-airfare-card-aa"
                  type="button"
                  disabled={!hasSurpassActive || !hilton.payWithSurpassCard}
                  className={`seg-btn ${airfarePaymentCard === 'aa_card' ? 'active' : ''}`}
                  style={{ padding: '0.25rem 0.65rem', fontSize: '0.78rem' }}
                  onClick={() => onUpdateHilton({ airfarePaymentCard: 'aa_card' })}
                >
                  AA Card
                </button>
                <button
                  id="btn-airfare-card-surpass"
                  type="button"
                  disabled={!hasSurpassActive || !hilton.payWithSurpassCard}
                  className={`seg-btn ${airfarePaymentCard === 'surpass' ? 'active' : ''}`}
                  style={{ padding: '0.25rem 0.65rem', fontSize: '0.78rem' }}
                  onClick={() => onUpdateHilton({ airfarePaymentCard: 'surpass' })}
                >
                  Surpass
                </button>
              </div>
            </div>
            <p className="field-hint" style={{ margin: 0 }}>
              {excludedFnbFromCardUsd > 0
                ? `Counts only charges posted to Surpass: excludes ${formatUsd(excludedFnbFromCardUsd)} in on-folio MyWay F&B credits, while keeping the full hotel charge before any $50/qtr Amex statement credit.`
                : 'Counts only charges posted to Surpass: on-folio MyWay F&B credits are excluded, while the full hotel charge before any $50/qtr Amex statement credit still counts.'}{' '}
              {spendBasisColumn.mode === 'drive'
                ? 'Drive mode has no airfare; this toggle applies when a flight mode is active.'
                : airfarePaymentCard === 'aa_card'
                  ? `Airfare and airline bag/seat fees${activeAirfareChargesUsd > 0 ? ` (${formatUsd(activeAirfareChargesUsd)})` : ''} are billed to the AA card and excluded from Surpass milestone spend.`
                  : `Airfare and airline bag/seat fees${activeAirfareChargesUsd > 0 ? ` (${formatUsd(activeAirfareChargesUsd)})` : ''} are billed to Surpass and counted toward milestones.`}
            </p>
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
              Points Earned ({spendBasisColumn.label} + {hilton.bookingMode === 'points' ? 'Points' : 'Cash'})
            </div>
            <div className="foot-line">
              <span>Hotel Base + Elite + Surpass 12x</span>
              <span className="val">{formatPoints(hotel.activeStay.totalHotelPointsEarned)}</span>
            </div>
            <div className="foot-line">
              <span>
                Transport / Gas / Airfare Points
                {spendBasisColumn.mode !== 'drive' && airfarePaymentCard === 'aa_card'
                  ? ' (cost-neutral 3x est.)'
                  : ''}
              </span>
              <span className="val">{formatPoints(spendBasisColumn.transportPointsEarned)}</span>
            </div>
            <div className="foot-line total">
              <span>Total Trip Points Earned</span>
              <span className="val text-champagne">
                {formatPoints(spendBasisColumn.totalPointsEarned)} (
                {formatUsd(spendBasisColumn.totalPointsEarnedValueUsd, 2)})
              </span>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
