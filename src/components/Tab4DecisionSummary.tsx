import { useEffect, useRef, useState } from 'react';
import { HILTON_POINTS_PERK_COPY } from '../constants/hilton2026';
import {
  buildCsvExport,
  buildTextSummary,
  getActiveFlightTierLabel,
  getActiveFlyColumn,
  isFlightColumnPriced,
} from '../state/useOptimizerState';
import type {
  FlightsApiResponse,
  HotelsApiResponse,
  OptimizerResults,
  OptimizerState,
  TabId,
  TopLevelTravelMode,
} from '../types/optimizer';
import { RETURN_FLIGHT_TIMES_FALLBACK } from '../utils/flightItinerary';
import {
  formatCostPerHourSaved,
  formatCpp,
  formatHours,
  formatPlaceDisplay,
  formatPoints,
  formatUsd,
} from '../utils/formatters';
import { matchHiltonProperty } from '../utils/hiltonPropertyMatcher';
import { buildAnalyticalTakeaways } from '../utils/summaryTakeaways';
import { buildTimeTradeoffRow, findLowestNetColumn } from '../utils/timeContext';
import { StepNavFooter } from './StepNavFooter';

interface Tab4DecisionSummaryProps {
  state: OptimizerState;
  results: OptimizerResults;
  flightsData: FlightsApiResponse | null;
  hotelsData: HotelsApiResponse | null;
  onChooseMode: (mode: TopLevelTravelMode) => void;
  onImportJson: (jsonText: string) => { ok: boolean; message: string };
  onGoToTab: (tab: TabId) => void;
}

const MONTH_DAY_FMT = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});

function formatTripDateRange(startDate?: string, endDate?: string): string | null {
  if (!startDate || !endDate) return null;
  const startMs = Date.parse(`${startDate}T00:00:00Z`);
  const endMs = Date.parse(`${endDate}T00:00:00Z`);
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
    return `${startDate}–${endDate}`;
  }
  const s = new Date(startMs);
  const e = new Date(endMs);
  const sy = s.getUTCFullYear();
  const ey = e.getUTCFullYear();
  const sm = s.getUTCMonth();
  const em = e.getUTCMonth();
  if (sy === ey && sm === em) {
    return `${MONTH_DAY_FMT.format(s)}–${e.getUTCDate()}, ${ey}`;
  }
  if (sy === ey) {
    return `${MONTH_DAY_FMT.format(s)} – ${MONTH_DAY_FMT.format(e)}, ${ey}`;
  }
  return `${MONTH_DAY_FMT.format(s)}, ${sy} – ${MONTH_DAY_FMT.format(e)}, ${ey}`;
}

