import { useEffect, useMemo, useState } from 'react';
import { buildGoogleFlightsUrl } from '../services/deepLinks';
import {
  estimateFlexibleScanPlan,
  runFlexibleFlightScan,
} from '../services/flexibleFlightsService';
import type {
  FlexibleDateWindowResult,
  FlexibleFlightScanResult,
  FlightsApiResponse,
  MaxStopsOption,
  SerpQuotaExceededPayload,
  SerpQuotaStatusResponse,
} from '../types/optimizer';
import { formatMinutesCompact } from '../utils/airportPairRanker';
import { formatMaxStopsLabel, normalizeMaxStops } from '../utils/flightStopFilter';
import { formatSignedUsd, formatUsd } from '../utils/formatters';

interface FlexibleDatesPanelProps {
  originIata: string;
  destIata: string;
  startDate: string;
  endDate: string;
  nights: number;
  travelers: 1 | 2;
  maxStops?: MaxStopsOption;
  baselineFlightsData: FlightsApiResponse | null;
  quotaStatus: SerpQuotaStatusResponse | null;
  quotaNotice: SerpQuotaExceededPayload | null;
  hasCachedHotels: boolean;
  onUseDates: (params: {
    startDate: string;
    endDate: string;
    nights: number;
    originIata: string;
    destIata: string;
  }) => void;
  onQuotaExceeded: (payload: SerpQuotaExceededPayload) => void;
  onSyncQuota: (forceRefresh?: boolean) => Promise<void>;
}

const SHORT_DATE_FMT = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});

function formatDateRangeShort(outboundDate: string, returnDate: string): string {
  const outMs = Date.parse(`${outboundDate}T00:00:00Z`);
  const retMs = Date.parse(`${returnDate}T00:00:00Z`);
  if (Number.isNaN(outMs) || Number.isNaN(retMs)) {
    return `${outboundDate} to ${returnDate}`;
  }
  return `${SHORT_DATE_FMT.format(new Date(outMs))} - ${SHORT_DATE_FMT.format(new Date(retMs))}`;
}

function formatCheckedTimestamp(iso: string): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  return new Date(parsed).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatPriceInsightsText(
  insights: FlightsApiResponse['priceInsights'] | null | undefined,
): { levelText: string | null; levelClass: string; rangeText: string | null } | null {
  if (!insights) return null;
  let levelText: string | null = null;
  let levelClass = '';
  if (insights.priceLevel === 'low') {
    levelText = 'Price level: Low';
    levelClass = 'text-savings';
  } else if (insights.priceLevel === 'typical') {
    levelText = 'Price level: Typical';
    levelClass = 'text-navy';
  } else if (insights.priceLevel === 'high') {
    levelText = 'Price level: High';
    levelClass = 'text-danger';
  }

  const range = insights.typicalPriceRangeTotalUsd;
  const rangeText =
    range && range.length >= 2 && range[0] > 0 && range[1] > 0
      ? `Typical ${formatUsd(range[0], 0)}-${formatUsd(range[1], 0)}`
      : null;

  if (!levelText && !rangeText) return null;
  return { levelText, levelClass, rangeText };
}

function formatCreditCount(count: number): string {
  return `${count} ${count === 1 ? 'credit' : 'credits'}`;
}

