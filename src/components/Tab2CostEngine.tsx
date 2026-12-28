import { useMemo, useState } from 'react';
import {
  AIRLINE_FEE_PROFILES,
  BUDGET_CARRIER_ORDER,
  STANDARD_CARRIER_ORDER,
} from '../data/airlineFees';
import { findNearestAirports, resolveLocalPlaceFallback } from '../data/usAirports';
import {
  buildAaaGasPricesUrl,
  buildGoogleFlightsUrl,
  buildGoogleMapsRouteUrl,
} from '../services/deepLinks';
import {
  resolveFlightTierSelection,
  type FlightTierSelectionSummary,
} from '../state/useOptimizerState';
import type {
  CarrierId,
  DriveInputs,
  FlightsApiResponse,
  FlyBudgetInputs,
  FlyStandardInputs,
  LiveFlightItinerary,
  OptimizerResults,
  OptimizerState,
  SerpQuotaExceededPayload,
  TabId,
  TravelModeId,
  TripBasics,
} from '../types/optimizer';
import {
  formatNoMatchingFlightsLabel,
  normalizeMaxStops,
} from '../utils/flightStopFilter';
import {
  formatHours,
  formatPoints,
  formatUsd,
} from '../utils/formatters';
import {
  findLowestNetColumn,
  formatCompactTradeoffLabel,
  formatDriveBreakdownLine,
  formatEachWayHours,
} from '../utils/timeContext';
import { NumericInput } from './NumericInput';
import { StepNavFooter } from './StepNavFooter';

interface Tab2CostEngineProps {
  state: OptimizerState;
  results: OptimizerResults;
  flightSelection?: FlightTierSelectionSummary;
  flightsData: FlightsApiResponse | null;
  nonstopFallbackBanner?: string | null;
  flightsLoading: boolean;
  quotaNotice?: SerpQuotaExceededPayload | null;
  canSearchNonstopOnly: boolean;
  nonstopSearching: boolean;
  onSearchNonstopOnly: () => Promise<void>;
  activeModeTab: TravelModeId;
  onSelectModeTab: (mode: TravelModeId) => void;
  onChooseMode: (mode: TravelModeId) => void;
  onSwitchToStandard?: () => void;
  onUpdateTrip: (patch: Partial<TripBasics>) => void;
  onUpdateDrive: (patch: Partial<DriveInputs>) => void;
  onUpdateFlyBudget: (patch: Partial<FlyBudgetInputs>) => void;
  onUpdateFlyStandard: (patch: Partial<FlyStandardInputs>) => void;
  onApplyFlightItinerary: (
    bucket: 'budget' | 'standard',
    itinerary: LiveFlightItinerary,
    options?: { slotNotice?: string | null; isOneStopFallback?: boolean },
  ) => void;
  onGoToTab: (tab: TabId) => void;
}

function getPriceBadgeInfo(level?: string | null): { label: string; className: string } | null {
  if (level === 'low') return { label: 'Price Level: Low', className: 'text-savings' };
  if (level === 'typical') return { label: 'Price Level: Typical', className: 'text-navy' };
  if (level === 'high') return { label: 'Price Level: High', className: 'text-danger' };
  return null;
}