function downloadBlob(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function Tab4DecisionSummary({
  state,
  results,
  flightsData,
  hotelsData,
  onChooseMode,
  onImportJson,
  onGoToTab,
}: Tab4DecisionSummaryProps) {
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);
  const [showMathDrawer, setShowMathDrawer] = useState(false);
  const [backupMenuOpen, setBackupMenuOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const backupMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!backupMenuOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (backupMenuRef.current && !backupMenuRef.current.contains(event.target as Node)) {
        setBackupMenuOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setBackupMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [backupMenuOpen]);

  const { hotel, breakEven, tiersAndMilestones } = results;
  const driveCol = results.columns.drive;
  const flyCol = getActiveFlyColumn(state, results);
  const tierLabel = getActiveFlightTierLabel(state.flightFareTier);
  const flyUnavailable = !isFlightColumnPriced(flyCol);
  const flyUnavailableMsg = flyCol.noMatchingFlightsLabel ?? 'Enter airfare or refresh';
  const { chosenMode, flightFareTier } = state;

  const originDisplay = formatPlaceDisplay(state.trip.origin) || 'Origin';
  const destinationDisplay = formatPlaceDisplay(state.trip.destination) || 'Destination';
  const isFamilyStay = state.trip.lodgingMode === 'family';
  const propertyDisplay = state.hilton.selectedPropertyName || hotel.brand.name;
  const takeaways = buildAnalyticalTakeaways(state, results);
  const nonHiltonWarning = (() => {
    if (isFamilyStay) return null;
    const rawName = state.hilton.selectedPropertyName?.trim();
    if (!rawName || state.hilton.selectedPropertySource === 'tier_preset') return null;
    const check = matchHiltonProperty({ name: rawName });
    if (check.isHilton) return null;
    return `Note: "${rawName}" does not appear to be a participating Hilton Honors property. Your entered rate is preserved, but Hilton points and status benefits apply only to participating Hilton hotels.`;
  })();

  const highestTierCheck = tiersAndMilestones.tierChecks.find(
    (c) => c.tier.id === tiersAndMilestones.highestEarnedTierAfter.id,
  );
  const airfareOnSurpass =
    state.hilton.hasSurpassCard &&
    state.wallet.amexHiltonSurpass &&
    state.hilton.payWithSurpassCard &&
    state.hilton.airfarePaymentCard === 'surpass';

  const slug = (state.trip.tripName || 'trip-optimizer')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

  const gasSourceShort =
    state.assumptions.gasPriceSource === 'eia_live'
      ? state.assumptions.gasPriceProvenanceLabel || 'Live weekly gas avg'
      : state.assumptions.gasPriceSource === 'manual'
        ? 'Custom gas price'
        : 'Est. gas price';

  const activeFlightSlot = flightFareTier === 'budget' ? state.flyBudget : state.flyStandard;
  const activeSlotHasLiveFare =
    activeFlightSlot.fareSource === 'live_serpapi' &&
    activeFlightSlot.roundTripFarePerPerson > 0;
  const flightsDataMatchesActivePair =
    flightsData?.status === 'ok' &&
    flightsData.departureId === state.trip.originAirportIata &&
    flightsData.arrivalId === state.trip.destAirportIata;

  const flightsSourceShort =
    activeSlotHasLiveFare && flightsDataMatchesActivePair
      ? `${flightsData?.cached ? 'Cached' : 'Live'} · Google Flights`
      : activeSlotHasLiveFare
        ? 'Live · Google Flights'
        : 'Manual fare';

  const hotelSourceShort =
    hotelsData?.status === 'ok' || state.hilton.rateSource === 'live_serpapi'
      ? 'Live · Google Hotels'
      : state.hilton.rateSource === 'brand_tier_estimate'
        ? 'Estimated · Brand avg'
        : 'Manual rate';

  const tripDateRangeDisplay = formatTripDateRange(state.trip.startDate, state.trip.endDate);

  const activeBreakEvenFare =
    flightFareTier === 'budget'
      ? breakEven.flyBudgetMaxRoundTripFarePerPerson
      : breakEven.flyStandardMaxRoundTripFarePerPerson;

  const handleCopySummary = async () => {
    const text = buildTextSummary(state, results);
    try {
      await navigator.clipboard.writeText(text);
      setStatusFeedback('Copied side-by-side trip brief to clipboard.');
    } catch {
      setStatusFeedback('Clipboard unavailable; use Backup / Data to export CSV or JSON.');
    }
  };

  const handleExportCsv = () => {
    const csv = buildCsvExport(state, results);
    downloadBlob(`${slug}-comparison.csv`, csv, 'text/csv;charset=utf-8');
    setBackupMenuOpen(false);
    setStatusFeedback(`Exported ${slug}-comparison.csv.`);
  };

  const handleExportJson = () => {
    const json = JSON.stringify(state, null, 2);
    downloadBlob(`${slug}-scenario.json`, json, 'application/json;charset=utf-8');
    setBackupMenuOpen(false);
    setStatusFeedback(`Exported ${slug}-scenario.json.`);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const res = onImportJson(text);
    setStatusFeedback(res.message);
    e.target.value = '';
  };

  const selectedModeDisplay =
    chosenMode === 'drive'
      ? 'Drive'
      : chosenMode === 'fly'
        ? `Fly (${tierLabel})`
        : null;

  return (
    <div className="container-narrow editorial-stack">
      {/* Neutral NYT Brief Header */}
      <section className="section-head" style={{ alignItems: 'flex-start' }}>
        <div style={{ flex: '1 1 420px' }}>
          <span className="section-eyebrow">Step 4 of 4 · Side-by-Side Decision Brief</span>
          <h2 id="summary-brief-headline" className="verdict-headline tabular-nums">
            {originDisplay} to {destinationDisplay}
          </h2>
          <p className="section-deck tabular-nums">
            {tripDateRangeDisplay ? `${tripDateRangeDisplay} · ` : ''}
            {state.trip.travelers}{' '}
            {state.trip.travelers === 1 ? 'adult traveler' : 'adult travelers'} ·{' '}
            {state.trip.nights} {state.trip.nights === 1 ? 'night' : 'nights'} ·{' '}
            {state.trip.roundTripMiles.toLocaleString()} mi RT ·{' '}
            {isFamilyStay
              ? 'Staying with Family ($0 lodging)'
              : `${propertyDisplay} (${state.hilton.bookingMode === 'points' ? 'Points Stay' : 'Cash Stay'})`}
            {selectedModeDisplay ? ` · Selected: ${selectedModeDisplay}` : ''}
          </p>
        </div>

        <div className="no-print summary-actions-bar">
          <button
            id="btn-print-summary"
            type="button"
            className="btn btn-sm"
            onClick={() => window.print()}
          >
            Print
          </button>
          <button
            id="btn-copy-summary"
            type="button"
            className="btn btn-sm"
            onClick={handleCopySummary}
          >
            Copy Summary
          </button>

          <div className="backup-dropdown" ref={backupMenuRef}>
            <button
              id="btn-backup-data"
              type="button"
              className="btn btn-sm backup-trigger"
              aria-expanded={backupMenuOpen}
              aria-haspopup="menu"
              onClick={() => setBackupMenuOpen((prev) => !prev)}
            >
              <span>Backup / Data</span>
              <span className={`backup-caret ${backupMenuOpen ? 'open' : ''}`} aria-hidden="true" />
            </button>

            {backupMenuOpen ? (
              <div className="backup-dropdown-menu" role="menu" aria-label="Backup and Data">
                <button
                  id="btn-export-csv"
                  type="button"
                  role="menuitem"
                  className="backup-menu-item"
                  onClick={handleExportCsv}
                >
                  Export CSV
                </button>
                <button
                  id="btn-export-json"
                  type="button"
                  role="menuitem"
                  className="backup-menu-item"
                  onClick={handleExportJson}
                >
                  Export JSON
                </button>
                <button
                  id="btn-import-json"
                  type="button"
                  role="menuitem"
                  className="backup-menu-item"
                  onClick={() => {
                    setBackupMenuOpen(false);
                    fileInputRef.current?.click();
                  }}
                >
                  Import JSON
                </button>
              </div>
            ) : null}
          </div>

          <input
            ref={fileInputRef}
            id="input-import-json"
            type="file"
            accept="application/json,.json"
            style={{ display: 'none' }}
            onChange={handleImportFile}
          />
        </div>
      </section>

      {statusFeedback ? <div className="editorial-note savings">{statusFeedback}</div> : null}

      {nonHiltonWarning ? (
        <div id="summary-non-hilton-warning" className="editorial-note champagne">
          {nonHiltonWarning}
        </div>
      ) : null}

      {/* Outbound Flight Itinerary Callout (when live schedule times exist) */}
      {flyCol.itineraryScheduleLine ? (
        <section
          id="summary-outbound-itinerary"
          className="editorial-note tabular-nums"
          aria-label="Selected Outbound Flight Schedule"
        >
          <div className="itinerary-schedule-line">{flyCol.itineraryScheduleLine}</div>
          <div className="itinerary-return-note">{RETURN_FLIGHT_TIMES_FALLBACK}</div>
        </section>
      ) : null}

      {/* Plain-English Analytical Takeaways + Collapsible "Show the math" Drawer */}
      <section className="paper-panel">
        <span className="section-eyebrow" style={{ marginBottom: '0.6rem' }}>
          Analytical Takeaways (Neutral Tradeoff View)
        </span>
        <ol className="takeaway-deck tabular-nums">
          <li>
            <strong>Total Trip Cost (Drive vs. Fly — RT):</strong> {takeaways.totalTripCostText}
          </li>
          {!isFamilyStay ? (
            <li id="summary-hotel-verdict-item">
              <strong>Hotel Verdict (Cash vs. Points):</strong>{' '}
              <span
                id="summary-points-verdict-badge"
                className={`verdict-badge verdict-badge--compact verdict-badge--${hotel.pointsVerdict}`}
              >
                {hotel.pointsVerdictLabel}
              </span>{' '}
              at <strong>{propertyDisplay}</strong>. {hotel.pointsVerdictReason}
              {hotel.breakEvenPointsTotal > 0
                ? ` Cash wins unless points are ≤ ${hotel.breakEvenPointsTotal.toLocaleString('en-US')} total (~${hotel.breakEvenPointsPerNight.toLocaleString('en-US')}/night).`
                : ''}
              {hotel.showFifthNightNudge ? ` ${HILTON_POINTS_PERK_COPY.summaryFourNightTip}` : ''}
            </li>
          ) : null}
          <li>
            <strong>Time Tradeoff (Is Flying Worth It?):</strong>{' '}
            <span id="summary-time-tradeoff-main">{takeaways.timeTradeoffMainLine}</span>
            {takeaways.timeTradeoffGutCheckLine ? (
              <div id="summary-time-gut-check" className="takeaway-gut-check">
                {takeaways.timeTradeoffGutCheckLine}
              </div>
            ) : null}
          </li>
        </ol>

        <div className={`math-drawer-wrap ${showMathDrawer ? '' : 'no-print'}`}>
          <button
            id="btn-toggle-summary-math"
            type="button"
            className="disclosure-btn math-drawer-toggle no-print"
            aria-expanded={showMathDrawer}
            onClick={() => setShowMathDrawer((prev) => !prev)}
          >
            {showMathDrawer ? '- Hide the math' : '+ Show the math'}
          </button>

          {showMathDrawer ? (
            <div id="summary-math-drawer" className="math-drawer tabular-nums">
              <div className="math-drawer-grid">
                <div className="math-drawer-block">
                  <span className="math-drawer-label">
                    Cash Out-of-Pocket vs. Effective Trip Cost
                  </span>
                  <p className="math-drawer-text">
                    Total Cash Out-of-Pocket = Transport + Hotel Cash after Surpass credit (MyWay
                    F&amp;B never reduces Transport cash). Total Effective Trip Cost = Cash
                    Out-of-Pocket + points redeemed (@{' '}
                    <strong>{formatCpp(state.assumptions.pointValuationUsd)}</strong>) minus points
                    earned and dining perk (time value is never mixed into dollars). Drive: Cash{' '}
                    {formatUsd(driveCol.postCreditCashOutOfPocketUsd)} → Effective{' '}
                    {formatUsd(driveCol.netEffectiveCostUsd)}. Fly ({tierLabel}):{' '}
                    {flyUnavailable
                      ? flyUnavailableMsg
                      : `Cash ${formatUsd(flyCol.postCreditCashOutOfPocketUsd)} → Effective ${formatUsd(flyCol.netEffectiveCostUsd)}`}
                    .
                  </p>
                </div>

                {!isFamilyStay ? (
                  <div className="math-drawer-block">
                    <span className="math-drawer-label">Hilton Loyalty Stack &amp; Point Yield</span>
                    <p className="math-drawer-text">
                      {hotel.brand.name}:{' '}
                      <strong>{hotel.brand.basePointsPerDollar}x base</strong> +{' '}
                      <strong>{hotel.multipliers.eliteBonusPerDollar}x</strong>{' '}
                      {hotel.effectiveTier.shortName} bonus (pre-tax eligible stay) +{' '}
                      <strong>{hotel.multipliers.surpassPerDollar}x</strong> Surpass direct (total
                      hotel card charge) ={' '}
                      <strong>{hotel.multipliers.totalPerDollar}x cash stack</strong>. Redemption
                      yield: <strong>{formatCpp(hotel.headlineCppUsd)}</strong> headline value
                      (cents per point, CPP) / <strong>{formatCpp(hotel.trueNetCppUsd)}</strong>{' '}
                      true net CPP (after forgone cash-stay points and credits).
                      {hotel.resortFeeSavingsOnPointsUsd > 0
                        ? ` Points stay waives ${formatUsd(hotel.resortFeeSavingsOnPointsUsd)} in resort fees.`
                        : ''}
                    </p>
                  </div>
                ) : null}

                <div className="math-drawer-block">
                  <span className="math-drawer-label">
                    Break-Even Airfare, Airfare Card &amp; Time-Saved Rate
                  </span>
                  <p className="math-drawer-text">
                    Break-even RT airfare for Fly ({tierLabel}) to match driving effective cost:{' '}
                    <strong>
                      {flyCol.noMatchingFlightsLabel
                        ? 'N/A'
                        : activeBreakEvenFare !== null
                          ? `${formatUsd(activeBreakEvenFare, 0)}/person`
                          : 'N/A (fees/ground exceed driving)'}
                    </strong>
                    . Airfare billing:{' '}
                    <strong>
                      {airfareOnSurpass
                        ? 'Amex Surpass (3x points & counted toward spend milestones)'
                        : 'AA Card (0 Surpass points on airfare & excluded from Surpass spend)'}
                    </strong>
                    . Cost per hour saved vs. driving (combined):{' '}
                    {flyUnavailable ? '—' : formatCostPerHourSaved(flyCol.costPerHourSavedVsDrive)}.
                  </p>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </section>

      {/* Compact 2-Row Time Trade-Off Card */}
      <section className="paper-panel" aria-label="Time Trade-Off Summary">
        <div className="time-tradeoff-head">
          <span className="section-eyebrow" style={{ marginBottom: 0 }}>
            Time Trade-Off (Drive vs. Fly)
          </span>
          <span className="field-hint tabular-nums">
            Benchmarked against a {state.trip.nights}-night stay ({state.trip.nights * 24} hrs)
          </span>
        </div>

        <div className="time-tradeoff-list tabular-nums">
          {(() => {
            const pairCols = flyUnavailable ? [driveCol] : [driveCol, flyCol];
            const lowestNetCol = findLowestNetColumn(pairCols);
            const driveRow = buildTimeTradeoffRow(
              driveCol,
              lowestNetCol,
              driveCol,
              state.trip.nights,
            );
            return (
              <>
                <div className="time-tradeoff-row">
                  <div className="time-tradeoff-mode">
                    <strong>DRIVE</strong>
                    <span className="time-tradeoff-hours">
                      {driveRow.roundTripLabel} RT ({driveRow.eachWayLabel}) ·{' '}
                      {driveRow.stayShareLabel}
                      {state.drive.includeEnRouteStop
                        ? ' · + 2 overnight stops (driving/rest hrs only)'
                        : ''}
                    </span>
                  </div>
                  <div
                    className={`time-tradeoff-desc ${
                      !flyUnavailable && driveRow.isLowestNet ? 'text-savings' : ''
                    }`}
                  >
                    {flyUnavailable
                      ? `Drive baseline (${formatUsd(driveCol.netEffectiveCostUsd)} effective)`
                      : driveRow.plainEnglishTradeoff}
                  </div>
                </div>

                {flyUnavailable ? (
                  <div className="time-tradeoff-row">
                    <div className="time-tradeoff-mode">
                      <strong>FLY ({tierLabel})</strong>
                      <span className="time-tradeoff-hours">—</span>
                    </div>
                    <div className="time-tradeoff-desc">{flyUnavailableMsg}</div>
                  </div>
                ) : (
                  (() => {
                    const flyRow = buildTimeTradeoffRow(
                      flyCol,
                      lowestNetCol,
                      driveCol,
                      state.trip.nights,
                    );
                    return (
                      <div className="time-tradeoff-row">
                        <div className="time-tradeoff-mode">
                          <strong>FLY ({tierLabel})</strong>
                          <span className="time-tradeoff-hours">
                            {flyRow.roundTripLabel} RT ({flyRow.eachWayLabel}) ·{' '}
                            {flyRow.stayShareLabel}
                          </span>
                        </div>
                        <div
                          className={`time-tradeoff-desc ${
                            flyRow.isLowestNet ? 'text-savings' : ''
                          }`}
                        >
                          {flyRow.plainEnglishTradeoff}
                        </div>
                      </div>
                    );
                  })()
                )}
              </>
            );
          })()}
        </div>
      </section>

      {/* Clean 2-Column NYT Side-by-Side Table: DRIVE | FLY */}
      <section className="sub-section">
        <div className="sub-section-head">
          <h3 className="sub-section-title">Complete Side-by-Side Comparison</h3>
          <span className="sub-section-caption">
            Click a mode button below to mark or change your personal selection
          </span>
        </div>

        <div className="table-wrap">
          <table className="nyt-table tabular-nums">
            <thead>
              <tr>
                <th>Metric</th>
                <th className="num">DRIVE {chosenMode === 'drive' ? '(Chosen)' : ''}</th>
                <th className="num">
                  FLY · {tierLabel} {chosenMode === 'fly' ? '(Chosen)' : ''}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Carrier / Route</td>
                <td className="num">{driveCol.carrierSummaryLabel}</td>
                <td className="num">
                  <div>{flyUnavailable ? flyUnavailableMsg : flyCol.carrierSummaryLabel}</div>
                  {flyCol.itineraryScheduleLine ? (
                    <div className="matrix-itinerary-block">
                      <div className="itinerary-schedule-line">{flyCol.itineraryScheduleLine}</div>
                      <div className="itinerary-return-note">{RETURN_FLIGHT_TIMES_FALLBACK}</div>
                    </div>
                  ) : null}
                </td>
              </tr>
              <tr>
                <td>Base Transport (Fuel/IRS vs. Base Airfare)</td>
                <td className="num">{formatUsd(driveCol.baseTransportUsd, 2)}</td>
                <td className="num">
                  {flyUnavailable ? '—' : formatUsd(flyCol.baseTransportUsd, 2)}
                </td>
              </tr>
              <tr>
                <td>Bags / Seats / Tolls / En-Route</td>
                <td className="num">{formatUsd(driveCol.ancillaryFeesUsd, 2)}</td>
                <td className="num">
                  {flyUnavailable ? '—' : formatUsd(flyCol.ancillaryFeesUsd, 2)}
                </td>
              </tr>
              <tr>
                <td>Airport Access, Ground &amp; Parking</td>
                <td className="num">{formatUsd(driveCol.groundAndParkingUsd, 2)}</td>
                <td className="num">
                  {flyUnavailable ? '—' : formatUsd(flyCol.groundAndParkingUsd, 2)}
                </td>
              </tr>
              <tr className="subtotal-row">
                <td>Transport Subtotal</td>
                <td className="num">{formatUsd(driveCol.transportSubtotalUsd, 2)}</td>
                <td className="num">
                  {flyUnavailable ? '—' : formatUsd(flyCol.transportSubtotalUsd, 2)}
                </td>
              </tr>
              <tr>
                <td>
                  {isFamilyStay
                    ? 'Lodging (Staying with Family)'
                    : state.hilton.bookingMode === 'points'
                      ? 'Lodging Cash (Award Folio after Credit)'
                      : 'Lodging Cash (After Surpass Credit)'}
                </td>
                <td className="num">
                  {formatUsd(driveCol.hotelCashAfterCreditUsd + driveCol.amortizedCardFeeUsd, 2)}
                </td>
                <td className="num">
                  {flyUnavailable
                    ? '—'
                    : formatUsd(flyCol.hotelCashAfterCreditUsd + flyCol.amortizedCardFeeUsd, 2)}
                </td>
              </tr>
              <tr className="subtotal-row">
                <td>Total Cash Out-of-Pocket</td>
                <td className="num">{formatUsd(driveCol.postCreditCashOutOfPocketUsd, 2)}</td>
                <td className="num">
                  {flyUnavailable ? '—' : formatUsd(flyCol.postCreditCashOutOfPocketUsd, 2)}
                </td>
              </tr>
              {!isFamilyStay && hotel.activeStay.totalPointsRedeemed > 0 ? (
                <tr>
                  <td>
                    Points Redeemed ({formatPoints(hotel.activeStay.totalPointsRedeemed)} @{' '}
                    {formatCpp(state.assumptions.pointValuationUsd)})
                  </td>
                  <td className="num">+{formatUsd(driveCol.pointsRedeemedValueUsd, 2)}</td>
                  <td className="num">
                    {flyUnavailable ? '—' : `+${formatUsd(flyCol.pointsRedeemedValueUsd, 2)}`}
                  </td>
                </tr>
              ) : null}
              {!isFamilyStay && driveCol.fnbCreditValueUsd > 0 ? (
                <tr>
                  <td>MyWay F&amp;B / Dining Perk (Lodging Offset)</td>
                  <td className="num text-savings">
                    -{formatUsd(driveCol.fnbCreditValueUsd, 2)}
                  </td>
                  <td className="num text-savings">
                    {flyUnavailable ? '—' : `-${formatUsd(flyCol.fnbCreditValueUsd, 2)}`}
                  </td>
                </tr>
              ) : null}
              <tr>
                <td>Redeemable Points Earned &amp; Value</td>
                <td className="num text-champagne">
                  {formatPoints(driveCol.totalPointsEarned)} (-
                  {formatUsd(driveCol.totalPointsEarnedValueUsd, 2)})
                </td>
                <td className="num text-champagne">
                  {flyUnavailable ? (
                    '—'
                  ) : (
                    <>
                      {formatPoints(flyCol.totalPointsEarned)} (-
                      {formatUsd(flyCol.totalPointsEarnedValueUsd, 2)})
                    </>
                  )}
                </td>
              </tr>
              <tr className="total-row">
                <td>Total Effective Trip Cost</td>
                <td className="num">{formatUsd(driveCol.netEffectiveCostUsd, 2)}</td>
                <td className="num">
                  {flyUnavailable ? '—' : formatUsd(flyCol.netEffectiveCostUsd, 2)}
                </td>
              </tr>
              <tr>
                <td>Door-to-Door Travel Time</td>
                <td className="num">
                  {formatHours(driveCol.totalTravelHours)} RT
                  {state.drive.includeEnRouteStop ? (
                    <div className="field-hint">+ 2 overnight stops (driving/rest hrs only)</div>
                  ) : null}
                </td>
                <td className="num">
                  {flyUnavailable ? '—' : `${formatHours(flyCol.totalTravelHours)} RT door-to-door`}
                </td>
              </tr>
              {!isFamilyStay ? (
                <tr>
                  <td>{tiersAndMilestones.tripCheckoutYear} Hilton Status After Trip</td>
                  <td className="num" colSpan={2}>
                    <div>
                      <strong>{tiersAndMilestones.highestEarnedTierAfter.name}</strong>
                      {highestTierCheck?.surpassBadge ? (
                        <>
                          {' '}
                          <span className="tier-status-badge">{highestTierCheck.surpassBadge}</span>
                        </>
                      ) : null}{' '}
                      <span className="field-hint">
                        (Stay activity: {tiersAndMilestones.afterNights} nights,{' '}
                        {tiersAndMilestones.afterStays}{' '}
                        {tiersAndMilestones.afterStays === 1 ? 'stay' : 'stays'},{' '}
                        {formatUsd(tiersAndMilestones.afterEligibleSpend)} Hilton eligible spend)
                      </span>
                    </div>
                    {tiersAndMilestones.hiltonCalendarYearReset ||
                    tiersAndMilestones.surpassCalendarYearReset ? (
                      <div className="field-hint" style={{ marginTop: '0.25rem' }}>
                        {tiersAndMilestones.hiltonCalendarYearReset
                          ? `${tiersAndMilestones.tripCheckoutYear} trip reset: Hilton nights, stays, and Hilton eligible spend start from 0 on Jan 1, ${tiersAndMilestones.tripCheckoutYear} (0 rollover nights from ${tiersAndMilestones.ytdSpendYear}).`
                          : ''}
                        {tiersAndMilestones.surpassCalendarYearReset
                          ? ` Amex Surpass card spend also resets to $0 on Jan 1, ${tiersAndMilestones.tripDepartureYear}.`
                          : ''}
                      </div>
                    ) : null}
                  </td>
                </tr>
              ) : null}
              <tr>
                <td>Active Data Sources</td>
                <td className="num">
                  {driveCol.fareProvenanceLabel} · {gasSourceShort}
                </td>
                <td className="num">
                  {isFamilyStay
                    ? flightsSourceShort
                    : `${flightsSourceShort} · ${hotelSourceShort}`}
                </td>
              </tr>
              <tr className="no-print">
                <td>Personal Choice</td>
                <td className="num">
                  <button
                    id="btn-summary-choose-drive"
                    type="button"
                    className={`btn btn-sm ${chosenMode === 'drive' ? 'btn-primary' : ''}`}
                    onClick={() => onChooseMode('drive')}
                  >
                    {chosenMode === 'drive' ? 'Chosen' : 'Choose Drive'}
                  </button>
                </td>
                <td className="num">
                  <button
                    id="btn-summary-choose-fly"
                    type="button"
                    className={`btn btn-sm ${chosenMode === 'fly' ? 'btn-primary' : ''}`}
                    onClick={() => onChooseMode('fly')}
                  >
                    {chosenMode === 'fly' ? 'Chosen' : 'Choose Fly'}
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <StepNavFooter
        currentTab="summary"
        lodgingMode={state.trip.lodgingMode}
        onGoToTab={onGoToTab}
      />
    </div>
  );
}