export function FlexibleDatesPanel({
  originIata,
  destIata,
  startDate,
  endDate,
  nights,
  travelers,
  maxStops,
  baselineFlightsData,
  quotaStatus,
  quotaNotice,
  hasCachedHotels,
  onUseDates,
  onQuotaExceeded,
  onSyncQuota,
}: FlexibleDatesPanelProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [liveScanResult, setLiveScanResult] = useState<FlexibleFlightScanResult | null>(null);
  const [appliedNote, setAppliedNote] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState<boolean>(
    () => typeof navigator !== 'undefined' && navigator.onLine === false,
  );

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const safeMaxStops = normalizeMaxStops(maxStops);

  // Read-only plan & localStorage cache lookup (0 API calls)
  const plan = useMemo(
    () =>
      estimateFlexibleScanPlan({
        originIata,
        destIata,
        baseStartDate: startDate,
        baseEndDate: endDate,
        fallbackNights: nights,
        travelers,
        maxStops: safeMaxStops,
        baselineResponse: baselineFlightsData,
        quotaStatus,
      }),
    [
      originIata,
      destIata,
      startDate,
      endDate,
      nights,
      travelers,
      safeMaxStops,
      baselineFlightsData,
      quotaStatus,
    ],
  );

  // Active scan result matches the current cacheKey (either freshly scanned or read from localStorage)
  const displayedScan: FlexibleFlightScanResult | null = useMemo(() => {
    if (liveScanResult && liveScanResult.cacheKey === plan.cacheKey) {
      return liveScanResult;
    }
    return plan.cachedScan;
  }, [liveScanResult, plan.cacheKey, plan.cachedScan]);

  const baselineFareTotalUsd = useMemo(() => {
    const baselineWin = displayedScan?.windows.find((w) => w.offsetDays === 0);
    return baselineWin?.estimatedTotalFareUsd ?? null;
  }, [displayedScan]);

  const activeQuotaNotice = displayedScan?.quotaNotice ?? quotaNotice;
  const hasAirportPair = Boolean(plan.originIata && plan.destIata);

  const handleScan = async (forceRefresh: boolean) => {
    if (!hasAirportPair || isScanning) return;
    setIsScanning(true);
    setAppliedNote(null);
    try {
      const result = await runFlexibleFlightScan({
        originIata: plan.originIata,
        destIata: plan.destIata,
        baseStartDate: startDate,
        baseEndDate: endDate,
        fallbackNights: nights,
        travelers,
        maxStops: safeMaxStops,
        baselineResponse: baselineFlightsData,
        quotaStatus,
        forceRefresh,
        isOffline,
      });
      setLiveScanResult(result);
      if (result.quotaNotice) {
        onQuotaExceeded(result.quotaNotice);
      }
      if (result.creditsUsed > 0 || result.quotaNotice) {
        void onSyncQuota(false);
      }
    } finally {
      setIsScanning(false);
    }
  };

  const handleApplyWindow = (win: FlexibleDateWindowResult) => {
    onUseDates({
      startDate: win.outboundDate,
      endDate: win.returnDate,
      nights: win.tripLengthDays,
      originIata: plan.originIata,
      destIata: plan.destIata,
    });
    const refreshScope = hasCachedHotels
      ? 'Cached hotel rates and prior-date multi-airport quotes may need a refresh.'
      : 'Cached quotes from prior dates (including hotel rates when checked) may need a refresh.';
    setAppliedNote(
      `Trip dates updated to ${win.outboundDate} - ${win.returnDate} (${win.tripLengthDays} nights). ${refreshScope}`,
    );
  };

  const primaryScanDisabled =
    !hasAirportPair ||
    isScanning ||
    (isOffline && plan.estimatedCredits > 0) ||
    (plan.quotaExhausted && plan.estimatedCredits > 0);

  const rescanDisabled =
    !hasAirportPair ||
    isScanning ||
    isOffline ||
    plan.quotaExhausted ||
    plan.forcedRescanCredits <= 0;

  const summaryCaption = !hasAirportPair
    ? 'Select origin and destination airports'
    : displayedScan
      ? `${plan.originIata} -> ${plan.destIata} · ${plan.tripLengthDays}n · ${
          displayedScan.fromCache ? 'Cached (0 credits)' : 'Live scan loaded'
        }`
      : `${plan.originIata} -> ${plan.destIata} · ${plan.tripLengthDays}n · ${formatCreditCount(
          plan.estimatedCredits,
        )} on scan`;

  return (
    <div className="flex-dates-wrap" id="flexible-dates-section">
      <div className="disclosure-bar flex-dates-bar">
        <button
          id="btn-toggle-flexible-dates"
          type="button"
          className="disclosure-btn flex-dates-toggle"
          aria-expanded={isOpen}
          aria-controls="flexible-dates-panel"
          onClick={() => setIsOpen((prev) => !prev)}
        >
          {isOpen ? '- Hide Flexible Dates (±1 Week)' : '+ Flexible Dates (±1 Week)'}
        </button>
        <span className="disclosure-summary tabular-nums">{summaryCaption}</span>
      </div>

      {isOpen ? (
        <div id="flexible-dates-panel" className="paper-panel flex-dates-panel">
          <div className="flex-dates-header">
            <div className="flex-dates-intro">
              <span className="pair-ranker-eyebrow">
                Nearby Round-Trip Windows ({plan.originIata || '---'} -&gt;{' '}
                {plan.destIata || '---'})
              </span>
              <p className="flex-dates-desc tabular-nums">
                Compares {plan.activeCandidates.length} date windows across ±1 week preserving
                your {plan.tripLengthDays}-night trip length for {plan.travelers}{' '}
                {plan.travelers === 1 ? 'adult' : 'adults'} ({formatMaxStopsLabel(safeMaxStops)},
                max 15h/leg). Runs only when you click scan; results cache locally.
              </p>
            </div>

            <div className="flex-dates-cta-group">
              {!displayedScan ? (
                <button
                  id="btn-scan-flexible-dates"
                  type="button"
                  className="btn btn-primary flex-scan-btn tabular-nums"
                  disabled={primaryScanDisabled}
                  onClick={() => void handleScan(false)}
                >
                  {isScanning
                    ? 'Scanning dates...'
                    : `Scan Flexible Dates (${formatCreditCount(plan.estimatedCredits)})`}
                </button>
              ) : (
                <button
                  id="btn-rescan-flexible-dates"
                  type="button"
                  className="btn flex-scan-btn tabular-nums"
                  disabled={rescanDisabled}
                  onClick={() => void handleScan(true)}
                >
                  {isScanning
                    ? 'Scanning dates...'
                    : `Re-scan Flexible Dates (${formatCreditCount(plan.forcedRescanCredits)})`}
                </button>
              )}

              <span className="flex-credit-meta tabular-nums">
                {displayedScan
                  ? `Last checked ${formatCheckedTimestamp(displayedScan.checkedAt)} · ${
                      displayedScan.fromCache
                        ? 'Cached (0 credits)'
                        : `Live (${formatCreditCount(displayedScan.creditsUsed)} used)`
                    }`
                  : plan.remainingThisWeek !== null
                    ? `Estimated cost: ${formatCreditCount(plan.estimatedCredits)} · Weekly quota left: ${plan.remainingThisWeek}`
                    : `Estimated cost: ${formatCreditCount(plan.estimatedCredits)} (capped at ${plan.activeCandidates.length} windows)`}
              </span>
            </div>
          </div>

          {plan.skippedPastCount > 0 ? (
            <div className="field-hint">
              {plan.skippedPastCount} earlier window
              {plan.skippedPastCount === 1 ? ' falls' : 's fall'} in the past and{' '}
              {plan.skippedPastCount === 1 ? 'is' : 'are'} omitted to save credits.
            </div>
          ) : null}

          {plan.cappedByQuota && !displayedScan ? (
            <div className="editorial-note">
              Weekly SerpApi quota has {plan.remainingThisWeek} credit
              {plan.remainingThisWeek === 1 ? '' : 's'} remaining. Scanning now will check up to{' '}
              {plan.estimatedCredits} uncached window{plan.estimatedCredits === 1 ? '' : 's'} and
              skip the rest.
            </div>
          ) : null}

          {isOffline ? (
            <div className="editorial-note" id="flex-offline-note">
              You appear to be offline. Live flexible-date scans are paused until your connection
              returns; any cached results remain visible below.
            </div>
          ) : null}

          {activeQuotaNotice && (plan.quotaExhausted || displayedScan?.quotaNotice) ? (
            <div className="editorial-note champagne" id="flex-quota-note">
              <strong>Weekly SerpApi quota reached.</strong>{' '}
              {activeQuotaNotice.message ||
                `Used ${activeQuotaNotice.used}/${activeQuotaNotice.weekCeiling} this week. Next allotment unlocks ${activeQuotaNotice.nextUnlockDate}.`}{' '}
              You can still open any date window directly on Google Flights below.
            </div>
          ) : null}

          {displayedScan?.statusMessage && !displayedScan.quotaNotice ? (
            <div className="editorial-note" id="flex-status-note">
              {displayedScan.statusMessage}
            </div>
          ) : null}

          {appliedNote ? (
            <div className="editorial-note savings" id="flex-applied-note">
              {appliedNote}
            </div>
          ) : null}

          {displayedScan && displayedScan.windows.length > 0 ? (
            <div className="flex-windows-list" role="list" aria-label="Flexible date windows">
              {displayedScan.windows.map((win) => {
                const isActiveTripDates =
                  win.outboundDate === startDate &&
                  win.returnDate === endDate &&
                  plan.originIata === originIata &&
                  plan.destIata === destIata;

                const deltaUsd =
                  win.offsetDays !== 0 &&
                  win.estimatedTotalFareUsd !== null &&
                  baselineFareTotalUsd !== null
                    ? win.estimatedTotalFareUsd - baselineFareTotalUsd
                    : null;

                const insightsInfo = formatPriceInsightsText(win.priceInsights);

                const googleFlightsHref = buildGoogleFlightsUrl({
                  originIata: plan.originIata,
                  destIata: plan.destIata,
                  startDate: win.outboundDate,
                  endDate: win.returnDate,
                  nights: win.tripLengthDays,
                  travelers,
                });

                const summaryLine =
                  win.status === 'ok' && win.airlineName && win.stopsLabel
                    ? `${win.airlineName} · ${win.stopsLabel}${
                        win.oneWayDurationMinutes
                          ? ` · ${formatMinutesCompact(win.oneWayDurationMinutes)}/way`
                          : ''
                      }`
                    : win.message || 'No matching flights';

                return (
                  <div
                    key={`${win.outboundDate}_${win.returnDate}`}
                    role="listitem"
                    className={`flex-window-row ${isActiveTripDates ? 'active' : ''}`}
                  >
                    <div className="flex-window-main">
                      <div className="flex-window-top">
                        <strong className="flex-window-dates tabular-nums">
                          {formatDateRangeShort(win.outboundDate, win.returnDate)}
                        </strong>
                        <span className="flex-offset-tag tabular-nums">{win.label}</span>
                        <span className="flex-source-tag">
                          {win.source === 'baseline'
                            ? 'Baseline'
                            : win.source === 'cached'
                              ? 'Cached'
                              : 'Live'}
                        </span>
                      </div>

                      <div className="flex-window-iso tabular-nums">
                        {win.outboundDate} to {win.returnDate} ({win.tripLengthDays} nights)
                      </div>

                      <div className="flex-window-summary">{summaryLine}</div>

                      {insightsInfo ? (
                        <div className="flex-window-insights tabular-nums">
                          {insightsInfo.levelText ? (
                            <span className={insightsInfo.levelClass}>
                              {insightsInfo.levelText}
                            </span>
                          ) : null}
                          {insightsInfo.levelText && insightsInfo.rangeText ? (
                            <span aria-hidden="true"> · </span>
                          ) : null}
                          {insightsInfo.rangeText ? <span>{insightsInfo.rangeText}</span> : null}
                        </div>
                      ) : null}
                    </div>

                    <div className="flex-window-fare tabular-nums">
                      {win.estimatedTotalFareUsd !== null ? (
                        <>
                          <strong className="flex-fare-total">
                            {formatUsd(win.estimatedTotalFareUsd, 0)}
                          </strong>
                          {travelers === 2 && win.estimatedFarePerPersonUsd !== null ? (
                            <span className="flex-fare-sub">
                              {formatUsd(win.estimatedFarePerPersonUsd, 0)}/person
                            </span>
                          ) : (
                            <span className="flex-fare-sub">total est.</span>
                          )}
                          {win.offsetDays === 0 ? (
                            <span className="flex-fare-delta">Current dates</span>
                          ) : deltaUsd !== null ? (
                            <span
                              className={`flex-fare-delta ${
                                deltaUsd < 0 ? 'text-savings' : ''
                              }`}
                            >
                              {formatSignedUsd(deltaUsd, 0)} vs. current
                            </span>
                          ) : null}
                        </>
                      ) : (
                        <>
                          <strong className="flex-fare-total">—</strong>
                          <span className="flex-fare-sub">
                            {win.status === 'empty'
                              ? 'No match'
                              : win.status === 'quota_reached'
                                ? 'Quota cap'
                                : 'Unavailable'}
                          </span>
                        </>
                      )}
                    </div>

                    <div className="flex-window-actions">
                      <button
                        id={`btn-use-flex-dates-${win.offsetDays}`}
                        type="button"
                        className={`btn flex-action-btn ${isActiveTripDates ? '' : 'btn-primary'}`}
                        disabled={isActiveTripDates}
                        onClick={() => handleApplyWindow(win)}
                      >
                        {isActiveTripDates ? 'Using These Dates' : 'Use These Dates'}
                      </button>
                      <a
                        id={`link-track-flex-dates-${win.offsetDays}`}
                        className="btn flex-action-btn"
                        href={googleFlightsHref}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Track on Google Flights
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="flex-empty-preview">
              <div className="field-hint tabular-nums">
                Planned windows ({plan.tripLengthDays} nights):{' '}
                {plan.activeCandidates
                  .map((c) => `${c.label} (${c.outboundDate})`)
                  .join(' · ')}
              </div>
              {hasAirportPair ? (
                <div className="flex-preview-links">
                  {plan.activeCandidates
                    .filter((c) => c.offsetDays !== 0)
                    .map((c) => (
                      <a
                        key={c.offsetDays}
                        className="pair-track-link tabular-nums"
                        href={buildGoogleFlightsUrl({
                          originIata: plan.originIata,
                          destIata: plan.destIata,
                          startDate: c.outboundDate,
                          endDate: c.returnDate,
                          nights: c.tripLengthDays,
                          travelers,
                        })}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Google Flights ({c.label})
                      </a>
                    ))}
                </div>
              ) : null}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
