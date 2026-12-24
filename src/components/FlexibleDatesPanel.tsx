import { useEffect, useMemo, useState } from 'react';
import { buildGoogleFlightsUrl } from '../services/deepLinks';
import {
  estimateFlexibleScanPlan,
  rehydratePartialFlexibleScan,
  runFlexibleFlightScan,
} from '../services/flexibleFlightsService';
import { getCachedLiveFlights } from '../services/liveDataClient';
import type {
  FlexibleDateWindowResult,
  FlexibleFlightScanResult,
  FlightsApiResponse,
  LiveFlightItinerary,
  MaxStopsOption,
  SerpQuotaExceededPayload,
  SerpQuotaStatusResponse,
} from '../types/optimizer';
import { formatMinutesCompact } from '../utils/airportPairRanker';
import {
  DEFAULT_MAX_DURATION_MINUTES,
  formatMaxStopsLabel,
  maxStopsToSerpApiStops,
  normalizeMaxStops,
} from '../utils/flightStopFilter';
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
  liveScanResult?: FlexibleFlightScanResult | null;
  onScanResultChange?: (result: FlexibleFlightScanResult | null) => void;
  quotaStatus: SerpQuotaStatusResponse | null;
  quotaNotice: SerpQuotaExceededPayload | null;
  hasCachedHotels: boolean;
  onUseDates: (params: {
    startDate: string;
    endDate: string;
    nights: number;
    originIata: string;
    destIata: string;
    bestItinerary: LiveFlightItinerary | null;
    cachedFlightsResponse: FlightsApiResponse | null;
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

function formatSearchCount(count: number): string {
  return `${count} ${count === 1 ? 'live search' : 'live searches'}`;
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
  liveScanResult: controlledScanResult,
  onScanResultChange,
  quotaStatus,
  quotaNotice,
  hasCachedHotels,
  onUseDates,
  onQuotaExceeded,
  onSyncQuota,
}: FlexibleDatesPanelProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [uncontrolledScanResult, setUncontrolledScanResult] =
    useState<FlexibleFlightScanResult | null>(null);
  const [appliedNote, setAppliedNote] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState<boolean>(
    () => typeof navigator !== 'undefined' && navigator.onLine === false,
  );

  const liveScanResult =
    onScanResultChange !== undefined ? (controlledScanResult ?? null) : uncontrolledScanResult;
  const setLiveScanResult = (next: FlexibleFlightScanResult | null) => {
    if (onScanResultChange) {
      onScanResultChange(next);
    } else {
      setUncontrolledScanResult(next);
    }
  };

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

  // Rehydrate any already-cached partial windows (e.g., after a mid-scan 429 or tab switch) at 0 calls
  const rehydratedPartialScan = useMemo(() => {
    if (plan.cachedScan || plan.cachedShiftedWindowCount === 0) return null;
    return rehydratePartialFlexibleScan({
      originIata,
      destIata,
      baseStartDate: startDate,
      baseEndDate: endDate,
      fallbackNights: nights,
      travelers,
      maxStops: safeMaxStops,
      baselineResponse: baselineFlightsData,
      quotaStatus,
    });
  }, [
    plan.cachedScan,
    plan.cachedShiftedWindowCount,
    originIata,
    destIata,
    startDate,
    endDate,
    nights,
    travelers,
    safeMaxStops,
    baselineFlightsData,
    quotaStatus,
  ]);

  // Keep scan visible after "Use These Dates" if active dates match one of the scanned windows
  const liveScanMatchesActiveDates = useMemo(() => {
    if (!liveScanResult) return false;
    if (liveScanResult.cacheKey === plan.cacheKey) return true;
    const sameRouteAndFilters =
      liveScanResult.originIata === plan.originIata &&
      liveScanResult.destIata === plan.destIata &&
      liveScanResult.tripLengthDays === plan.tripLengthDays &&
      liveScanResult.travelers === plan.travelers &&
      liveScanResult.maxStops === plan.maxStops;
    if (!sameRouteAndFilters) return false;
    return liveScanResult.windows.some(
      (w) => w.outboundDate === startDate && w.returnDate === endDate,
    );
  }, [
    liveScanResult,
    plan.cacheKey,
    plan.originIata,
    plan.destIata,
    plan.tripLengthDays,
    plan.travelers,
    plan.maxStops,
    startDate,
    endDate,
  ]);

  const displayedScan: FlexibleFlightScanResult | null = useMemo(() => {
    if (liveScanResult && liveScanMatchesActiveDates) {
      return liveScanResult;
    }
    if (plan.cachedScan) {
      return plan.cachedScan;
    }
    return rehydratedPartialScan;
  }, [liveScanResult, liveScanMatchesActiveDates, plan.cachedScan, rehydratedPartialScan]);

  const isShiftedFromScanCenter = Boolean(
    displayedScan && displayedScan.cacheKey !== plan.cacheKey,
  );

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
    const activeOrigin = displayedScan?.originIata || plan.originIata;
    const activeDest = displayedScan?.destIata || plan.destIata;
    const serpStops = maxStopsToSerpApiStops(safeMaxStops);

    const cachedFlightsResponse =
      win.offsetDays === 0 &&
      baselineFlightsData?.status === 'ok' &&
      baselineFlightsData.outboundDate === win.outboundDate &&
      baselineFlightsData.returnDate === win.returnDate
        ? baselineFlightsData
        : getCachedLiveFlights({
            departureId: activeOrigin,
            arrivalId: activeDest,
            outboundDate: win.outboundDate,
            returnDate: win.returnDate,
            adults: travelers,
            travelClass: 1,
            stops: serpStops,
            maxDurationMinutes: DEFAULT_MAX_DURATION_MINUTES,
          });

    onUseDates({
      startDate: win.outboundDate,
      endDate: win.returnDate,
      nights: win.tripLengthDays,
      originIata: activeOrigin,
      destIata: activeDest,
      bestItinerary: win.bestItinerary,
      cachedFlightsResponse,
    });

    const carriedFlightNote =
      cachedFlightsResponse || win.bestItinerary
        ? 'Selected flight quote applied (0 extra live searches).'
        : 'Trip dates updated (0 extra live searches).';
    const refreshScope = hasCachedHotels
      ? 'Cached hotel rates still reflect your prior dates until you check hotels again.'
      : 'Check Hilton rates on Tab 3 if you want live hotel pricing for the new dates.';
    setAppliedNote(
      `Trip dates updated to ${win.outboundDate} – ${win.returnDate} (${win.tripLengthDays} nights). ${carriedFlightNote} ${refreshScope}`,
    );
  };

  const needsLiveCalls = !plan.cachedScan && plan.uncachedWindowCount > 0;
  const hasCachedShifted = plan.cachedShiftedWindowCount > 0;

  const primaryScanDisabled =
    !hasAirportPair ||
    isScanning ||
    (isOffline && needsLiveCalls && !hasCachedShifted) ||
    (plan.quotaExhausted && needsLiveCalls && !hasCachedShifted);

  const rescanDisabled =
    !hasAirportPair ||
    isScanning ||
    isOffline ||
    plan.quotaExhausted ||
    plan.forcedRescanCredits <= 0;

  const recenterDisabled =
    !hasAirportPair ||
    isScanning ||
    (isOffline && needsLiveCalls) ||
    (plan.quotaExhausted && needsLiveCalls);

  const primaryScanLabel = isScanning
    ? 'Scanning dates...'
    : plan.quotaExhausted && needsLiveCalls
      ? hasCachedShifted
        ? 'Show Cached Windows (0 searches)'
        : 'Weekly quota reached'
      : isOffline && needsLiveCalls
        ? hasCachedShifted
          ? 'Show Cached Windows (0 searches)'
          : 'Offline — scan paused'
        : `Scan Flexible Dates (${formatSearchCount(plan.estimatedCredits)})`;

  const summaryCaption = !hasAirportPair
    ? 'Select origin and destination airports'
    : displayedScan
      ? `${plan.originIata} → ${plan.destIata} · ${plan.tripLengthDays}n · ${
          displayedScan.fromCache ? 'Cached (0 searches)' : 'Live scan loaded'
        }`
      : plan.quotaExhausted && needsLiveCalls
        ? `${plan.originIata} → ${plan.destIata} · ${plan.tripLengthDays}n · ${
            hasCachedShifted ? 'Cached partial results · weekly quota reached' : 'Weekly quota reached'
          }`
        : `${plan.originIata} → ${plan.destIata} · ${plan.tripLengthDays}n · ${formatSearchCount(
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
                Nearby Round-Trip Windows ({plan.originIata || '---'} →{' '}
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
                  {primaryScanLabel}
                </button>
              ) : isShiftedFromScanCenter ? (
                <button
                  id="btn-recenter-flexible-dates"
                  type="button"
                  className="btn btn-primary flex-scan-btn tabular-nums"
                  disabled={recenterDisabled}
                  onClick={() => void handleScan(false)}
                >
                  {isScanning
                    ? 'Scanning dates...'
                    : plan.quotaExhausted && needsLiveCalls
                      ? 'Weekly quota reached'
                      : `Re-center ±1 Week (${formatSearchCount(plan.estimatedCredits)})`}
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
                    : plan.quotaExhausted
                      ? 'Weekly quota reached'
                      : `Re-scan Flexible Dates (${formatSearchCount(plan.forcedRescanCredits)})`}
                </button>
              )}

              <span className="flex-credit-meta tabular-nums">
                {displayedScan
                  ? `Last checked ${formatCheckedTimestamp(displayedScan.checkedAt)} · ${
                      displayedScan.fromCache
                        ? 'Cached (0 searches)'
                        : `Live (${formatSearchCount(displayedScan.creditsUsed)} used)`
                    }`
                  : plan.quotaExhausted && needsLiveCalls
                    ? `Weekly search limit reached (${plan.uncachedWindowCount} uncached ${
                        plan.uncachedWindowCount === 1 ? 'window' : 'windows'
                      } unavailable)`
                    : plan.remainingThisWeek !== null
                      ? `Estimated cost: ${formatSearchCount(plan.estimatedCredits)} · Weekly searches left: ${plan.remainingThisWeek}`
                      : `Estimated cost: ${formatSearchCount(plan.estimatedCredits)} (capped at ${plan.activeCandidates.length} windows)`}
              </span>
            </div>
          </div>

          {plan.skippedPastCount > 0 ? (
            <div className="field-hint">
              {plan.skippedPastCount} earlier window
              {plan.skippedPastCount === 1 ? ' falls' : 's fall'} in the past and{' '}
              {plan.skippedPastCount === 1 ? 'is' : 'are'} omitted to save live searches.
            </div>
          ) : null}

          {plan.cappedByQuota && !displayedScan && !plan.quotaExhausted ? (
            <div className="editorial-note">
              Weekly search limit has {plan.remainingThisWeek}{' '}
              {plan.remainingThisWeek === 1 ? 'live search' : 'live searches'} remaining. Scanning
              now will check up to {plan.estimatedCredits} uncached window
              {plan.estimatedCredits === 1 ? '' : 's'} and skip the rest.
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
              <strong>Weekly live search limit reached.</strong>{' '}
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
                  displayedScan.originIata === plan.originIata &&
                  displayedScan.destIata === plan.destIata;

                const deltaUsd =
                  win.offsetDays !== 0 &&
                  win.estimatedTotalFareUsd !== null &&
                  baselineFareTotalUsd !== null
                    ? win.estimatedTotalFareUsd - baselineFareTotalUsd
                    : null;

                const insightsInfo = formatPriceInsightsText(win.priceInsights);

                const googleFlightsHref = buildGoogleFlightsUrl({
                  originIata: displayedScan.originIata,
                  destIata: displayedScan.destIata,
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

                const sourceLabel =
                  win.source === 'baseline'
                    ? `Current quote · ${formatCheckedTimestamp(win.fetchedAt)}`
                    : win.source === 'cached'
                      ? `Cached · ${formatCheckedTimestamp(win.fetchedAt)}`
                      : `Live · ${formatCheckedTimestamp(win.fetchedAt)}`;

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
                        <span className="flex-source-tag tabular-nums">{sourceLabel}</span>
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
