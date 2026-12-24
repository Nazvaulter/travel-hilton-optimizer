import { useRef, useState } from 'react';
import { buildCsvExport, buildTextSummary } from '../state/useOptimizerState';
import type {
  FlightsApiResponse,
  HotelsApiResponse,
  OptimizerResults,
  OptimizerState,
  TravelModeId,
} from '../types/optimizer';
import {
  formatCostPerHourSaved,
  formatCpp,
  formatHours,
  formatPoints,
  formatUsd,
} from '../utils/formatters';
import { buildTimeTradeoffRow, findLowestNetColumn } from '../utils/timeContext';

interface Tab4DecisionSummaryProps {
  state: OptimizerState;
  results: OptimizerResults;
  flightsData: FlightsApiResponse | null;
  hotelsData: HotelsApiResponse | null;
  onChooseMode: (mode: TravelModeId) => void;
  onImportJson: (jsonText: string) => { ok: boolean; message: string };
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
}: Tab4DecisionSummaryProps) {
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const { hotel, breakEven, tiersAndMilestones } = results;
  const driveCol = results.columns.drive;
  const budgetCol = results.columns.fly_budget;
  const standardCol = results.columns.fly_standard;
  const { chosenMode } = state;

  const slug = (state.trip.tripName || 'trip-optimizer')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

  const gasSourceShort =
    state.assumptions.gasPriceSource === 'eia_live'
      ? state.assumptions.gasPriceProvenanceLabel || 'LIVE · EIA WEEKLY'
      : state.assumptions.gasPriceSource === 'manual'
        ? 'MANUAL OVERRIDE'
        : 'REGIONAL BASELINE';

  const flightsSourceShort =
    flightsData?.status === 'ok'
      ? 'LIVE · GOOGLE FLIGHTS'
      : 'MANUAL · ENTER LIVE FARE';

  const hotelSourceShort =
    hotelsData?.status === 'ok' || state.hilton.rateSource === 'live_serpapi'
      ? 'LIVE · GOOGLE HOTELS'
      : 'MANUAL RATE';

  const handleCopySummary = async () => {
    const text = buildTextSummary(state, results);
    try {
      await navigator.clipboard.writeText(text);
      setStatusFeedback('Copied side-by-side trip brief to clipboard.');
    } catch {
      setStatusFeedback('Clipboard unavailable; use Export CSV or JSON instead.');
    }
  };

  const handleExportCsv = () => {
    const csv = buildCsvExport(state, results);
    downloadBlob(`${slug}-comparison.csv`, csv, 'text/csv;charset=utf-8');
    setStatusFeedback(`Exported ${slug}-comparison.csv.`);
  };

  const handleExportJson = () => {
    const json = JSON.stringify(state, null, 2);
    downloadBlob(`${slug}-scenario.json`, json, 'application/json;charset=utf-8');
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
            {state.trip.origin} to {state.trip.destination}
          </h2>
          <p className="section-deck tabular-nums">
            {state.trip.travelers}{' '}
            {state.trip.travelers === 1 ? 'adult traveler' : 'adult travelers'} ·{' '}
            {state.trip.nights} {state.trip.nights === 1 ? 'night' : 'nights'} ·{' '}
            {state.trip.roundTripMiles.toLocaleString()} mi RT ·{' '}
            {state.hilton.selectedPropertyName || hotel.brand.name} (
            {state.hilton.bookingMode === 'points' ? 'Points Stay' : 'Cash Stay'})
            {chosenMode ? ` · Selected: ${results.columns[chosenMode].label}` : ''}
          </p>
        </div>

        <div className="no-print" style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
          <button id="btn-print-summary" type="button" className="btn btn-sm" onClick={() => window.print()}>
            Print
          </button>
          <button id="btn-copy-summary" type="button" className="btn btn-sm" onClick={handleCopySummary}>
            Copy
          </button>
          <button id="btn-export-csv" type="button" className="btn btn-sm" onClick={handleExportCsv}>
            Export CSV
          </button>
          <button id="btn-export-json" type="button" className="btn btn-sm" onClick={handleExportJson}>
            Export JSON
          </button>
          <button
            id="btn-import-json"
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => fileInputRef.current?.click()}
          >
            Import JSON
          </button>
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

      {/* Neutral 3-Point Analytical Summary Deck */}
      <section className="paper-panel">
        <span className="section-eyebrow" style={{ marginBottom: '0.6rem' }}>
          Analytical Takeaways (Neutral Tradeoff View)
        </span>
        <ol className="takeaway-deck tabular-nums">
          <li>
            <strong>Out-of-Pocket &amp; Net Effective Totals:</strong> Drive is{' '}
            <strong>{formatUsd(driveCol.postCreditCashOutOfPocketUsd)}</strong> post-credit cash (
            {formatUsd(driveCol.netEffectiveCostUsd)} net); Fly Budget is{' '}
            {budgetCol.noMatchingFlightsLabel ? (
              <strong>{budgetCol.noMatchingFlightsLabel}</strong>
            ) : (
              <>
                <strong>{formatUsd(budgetCol.postCreditCashOutOfPocketUsd)}</strong> post-credit
                cash ({formatUsd(budgetCol.netEffectiveCostUsd)} net)
              </>
            )}
            ; Fly Standard is{' '}
            {standardCol.noMatchingFlightsLabel ? (
              <strong>{standardCol.noMatchingFlightsLabel}</strong>
            ) : (
              <>
                <strong>{formatUsd(standardCol.postCreditCashOutOfPocketUsd)}</strong> post-credit
                cash ({formatUsd(standardCol.netEffectiveCostUsd)} net)
              </>
            )}
            . All net figures reflect post-credit cash minus points earned value at{' '}
            {formatCpp(state.assumptions.pointValuationUsd)}.
          </li>
          <li>
            <strong>Hilton Honors &amp; Card Perks:</strong> Staying at{' '}
            <strong>{state.hilton.selectedPropertyName || hotel.brand.name}</strong> (
            {hotel.brand.basePointsPerDollar}x base · {hotel.multipliers.totalPerDollar}x cash stack
            as {hotel.effectiveTier.name}). Cash stay economic total is{' '}
            {formatUsd(hotel.cashStay.netEffectiveHotelCostUsd, 2)} vs.{' '}
            {formatUsd(hotel.pointsStay.netEffectiveHotelCostUsd, 2)} on points (
            {formatCpp(hotel.trueNetCppUsd)} true net CPP
            {hotel.pointsStay.freeNightsApplied > 0
              ? `, ${hotel.pointsStay.freeNightsApplied} 5th-Night-Free night`
              : ''}
            ).
          </li>
          <li>
            <strong>Time &amp; Fare Thresholds:</strong> Drive requires{' '}
            {formatHours(driveCol.totalTravelHours)}
            {state.drive.includeEnRouteStop ? ' (+ 2 overnight stops, driving/rest hrs only)' : ''};{' '}
            Fly Budget{' '}
            {budgetCol.noMatchingFlightsLabel ? (
              <>has {budgetCol.noMatchingFlightsLabel.toLowerCase()}</>
            ) : (
              <>
                takes {formatHours(budgetCol.totalTravelHours)} (
                {formatCostPerHourSaved(budgetCol.costPerHourSavedVsDrive)})
              </>
            )}{' '}
            and Fly Standard{' '}
            {standardCol.noMatchingFlightsLabel ? (
              <>has {standardCol.noMatchingFlightsLabel.toLowerCase()}</>
            ) : (
              <>
                takes {formatHours(standardCol.totalTravelHours)} (
                {formatCostPerHourSaved(standardCol.costPerHourSavedVsDrive)})
              </>
            )}
            . Base fares equalizing net cost with Drive:{' '}
            <strong>
              {budgetCol.noMatchingFlightsLabel
                ? 'N/A (no matching flights)'
                : breakEven.flyBudgetMaxRoundTripFarePerPerson !== null
                  ? `${formatUsd(breakEven.flyBudgetMaxRoundTripFarePerPerson, 0)}/person`
                  : 'N/A (fees exceed drive net)'}
            </strong>{' '}
            (Fly Budget) and{' '}
            <strong>
              {standardCol.noMatchingFlightsLabel
                ? 'N/A (no matching flights)'
                : breakEven.flyStandardMaxRoundTripFarePerPerson !== null
                  ? `${formatUsd(breakEven.flyStandardMaxRoundTripFarePerPerson, 0)}/person`
                  : 'N/A (ground exceeds drive net)'}
            </strong>{' '}
            (Fly Standard).
          </li>
        </ol>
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
                <td>Hotel Gross Cash</td>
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
                <td>Points Earned &amp; Value</td>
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
                  {formatHours(driveCol.totalTravelHours)}
                  {state.drive.includeEnRouteStop ? (
                    <div className="field-hint">+ 2 overnight stops (driving/rest hrs only)</div>
                  ) : null}
                </td>
                <td className="num">
                  {budgetCol.noMatchingFlightsLabel ? '—' : formatHours(budgetCol.totalTravelHours)}
                </td>
                <td className="num">
                  {standardCol.noMatchingFlightsLabel
                    ? '—'
                    : formatHours(standardCol.totalTravelHours)}
                </td>
              </tr>
              <tr>
                <td>2026 Hilton Status After Trip</td>
                <td className="num" colSpan={3}>
                  {tiersAndMilestones.highestEarnedTierAfter.name} ({tiersAndMilestones.afterNights} nights,{' '}
                  {tiersAndMilestones.afterStays} stays, {formatUsd(tiersAndMilestones.afterEligibleSpend)} eligible spend)
                </td>
              </tr>
              <tr>
                <td>Active Data Sources</td>
                <td className="num">
                  {driveCol.fareProvenanceLabel} · {gasSourceShort}
                </td>
                <td className="num">
                  {flightsSourceShort} · {hotelSourceShort}
                </td>
                <td className="num">
                  {flightsSourceShort} · {hotelSourceShort}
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
    </div>
  );
}