function formatTypicalRangeLabel(range?: [number, number] | null): string | null {
  if (!range || range.length < 2) return null;
  const [low, high] = range;
  if (!Number.isFinite(low) || !Number.isFinite(high) || low <= 0 || high <= 0) return null;
  return `Typical range: ${formatUsd(low, 0)}–${formatUsd(high, 0)}`;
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

export function Tab2CostEngine({
  state,
  results,
  flightSelection: providedSelection,
  flightsData,
  nonstopFallbackBanner,
  flightsLoading,
  quotaNotice,
  canSearchNonstopOnly,
  nonstopSearching,
  onSearchNonstopOnly,
  activeModeTab,
  onSelectModeTab,
  onChooseMode,
  onSwitchToStandard,
  onUpdateTrip,
  onUpdateDrive,
  onUpdateFlyBudget,
  onUpdateFlyStandard,
  onApplyFlightItinerary,
  onGoToTab,
}: Tab2CostEngineProps) {
  const [showBudgetTime, setShowBudgetTime] = useState(false);
  const [showStandardTime, setShowStandardTime] = useState(false);

  const { trip, assumptions, drive, flyBudget, flyStandard, hilton, wallet, chosenMode } = state;
  const isFamilyStay = trip.lodgingMode === 'family';
  const effectiveBudgetHomeMode =
    flyBudget.homeAccessMode === 'parking' && trip.airportParkingMode === 'dropoff'
      ? 'dropoff'
      : flyBudget.homeAccessMode;
  const effectiveStandardHomeMode =
    flyStandard.homeAccessMode === 'parking' && trip.airportParkingMode === 'dropoff'
      ? 'dropoff'
      : flyStandard.homeAccessMode;
  const effectiveBudgetDestMode =
    flyBudget.destGroundMode === 'family_pickup' && trip.destinationTransport === 'rental_car'
      ? 'rental'
      : flyBudget.destGroundMode === 'family_pickup' && trip.destinationTransport === 'rideshare'
        ? 'rideshare'
        : flyBudget.destGroundMode;
  const effectiveStandardDestMode =
    flyStandard.destGroundMode === 'family_pickup' && trip.destinationTransport === 'rental_car'
      ? 'rental'
      : flyStandard.destGroundMode === 'family_pickup' && trip.destinationTransport === 'rideshare'
        ? 'rideshare'
        : flyStandard.destGroundMode;
  const maxStops = normalizeMaxStops(trip.maxStops);
  const noMatchStopLabel = formatNoMatchingFlightsLabel(maxStops);
  const { columns, columnOrder } = results;
  const flightSelection = providedSelection ?? resolveFlightTierSelection(results, chosenMode);
  const bothFlightsValid =
    !columns.fly_budget.noMatchingFlightsLabel && !columns.fly_standard.noMatchingFlightsLabel;
  const showLowerNetTag =
    bothFlightsValid && Math.abs(flightSelection.budgetExtraOverStandardNetUsd) > 0.5;
  const budgetMoreExpensiveAmountLabel =
    flightSelection.budgetMoreExpensiveAmountUsd >= 0.5
      ? formatUsd(flightSelection.budgetMoreExpensiveAmountUsd, 0)
      : formatUsd(flightSelection.budgetMoreExpensiveAmountUsd, 2);
  const driveBreakdownLine = formatDriveBreakdownLine(columns.drive);
  const handleSwitchToStandard = () => {
    if (onSwitchToStandard) {
      onSwitchToStandard();
    } else {
      if (chosenMode !== 'fly_standard') onChooseMode('fly_standard');
      onSelectModeTab('fly_standard');
    }
  };

  const { originIata, destIata } = useMemo(() => {
    let oIata = trip.originAirportIata;
    if (!oIata) {
      const oCoord =
        typeof trip.originLat === 'number' && typeof trip.originLng === 'number'
          ? { lat: trip.originLat, lng: trip.originLng }
          : resolveLocalPlaceFallback(trip.origin);
      if (oCoord) oIata = findNearestAirports(oCoord.lat, oCoord.lng, 1)[0]?.airport.iata;
    }

    let dIata = trip.destAirportIata;
    if (!dIata) {
      const dCoord =
        typeof trip.destLat === 'number' && typeof trip.destLng === 'number'
          ? { lat: trip.destLat, lng: trip.destLng }
          : resolveLocalPlaceFallback(trip.destination);
      if (dCoord) dIata = findNearestAirports(dCoord.lat, dCoord.lng, 1)[0]?.airport.iata;
    }

    return { originIata: oIata, destIata: dIata };
  }, [
    trip.originAirportIata,
    trip.originLat,
    trip.originLng,
    trip.origin,
    trip.destAirportIata,
    trip.destLat,
    trip.destLng,
    trip.destination,
  ]);

  const googleFlightsUrl = useMemo(
    () =>
      buildGoogleFlightsUrl({
        originIata,
        destIata,
        originFallback: trip.origin,
        destFallback: trip.destination,
        startDate: trip.startDate,
        endDate: trip.endDate,
        nights: trip.nights,
        travelers: trip.travelers,
      }),
    [
      originIata,
      destIata,
      trip.origin,
      trip.destination,
      trip.startDate,
      trip.endDate,
      trip.nights,
      trip.travelers,
    ],
  );

  const googleMapsUrl = useMemo(
    () =>
      buildGoogleMapsRouteUrl({
        origin: trip.origin,
        destination: trip.destination,
      }),
    [trip.origin, trip.destination],
  );

  const aaaGasUrl = buildAaaGasPricesUrl();
  const airportPairLabel = originIata && destIata ? `${originIata} → ${destIata}` : 'Route';
  const flightsDatesMismatch = Boolean(
    flightsData?.status === 'ok' &&
      (flightsData.outboundDate !== trip.startDate || flightsData.returnDate !== trip.endDate),
  );
  const flightsFetchedLabel = formatShortTimestamp(flightsData?.fetchedAt);

  const maxGrossBar = Math.max(
    1,
    ...columnOrder
      .filter((c) => !c.noMatchingFlightsLabel)
      .map((c) => c.transportSubtotalUsd + c.hotelCashAfterCreditUsd),
  );

  const driveCol = columns.drive;
  const budgetCol = columns.fly_budget;
  const standardCol = columns.fly_standard;
  const activeCol = columns[activeModeTab];

  const summarizeBagAndParking = (col: typeof driveCol): string => {
    if (col.mode === 'drive') {
      const parts: string[] = [];
      if (drive.tollsUsd > 0) parts.push(`${formatUsd(drive.tollsUsd)} tolls`);
      if (drive.includeEnRouteStop) {
        parts.push(
          `${formatUsd((drive.enRouteHotelUsd + drive.enRouteMealsUsd) * 2)} stopovers`,
        );
      }
      if (drive.dailyDestinationParkingUsd > 0) {
        parts.push(`${formatUsd(trip.nights * drive.dailyDestinationParkingUsd)} park`);
      }
      return parts.length > 0 ? parts.join(' + ') : '$0 tolls/park';
    }
    const bagsUsd = col.lines
      .filter((l) => l.key === 'carry_on' || l.key === 'checked_bag')
      .reduce((sum, l) => sum + l.amountUsd, 0);
    const seatsUsd = col.lines
      .filter((l) => l.key === 'seat_fees' || l.key === 'preferred_seat')
      .reduce((sum, l) => sum + l.amountUsd, 0);
    return `Base ${formatUsd(col.baseTransportUsd)} + Bags ${formatUsd(bagsUsd)} + Seats ${formatUsd(seatsUsd)}`;
  };

  const renderLedgerReconciliation = (col: typeof driveCol) => (
    <div className="detail-ledger-panel paper-panel tabular-nums">
      <div className="ledger-group-label" style={{ paddingTop: 0 }}>
        Itemized Cost &amp; Points Ledger ({col.label})
      </div>

      {col.lines.map((line) => (
        <div key={line.key} className="ledger-row">
          <div className="ledger-row-label">
            <span>{line.label}</span>
            {line.note || line.surpassMultiplierLabel ? (
              <span className="ledger-row-sub">
                {line.note ?? ''}
                {line.note && line.surpassMultiplierLabel ? ' · ' : ''}
                {line.surpassMultiplierLabel ? `${line.surpassMultiplierLabel} (${formatPoints(line.pointsEarned)})` : ''}
              </span>
            ) : null}
          </div>
          <span className="ledger-row-val">{formatUsd(line.amountUsd, 2)}</span>
        </div>
      ))}

      <div className="rate-col-foot" style={{ marginTop: '0.85rem', padding: '0.85rem 0 0', background: 'transparent' }}>
        <div className="foot-line">
          <span>Transport Subtotal</span>
          <span className="val">{formatUsd(col.transportSubtotalUsd, 2)}</span>
        </div>
        <div className="foot-line">
          <span>
            {isFamilyStay
              ? 'Lodging (Staying with Family)'
              : `Hotel Cash Gross (${hilton.bookingMode === 'points' ? 'Points Stay' : `${trip.nights}n`})`}
          </span>
          <span className="val">{formatUsd(col.hotelGrossCashUsd, 2)}</span>
        </div>
        {col.amortizedCardFeeUsd > 0 ? (
          <div className="foot-line">
            <span>Amortized Surpass Fee</span>
            <span className="val">{formatUsd(col.amortizedCardFeeUsd, 2)}</span>
          </div>
        ) : null}
        <div className="foot-line" style={{ color: 'var(--ink-primary)' }}>
          <span>Gross Cash Out-of-Pocket</span>
          <span className="val">{formatUsd(col.grossCashOutOfPocketUsd, 2)}</span>
        </div>
        {col.surpassCreditAppliedUsd > 0 ? (
          <div className="foot-line savings">
            <span>Amex Surpass Hilton Credit</span>
            <span className="val">-{formatUsd(col.surpassCreditAppliedUsd, 2)}</span>
          </div>
        ) : null}
        {col.fnbCashOffsetAppliedUsd > 0 ? (
          <div className="foot-line savings">
            <span>MyWay F&amp;B Credit Offset</span>
            <span className="val">-{formatUsd(col.fnbCashOffsetAppliedUsd, 2)}</span>
          </div>
        ) : null}
        <div className="foot-line" style={{ color: 'var(--ink-primary)' }}>
          <span>Post-Credit Cash Out-of-Pocket</span>
          <span className="val">{formatUsd(col.postCreditCashOutOfPocketUsd, 2)}</span>
        </div>
        <div className="foot-line champagne">
          <span>Points Earned ({formatPoints(col.totalPointsEarned)})</span>
          <span className="val">-{formatUsd(col.totalPointsEarnedValueUsd, 2)}</span>
        </div>
        {results.hotel.activeStay.totalPointsRedeemed > 0 ? (
          <div className="foot-line">
            <span>Award Points Redeemed (Tracked Separately)</span>
            <span className="val">{formatPoints(results.hotel.activeStay.totalPointsRedeemed)}</span>
          </div>
        ) : null}
        <div className="foot-line total">
          <span>Net Effective Cost</span>
          <span className="val">{formatUsd(col.netEffectiveCostUsd, 2)}</span>
        </div>
      </div>
    </div>
  );

  const renderLiveItineraryPicker = (
    bucket: 'budget' | 'standard',
    itineraries: LiveFlightItinerary[],
    selectedId: string | null | undefined,
  ) => {
    if (flightsLoading) {
      return (
        <div className="editorial-note" style={{ marginBottom: '0.85rem' }}>
          Querying live fares for {airportPairLabel} ({trip.startDate} to {trip.endDate})...
        </div>
      );
    }

    if (flightsData?.status === 'ok' && itineraries.length > 0) {
      const slotNotice =
        bucket === 'budget'
          ? (budgetCol.budgetSlotNotice ?? flightsData.budgetSlotNotice)
          : null;
      const priceBadge = getPriceBadgeInfo(flightsData.priceInsights?.priceLevel);
      const typicalRangeText = formatTypicalRangeLabel(
        flightsData.priceInsights?.typicalPriceRangeTotalUsd,
      );
      const provenanceHeading = flightsDatesMismatch
        ? `STALE · PRIOR DATES (${flightsData.outboundDate} to ${flightsData.returnDate})`
        : `${flightsData.cached ? 'CACHED' : 'LIVE'} · GOOGLE FLIGHTS (${airportPairLabel})${
            flightsFetchedLabel ? ` · ${flightsFetchedLabel}` : ''
          }`;
      return (
        <div className="itinerary-picker" style={{ marginBottom: '1rem' }}>
          {flightsDatesMismatch ? (
            <div className="editorial-note champagne" style={{ marginBottom: '0.55rem' }}>
              <strong>
                STALE · PRIOR DATES ({flightsData.outboundDate} to {flightsData.returnDate})
              </strong>
              <div className="field-hint" style={{ marginTop: '0.2rem' }}>
                Your active trip dates are {trip.startDate} to {trip.endDate}. Click Refresh Live
                Data or open Google Flights to update these fares.
              </div>
            </div>
          ) : null}
          <div className="itinerary-picker-head">
            <span className={`provenance-tag ${flightsDatesMismatch ? 'text-danger' : ''}`}>
              {provenanceHeading}
            </span>
            {!flightsDatesMismatch && (priceBadge || typicalRangeText) ? (
              <span className="provenance-tag tabular-nums" style={{ display: 'inline-flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                {priceBadge ? <span className={priceBadge.className}>{priceBadge.label}</span> : null}
                {typicalRangeText ? <span>{typicalRangeText}</span> : null}
              </span>
            ) : null}
          </div>
          {slotNotice ? (
            <div className="field-hint" style={{ marginBottom: '0.4rem' }}>
              {slotNotice}
            </div>
          ) : null}
          {quotaNotice ? (
            <div className="field-hint" style={{ marginBottom: '0.4rem' }}>
              Weekly live search quota reached ({quotaNotice.used}/{quotaNotice.weekCeiling}) —
              showing cached fares; next allotment unlocks {quotaNotice.nextUnlockDate}.
            </div>
          ) : null}
          <div className="itinerary-list tabular-nums">
            {itineraries.map((it) => {
              const active = selectedId === it.id;
              return (
                <button
                  key={it.id}
                  type="button"
                  className={`itinerary-option ${active ? 'active' : ''}`}
                  onClick={() =>
                    onApplyFlightItinerary(
                      bucket,
                      it,
                      bucket === 'budget'
                        ? {
                            slotNotice: it.isUlcc ? null : slotNotice,
                            isOneStopFallback: maxStops === 0 && it.stops === 1,
                          }
                        : {
                            isOneStopFallback: maxStops === 0 && it.stops === 1,
                          },
                    )
                  }
                >
                  <div className="itinerary-option-main">
                    <strong>{it.airlineName}</strong>
                    <span className="itinerary-meta">
                      {it.stopsLabel} · {formatHours(it.roundTripDurationHours)} RT
                      {it.flightNumbers.length > 0 ? ` · ${it.flightNumbers.join('/')}` : ''}
                    </span>
                  </div>
                  <div className="itinerary-option-price">
                    <strong>{formatUsd(it.farePerPersonUsd, 0)}/ea</strong>
                    <span>{formatUsd(it.totalPartyFareUsd, 0)} total</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      );
    }

    if (flightsData?.status === 'ok' && itineraries.length === 0) {
      return (
        <div className="editorial-note" style={{ marginBottom: '0.9rem' }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '0.5rem',
              flexWrap: 'wrap',
            }}
          >
            <strong style={{ fontSize: '0.875rem' }}>
              {noMatchStopLabel} ({airportPairLabel})
            </strong>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
              {canSearchNonstopOnly ? (
                <button
                  id={`btn-picker-search-nonstop-${bucket}`}
                  type="button"
                  className="btn btn-sm"
                  disabled={nonstopSearching}
                  onClick={() => void onSearchNonstopOnly()}
                >
                  {nonstopSearching ? 'Searching nonstop...' : 'Search nonstop only'}
                </button>
              ) : null}
              <a
                id={`link-google-flights-${bucket}`}
                className="external-rate-link"
                href={googleFlightsUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                Open Google Flights →
              </a>
            </div>
          </div>
          <div className="field-hint" style={{ marginTop: '0.25rem' }}>
            Adjust Max Stops above, switch airport pairs in Trip Setup, or enter a manual fare
            below.
          </div>
        </div>
      );
    }

    if (flightsData?.status === 'quota_reached' || (!flightsData?.budgetItineraries?.length && quotaNotice)) {
      const unlockDate = flightsData?.nextUnlockDate || quotaNotice?.nextUnlockDate || 'next week';
      const usedCount = flightsData?.used ?? quotaNotice?.used ?? 0;
      const ceiling = flightsData?.weekCeiling ?? quotaNotice?.weekCeiling ?? 55;
      return (
        <div className="editorial-note champagne" style={{ marginBottom: '0.9rem' }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '0.5rem',
              flexWrap: 'wrap',
            }}
          >
            <strong style={{ fontSize: '0.875rem' }}>
              Weekly live search quota reached ({usedCount}/{ceiling})
            </strong>
            <a
              id={`link-google-flights-${bucket}`}
              className="external-rate-link"
              href={googleFlightsUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open Google Flights ({airportPairLabel}) →
            </a>
          </div>
          <div className="field-hint" style={{ marginTop: '0.25rem' }}>
            Next weekly allotment unlocks {unlockDate}. Cached results remain available, or enter a
            manual fare below.
          </div>
        </div>
      );
    }

    return (
      <div className="editorial-note" style={{ marginBottom: '0.9rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <span className="provenance-tag">MANUAL · ENTER LIVE FARE</span>
          <a
            id={`link-google-flights-${bucket}`}
            className="external-rate-link"
            href={googleFlightsUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open Google Flights ({airportPairLabel}, {trip.travelers}{' '}
            {trip.travelers === 1 ? 'Adult' : 'Adults'}) →
          </a>
        </div>
        <div className="field-hint" style={{ marginTop: '0.25rem' }}>
          {flightsData?.status === 'unconfigured'
            ? 'Live flight search is not configured on this server; paste your quote below or open Google Flights.'
            : `Click Refresh Live Data above to load live fares for ${airportPairLabel} (0 searches spent on city changes), paste your quote below, or open Google Flights.`}
        </div>
      </div>
    );
  };

  return (
    <div className="editorial-stack">
      <div className="section-head">
        <div>
          <span className="section-eyebrow">Step 2 of 4 · Side-by-Side Comparison</span>
          <h2 className="section-title">Drive vs. Fly Budget vs. Fly Standard</h2>
          <p className="section-deck">
            Equal-footing comparison for {trip.travelers}{' '}
            {trip.travelers === 1 ? 'adult traveler' : 'adult travelers'} · {trip.nights} nights ·{' '}
            {isFamilyStay ? (
              <strong>Staying with Family ($0 lodging)</strong>
            ) : (
              <>
                at <strong>{hilton.selectedPropertyName || results.hotel.brand.name}</strong> (
                {hilton.bookingMode === 'points' ? 'Points Stay' : 'Cash Stay'})
              </>
            )}
            .
          </p>
        </div>
        <div style={{ display: 'flex', gap: '1.1rem', flexWrap: 'wrap' }}>
          <button type="button" className="btn-link" onClick={() => onGoToTab('setup')}>
            Edit Route &amp; Setup
          </button>
          <button type="button" className="btn-link" onClick={() => onGoToTab('hilton')}>
            {isFamilyStay ? 'Add a Hotel' : 'Configure Hilton Stay'}
          </button>
        </div>
      </div>

      {/* Lightweight Max Stops Mirror + Top 3-Column Side-by-Side Matrix */}
      <section aria-label="Side-by-Side Travel Mode Matrix">
        <div className="max-stops-bar max-stops-bar-light" id="compare-max-stops-control">
          <div className="max-stops-bar-left">
            <span className="max-stops-label">Max Stops</span>
            <div className="segmented segmented-compact" role="group" aria-label="Max stops filter">
              <button
                id="btn-compare-max-stops-0"
                type="button"
                className={`seg-btn ${maxStops === 0 ? 'active' : ''}`}
                onClick={() => onUpdateTrip({ maxStops: 0 })}
              >
                Nonstop
              </button>
              <button
                id="btn-compare-max-stops-1"
                type="button"
                className={`seg-btn ${maxStops === 1 ? 'active' : ''}`}
                onClick={() => onUpdateTrip({ maxStops: 1 })}
              >
                &lt;=1 stop
              </button>
              <button
                id="btn-compare-max-stops-2"
                type="button"
                className={`seg-btn ${maxStops === 2 ? 'active' : ''}`}
                onClick={() => onUpdateTrip({ maxStops: 2 })}
              >
                &lt;=2 stops
              </button>
            </div>
          </div>
          <div className="max-stops-bar-right">
            {canSearchNonstopOnly ? (
              <button
                id="btn-compare-search-nonstop"
                type="button"
                className="btn btn-sm"
                disabled={nonstopSearching}
                onClick={() => void onSearchNonstopOnly()}
              >
                {nonstopSearching ? 'Searching nonstop...' : 'Search nonstop only'}
              </button>
            ) : flightsData?.status === 'ok' &&
              (flightsData.allItineraries?.length ?? 0) === 0 ? (
              <span className="field-hint">{noMatchStopLabel}</span>
            ) : (
              <span className="field-hint">{airportPairLabel} · max 15h/leg</span>
            )}
          </div>
        </div>

        {nonstopFallbackBanner ? (
          <div
            id="compare-nonstop-fallback-banner"
            className="editorial-note tabular-nums"
            style={{ marginBottom: '0.65rem', padding: '0.55rem 0.85rem' }}
          >
            {nonstopFallbackBanner}
          </div>
        ) : null}

        {flightsDatesMismatch ? (
          <div
            id="compare-stale-flights-banner"
            className="editorial-note champagne tabular-nums"
            style={{ marginBottom: '0.65rem' }}
          >
            <strong>
              STALE · PRIOR DATES ({flightsData!.outboundDate} to {flightsData!.returnDate})
            </strong>{' '}
            — Showing prior-date flight quotes while your trip is set to {trip.startDate} to{' '}
            {trip.endDate}. Refresh live data or open{' '}
            <a
              className="external-rate-link"
              href={googleFlightsUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Google Flights →
            </a>
          </div>
        ) : null}

        {flightsData?.status === 'ok' && !flightsDatesMismatch && flightsData.priceInsights ? (
          (() => {
            const badge = getPriceBadgeInfo(flightsData.priceInsights.priceLevel);
            const typicalRangeText = formatTypicalRangeLabel(
              flightsData.priceInsights.typicalPriceRangeTotalUsd,
            );
            if (!badge && !typicalRangeText) return null;
            return (
              <div
                id="compare-price-insights"
                className="price-insights-strip tabular-nums"
                aria-label="Google Flights price insights"
              >
                <span className="provenance-tag">GOOGLE FLIGHTS INSIGHTS ({airportPairLabel})</span>
                <div className="price-insights-values">
                  {badge ? (
                    <strong className={badge.className} style={{ fontSize: '0.8125rem' }}>
                      {badge.label}
                    </strong>
                  ) : null}
                  {typicalRangeText ? (
                    <span className="field-hint">{typicalRangeText}</span>
                  ) : null}
                  <a
                    id="link-compare-track-flights"
                    className="external-rate-link"
                    style={{ fontSize: '0.78rem' }}
                    href={googleFlightsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Track on Google Flights →
                  </a>
                </div>
              </div>
            );
          })()
        ) : null}

        <table className="compare-matrix-table tabular-nums">
          <thead>
            <tr>
              <th className="matrix-metric-col">Comparison</th>
              {columnOrder.map((col) => {
                const isExplicitChosen = chosenMode === col.mode;
                const isHighlighted =
                  isExplicitChosen ||
                  (chosenMode === null && flightSelection.effectiveSelectedMode === col.mode);
                const isLowerNetFlight =
                  showLowerNetTag &&
                  col.mode !== 'drive' &&
                  flightSelection.lowerNetFlightMode === col.mode;
                return (
                  <th
                    key={col.mode}
                    id={`matrix-head-${col.mode}`}
                    className={`matrix-mode-col ${isHighlighted ? 'chosen' : ''}`}
                  >
                    <span className="matrix-col-title">{col.label}</span>
                    <span className="matrix-head-pills">
                      {isLowerNetFlight ? (
                        <span className="matrix-lower-net-pill">Lower Net</span>
                      ) : null}
                      {isExplicitChosen ? (
                        <span className="matrix-chosen-pill">CHOSEN</span>
                      ) : null}
                    </span>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="matrix-metric-label">Route / Carrier</td>
              {columnOrder.map((col) => (
                <td key={col.mode} className="matrix-mode-cell">
                  <div className="matrix-primary-text">
                    {col.noMatchingFlightsLabel ?? col.carrierSummaryLabel}
                  </div>
                  <div className="matrix-sub-tag">
                    {col.mode !== 'drive' &&
                    flightsDatesMismatch &&
                    col.fareProvenanceLabel === 'LIVE · GOOGLE FLIGHTS'
                      ? `STALE · PRIOR DATES (${flightsData!.outboundDate})`
                      : col.fareProvenanceLabel}
                  </div>
                  {col.mode === 'fly_budget' && !col.noMatchingFlightsLabel && col.budgetSlotNotice ? (
                    <div id="budget-slot-notice" className="matrix-sub-note">
                      {col.budgetSlotNotice}
                    </div>
                  ) : null}
                  {col.mode === 'fly_budget' && flightSelection.budgetMoreExpensive ? (
                    <div id="budget-more-expensive-notice" className="budget-alert-inline">
                      <span>
                        Costs {budgetMoreExpensiveAmountLabel} more than Standard after bags/seats
                      </span>
                      <button
                        id="btn-switch-to-standard"
                        type="button"
                        className="btn-link budget-switch-btn"
                        onClick={handleSwitchToStandard}
                      >
                        Switch to Standard
                      </button>
                    </div>
                  ) : null}
                </td>
              ))}
            </tr>
            <tr>
              <td className="matrix-metric-label">Gross Cash (RT total)</td>
              <td id="drive-gross-total" className="matrix-num">
                {formatUsd(driveCol.grossCashOutOfPocketUsd)}
              </td>
              <td id="budget-gross-total" className="matrix-num">
                {budgetCol.noMatchingFlightsLabel
                  ? '—'
                  : formatUsd(budgetCol.grossCashOutOfPocketUsd)}
              </td>
              <td id="standard-gross-total" className="matrix-num">
                {standardCol.noMatchingFlightsLabel
                  ? '—'
                  : formatUsd(standardCol.grossCashOutOfPocketUsd)}
              </td>
            </tr>
            <tr className="matrix-subtotal-row">
              <td className="matrix-metric-label">Post-Credit Cash (RT total)</td>
              <td id="drive-cash-total" className="matrix-num">
                {formatUsd(driveCol.postCreditCashOutOfPocketUsd)}
              </td>
              <td id="budget-cash-total" className="matrix-num">
                {budgetCol.noMatchingFlightsLabel
                  ? '—'
                  : formatUsd(budgetCol.postCreditCashOutOfPocketUsd)}
              </td>
              <td id="standard-cash-total" className="matrix-num">
                {standardCol.noMatchingFlightsLabel
                  ? '—'
                  : formatUsd(standardCol.postCreditCashOutOfPocketUsd)}
              </td>
            </tr>
            <tr className="matrix-net-row">
              <td className="matrix-metric-label">Net Effective Cost (RT total)</td>
              <td id="drive-net-total" className="matrix-num matrix-hero-num">
                <div>{formatUsd(driveCol.netEffectiveCostUsd)}</div>
                {trip.travelers === 2 ? (
                  <div className="matrix-sub-note">
                    {formatUsd(driveCol.netEffectiveCostUsd / 2)}/ea
                  </div>
                ) : null}
              </td>
              <td id="budget-net-total" className="matrix-num matrix-hero-num">
                {budgetCol.noMatchingFlightsLabel ? (
                  '—'
                ) : (
                  <>
                    <div>{formatUsd(budgetCol.netEffectiveCostUsd)}</div>
                    {trip.travelers === 2 ? (
                      <div className="matrix-sub-note">
                        {formatUsd(budgetCol.netEffectiveCostUsd / 2)}/ea
                      </div>
                    ) : null}
                  </>
                )}
              </td>
              <td id="standard-net-total" className="matrix-num matrix-hero-num">
                {standardCol.noMatchingFlightsLabel ? (
                  '—'
                ) : (
                  <>
                    <div>{formatUsd(standardCol.netEffectiveCostUsd)}</div>
                    {trip.travelers === 2 ? (
                      <div className="matrix-sub-note">
                        {formatUsd(standardCol.netEffectiveCostUsd / 2)}/ea
                      </div>
                    ) : null}
                  </>
                )}
              </td>
            </tr>
            <tr>
              <td className="matrix-metric-label">Door-to-Door Time</td>
              {columnOrder.map((col) => {
                if (col.noMatchingFlightsLabel) {
                  return (
                    <td key={col.mode} className="matrix-num">
                      <div>—</div>
                      <div className="matrix-sub-note">{col.noMatchingFlightsLabel}</div>
                    </td>
                  );
                }
                const lowestNetCol = findLowestNetColumn(columnOrder);
                const compactTradeoff = formatCompactTradeoffLabel(col, lowestNetCol, driveCol);
                return (
                  <td key={col.mode} className="matrix-num">
                    <div>
                      {col.mode === 'drive'
                        ? `${formatHours(col.totalTravelHours)} RT`
                        : `${formatHours(col.totalTravelHours)} RT door-to-door`}
                    </div>
                    {col.mode === 'drive' && driveBreakdownLine ? (
                      <div id="drive-time-breakdown-line" className="matrix-sub-note">
                        {driveBreakdownLine}
                      </div>
                    ) : (
                      <div className="matrix-sub-note">{formatEachWayHours(col.totalTravelHours)}</div>
                    )}
                    {col.mode === 'drive' && drive.includeEnRouteStop ? (
                      <div className="matrix-sub-note">
                        + 2 overnight stops (driving/rest hrs only)
                      </div>
                    ) : null}
                    {compactTradeoff ? (
                      <div
                        className={`matrix-sub-note ${
                          compactTradeoff === 'Cheaper & faster' ? 'text-savings' : ''
                        }`}
                      >
                        {compactTradeoff}
                      </div>
                    ) : null}
                  </td>
                );
              })}
            </tr>
            <tr>
              <td className="matrix-metric-label">Fare + Bags + Seats / Road</td>
              {columnOrder.map((col) => (
                <td key={col.mode} className="matrix-num">
                  {col.noMatchingFlightsLabel ? (
                    <span>—</span>
                  ) : (
                    <>
                      <div>{summarizeBagAndParking(col)}</div>
                      {col.checkedBagWaiverLabel ? (
                        <div className="matrix-sub-note text-savings">
                          {col.checkedBagWaiverLabel}
                        </div>
                      ) : null}
                    </>
                  )}
                </td>
              ))}
            </tr>
            <tr className="matrix-choice-row">
              <td className="matrix-metric-label">Preference</td>
              {columnOrder.map((col) => {
                const isChosen = chosenMode === col.mode;
                return (
                  <td key={col.mode} className="matrix-num">
                    <div className="matrix-action-stack">
                      <button
                        id={`btn-choose-${col.mode}`}
                        type="button"
                        className={`btn btn-sm matrix-choose-btn ${isChosen ? 'btn-primary' : ''}`}
                        onClick={() => onChooseMode(col.mode)}
                      >
                        <span className="desktop-only-label">
                          {isChosen ? 'Chosen' : 'Choose This Option'}
                        </span>
                        <span className="mobile-only-label">
                          {isChosen ? 'Chosen' : 'Choose'}
                        </span>
                      </button>
                      <button
                        type="button"
                        className="btn-link"
                        style={{ fontSize: '0.75rem' }}
                        onClick={() => onSelectModeTab(col.mode)}
                      >
                        {activeModeTab === col.mode ? 'Editing' : 'Edit'}
                      </button>
                    </div>
                  </td>
                );
              })}
            </tr>
          </tbody>
        </table>
      </section>

      {/* Single Clean NYT Horizontal Stacked Comparison Bar */}
      <section className="nyt-chart-block">
        <div className="nyt-chart-header">
          <h3 className="sub-section-title" style={{ fontSize: '1.1rem' }}>
            Cash Breakdown &amp; Points/Credit Offsets
          </h3>
          <div className="nyt-legend">
            <span className="nyt-legend-item">
              <span className="nyt-swatch" style={{ backgroundColor: 'var(--series-transport)' }} />
              Base Transport
            </span>
            <span className="nyt-legend-item">
              <span className="nyt-swatch" style={{ backgroundColor: 'var(--series-fees)' }} />
              Bags / Tolls / Seats
            </span>
            <span className="nyt-legend-item">
              <span className="nyt-swatch" style={{ backgroundColor: 'var(--series-ground)' }} />
              Ground / Parking
            </span>
            <span className="nyt-legend-item">
              <span className="nyt-swatch" style={{ backgroundColor: 'var(--series-lodging)' }} />
              Lodging Cash
            </span>
          </div>
        </div>

        <div className="nyt-bar-rows tabular-nums">
          {columnOrder.map((col) => {
            if (col.noMatchingFlightsLabel) {
              return (
                <div key={col.mode} className="nyt-bar-row">
                  <div className="nyt-bar-label">
                    {col.label}
                    <div style={{ fontSize: '0.78rem', fontWeight: 400, color: 'var(--ink-secondary)' }}>
                      —
                    </div>
                  </div>
                  <div className="nyt-bar-track" aria-label={`${col.label} no matching flights`} />
                  <div className="nyt-bar-figures">
                    <span style={{ color: 'var(--ink-secondary)' }}>{col.noMatchingFlightsLabel}</span>
                  </div>
                </div>
              );
            }
            const pct = (val: number) => `${Math.max(0, (val / maxGrossBar) * 100).toFixed(2)}%`;
            const offsetTotal =
              col.surpassCreditAppliedUsd +
              col.fnbCashOffsetAppliedUsd +
              col.totalPointsEarnedValueUsd;

            return (
              <div key={col.mode} className="nyt-bar-row">
                <div className="nyt-bar-label">
                  {col.label}
                  <div style={{ fontSize: '0.78rem', fontWeight: 400, color: 'var(--ink-secondary)' }}>
                    {formatHours(col.totalTravelHours)}
                  </div>
                </div>

                <div className="nyt-bar-track" aria-label={`${col.label} cost segments`}>
                  {col.baseTransportUsd > 0 ? (
                    <div
                      className="nyt-bar-seg"
                      style={{
                        width: pct(col.baseTransportUsd),
                        backgroundColor: 'var(--series-transport)',
                      }}
                      title={`Base Transport: ${formatUsd(col.baseTransportUsd, 2)}`}
                    >
                      {col.baseTransportUsd / maxGrossBar > 0.1 ? formatUsd(col.baseTransportUsd) : ''}
                    </div>
                  ) : null}
                  {col.ancillaryFeesUsd > 0 ? (
                    <div
                      className="nyt-bar-seg"
                      style={{
                        width: pct(col.ancillaryFeesUsd),
                        backgroundColor: 'var(--series-fees)',
                      }}
                      title={`Bags / Tolls / Seats: ${formatUsd(col.ancillaryFeesUsd, 2)}`}
                    >
                      {col.ancillaryFeesUsd / maxGrossBar > 0.1 ? formatUsd(col.ancillaryFeesUsd) : ''}
                    </div>
                  ) : null}
                  {col.groundAndParkingUsd > 0 ? (
                    <div
                      className="nyt-bar-seg"
                      style={{
                        width: pct(col.groundAndParkingUsd),
                        backgroundColor: 'var(--series-ground)',
                      }}
                      title={`Ground / Parking: ${formatUsd(col.groundAndParkingUsd, 2)}`}
                    >
                      {col.groundAndParkingUsd / maxGrossBar > 0.1
                        ? formatUsd(col.groundAndParkingUsd)
                        : ''}
                    </div>
                  ) : null}
                  {col.hotelCashAfterCreditUsd > 0 ? (
                    <div
                      className="nyt-bar-seg lodging"
                      style={{
                        width: pct(col.hotelCashAfterCreditUsd),
                        backgroundColor: 'var(--series-lodging)',
                      }}
                      title={`Lodging Cash: ${formatUsd(col.hotelCashAfterCreditUsd, 2)}`}
                    >
                      {col.hotelCashAfterCreditUsd / maxGrossBar > 0.1
                        ? formatUsd(col.hotelCashAfterCreditUsd)
                        : ''}
                    </div>
                  ) : null}
                </div>

                <div className="nyt-bar-figures">
                  <strong>Net {formatUsd(col.netEffectiveCostUsd)}</strong>{' '}
                  <span style={{ color: 'var(--ink-secondary)' }}>
                    (Cash {formatUsd(col.postCreditCashOutOfPocketUsd)} |{' '}
                    <span className="text-savings">-{formatUsd(offsetTotal)}</span> offset)
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Tabbed Mode Detail Editor */}
      <section className="sub-section">
        <div className="detail-tabs-bar" role="tablist" aria-label="Mode Detail Editors">
          {columnOrder.map((col) => (
            <button
              key={col.mode}
              id={`detail-tab-${col.mode}`}
              type="button"
              role="tab"
              aria-selected={activeModeTab === col.mode}
              className={`detail-tab-btn ${activeModeTab === col.mode ? 'active' : ''}`}
              onClick={() => onSelectModeTab(col.mode)}
            >
              {col.label} Details
            </button>
          ))}
        </div>

        <div className="detail-editor-grid">
          <div className="detail-controls-col tabular-nums">
            {activeModeTab === 'drive' ? (
              <>
                <div className="ledger-group-label" style={{ paddingTop: 0 }}>
                  Vehicle, Fuel &amp; Road Parameters
                </div>

                {assumptions.useIrsStandardRate ? (
                  <div className="ledger-row">
                    <div className="ledger-row-label">
                      <span>IRS Mileage Allowance (IR-2026-29)</span>
                      <span className="ledger-row-sub">
                        {trip.roundTripMiles} mi × ${assumptions.irsPerMileRate.toFixed(2)}/mi (fuel +
                        depreciation combined)
                      </span>
                    </div>
                    <span className="ledger-row-val">{formatUsd(driveCol.baseTransportUsd, 2)}</span>
                  </div>
                ) : (
                  <>
                    <div className="ledger-row">
                      <div className="ledger-row-label">
                        <span>
                          Fuel ({trip.roundTripMiles} mi / {assumptions.vehicleMpg} MPG)
                        </span>
                        <span className="ledger-row-sub">
                          {wallet.amexHiltonSurpass && hilton.payWithSurpassCard
                            ? '6x U.S. Gas on Surpass'
                            : 'Gas pump estimate'}
                        </span>
                      </div>
                      <span className="ledger-row-val">
                        {formatUsd(
                          (trip.roundTripMiles / Math.max(1, assumptions.vehicleMpg)) *
                            assumptions.gasPricePerGallon,
                          2,
                        )}
                      </span>
                    </div>

                    <div className="ledger-row">
                      <div className="ledger-row-label">
                        <span>Vehicle Wear &amp; Tear</span>
                        <span className="ledger-row-sub">
                          {assumptions.includeWearAndTear
                            ? `$${assumptions.perMileMaintenanceRate.toFixed(2)}/mi maintenance`
                            : 'Disabled in Trip Setup'}
                        </span>
                      </div>
                      <span className="ledger-row-val">
                        {formatUsd(
                          assumptions.includeWearAndTear
                            ? trip.roundTripMiles * assumptions.perMileMaintenanceRate
                            : 0,
                          2,
                        )}
                      </span>
                    </div>
                  </>
                )}

                <div className="ledger-row">
                  <label className="ledger-row-label" htmlFor="input-drive-tolls">
                    <span>Tolls &amp; Road Fees (RT)</span>
                    <span className="ledger-row-sub">3x Surpass eligible</span>
                  </label>
                  <NumericInput
                    id="input-drive-tolls"
                    className="inline-num"
                    value={drive.tollsUsd}
                    prefix="$"
                    onChange={(val) => onUpdateDrive({ tollsUsd: val })}
                  />
                </div>

                <div className="toggle-row">
                  <div className="toggle-label-group">
                    <span className="toggle-title">+1 Overnight Stop Each Way</span>
                    <span className="toggle-desc">
                      {drive.includeEnRouteStop
                        ? `2 nights RT (${formatUsd(drive.enRouteHotelUsd * 2)} lodging + ${formatUsd(drive.enRouteMealsUsd * 2)} meals)`
                        : 'Optional 1 night outbound + 1 night return'}
                    </span>
                  </div>
                  <button
                    id="toggle-drive-enroute"
                    type="button"
                    role="switch"
                    aria-checked={drive.includeEnRouteStop}
                    className={`switch-btn ${drive.includeEnRouteStop ? 'on' : ''}`}
                    onClick={() =>
                      onUpdateDrive({ includeEnRouteStop: !drive.includeEnRouteStop })
                    }
                  >
                    <span className="switch-thumb" />
                  </button>
                </div>

                {drive.includeEnRouteStop ? (
                  <>
                    <div className="ledger-row">
                      <label className="ledger-row-label" htmlFor="input-drive-enroute-hotel">
                        <span>Nightly Stopover Lodging (×2 RT)</span>
                        <span className="ledger-row-sub">
                          {formatUsd(drive.enRouteHotelUsd * 2)} round-trip · 3x Surpass
                        </span>
                      </label>
                      <NumericInput
                        id="input-drive-enroute-hotel"
                        className="inline-num"
                        value={drive.enRouteHotelUsd}
                        prefix="$"
                        onChange={(val) => onUpdateDrive({ enRouteHotelUsd: val })}
                      />
                    </div>
                    <div className="ledger-row">
                      <label className="ledger-row-label" htmlFor="input-drive-enroute-meals">
                        <span>Meal Estimate (party / stop, ×2 RT)</span>
                        <span className="ledger-row-sub">
                          {formatUsd(drive.enRouteMealsUsd * 2)} round-trip · 6x Dining
                        </span>
                      </label>
                      <NumericInput
                        id="input-drive-enroute-meals"
                        className="inline-num"
                        value={drive.enRouteMealsUsd}
                        prefix="$"
                        onChange={(val) => onUpdateDrive({ enRouteMealsUsd: val })}
                      />
                    </div>
                  </>
                ) : null}

                <div className="ledger-row">
                  <label className="ledger-row-label" htmlFor="input-drive-parking">
                    <span>Destination Parking ({trip.nights}n)</span>
                  </label>
                  <NumericInput
                    id="input-drive-parking"
                    className="inline-num"
                    value={drive.dailyDestinationParkingUsd}
                    prefix="$"
                    suffix="/nt"
                    onChange={(val) => onUpdateDrive({ dailyDestinationParkingUsd: val })}
                  />
                </div>

                <div className="ledger-row">
                  <label className="ledger-row-label" htmlFor="input-drive-speed">
                    <span>Driving Time Source</span>
                    <button
                      type="button"
                      className="btn-link"
                      style={{ textAlign: 'left', fontSize: '0.78rem' }}
                      onClick={() =>
                        onUpdateDrive({ autoCalcHoursFromSpeed: !drive.autoCalcHoursFromSpeed })
                      }
                    >
                      {drive.autoCalcHoursFromSpeed
                        ? 'Auto by speed (switch to routed hrs)'
                        : `Routed ${drive.manualDrivingHoursRT.toFixed(1)}h (switch to MPH)`}
                    </button>
                  </label>
                  {drive.autoCalcHoursFromSpeed ? (
                    <NumericInput
                      id="input-drive-speed"
                      className="inline-num"
                      value={drive.avgSpeedMph}
                      min={15}
                      max={85}
                      suffix="mph"
                      onChange={(val) =>
                        onUpdateDrive({ avgSpeedMph: Math.max(10, val) })
                      }
                    />
                  ) : (
                    <NumericInput
                      id="input-drive-manual-hours"
                      className="inline-num"
                      value={drive.manualDrivingHoursRT}
                      min={0}
                      decimals={1}
                      suffix="hrs"
                      onChange={(val) => onUpdateDrive({ manualDrivingHoursRT: val })}
                    />
                  )}
                </div>

                {driveBreakdownLine ? (
                  <div
                    id="drive-details-breakdown-line"
                    className="field-hint tabular-nums"
                    style={{ padding: '0.45rem 0', borderBottom: '1px solid var(--rule-hairline)' }}
                  >
                    {driveBreakdownLine}
                  </div>
                ) : null}

                <div className="rate-links-stack">
                  <a
                    id="link-google-maps-route"
                    className="external-rate-link"
                    href={googleMapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    View Route &amp; Tolls on Google Maps →
                  </a>
                  <a
                    id="link-aaa-gas"
                    className="external-rate-link"
                    href={aaaGasUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Check State Gas Averages (AAA) →
                  </a>
                </div>
              </>
            ) : activeModeTab === 'fly_budget' ? (
              <>
                {flightSelection.budgetMoreExpensive ? (
                  <div
                    id="budget-detail-more-expensive-notice"
                    className="editorial-note champagne tabular-nums"
                    style={{
                      marginBottom: '0.85rem',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '0.5rem 0.85rem',
                      flexWrap: 'wrap',
                    }}
                  >
                    <span>
                      Costs {budgetMoreExpensiveAmountLabel} more than Standard after bags/seats
                    </span>
                    <button
                      id="btn-detail-switch-to-standard"
                      type="button"
                      className="btn btn-sm"
                      onClick={handleSwitchToStandard}
                    >
                      Switch to Standard
                    </button>
                  </div>
                ) : null}

                {renderLiveItineraryPicker(
                  'budget',
                  flightsData?.budgetItineraries ?? [],
                  flyBudget.selectedItineraryId,
                )}

                <div className="ledger-row">
                  <label className="ledger-row-label" htmlFor="select-budget-carrier">
                    <span>Budget / Basic Carrier</span>
                    <span className="ledger-row-sub">Auto-loads airline bag/seat tariff</span>
                  </label>
                  <select
                    id="select-budget-carrier"
                    className="select-control"
                    style={{ width: 'auto', minWidth: '175px' }}
                    value={flyBudget.carrierId}
                    onChange={(e) =>
                      onUpdateFlyBudget({ carrierId: e.target.value as CarrierId })
                    }
                  >
                    {BUDGET_CARRIER_ORDER.map((id) => (
                      <option key={id} value={id}>
                        {AIRLINE_FEE_PROFILES[id].name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="ledger-row">
                  <label className="ledger-row-label" htmlFor="input-budget-fare">
                    <span>RT Airfare / Person ({flyBudget.fareSource === 'live_serpapi' ? 'Live' : 'Manual'})</span>
                    <span className="ledger-row-sub">
                      {trip.travelers} {trip.travelers === 1 ? 'adult' : 'adults'} total:{' '}
                      {formatUsd(trip.travelers * flyBudget.roundTripFarePerPerson)}
                    </span>
                  </label>
                  <NumericInput
                    id="input-budget-fare"
                    className="inline-num"
                    value={flyBudget.roundTripFarePerPerson}
                    prefix="$"
                    onChange={(val) =>
                      onUpdateFlyBudget({
                        roundTripFarePerPerson: val,
                        fareSource: 'manual',
                      })
                    }
                  />
                </div>

                <div className="toggle-row">
                  <div className="toggle-label-group">
                    <span className="toggle-title">
                      Carry-On Bag ({trip.travelers} {trip.travelers === 1 ? 'traveler' : 'travelers'})
                    </span>
                    <span className="toggle-desc">
                      {budgetCol.carryOnWaiverLabel ? (
                        <strong className="text-savings">{budgetCol.carryOnWaiverLabel}</strong>
                      ) : flyBudget.includeCarryOn ? (
                        `${formatUsd(
                          trip.travelers *
                            (flyBudget.useCarrierDefaultBags
                              ? AIRLINE_FEE_PROFILES[flyBudget.carrierId].carryOnIncludedBasic
                                ? 0
                                : AIRLINE_FEE_PROFILES[flyBudget.carrierId].carryOnFeeRoundTripUsd
                              : flyBudget.roundTripCarryOnFeePerPerson),
                        )} RT`
                      ) : (
                        'Personal item only ($0)'
                      )}
                    </span>
                  </div>
                  <button
                    id="toggle-budget-carryon"
                    type="button"
                    role="switch"
                    aria-checked={flyBudget.includeCarryOn}
                    className={`switch-btn ${flyBudget.includeCarryOn ? 'on' : ''}`}
                    onClick={() => onUpdateFlyBudget({ includeCarryOn: !flyBudget.includeCarryOn })}
                  >
                    <span className="switch-thumb" />
                  </button>
                </div>

                {flyBudget.includeCarryOn && !budgetCol.carryOnWaiverLabel ? (
                  <div className="ledger-row">
                    <label className="ledger-row-label" htmlFor="input-budget-carryon">
                      <span>Carry-On Fee (RT / Person)</span>
                    </label>
                    <NumericInput
                      id="input-budget-carryon"
                      className="inline-num"
                      value={
                        flyBudget.useCarrierDefaultBags
                          ? AIRLINE_FEE_PROFILES[flyBudget.carrierId].carryOnIncludedBasic
                            ? 0
                            : AIRLINE_FEE_PROFILES[flyBudget.carrierId].carryOnFeeRoundTripUsd
                          : flyBudget.roundTripCarryOnFeePerPerson
                      }
                      prefix="$"
                      onChange={(val) =>
                        onUpdateFlyBudget({
                          useCarrierDefaultBags: false,
                          roundTripCarryOnFeePerPerson: val,
                        })
                      }
                    />
                  </div>
                ) : null}

                <div className="toggle-row">
                  <div className="toggle-label-group">
                    <span className="toggle-title">Add 1st Checked Bag</span>
                    <span className="toggle-desc">
                      {budgetCol.checkedBagWaiverLabel ? (
                        <strong className="text-savings">{budgetCol.checkedBagWaiverLabel}</strong>
                      ) : flyBudget.includeCheckedBags ? (
                        'Carrier RT checked bag rate applied'
                      ) : (
                        'No checked bag added'
                      )}
                    </span>
                  </div>
                  <button
                    id="toggle-budget-checked"
                    type="button"
                    role="switch"
                    aria-checked={flyBudget.includeCheckedBags}
                    className={`switch-btn ${flyBudget.includeCheckedBags ? 'on' : ''}`}
                    onClick={() =>
                      onUpdateFlyBudget({ includeCheckedBags: !flyBudget.includeCheckedBags })
                    }
                  >
                    <span className="switch-thumb" />
                  </button>
                </div>

                {flyBudget.includeCheckedBags && !budgetCol.checkedBagWaiverLabel ? (
                  <div className="ledger-row">
                    <label className="ledger-row-label" htmlFor="input-budget-checked">
                      <span>Checked Bag (RT / Person)</span>
                    </label>
                    <NumericInput
                      id="input-budget-checked"
                      className="inline-num"
                      value={
                        flyBudget.useCarrierDefaultBags
                          ? AIRLINE_FEE_PROFILES[flyBudget.carrierId].firstCheckedBagFeeRoundTripUsd
                          : flyBudget.roundTripCheckedBagFeePerPerson
                      }
                      prefix="$"
                      onChange={(val) =>
                        onUpdateFlyBudget({
                          useCarrierDefaultBags: false,
                          roundTripCheckedBagFeePerPerson: val,
                        })
                      }
                    />
                  </div>
                ) : null}

                <div className="ledger-row">
                  <label className="ledger-row-label" htmlFor="input-budget-seat">
                    <span>Seat Selection (RT / Person)</span>
                  </label>
                  <NumericInput
                    id="input-budget-seat"
                    className="inline-num"
                    value={
                      flyBudget.includeSeatSelection
                        ? flyBudget.useCarrierDefaultBags
                          ? AIRLINE_FEE_PROFILES[flyBudget.carrierId]
                              .basicSeatSelectionFeeRoundTripUsd
                          : flyBudget.roundTripSeatFeePerPerson
                        : 0
                    }
                    prefix="$"
                    onChange={(val) =>
                      onUpdateFlyBudget({
                        includeSeatSelection: val > 0,
                        useCarrierDefaultBags: false,
                        roundTripSeatFeePerPerson: val,
                      })
                    }
                  />
                </div>

                <div className="ledger-group-label">Airport Access &amp; Destination Ground</div>

                <div className="ledger-row">
                  <span className="ledger-row-label">Home Access ({originIata || 'Airport'})</span>
                  <div className="segmented">
                    <button
                      type="button"
                      className={`seg-btn ${effectiveBudgetHomeMode === 'parking' ? 'active' : ''}`}
                      onClick={() => onUpdateFlyBudget({ homeAccessMode: 'parking' })}
                    >
                      Parking
                    </button>
                    <button
                      type="button"
                      className={`seg-btn ${effectiveBudgetHomeMode === 'dropoff' ? 'active' : ''}`}
                      onClick={() => onUpdateFlyBudget({ homeAccessMode: 'dropoff' })}
                    >
                      Drop-Off ($0)
                    </button>
                    <button
                      type="button"
                      className={`seg-btn ${effectiveBudgetHomeMode === 'rideshare' ? 'active' : ''}`}
                      onClick={() => onUpdateFlyBudget({ homeAccessMode: 'rideshare' })}
                    >
                      Rideshare
                    </button>
                  </div>
                </div>

                {effectiveBudgetHomeMode === 'dropoff' ? (
                  <div className="ledger-row">
                    <span className="ledger-row-label">
                      <span>Home Airport Drop-Off</span>
                      <span className="ledger-row-sub">Family or friend drop-off &amp; pickup</span>
                    </span>
                    <span className="ledger-row-val text-savings">$0.00</span>
                  </div>
                ) : effectiveBudgetHomeMode === 'parking' ? (
                  <div className="grid-2" style={{ gap: '0.65rem', padding: '0.55rem 0', borderBottom: '1px solid var(--rule-hairline)' }}>
                    <div className="field">
                      <label className="field-label" htmlFor="input-budget-park-days">
                        Parking Days
                      </label>
                      <NumericInput
                        id="input-budget-park-days"
                        value={flyBudget.airportParkingDays}
                        decimals={0}
                        suffix="d"
                        onChange={(val) => onUpdateFlyBudget({ airportParkingDays: val })}
                      />
                    </div>
                    <div className="field">
                      <label className="field-label" htmlFor="input-budget-park-rate">
                        Daily Rate
                      </label>
                      <NumericInput
                        id="input-budget-park-rate"
                        value={flyBudget.airportDailyParkingRate}
                        prefix="$"
                        onChange={(val) => onUpdateFlyBudget({ airportDailyParkingRate: val })}
                      />
                    </div>
                  </div>
                ) : (
                  <div className="ledger-row">
                    <label className="ledger-row-label" htmlFor="input-budget-home-rideshare">
                      <span>Home Rideshare (RT)</span>
                    </label>
                    <NumericInput
                      id="input-budget-home-rideshare"
                      className="inline-num"
                      value={flyBudget.homeAirportRideshareRT}
                      prefix="$"
                      onChange={(val) => onUpdateFlyBudget({ homeAirportRideshareRT: val })}
                    />
                  </div>
                )}

                <div className="ledger-row">
                  <span className="ledger-row-label">Destination ({destIata || 'Ground'})</span>
                  <div className="segmented">
                    <button
                      type="button"
                      className={`seg-btn ${effectiveBudgetDestMode === 'family_pickup' ? 'active' : ''}`}
                      onClick={() => onUpdateFlyBudget({ destGroundMode: 'family_pickup' })}
                    >
                      Family Pickup ($0)
                    </button>
                    <button
                      type="button"
                      className={`seg-btn ${effectiveBudgetDestMode === 'rental' ? 'active' : ''}`}
                      onClick={() => onUpdateFlyBudget({ destGroundMode: 'rental' })}
                    >
                      Rental Car
                    </button>
                    <button
                      type="button"
                      className={`seg-btn ${effectiveBudgetDestMode === 'rideshare' ? 'active' : ''}`}
                      onClick={() => onUpdateFlyBudget({ destGroundMode: 'rideshare' })}
                    >
                      Rideshare
                    </button>
                  </div>
                </div>

                {effectiveBudgetDestMode === 'family_pickup' ? (
                  <div className="ledger-row">
                    <span className="ledger-row-label">
                      <span>Family Pickup / Borrow Car</span>
                      <span className="ledger-row-sub">No rental car or rideshare needed</span>
                    </span>
                    <span className="ledger-row-val text-savings">$0.00</span>
                  </div>
                ) : effectiveBudgetDestMode === 'rideshare' ? (
                  <div className="ledger-row">
                    <label className="ledger-row-label" htmlFor="input-budget-dest-rideshare">
                      <span>Destination Rideshare</span>
                    </label>
                    <NumericInput
                      id="input-budget-dest-rideshare"
                      className="inline-num"
                      value={flyBudget.destRideshareTotal}
                      prefix="$"
                      onChange={(val) => onUpdateFlyBudget({ destRideshareTotal: val })}
                    />
                  </div>
                ) : (
                  <>
                    <div className="toggle-row">
                      <div className="toggle-label-group">
                        <span className="toggle-title">National Emerald Executive (-12%)</span>
                        <span className="toggle-desc">
                          {wallet.amexHiltonSurpass
                            ? `Surpass perk saves ${formatUsd(budgetCol.nationalExecutiveSavingsUsd)}`
                            : 'Enable Amex Surpass in Setup wallet'}
                        </span>
                      </div>
                      <button
                        id="toggle-budget-national"
                        type="button"
                        role="switch"
                        aria-checked={flyBudget.useNationalExecutive && wallet.amexHiltonSurpass}
                        disabled={!wallet.amexHiltonSurpass}
                        className={`switch-btn ${
                          flyBudget.useNationalExecutive && wallet.amexHiltonSurpass ? 'on' : ''
                        }`}
                        onClick={() =>
                          onUpdateFlyBudget({
                            useNationalExecutive: !flyBudget.useNationalExecutive,
                          })
                        }
                      >
                        <span className="switch-thumb" />
                      </button>
                    </div>
                    <div className="grid-2" style={{ gap: '0.65rem', padding: '0.55rem 0', borderBottom: '1px solid var(--rule-hairline)' }}>
                      <div className="field">
                        <label className="field-label" htmlFor="input-budget-rental-rate">
                          Rental / Nt
                        </label>
                        <NumericInput
                          id="input-budget-rental-rate"
                          value={flyBudget.dailyRentalRate}
                          prefix="$"
                          onChange={(val) => onUpdateFlyBudget({ dailyRentalRate: val })}
                        />
                      </div>
                      <div className="field">
                        <label className="field-label" htmlFor="input-budget-rental-tax">
                          Taxes/Fees
                        </label>
                        <NumericInput
                          id="input-budget-rental-tax"
                          value={flyBudget.rentalTaxesFees}
                          prefix="$"
                          onChange={(val) => onUpdateFlyBudget({ rentalTaxesFees: val })}
                        />
                      </div>
                      <div className="field">
                        <label className="field-label" htmlFor="input-budget-rental-fuel">
                          Fuel (6x)
                        </label>
                        <NumericInput
                          id="input-budget-rental-fuel"
                          value={flyBudget.rentalFuelUsd}
                          prefix="$"
                          onChange={(val) => onUpdateFlyBudget({ rentalFuelUsd: val })}
                        />
                      </div>
                      <div className="field">
                        <label className="field-label" htmlFor="input-budget-dest-parking">
                          Hotel Parking / Nt
                        </label>
                        <NumericInput
                          id="input-budget-dest-parking"
                          value={flyBudget.destHotelDailyParking}
                          prefix="$"
                          onChange={(val) => onUpdateFlyBudget({ destHotelDailyParking: val })}
                        />
                      </div>
                    </div>
                  </>
                )}

                <div style={{ paddingTop: '0.65rem' }}>
                  <button
                    type="button"
                    className="disclosure-btn"
                    onClick={() => setShowBudgetTime((prev) => !prev)}
                  >
                    {showBudgetTime
                      ? '- Hide travel time inputs'
                      : `+ Edit travel time (${formatHours(budgetCol.totalTravelHours)})`}
                  </button>

                  {showBudgetTime ? (
                    <div className="grid-2" style={{ gap: '0.65rem', marginTop: '0.55rem' }}>
                      <div className="field">
                        <label className="field-label" htmlFor="input-budget-buffer-hrs">
                          Airport Buffer (RT)
                        </label>
                        <NumericInput
                          id="input-budget-buffer-hrs"
                          value={flyBudget.airportBufferHoursRT}
                          decimals={1}
                          suffix="hrs"
                          onChange={(val) => onUpdateFlyBudget({ airportBufferHoursRT: val })}
                        />
                      </div>
                      <div className="field">
                        <label className="field-label" htmlFor="input-budget-flight-hrs">
                          Air Time (RT)
                        </label>
                        <NumericInput
                          id="input-budget-flight-hrs"
                          value={flyBudget.flightHoursRT}
                          decimals={1}
                          suffix="hrs"
                          onChange={(val) => onUpdateFlyBudget({ flightHoursRT: val })}
                        />
                      </div>
                      <div className="field">
                        <label className="field-label" htmlFor="input-budget-layover-hrs">
                          Layovers (RT)
                        </label>
                        <NumericInput
                          id="input-budget-layover-hrs"
                          value={flyBudget.layoverHoursRT}
                          decimals={1}
                          suffix="hrs"
                          onChange={(val) => onUpdateFlyBudget({ layoverHoursRT: val })}
                        />
                      </div>
                      <div className="field">
                        <label className="field-label" htmlFor="input-budget-ground-hrs">
                          Ground Transfer (RT)
                        </label>
                        <NumericInput
                          id="input-budget-ground-hrs"
                          value={flyBudget.groundTransferHoursRT}
                          decimals={1}
                          suffix="hrs"
                          onChange={(val) => onUpdateFlyBudget({ groundTransferHoursRT: val })}
                        />
                      </div>
                    </div>
                  ) : null}
                </div>
              </>
            ) : (
              <>
                {renderLiveItineraryPicker(
                  'standard',
                  flightsData?.standardItineraries ?? [],
                  flyStandard.selectedItineraryId,
                )}

                <div className="ledger-row">
                  <label className="ledger-row-label" htmlFor="select-standard-carrier">
                    <span>Legacy / Main Cabin Carrier</span>
                    <span className="ledger-row-sub">
                      {AIRLINE_FEE_PROFILES[flyStandard.carrierId].sourceNote}
                    </span>
                  </label>
                  <select
                    id="select-standard-carrier"
                    className="select-control"
                    style={{ width: 'auto', minWidth: '175px' }}
                    value={flyStandard.carrierId}
                    onChange={(e) =>
                      onUpdateFlyStandard({ carrierId: e.target.value as CarrierId })
                    }
                  >
                    {STANDARD_CARRIER_ORDER.map((id) => (
                      <option key={id} value={id}>
                        {AIRLINE_FEE_PROFILES[id].name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="ledger-row">
                  <label className="ledger-row-label" htmlFor="input-standard-fare">
                    <span>Main Cabin RT / Person ({flyStandard.fareSource === 'live_serpapi' ? 'Live' : 'Manual'})</span>
                    <span className="ledger-row-sub">
                      {trip.travelers} {trip.travelers === 1 ? 'adult' : 'adults'} total:{' '}
                      {formatUsd(trip.travelers * flyStandard.roundTripFarePerPerson)}
                    </span>
                  </label>
                  <NumericInput
                    id="input-standard-fare"
                    className="inline-num"
                    value={flyStandard.roundTripFarePerPerson}
                    prefix="$"
                    onChange={(val) =>
                      onUpdateFlyStandard({
                        roundTripFarePerPerson: val,
                        fareSource: 'manual',
                      })
                    }
                  />
                </div>

                <div className="ledger-row">
                  <span className="ledger-row-label">Carry-On &amp; Standard Seat</span>
                  <span className="ledger-row-val text-savings">$0 Included</span>
                </div>

                <div className="toggle-row">
                  <div className="toggle-label-group">
                    <span className="toggle-title">Add 1st Checked Bag</span>
                    <span className="toggle-desc">
                      {standardCol.checkedBagWaiverLabel ? (
                        <strong className="text-savings">
                          {standardCol.checkedBagWaiverLabel} (traveler + companion)
                        </strong>
                      ) : flyStandard.includeCheckedBags ? (
                        `Charged at carrier tariff (${formatUsd(standardCol.ancillaryFeesUsd)} total)`
                      ) : (
                        'Carry-on only ($0 checked bag fee)'
                      )}
                    </span>
                  </div>
                  <button
                    id="toggle-standard-checked"
                    type="button"
                    role="switch"
                    aria-checked={flyStandard.includeCheckedBags}
                    className={`switch-btn ${flyStandard.includeCheckedBags ? 'on' : ''}`}
                    onClick={() =>
                      onUpdateFlyStandard({ includeCheckedBags: !flyStandard.includeCheckedBags })
                    }
                  >
                    <span className="switch-thumb" />
                  </button>
                </div>

                {flyStandard.includeCheckedBags && !standardCol.checkedBagWaiverLabel ? (
                  <div className="ledger-row">
                    <label className="ledger-row-label" htmlFor="input-standard-checked">
                      <span>Checked Bag (RT / Person)</span>
                    </label>
                    <NumericInput
                      id="input-standard-checked"
                      className="inline-num"
                      value={
                        flyStandard.useCarrierDefaultBags
                          ? AIRLINE_FEE_PROFILES[flyStandard.carrierId].firstCheckedBagFeeRoundTripUsd
                          : flyStandard.roundTripCheckedBagFeePerPerson
                      }
                      prefix="$"
                      onChange={(val) =>
                        onUpdateFlyStandard({
                          useCarrierDefaultBags: false,
                          roundTripCheckedBagFeePerPerson: val,
                        })
                      }
                    />
                  </div>
                ) : null}

                <div className="ledger-row">
                  <label className="ledger-row-label" htmlFor="input-standard-seat-upgrade">
                    <span>Seat Upgrade (RT / Person)</span>
                  </label>
                  <NumericInput
                    id="input-standard-seat-upgrade"
                    className="inline-num"
                    value={flyStandard.preferredSeatUpgradePerPerson}
                    prefix="$"
                    onChange={(val) =>
                      onUpdateFlyStandard({ preferredSeatUpgradePerPerson: val })
                    }
                  />
                </div>

                <div className="ledger-group-label">Airport Access &amp; Destination Ground</div>

                <div className="ledger-row">
                  <span className="ledger-row-label">Home Access ({originIata || 'Airport'})</span>
                  <div className="segmented">
                    <button
                      type="button"
                      className={`seg-btn ${effectiveStandardHomeMode === 'parking' ? 'active' : ''}`}
                      onClick={() => onUpdateFlyStandard({ homeAccessMode: 'parking' })}
                    >
                      Parking
                    </button>
                    <button
                      type="button"
                      className={`seg-btn ${effectiveStandardHomeMode === 'dropoff' ? 'active' : ''}`}
                      onClick={() => onUpdateFlyStandard({ homeAccessMode: 'dropoff' })}
                    >
                      Drop-Off ($0)
                    </button>
                    <button
                      type="button"
                      className={`seg-btn ${effectiveStandardHomeMode === 'rideshare' ? 'active' : ''}`}
                      onClick={() => onUpdateFlyStandard({ homeAccessMode: 'rideshare' })}
                    >
                      Rideshare
                    </button>
                  </div>
                </div>

                {effectiveStandardHomeMode === 'dropoff' ? (
                  <div className="ledger-row">
                    <span className="ledger-row-label">
                      <span>Home Airport Drop-Off</span>
                      <span className="ledger-row-sub">Family or friend drop-off &amp; pickup</span>
                    </span>
                    <span className="ledger-row-val text-savings">$0.00</span>
                  </div>
                ) : effectiveStandardHomeMode === 'parking' ? (
                  <div className="grid-2" style={{ gap: '0.65rem', padding: '0.55rem 0', borderBottom: '1px solid var(--rule-hairline)' }}>
                    <div className="field">
                      <label className="field-label" htmlFor="input-standard-park-days">
                        Parking Days
                      </label>
                      <NumericInput
                        id="input-standard-park-days"
                        value={flyStandard.airportParkingDays}
                        decimals={0}
                        suffix="d"
                        onChange={(val) => onUpdateFlyStandard({ airportParkingDays: val })}
                      />
                    </div>
                    <div className="field">
                      <label className="field-label" htmlFor="input-standard-park-rate">
                        Daily Rate
                      </label>
                      <NumericInput
                        id="input-standard-park-rate"
                        value={flyStandard.airportDailyParkingRate}
                        prefix="$"
                        onChange={(val) => onUpdateFlyStandard({ airportDailyParkingRate: val })}
                      />
                    </div>
                  </div>
                ) : (
                  <div className="ledger-row">
                    <label className="ledger-row-label" htmlFor="input-standard-home-rideshare">
                      <span>Home Rideshare (RT)</span>
                    </label>
                    <NumericInput
                      id="input-standard-home-rideshare"
                      className="inline-num"
                      value={flyStandard.homeAirportRideshareRT}
                      prefix="$"
                      onChange={(val) => onUpdateFlyStandard({ homeAirportRideshareRT: val })}
                    />
                  </div>
                )}

                <div className="ledger-row">
                  <span className="ledger-row-label">Destination ({destIata || 'Ground'})</span>
                  <div className="segmented">
                    <button
                      type="button"
                      className={`seg-btn ${effectiveStandardDestMode === 'family_pickup' ? 'active' : ''}`}
                      onClick={() => onUpdateFlyStandard({ destGroundMode: 'family_pickup' })}
                    >
                      Family Pickup ($0)
                    </button>
                    <button
                      type="button"
                      className={`seg-btn ${effectiveStandardDestMode === 'rental' ? 'active' : ''}`}
                      onClick={() => onUpdateFlyStandard({ destGroundMode: 'rental' })}
                    >
                      Rental Car
                    </button>
                    <button
                      type="button"
                      className={`seg-btn ${effectiveStandardDestMode === 'rideshare' ? 'active' : ''}`}
                      onClick={() => onUpdateFlyStandard({ destGroundMode: 'rideshare' })}
                    >
                      Rideshare
                    </button>
                  </div>
                </div>

                {effectiveStandardDestMode === 'family_pickup' ? (
                  <div className="ledger-row">
                    <span className="ledger-row-label">
                      <span>Family Pickup / Borrow Car</span>
                      <span className="ledger-row-sub">No rental car or rideshare needed</span>
                    </span>
                    <span className="ledger-row-val text-savings">$0.00</span>
                  </div>
                ) : effectiveStandardDestMode === 'rideshare' ? (
                  <div className="ledger-row">
                    <label className="ledger-row-label" htmlFor="input-standard-dest-rideshare">
                      <span>Destination Rideshare</span>
                    </label>
                    <NumericInput
                      id="input-standard-dest-rideshare"
                      className="inline-num"
                      value={flyStandard.destRideshareTotal}
                      prefix="$"
                      onChange={(val) => onUpdateFlyStandard({ destRideshareTotal: val })}
                    />
                  </div>
                ) : (
                  <>
                    <div className="toggle-row">
                      <div className="toggle-label-group">
                        <span className="toggle-title">National Emerald Executive (-12%)</span>
                        <span className="toggle-desc">
                          {wallet.amexHiltonSurpass
                            ? `Surpass perk saves ${formatUsd(standardCol.nationalExecutiveSavingsUsd)}`
                            : 'Enable Amex Surpass in Setup wallet'}
                        </span>
                      </div>
                      <button
                        id="toggle-standard-national"
                        type="button"
                        role="switch"
                        aria-checked={flyStandard.useNationalExecutive && wallet.amexHiltonSurpass}
                        disabled={!wallet.amexHiltonSurpass}
                        className={`switch-btn ${
                          flyStandard.useNationalExecutive && wallet.amexHiltonSurpass ? 'on' : ''
                        }`}
                        onClick={() =>
                          onUpdateFlyStandard({
                            useNationalExecutive: !flyStandard.useNationalExecutive,
                          })
                        }
                      >
                        <span className="switch-thumb" />
                      </button>
                    </div>
                    <div className="grid-2" style={{ gap: '0.65rem', padding: '0.55rem 0', borderBottom: '1px solid var(--rule-hairline)' }}>
                      <div className="field">
                        <label className="field-label" htmlFor="input-standard-rental-rate">
                          Rental / Nt
                        </label>
                        <NumericInput
                          id="input-standard-rental-rate"
                          value={flyStandard.dailyRentalRate}
                          prefix="$"
                          onChange={(val) => onUpdateFlyStandard({ dailyRentalRate: val })}
                        />
                      </div>
                      <div className="field">
                        <label className="field-label" htmlFor="input-standard-rental-tax">
                          Taxes/Fees
                        </label>
                        <NumericInput
                          id="input-standard-rental-tax"
                          value={flyStandard.rentalTaxesFees}
                          prefix="$"
                          onChange={(val) => onUpdateFlyStandard({ rentalTaxesFees: val })}
                        />
                      </div>
                      <div className="field">
                        <label className="field-label" htmlFor="input-standard-rental-fuel">
                          Fuel (6x)
                        </label>
                        <NumericInput
                          id="input-standard-rental-fuel"
                          value={flyStandard.rentalFuelUsd}
                          prefix="$"
                          onChange={(val) => onUpdateFlyStandard({ rentalFuelUsd: val })}
                        />
                      </div>
                      <div className="field">
                        <label className="field-label" htmlFor="input-standard-dest-parking">
                          Hotel Parking / Nt
                        </label>
                        <NumericInput
                          id="input-standard-dest-parking"
                          value={flyStandard.destHotelDailyParking}
                          prefix="$"
                          onChange={(val) => onUpdateFlyStandard({ destHotelDailyParking: val })}
                        />
                      </div>
                    </div>
                  </>
                )}

                <div style={{ paddingTop: '0.65rem' }}>
                  <button
                    type="button"
                    className="disclosure-btn"
                    onClick={() => setShowStandardTime((prev) => !prev)}
                  >
                    {showStandardTime
                      ? '- Hide travel time inputs'
                      : `+ Edit travel time (${formatHours(standardCol.totalTravelHours)})`}
                  </button>

                  {showStandardTime ? (
                    <div className="grid-2" style={{ gap: '0.65rem', marginTop: '0.55rem' }}>
                      <div className="field">
                        <label className="field-label" htmlFor="input-standard-buffer-hrs">
                          Airport Buffer (RT)
                        </label>
                        <NumericInput
                          id="input-standard-buffer-hrs"
                          value={flyStandard.airportBufferHoursRT}
                          decimals={1}
                          suffix="hrs"
                          onChange={(val) => onUpdateFlyStandard({ airportBufferHoursRT: val })}
                        />
                      </div>
                      <div className="field">
                        <label className="field-label" htmlFor="input-standard-flight-hrs">
                          Air Time (RT)
                        </label>
                        <NumericInput
                          id="input-standard-flight-hrs"
                          value={flyStandard.flightHoursRT}
                          decimals={1}
                          suffix="hrs"
                          onChange={(val) => onUpdateFlyStandard({ flightHoursRT: val })}
                        />
                      </div>
                      <div className="field">
                        <label className="field-label" htmlFor="input-standard-conn-hrs">
                          Connections (RT)
                        </label>
                        <NumericInput
                          id="input-standard-conn-hrs"
                          value={flyStandard.connectionHoursRT}
                          decimals={1}
                          suffix="hrs"
                          onChange={(val) => onUpdateFlyStandard({ connectionHoursRT: val })}
                        />
                      </div>
                      <div className="field">
                        <label className="field-label" htmlFor="input-standard-ground-hrs">
                          Ground Transfer (RT)
                        </label>
                        <NumericInput
                          id="input-standard-ground-hrs"
                          value={flyStandard.groundTransferHoursRT}
                          decimals={1}
                          suffix="hrs"
                          onChange={(val) => onUpdateFlyStandard({ groundTransferHoursRT: val })}
                        />
                      </div>
                    </div>
                  ) : null}
                </div>
              </>
            )}
          </div>

          <div className="detail-ledger-col">
            {renderLedgerReconciliation(activeCol)}
          </div>
        </div>
      </section>

      <StepNavFooter
        currentTab="compare"
        lodgingMode={trip.lodgingMode}
        onGoToTab={onGoToTab}
      />
    </div>
  );
}
