import { useEffect, useRef, useState } from 'react';
import { HILTON_POINTS_PERK_COPY } from '../constants/hilton2026';
import { buildCsvExport, buildTextSummary } from '../state/useOptimizerState';
import type {
  FlightsApiResponse,
  HotelsApiResponse,
  OptimizerResults,
  OptimizerState,
  TabId,
  TravelModeId,
} from '../types/optimizer';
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
  onChooseMode: (mode: TravelModeId) => void;
  onImportJson: (jsonText: string) => { ok: boolean; message: string };
  onGoToTab: (tab: TabId) => void;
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
  const budgetCol = results.columns.fly_budget;
  const standardCol = results.columns.fly_standard;
  const { chosenMode } = state;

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

  const flightsSourceShort =
    flightsData?.status === 'ok'
      ? 'LIVE · GOOGLE FLIGHTS'
      : 'MANUAL · ENTER LIVE FARE';

  const hotelSourceShort =
    hotelsData?.status === 'ok' || state.hilton.rateSource === 'live_serpapi'
      ? 'LIVE · GOOGLE HOTELS'
      : state.hilton.rateSource === 'brand_tier_estimate'
        ? 'ESTIMATED · BRAND AVG'
        : 'MANUAL RATE';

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
            {state.trip.travelers}{' '}
            {state.trip.travelers === 1 ? 'adult traveler' : 'adult travelers'} ·{' '}
            {state.trip.nights} {state.trip.nights === 1 ? 'night' : 'nights'} ·{' '}
            {state.trip.roundTripMiles.toLocaleString()} mi RT ·{' '}
            {isFamilyStay
              ? 'Staying with Family ($0 lodging)'
              : `${propertyDisplay} (${state.hilton.bookingMode === 'points' ? 'Points Stay' : 'Cash Stay'})`}
            {chosenMode ? ` · Selected: ${results.columns[chosenMode].label}` : ''}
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

      {/* Plain-English 3-Point Analytical Takeaways + Collapsible "Show the math" Drawer */}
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

        <div className="math-drawer-wrap no-print">
          <button
            id="btn-toggle-summary-math"
            type="button"
            className="disclosure-btn math-drawer-toggle"
            aria-expanded={showMathDrawer}
            onClick={() => setShowMathDrawer((prev) => !prev)}
          >
            {showMathDrawer ? '- Hide the math' : '+ Show the math'}
          </button>

          {showMathDrawer ? (
            <div id="summary-math-drawer" className="math-drawer tabular-nums">
              <div className="math-drawer-grid">
                <div className="math-drawer-block">
                  <span className="math-drawer-label">Post-Credit vs. Net Effective Accounting</span>
                  <p className="math-drawer-text">
                    Net Effective Cost = Post-Credit Cash minus earned points valued at{' '}
                    <strong>{formatCpp(state.assumptions.pointValuationUsd)}</strong> (time value
                    is never mixed into dollar totals). Drive: Gross{' '}
                    {formatUsd(driveCol.grossCashOutOfPocketUsd)} → Post-Credit{' '}
                    {formatUsd(driveCol.postCreditCashOutOfPocketUsd)} → Net{' '}
                    {formatUsd(driveCol.netEffectiveCostUsd)}. Fly Budget:{' '}
                    {budgetCol.noMatchingFlightsLabel
                      ? budgetCol.noMatchingFlightsLabel
                      : `Gross ${formatUsd(budgetCol.grossCashOutOfPocketUsd)} → Post-Credit ${formatUsd(budgetCol.postCreditCashOutOfPocketUsd)} → Net ${formatUsd(budgetCol.netEffectiveCostUsd)}`}
                    . Fly Standard:{' '}
                    {standardCol.noMatchingFlightsLabel
                      ? standardCol.noMatchingFlightsLabel
                      : `Gross ${formatUsd(standardCol.grossCashOutOfPocketUsd)} → Post-Credit ${formatUsd(standardCol.postCreditCashOutOfPocketUsd)} → Net ${formatUsd(standardCol.netEffectiveCostUsd)}`}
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
                      yield: <strong>{formatCpp(hotel.headlineCppUsd)}</strong> headline CPP /{' '}
                      <strong>{formatCpp(hotel.trueNetCppUsd)}</strong> true net CPP (after
                      forgone cash-stay points and credits).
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
                    Break-even RT airfare to match driving net cost: Fly Budget{' '}
                    <strong>
                      {budgetCol.noMatchingFlightsLabel
                        ? 'N/A'
                        : breakEven.flyBudgetMaxRoundTripFarePerPerson !== null
                          ? `${formatUsd(breakEven.flyBudgetMaxRoundTripFarePerPerson, 0)}/person`
                          : 'N/A (fees exceed driving)'}
                    </strong>
                    ; Fly Standard{' '}
                    <strong>
                      {standardCol.noMatchingFlightsLabel
                        ? 'N/A'
                        : breakEven.flyStandardMaxRoundTripFarePerPerson !== null
                          ? `${formatUsd(breakEven.flyStandardMaxRoundTripFarePerPerson, 0)}/person`
                          : 'N/A (ground exceeds driving)'}
                    </strong>
                    . Airfare billing:{' '}
                    <strong>
                      {airfareOnSurpass
                        ? 'Amex Surpass (3x points & counted toward spend milestones)'
                        : 'AA Card (0 Surpass points on airfare & excluded from Surpass spend)'}
                    </strong>
                    . Cost per hour saved vs. driving (combined): Fly Budget{' '}
                    {budgetCol.noMatchingFlightsLabel
                      ? '—'
                      : formatCostPerHourSaved(budgetCol.costPerHourSavedVsDrive)}
                    ; Fly Standard{' '}
                    {standardCol.noMatchingFlightsLabel
                      ? '—'
                      : formatCostPerHourSaved(standardCol.costPerHourSavedVsDrive)}
                    .
                  </p>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </section>

      {/* Compact Time Trade-Off Card */}
      <section className="paper-panel" aria-label="Time Trade-Off Summary">
        <div className="time-tradeoff-head">
          <span className="section-eyebrow" style={{ marginBottom: 0 }}>
            Time Trade-Off (vs. Lowest Net Cost)
          </span>
          <span className="field-hint tabular-nums">
            Benchmarked against a {state.trip.nights}-night stay ({state.trip.nights * 24} hrs)
          </span>
        </div>

        <div className="time-tradeoff-list tabular-nums">
          {(() => {
            const lowestNetCol = findLowestNetColumn(results.columnOrder);
            return results.columnOrder.map((col) => {
              if (col.noMatchingFlightsLabel) {
                return (
                  <div key={col.mode} className="time-tradeoff-row">
                    <div className="time-tradeoff-mode">
                      <strong>{col.label}</strong>
                      <span className="time-tradeoff-hours">—</span>
                    </div>
                    <div className="time-tradeoff-desc">{col.noMatchingFlightsLabel}</div>
                  </div>
                );
              }
              const row = buildTimeTradeoffRow(col, lowestNetCol, driveCol, state.trip.nights);
              return (
                <div key={row.mode} className="time-tradeoff-row">
                  <div className="time-tradeoff-mode">
                    <strong>{row.label}</strong>
                    <span className="time-tradeoff-hours">
                      {row.roundTripLabel} RT ({row.eachWayLabel}) · {row.stayShareLabel}
                      {row.mode === 'drive' && state.drive.includeEnRouteStop
                        ? ' · + 2 overnight stops (driving/rest hrs only)'
                        : ''}
                    </span>
                  </div>
                  <div
                    className={`time-tradeoff-desc ${
                      row.isLowestNet ? 'text-savings' : ''
                    }`}
                  >
                    {row.plainEnglishTradeoff}
                  </div>
                </div>
              );
            });
          })()}
        </div>
      </section>

      {/* Clean NYT Side-by-Side Table */}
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
                {results.columnOrder.map((col) => (
                  <th key={col.mode} className="num">
                    {col.label} {chosenMode === col.mode ? '(Chosen)' : ''}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Carrier / Route</td>
                <td className="num">{driveCol.carrierSummaryLabel}</td>
                <td className="num">
                  {budgetCol.noMatchingFlightsLabel ?? budgetCol.carrierSummaryLabel}
                </td>
                <td className="num">
                  {standardCol.noMatchingFlightsLabel ?? standardCol.carrierSummaryLabel}
                </td>
              </tr>
              <tr>
                <td>Base Transport (Fuel/IRS vs. Base Airfare)</td>
                <td className="num">{formatUsd(driveCol.baseTransportUsd, 2)}</td>
                <td className="num">
                  {budgetCol.noMatchingFlightsLabel ? '—' : formatUsd(budgetCol.baseTransportUsd, 2)}
                </td>
                <td className="num">
                  {standardCol.noMatchingFlightsLabel
                    ? '—'
                    : formatUsd(standardCol.baseTransportUsd, 2)}
                </td>
              </tr>
              <tr>
                <td>Bags / Seats / Tolls / En-Route</td>
                <td className="num">{formatUsd(driveCol.ancillaryFeesUsd, 2)}</td>
                <td className="num">
                  {budgetCol.noMatchingFlightsLabel ? '—' : formatUsd(budgetCol.ancillaryFeesUsd, 2)}
                </td>
                <td className="num">
                  {standardCol.noMatchingFlightsLabel
                    ? '—'
                    : formatUsd(standardCol.ancillaryFeesUsd, 2)}
                </td>
              </tr>
              <tr>
                <td>Airport Access, Ground &amp; Parking</td>
                <td className="num">{formatUsd(driveCol.groundAndParkingUsd, 2)}</td>
                <td className="num">
                  {budgetCol.noMatchingFlightsLabel
                    ? '—'
                    : formatUsd(budgetCol.groundAndParkingUsd, 2)}
                </td>
                <td className="num">
                  {standardCol.noMatchingFlightsLabel
                    ? '—'
                    : formatUsd(standardCol.groundAndParkingUsd, 2)}
                </td>
              </tr>
              <tr>
                <td>{isFamilyStay ? 'Lodging (Staying with Family)' : 'Hotel Gross Cash'}</td>
                <td className="num">{formatUsd(driveCol.hotelGrossCashUsd, 2)}</td>
                <td className="num">{formatUsd(budgetCol.hotelGrossCashUsd, 2)}</td>
                <td className="num">{formatUsd(standardCol.hotelGrossCashUsd, 2)}</td>
              </tr>
              <tr className="subtotal-row">
                <td>Gross Cash Out-of-Pocket</td>
                <td className="num">{formatUsd(driveCol.grossCashOutOfPocketUsd, 2)}</td>
                <td className="num">
                  {budgetCol.noMatchingFlightsLabel
                    ? '—'
                    : formatUsd(budgetCol.grossCashOutOfPocketUsd, 2)}
                </td>
                <td className="num">
                  {standardCol.noMatchingFlightsLabel
                    ? '—'
                    : formatUsd(standardCol.grossCashOutOfPocketUsd, 2)}
                </td>
              </tr>
              {!isFamilyStay ? (
                <tr>
                  <td>Surpass &amp; F&amp;B Credits Applied</td>
                  <td className="num text-savings">
                    -{formatUsd(driveCol.surpassCreditAppliedUsd + driveCol.fnbCashOffsetAppliedUsd, 2)}
                  </td>
                  <td className="num text-savings">
                    {budgetCol.noMatchingFlightsLabel
                      ? '—'
                      : `-${formatUsd(budgetCol.surpassCreditAppliedUsd + budgetCol.fnbCashOffsetAppliedUsd, 2)}`}
                  </td>
                  <td className="num text-savings">
                    {standardCol.noMatchingFlightsLabel
                      ? '—'
                      : `-${formatUsd(standardCol.surpassCreditAppliedUsd + standardCol.fnbCashOffsetAppliedUsd, 2)}`}
                  </td>
                </tr>
              ) : null}
              <tr className="subtotal-row">
                <td>Post-Credit Cash Out-of-Pocket</td>
                <td className="num">{formatUsd(driveCol.postCreditCashOutOfPocketUsd, 2)}</td>
                <td className="num">
                  {budgetCol.noMatchingFlightsLabel
                    ? '—'
                    : formatUsd(budgetCol.postCreditCashOutOfPocketUsd, 2)}
                </td>
                <td className="num">
                  {standardCol.noMatchingFlightsLabel
                    ? '—'
                    : formatUsd(standardCol.postCreditCashOutOfPocketUsd, 2)}
                </td>
              </tr>
              <tr>
                <td>Redeemable Points Earned &amp; Value</td>
                <td className="num text-champagne">
                  {formatPoints(driveCol.totalPointsEarned)} (-
                  {formatUsd(driveCol.totalPointsEarnedValueUsd, 2)})
                </td>
                <td className="num text-champagne">
                  {budgetCol.noMatchingFlightsLabel ? (
                    '—'
                  ) : (
                    <>
                      {formatPoints(budgetCol.totalPointsEarned)} (-
                      {formatUsd(budgetCol.totalPointsEarnedValueUsd, 2)})
                    </>
                  )}
                </td>
                <td className="num text-champagne">
                  {standardCol.noMatchingFlightsLabel ? (
                    '—'
                  ) : (
                    <>
                      {formatPoints(standardCol.totalPointsEarned)} (-
                      {formatUsd(standardCol.totalPointsEarnedValueUsd, 2)})
                    </>
                  )}
                </td>
              </tr>
              <tr className="total-row">
                <td>Net Effective Cost</td>
                <td className="num">{formatUsd(driveCol.netEffectiveCostUsd, 2)}</td>
                <td className="num">
                  {budgetCol.noMatchingFlightsLabel
                    ? '—'
                    : formatUsd(budgetCol.netEffectiveCostUsd, 2)}
                </td>
                <td className="num">
                  {standardCol.noMatchingFlightsLabel
                    ? '—'
                    : formatUsd(standardCol.netEffectiveCostUsd, 2)}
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
                  {budgetCol.noMatchingFlightsLabel
                    ? '—'
                    : `${formatHours(budgetCol.totalTravelHours)} RT door-to-door`}
                </td>
                <td className="num">
                  {standardCol.noMatchingFlightsLabel
                    ? '—'
                    : `${formatHours(standardCol.totalTravelHours)} RT door-to-door`}
                </td>
              </tr>
              {!isFamilyStay ? (
                <tr>
                  <td>{tiersAndMilestones.tripCheckoutYear} Hilton Status After Trip</td>
                  <td className="num" colSpan={3}>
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
                  {isFamilyStay ? flightsSourceShort : `${flightsSourceShort} · ${hotelSourceShort}`}
                </td>
                <td className="num">
                  {isFamilyStay ? flightsSourceShort : `${flightsSourceShort} · ${hotelSourceShort}`}
                </td>
              </tr>
              <tr className="no-print">
                <td>Personal Choice</td>
                {results.columnOrder.map((col) => {
                  const isChosen = chosenMode === col.mode;
                  return (
                    <td key={col.mode} className="num">
                      <button
                        type="button"
                        className={`btn btn-sm ${isChosen ? 'btn-primary' : ''}`}
                        onClick={() => onChooseMode(col.mode)}
                      >
                        {isChosen ? 'Chosen' : 'Choose This Option'}
                      </button>
                    </td>
                  );
                })}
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
