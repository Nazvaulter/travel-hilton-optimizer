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
  getActiveFlightTierLabel,
  getActiveFlyColumn,
  getBudgetVsStandardHint,
  isFlightColumnPriced,
  type FlightTierSelectionSummary,
} from '../state/useOptimizerState';
import type {
  CarrierId,
  DriveInputs,
  FlightFareTier,
  FlightsApiResponse,
  FlyBudgetInputs,
  FlyGroundInputs,
  FlyStandardInputs,
  LiveFlightItinerary,
  OptimizerResults,
  OptimizerState,
  SerpQuotaExceededPayload,
  TabId,
  TopLevelTravelMode,
  TravelModeResult,
  TripBasics,
} from '../types/optimizer';
import {
  RETURN_FLIGHT_TIMES_FALLBACK,
  formatLiveItineraryScheduleLine,
} from '../utils/flightItinerary';
import {
  formatNoMatchingFlightsLabel,
  normalizeMaxStops,
} from '../utils/flightStopFilter';
import {
  formatCpp,
  formatHours,
  formatPoints,
  formatReceiptPointsEarnNote,
  formatTransportReceiptHeader,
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
  activeModeTab: TopLevelTravelMode;
  onSelectModeTab: (mode: TopLevelTravelMode) => void;
  onChooseMode: (mode: TopLevelTravelMode) => void;
  onSelectFlightFareTier: (tier: FlightFareTier) => void;
  onSwitchToStandard?: () => void;
  onUpdateTrip: (patch: Partial<TripBasics>) => void;
  onUpdateDrive: (patch: Partial<DriveInputs>) => void;
  onUpdateFlyGround: (patch: Partial<FlyGroundInputs>) => void;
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

function formatZeroReceiptLineLabel(line: { key: string; label: string; note?: string }): string {
  if (line.key === 'wear_and_tear') return 'Wear & tear (off)';
  if (line.key === 'personal_item') return 'Personal item';
  if (line.key === 'included_carryon_seat') return 'Carry-on & standard seat';
  if (line.key === 'checked_bag') return 'Checked bags (not added)';
  if (line.key === 'carry_on') return 'Carry-on bag';
  if (line.key === 'seat_fees') return 'Seat selection';
  if (line.key === 'dest_parking') return 'Destination parking';
  if (line.key === 'dest_hotel_parking') return 'Hotel parking';
  if (line.key === 'home_access') return 'Airport drop-off';
  if (line.key === 'dest_family_pickup') return 'Family pickup';
  if (line.key === 'tolls') return 'Tolls';
  return line.label;
}

export function Tab2CostEngine({
  state,
  results,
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
  onSelectFlightFareTier,
  onUpdateTrip,
  onUpdateDrive,
  onUpdateFlyGround,
  onUpdateFlyBudget,
  onUpdateFlyStandard,
  onApplyFlightItinerary,
  onGoToTab,
}: Tab2CostEngineProps) {
  const [showBudgetTime, setShowBudgetTime] = useState(false);
  const [showStandardTime, setShowStandardTime] = useState(false);
  const [showDriveExtras, setShowDriveExtras] = useState(false);
  const [showFlyExtras, setShowFlyExtras] = useState(false);

  const {
    trip,
    assumptions,
    drive,
    flyGround,
    flyBudget,
    flyStandard,
    hilton,
    wallet,
    chosenMode,
    flightFareTier,
  } = state;
  const isFamilyStay = trip.lodgingMode === 'family';
  const maxStops = normalizeMaxStops(trip.maxStops);
  const noMatchStopLabel = formatNoMatchingFlightsLabel(maxStops);

  const driveCol = results.columns.drive;
  const budgetCol = results.columns.fly_budget;
  const standardCol = results.columns.fly_standard;
  const activeFlyCol = getActiveFlyColumn(state, results);
  const activeTierLabel = getActiveFlightTierLabel(flightFareTier);
  const activeFlyUnavailable = !isFlightColumnPriced(activeFlyCol);
  const budgetVsStandardHint = getBudgetVsStandardHint(results);
  const driveBreakdownLine = formatDriveBreakdownLine(driveCol);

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

  const twoColEntries: Array<{
    topMode: TopLevelTravelMode;
    heading: string;
    sublabel: string | null;
    col: TravelModeResult;
  }> = [
    { topMode: 'drive', heading: 'DRIVE', sublabel: null, col: driveCol },
    { topMode: 'fly', heading: 'FLY', sublabel: activeTierLabel, col: activeFlyCol },
  ];

  const comparableCols = twoColEntries
    .map((entry) => entry.col)
    .filter((c) => isFlightColumnPriced(c) || c.mode === 'drive');

  const maxGrossBar = Math.max(
    1,
    ...comparableCols.map((c) => c.transportSubtotalUsd + c.hotelCashAfterCreditUsd),
  );

  const lowestNetCol = findLowestNetColumn(comparableCols);
  const activeCol = activeModeTab === 'drive' ? driveCol : activeFlyCol;

  const summarizeBagAndParking = (col: TravelModeResult): string => {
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

  const renderSharedGroundControls = () => (
    <>
      <div className="ledger-group-label">Airport Access &amp; Destination Ground</div>

      <div className="ledger-row ledger-row--segmented">
        <span className="ledger-row-label">Home Access ({originIata || 'Airport'})</span>
        <div className="segmented" role="group" aria-label="Home airport access">
          <button
            id="btn-step2-home-parking"
            type="button"
            className={`seg-btn ${flyGround.homeAccessMode === 'parking' ? 'active' : ''}`}
            onClick={() => onUpdateFlyGround({ homeAccessMode: 'parking' })}
          >
            Parking
          </button>
          <button
            id="btn-step2-home-dropoff"
            type="button"
            className={`seg-btn ${flyGround.homeAccessMode === 'dropoff' ? 'active' : ''}`}
            onClick={() => onUpdateFlyGround({ homeAccessMode: 'dropoff' })}
          >
            Drop-Off ($0)
          </button>
          <button
            id="btn-step2-home-rideshare"
            type="button"
            className={`seg-btn ${flyGround.homeAccessMode === 'rideshare' ? 'active' : ''}`}
            onClick={() => onUpdateFlyGround({ homeAccessMode: 'rideshare' })}
          >
            Rideshare
          </button>
        </div>
      </div>

      {flyGround.homeAccessMode === 'dropoff' ? (
        <div className="ledger-row">
          <span className="ledger-row-label">
            <span>Home Airport Drop-Off</span>
            <span className="ledger-row-sub">Family or friend drop-off &amp; pickup</span>
          </span>
          <span className="ledger-row-val text-savings">$0.00</span>
        </div>
      ) : flyGround.homeAccessMode === 'parking' ? (
        <div
          className="grid-2"
          style={{
            gap: '0.65rem',
            padding: '0.55rem 0',
            borderBottom: '1px solid var(--rule-hairline)',
          }}
        >
          <div className="field">
            <label className="field-label" htmlFor="input-fly-park-days">
              Parking Days
            </label>
            <NumericInput
              id="input-fly-park-days"
              value={flyGround.airportParkingDays}
              decimals={0}
              suffix="days"
              onChange={(val) => onUpdateFlyGround({ airportParkingDays: val })}
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="input-fly-park-rate">
              Daily Rate
            </label>
            <NumericInput
              id="input-fly-park-rate"
              value={flyGround.airportDailyParkingRate}
              prefix="$"
              onChange={(val) => onUpdateFlyGround({ airportDailyParkingRate: val })}
            />
          </div>
        </div>
      ) : (
        <div className="ledger-row">
          <label className="ledger-row-label" htmlFor="input-fly-home-rideshare">
            <span>Home Rideshare (RT)</span>
          </label>
          <NumericInput
            id="input-fly-home-rideshare"
            className="inline-num"
            value={flyGround.homeAirportRideshareRT}
            prefix="$"
            onChange={(val) => onUpdateFlyGround({ homeAirportRideshareRT: val })}
          />
        </div>
      )}

      <div className="ledger-row ledger-row--segmented">
        <span className="ledger-row-label">Destination ({destIata || 'Ground'})</span>
        <div className="segmented" role="group" aria-label="Destination ground transport">
          <button
            id="btn-step2-dest-family-pickup"
            type="button"
            className={`seg-btn ${flyGround.destGroundMode === 'family_pickup' ? 'active' : ''}`}
            onClick={() => onUpdateFlyGround({ destGroundMode: 'family_pickup' })}
          >
            Family Pickup ($0)
          </button>
          <button
            id="btn-step2-dest-rental"
            type="button"
            className={`seg-btn ${flyGround.destGroundMode === 'rental' ? 'active' : ''}`}
            onClick={() => onUpdateFlyGround({ destGroundMode: 'rental' })}
          >
            Rental Car
          </button>
          <button
            id="btn-step2-dest-rideshare"
            type="button"
            className={`seg-btn ${flyGround.destGroundMode === 'rideshare' ? 'active' : ''}`}
            onClick={() => onUpdateFlyGround({ destGroundMode: 'rideshare' })}
          >
            Rideshare
          </button>
        </div>
      </div>

      {flyGround.destGroundMode === 'family_pickup' ? (
        <div className="ledger-row">
          <span className="ledger-row-label">
            <span>Family Pickup / Borrow Car</span>
            <span className="ledger-row-sub">No rental car or rideshare needed</span>
          </span>
          <span className="ledger-row-val text-savings">$0.00</span>
        </div>
      ) : flyGround.destGroundMode === 'rideshare' ? (
        <div className="ledger-row">
          <label className="ledger-row-label" htmlFor="input-fly-dest-rideshare">
            <span>Destination Rideshare</span>
          </label>
          <NumericInput
            id="input-fly-dest-rideshare"
            className="inline-num"
            value={flyGround.destRideshareTotal}
            prefix="$"
            onChange={(val) => onUpdateFlyGround({ destRideshareTotal: val })}
          />
        </div>
      ) : (
        <>
          <div className="toggle-row">
            <div className="toggle-label-group">
              <span className="toggle-title">National Emerald Executive (-12%)</span>
              <span className="toggle-desc">
                {wallet.amexHiltonSurpass
                  ? `Surpass perk saves ${formatUsd(activeFlyCol.nationalExecutiveSavingsUsd)}`
                  : 'Enable Amex Surpass in Setup wallet'}
              </span>
            </div>
            <button
              id="toggle-fly-national"
              type="button"
              role="switch"
              aria-checked={flyGround.useNationalExecutive && wallet.amexHiltonSurpass}
              disabled={!wallet.amexHiltonSurpass}
              className={`switch-btn ${
                flyGround.useNationalExecutive && wallet.amexHiltonSurpass ? 'on' : ''
              }`}
              onClick={() =>
                onUpdateFlyGround({
                  useNationalExecutive: !flyGround.useNationalExecutive,
                })
              }
            >
              <span className="switch-thumb" />
            </button>
          </div>
          <div
            className="grid-2"
            style={{
              gap: '0.65rem',
              padding: '0.55rem 0',
              borderBottom: '1px solid var(--rule-hairline)',
            }}
          >
            <div className="field">
              <label className="field-label" htmlFor="input-fly-rental-rate">
                Rental / Nt
              </label>
              <NumericInput
                id="input-fly-rental-rate"
                value={flyGround.dailyRentalRate}
                prefix="$"
                onChange={(val) => onUpdateFlyGround({ dailyRentalRate: val })}
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="input-fly-rental-tax">
                Taxes/Fees
              </label>
              <NumericInput
                id="input-fly-rental-tax"
                value={flyGround.rentalTaxesFees}
                prefix="$"
                onChange={(val) => onUpdateFlyGround({ rentalTaxesFees: val })}
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="input-fly-rental-fuel">
                Rental Gas
              </label>
              <NumericInput
                id="input-fly-rental-fuel"
                value={flyGround.rentalFuelUsd}
                prefix="$"
                onChange={(val) => onUpdateFlyGround({ rentalFuelUsd: val })}
              />
              <span className="field-hint">Earns 6x on Surpass</span>
            </div>
            {flyGround.destHotelDailyParking > 0 ? (
              <div className="field">
                <label className="field-label" htmlFor="input-fly-dest-parking">
                  Hotel Parking / Nt
                </label>
                <NumericInput
                  id="input-fly-dest-parking"
                  value={flyGround.destHotelDailyParking}
                  prefix="$"
                  suffix="/nt"
                  onChange={(val) => onUpdateFlyGround({ destHotelDailyParking: val })}
                />
              </div>
            ) : null}
          </div>
        </>
      )}
    </>
  );

  const renderLedgerReconciliation = (col: TravelModeResult) => {
    const activeStay = results.hotel.activeStay;
    const isFly = col.mode !== 'drive';
    const transportHeader = formatTransportReceiptHeader(col.mode, activeTierLabel);
    const activeLines = col.lines.filter(
      (line) =>
        line.amountUsd > 0 ||
        line.key === 'base_airfare' ||
        line.key === 'fuel' ||
        line.key === 'irs_mileage' ||
        Boolean(line.note && /waived|free via|card/i.test(line.note)),
    );
    const zeroLines = col.lines.filter((line) => !activeLines.includes(line));

    return (
      <div className="detail-ledger-panel paper-panel tabular-nums" id="step2-receipt-panel">
        {isFly && col.isUnpricedFlight ? (
          <div className="editorial-note champagne" style={{ marginBottom: '0.85rem' }}>
            <strong>Enter airfare or refresh</strong> — Airfare is currently $0. Enter a manual
            quote or click Refresh Live Data above to compare Fly vs. Drive.
          </div>
        ) : null}

        {/* Section 1: Transport */}
        <div className="ledger-group-label" style={{ paddingTop: 0 }}>
          {transportHeader}
        </div>

        {activeLines.map((line) => {
          const earnNote = formatReceiptPointsEarnNote(line);
          return (
            <div key={line.key} className="ledger-row">
              <div className="ledger-row-label">
                <span>{line.label}</span>
                {line.note || earnNote ? (
                  <span className="ledger-row-sub">
                    {line.note ?? ''}
                    {line.note && earnNote ? ' · ' : ''}
                    {earnNote}
                  </span>
                ) : null}
              </div>
              <span className="ledger-row-val">{formatUsd(line.amountUsd, 2)}</span>
            </div>
          );
        })}

        {zeroLines.length > 0 ? (
          <div className="receipt-zero-note" id="step2-receipt-zero-note">
            $0 / included:{' '}
            {zeroLines.map((line) => formatZeroReceiptLineLabel(line)).join(' · ')}
          </div>
        ) : null}

        <div className="ledger-row receipt-subtotal-row">
          <span className="ledger-row-label">
            <strong>Transport Subtotal</strong>
          </span>
          <span className="ledger-row-val">{formatUsd(col.transportSubtotalUsd, 2)}</span>
        </div>

        {/* Section 2: Lodging */}
        <div className="ledger-group-label">2. Lodging</div>

        {isFamilyStay ? (
          <div className="ledger-row">
            <div className="ledger-row-label">
              <span>Staying with Family — $0</span>
              {col.mode === 'drive' && drive.includeEnRouteStop ? (
                <span className="ledger-row-sub">
                  En-route Drive overnight stops remain in Transport above
                </span>
              ) : null}
            </div>
            <span className="ledger-row-val">$0.00</span>
          </div>
        ) : hilton.bookingMode === 'points' ? (
          <>
            <div className="ledger-row">
              <div className="ledger-row-label">
                <span>Points Redeemed ({trip.nights}n Award Stay)</span>
                <span className="ledger-row-sub">
                  {formatPoints(activeStay.totalPointsRedeemed)} ≈{' '}
                  {formatUsd(activeStay.pointsRedeemedValueUsd, 0)} @{' '}
                  {formatCpp(assumptions.pointValuationUsd)}
                  {activeStay.freeNightsApplied > 0
                    ? ` · incl. ${activeStay.freeNightsApplied} 5th Night Free`
                    : ''}
                </span>
              </div>
              <span className="ledger-row-val">
                {formatUsd(activeStay.pointsRedeemedValueUsd, 2)}
              </span>
            </div>
            <div className="ledger-row">
              <div className="ledger-row-label">
                <span>Resort / Destination Fees</span>
                <span className="ledger-row-sub">Waived on all-points stays</span>
              </div>
              <span className="ledger-row-val text-savings">$0.00</span>
            </div>
            {activeStay.grossHotelCashUsd > 0 ? (
              <div className="ledger-row">
                <div className="ledger-row-label">
                  <span>Award Folio / Incidentals</span>
                </div>
                <span className="ledger-row-val">
                  {formatUsd(activeStay.grossHotelCashUsd, 2)}
                </span>
              </div>
            ) : null}
            {activeStay.surpassCreditAppliedUsd > 0 ? (
              <div className="ledger-row">
                <span className="ledger-row-label text-savings">Amex Surpass Hilton Credit</span>
                <span className="ledger-row-val text-savings">
                  -{formatUsd(activeStay.surpassCreditAppliedUsd, 2)}
                </span>
              </div>
            ) : null}
            {activeStay.amortizedCardFeeUsd > 0 ? (
              <div className="ledger-row">
                <span className="ledger-row-label">Amortized Surpass Annual Fee</span>
                <span className="ledger-row-val">
                  {formatUsd(activeStay.amortizedCardFeeUsd, 2)}
                </span>
              </div>
            ) : null}
            {activeStay.fnbCreditValueUsd > 0 ? (
              <div className="ledger-row">
                <div className="ledger-row-label">
                  <span>MyWay F&amp;B / Dining Perk</span>
                  <span className="ledger-row-sub">
                    Lodging perk offset (does not reduce Transport cash)
                  </span>
                </div>
                <span className="ledger-row-val text-savings">
                  -{formatUsd(activeStay.fnbCreditValueUsd, 2)}
                </span>
              </div>
            ) : null}
          </>
        ) : (
          <>
            <div className="ledger-row">
              <div className="ledger-row-label">
                <span>
                  Hotel Cash ({trip.nights}n × {formatUsd(hilton.nightlyCashRate, 0)})
                </span>
                <span className="ledger-row-sub">
                  {hilton.selectedPropertyName || results.hotel.brand.name}
                </span>
              </div>
              <span className="ledger-row-val">{formatUsd(activeStay.roomSubtotalUsd, 2)}</span>
            </div>
            <div className="ledger-row">
              <span className="ledger-row-label">Hotel Taxes ({hilton.taxRatePct}%)</span>
              <span className="ledger-row-val">{formatUsd(activeStay.taxesUsd, 2)}</span>
            </div>
            {activeStay.resortFeesUsd > 0 ? (
              <div className="ledger-row">
                <span className="ledger-row-label">
                  Resort / Destination Fees ({trip.nights}n)
                </span>
                <span className="ledger-row-val">{formatUsd(activeStay.resortFeesUsd, 2)}</span>
              </div>
            ) : null}
            {activeStay.surpassCreditAppliedUsd > 0 ? (
              <div className="ledger-row">
                <span className="ledger-row-label text-savings">Amex Surpass Hilton Credit</span>
                <span className="ledger-row-val text-savings">
                  -{formatUsd(activeStay.surpassCreditAppliedUsd, 2)}
                </span>
              </div>
            ) : null}
            {activeStay.amortizedCardFeeUsd > 0 ? (
              <div className="ledger-row">
                <span className="ledger-row-label">Amortized Surpass Annual Fee</span>
                <span className="ledger-row-val">
                  {formatUsd(activeStay.amortizedCardFeeUsd, 2)}
                </span>
              </div>
            ) : null}
            <div className="ledger-row receipt-subtotal-row">
              <span className="ledger-row-label">
                <strong>Hotel Cash After Surpass Credit</strong>
              </span>
              <span className="ledger-row-val">
                {formatUsd(activeStay.hotelCashAfterCreditUsd + activeStay.amortizedCardFeeUsd, 2)}
              </span>
            </div>
            {activeStay.fnbCreditValueUsd > 0 ? (
              <div className="ledger-row">
                <div className="ledger-row-label">
                  <span>MyWay F&amp;B / Dining Perk</span>
                  <span className="ledger-row-sub">
                    Lodging perk offset (does not reduce Transport cash)
                  </span>
                </div>
                <span className="ledger-row-val text-savings">
                  -{formatUsd(activeStay.fnbCreditValueUsd, 2)}
                </span>
              </div>
            ) : null}
          </>
        )}

        {/* Reconciled Trip Totals */}
        <div
          className="rate-col-foot"
          style={{ marginTop: '0.85rem', padding: '0.85rem 0 0', background: 'transparent' }}
        >
          <div className="foot-line" style={{ color: 'var(--ink-primary)' }}>
            <span>
              <strong>Total Cash Out-of-Pocket</strong>
            </span>
            <span className="val">{formatUsd(col.postCreditCashOutOfPocketUsd, 2)}</span>
          </div>
          <div className="field-hint" style={{ marginTop: '-0.25rem' }}>
            Transport ({formatUsd(col.transportSubtotalUsd, 2)}) + Hotel Cash after Surpass credit (
            {formatUsd(col.hotelCashAfterCreditUsd + col.amortizedCardFeeUsd, 2)})
          </div>

          {col.pointsRedeemedValueUsd > 0 ? (
            <div className="foot-line">
              <span>
                Points Redeemed ({formatPoints(activeStay.totalPointsRedeemed)} @{' '}
                {formatCpp(assumptions.pointValuationUsd)})
              </span>
              <span className="val">+{formatUsd(col.pointsRedeemedValueUsd, 2)}</span>
            </div>
          ) : null}
          {col.fnbCreditValueUsd > 0 ? (
            <div className="foot-line savings">
              <span>MyWay F&amp;B / Dining Perk</span>
              <span className="val">-{formatUsd(col.fnbCreditValueUsd, 2)}</span>
            </div>
          ) : null}
          <div className="foot-line champagne">
            <span>Points Earned ({formatPoints(col.totalPointsEarned)})</span>
            <span className="val">-{formatUsd(col.totalPointsEarnedValueUsd, 2)}</span>
          </div>
          <div className="foot-line total">
            <span>Total Effective Trip Cost</span>
            <span className="val">{formatUsd(col.netEffectiveCostUsd, 2)}</span>
          </div>
        </div>
      </div>
    );
  };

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
        ? `Prior dates (${flightsData.outboundDate} to ${flightsData.returnDate})`
        : `${flightsData.cached ? 'Cached' : 'Live'} · Google Flights (${airportPairLabel})${
            flightsFetchedLabel ? ` · ${flightsFetchedLabel}` : ''
          }`;
      return (
        <div className="itinerary-picker" style={{ marginBottom: '1rem' }}>
          {flightsDatesMismatch ? (
            <div className="editorial-note champagne" style={{ marginBottom: '0.55rem' }}>
              <strong>
                Prior dates ({flightsData.outboundDate} to {flightsData.returnDate})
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
              <span
                className="provenance-tag tabular-nums"
                style={{ display: 'inline-flex', gap: '0.45rem', flexWrap: 'wrap' }}
              >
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
              const optionSchedule = formatLiveItineraryScheduleLine(it, originIata, destIata);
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
                    <strong>{optionSchedule ?? it.airlineName}</strong>
                    <span className="itinerary-meta">
                      {it.stopsLabel} · {formatHours(it.roundTripDurationHours)} RT
                      {!optionSchedule && it.flightNumbers.length > 0
                        ? ` · ${it.flightNumbers.join('/')}`
                        : ''}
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

    if (
      flightsData?.status === 'quota_reached' ||
      (!flightsData?.budgetItineraries?.length && quotaNotice)
    ) {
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
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.5rem',
            flexWrap: 'wrap',
          }}
        >
          <span className="provenance-tag">Manual fare</span>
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
    <div className="container-medium editorial-stack">
      <div className="section-head">
        <div>
          <span className="section-eyebrow">Step 2 of 4 · Side-by-Side Comparison</span>
          <h2 className="section-title">Drive vs. Fly</h2>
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

      {/* Max Stops Bar + Clean 2-Column Comparison Matrix: DRIVE | FLY */}
      <section aria-label="Side-by-Side Drive vs Fly Matrix">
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
                1 stop max
              </button>
              <button
                id="btn-compare-max-stops-2"
                type="button"
                className={`seg-btn ${maxStops === 2 ? 'active' : ''}`}
                onClick={() => onUpdateTrip({ maxStops: 2 })}
              >
                2 stops max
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
              Prior dates ({flightsData!.outboundDate} to {flightsData!.returnDate})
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
                <span className="provenance-tag">Google Flights insights ({airportPairLabel})</span>
                <div className="price-insights-values">
                  {badge ? (
                    <strong className={badge.className} style={{ fontSize: '0.875rem' }}>
                      {badge.label}
                    </strong>
                  ) : null}
                  {typicalRangeText ? (
                    <span className="field-hint">{typicalRangeText}</span>
                  ) : null}
                  <a
                    id="link-compare-track-flights"
                    className="external-rate-link"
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

        <table className="compare-matrix-table compare-matrix-2col tabular-nums">
          <thead>
            <tr>
              <th className="matrix-metric-col">Comparison</th>
              {twoColEntries.map((entry) => {
                const isExplicitChosen = chosenMode === entry.topMode;
                return (
                  <th
                    key={entry.topMode}
                    id={`matrix-head-${entry.topMode}`}
                    className={`matrix-mode-col ${isExplicitChosen ? 'chosen' : ''}`}
                  >
                    <span className="matrix-col-title">{entry.heading}</span>
                    {entry.sublabel ? (
                      <span className="matrix-tier-sublabel">{entry.sublabel}</span>
                    ) : null}
                    <span className="matrix-head-pills">
                      {isExplicitChosen ? (
                        <span className="matrix-chosen-pill">Chosen</span>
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
              {twoColEntries.map((entry) => {
                const { col, topMode } = entry;
                return (
                  <td key={topMode} className="matrix-mode-cell">
                    <div className="matrix-primary-text">
                      {col.noMatchingFlightsLabel ??
                        (col.isUnpricedFlight
                          ? 'Enter airfare or refresh'
                          : col.carrierSummaryLabel)}
                    </div>
                    <div className="matrix-sub-tag">
                      {topMode === 'fly' &&
                      flightsDatesMismatch &&
                      col.fareProvenanceLabel === 'Live · Google Flights'
                        ? `Prior dates (${flightsData!.outboundDate})`
                        : col.fareProvenanceLabel}
                    </div>
                    {topMode === 'fly' && col.itineraryScheduleLine ? (
                      <div className="matrix-itinerary-block">
                        <div className="itinerary-schedule-line">{col.itineraryScheduleLine}</div>
                        <div className="itinerary-return-note">{RETURN_FLIGHT_TIMES_FALLBACK}</div>
                      </div>
                    ) : null}
                    {topMode === 'fly' &&
                    flightFareTier === 'budget' &&
                    !activeFlyUnavailable &&
                    col.budgetSlotNotice ? (
                      <div id="budget-slot-notice" className="matrix-sub-note">
                        {col.budgetSlotNotice}
                      </div>
                    ) : null}
                  </td>
                );
              })}
            </tr>
            <tr className="matrix-subtotal-row">
              <td className="matrix-metric-label">Total Cash Out-of-Pocket (RT)</td>
              <td id="drive-cash-total" className="matrix-num">
                {formatUsd(driveCol.postCreditCashOutOfPocketUsd)}
              </td>
              <td id="fly-cash-total" className="matrix-num">
                {activeFlyUnavailable
                  ? '—'
                  : formatUsd(activeFlyCol.postCreditCashOutOfPocketUsd)}
              </td>
            </tr>
            <tr className="matrix-net-row">
              <td className="matrix-metric-label">Total Effective Trip Cost (RT)</td>
              <td id="drive-net-total" className="matrix-num matrix-hero-num">
                <div>{formatUsd(driveCol.netEffectiveCostUsd)}</div>
                {trip.travelers === 2 ? (
                  <div className="matrix-sub-note">
                    {formatUsd(driveCol.netEffectiveCostUsd / 2)}/ea
                  </div>
                ) : null}
              </td>
              <td id="fly-net-total" className="matrix-num matrix-hero-num">
                {activeFlyUnavailable ? (
                  <div className="matrix-sub-note">
                    {activeFlyCol.noMatchingFlightsLabel ?? 'Enter airfare or refresh'}
                  </div>
                ) : (
                  <>
                    <div>{formatUsd(activeFlyCol.netEffectiveCostUsd)}</div>
                    {trip.travelers === 2 ? (
                      <div className="matrix-sub-note">
                        {formatUsd(activeFlyCol.netEffectiveCostUsd / 2)}/ea
                      </div>
                    ) : null}
                  </>
                )}
              </td>
            </tr>
            <tr>
              <td className="matrix-metric-label">Door-to-Door Time</td>
              {twoColEntries.map((entry) => {
                const { col, topMode } = entry;
                if (topMode === 'fly' && activeFlyUnavailable) {
                  return (
                    <td key={topMode} className="matrix-num">
                      <div>—</div>
                      <div className="matrix-sub-note">
                        {col.noMatchingFlightsLabel ?? 'Enter airfare or refresh'}
                      </div>
                    </td>
                  );
                }
                const compactTradeoff =
                  !activeFlyUnavailable
                    ? formatCompactTradeoffLabel(col, lowestNetCol, driveCol)
                    : null;
                return (
                  <td key={topMode} className="matrix-num">
                    <div>
                      {topMode === 'drive'
                        ? `${formatHours(col.totalTravelHours)} RT`
                        : `${formatHours(col.totalTravelHours)} RT door-to-door`}
                    </div>
                    {topMode === 'drive' && driveBreakdownLine ? (
                      <div id="drive-time-breakdown-line" className="matrix-sub-note">
                        {driveBreakdownLine}
                      </div>
                    ) : (
                      <div className="matrix-sub-note">
                        {formatEachWayHours(col.totalTravelHours)}
                      </div>
                    )}
                    {topMode === 'drive' && drive.includeEnRouteStop ? (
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
              {twoColEntries.map((entry) => {
                const { col, topMode } = entry;
                return (
                  <td key={topMode} className="matrix-num">
                    {topMode === 'fly' && activeFlyUnavailable ? (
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
                );
              })}
            </tr>
            <tr className="matrix-choice-row">
              <td className="matrix-metric-label">Preference</td>
              {twoColEntries.map((entry) => {
                const isChosen = chosenMode === entry.topMode;
                return (
                  <td key={entry.topMode} className="matrix-num">
                    <div className="matrix-action-stack">
                      <button
                        id={`btn-choose-${entry.topMode}`}
                        type="button"
                        className={`btn btn-sm matrix-choose-btn ${isChosen ? 'btn-primary' : ''}`}
                        onClick={() => onChooseMode(entry.topMode)}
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
                        style={{ fontSize: '0.875rem' }}
                        onClick={() => onSelectModeTab(entry.topMode)}
                      >
                        {activeModeTab === entry.topMode ? 'Editing' : 'Edit'}
                      </button>
                    </div>
                  </td>
                );
              })}
            </tr>
          </tbody>
        </table>
      </section>

      {/* Clean 2-Row NYT Horizontal Stacked Comparison Bar */}
      <section className="nyt-chart-block">
        <div className="nyt-chart-header">
          <h3 className="sub-section-title" style={{ fontSize: '1.1rem' }}>
            Cash Breakdown &amp; Rewards / Points Impact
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
          {twoColEntries.map((entry) => {
            const { col, topMode, heading, sublabel } = entry;
            const rowLabel = sublabel ? `${heading} (${sublabel})` : heading;
            if (topMode === 'fly' && activeFlyUnavailable) {
              return (
                <div key={topMode} className="nyt-bar-row">
                  <div className="nyt-bar-label">
                    {rowLabel}
                    <div
                      style={{
                        fontSize: '0.875rem',
                        fontWeight: 400,
                        color: 'var(--ink-secondary)',
                      }}
                    >
                      —
                    </div>
                  </div>
                  <div className="nyt-bar-track" aria-label={`${rowLabel} unpriced`} />
                  <div className="nyt-bar-figures">
                    <span style={{ color: 'var(--ink-secondary)' }}>
                      {col.noMatchingFlightsLabel ?? 'Enter airfare or refresh'}
                    </span>
                  </div>
                </div>
              );
            }
            const pct = (val: number) => `${Math.max(0, (val / maxGrossBar) * 100).toFixed(2)}%`;

            return (
              <div key={topMode} className="nyt-bar-row">
                <div className="nyt-bar-label">
                  {rowLabel}
                  <div
                    style={{
                      fontSize: '0.875rem',
                      fontWeight: 400,
                      color: 'var(--ink-secondary)',
                    }}
                  >
                    {formatHours(col.totalTravelHours)}
                  </div>
                </div>

                <div className="nyt-bar-track" aria-label={`${rowLabel} cost segments`}>
                  {col.baseTransportUsd > 0 ? (
                    <div
                      className="nyt-bar-seg"
                      style={{
                        width: pct(col.baseTransportUsd),
                        backgroundColor: 'var(--series-transport)',
                      }}
                      title={`Base Transport: ${formatUsd(col.baseTransportUsd, 2)}`}
                    >
                      {col.baseTransportUsd / maxGrossBar > 0.1
                        ? formatUsd(col.baseTransportUsd)
                        : ''}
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
                      {col.ancillaryFeesUsd / maxGrossBar > 0.1
                        ? formatUsd(col.ancillaryFeesUsd)
                        : ''}
                    </div>
                  ) : null}
                  {col.groundAndParkingUsd > 0 ? (
                    <div
                      className="nyt-bar-seg ground"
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
                  <strong>Effective {formatUsd(col.netEffectiveCostUsd)}</strong>{' '}
                  <span style={{ color: 'var(--ink-secondary)' }}>
                    (Cash {formatUsd(col.postCreditCashOutOfPocketUsd)}
                    {col.pointsRedeemedValueUsd > 0
                      ? ` | +${formatUsd(col.pointsRedeemedValueUsd)} pts`
                      : ''}
                    )
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 2-Tab Mode Detail Editor: Drive Details | Fly Details */}
      <section className="sub-section">
        <div
          className="detail-tabs-bar detail-tabs-bar-2"
          role="tablist"
          aria-label="Mode Detail Editors"
        >
          <button
            id="detail-tab-drive"
            type="button"
            role="tab"
            aria-selected={activeModeTab === 'drive'}
            className={`detail-tab-btn ${activeModeTab === 'drive' ? 'active' : ''}`}
            onClick={() => onSelectModeTab('drive')}
          >
            Drive Details
          </button>
          <button
            id="detail-tab-fly"
            type="button"
            role="tab"
            aria-selected={activeModeTab === 'fly'}
            className={`detail-tab-btn ${activeModeTab === 'fly' ? 'active' : ''}`}
            onClick={() => onSelectModeTab('fly')}
          >
            Fly Details ({activeTierLabel})
          </button>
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
                        {trip.roundTripMiles} mi × ${assumptions.irsPerMileRate.toFixed(2)}/mi (fuel
                        + depreciation combined)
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

                {drive.dailyDestinationParkingUsd > 0 ? (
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
                ) : (
                  <div className="optional-extras-wrap">
                    <button
                      id="btn-toggle-drive-extras"
                      type="button"
                      className="disclosure-btn"
                      aria-expanded={showDriveExtras}
                      onClick={() => setShowDriveExtras((prev) => !prev)}
                    >
                      {showDriveExtras
                        ? '- Hide optional extras'
                        : '+ Optional extras (destination parking)'}
                    </button>
                    {showDriveExtras ? (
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
                    ) : null}
                  </div>
                )}

                <div className="ledger-row">
                  <label className="ledger-row-label" htmlFor="input-drive-speed">
                    <span>Driving Time Source</span>
                    <button
                      type="button"
                      className="btn-link"
                      style={{ textAlign: 'left', fontSize: '0.875rem' }}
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
                      onChange={(val) => onUpdateDrive({ avgSpeedMph: Math.max(10, val) })}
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
            ) : (
              <>
                {/* Fare Tier Segmented Toggle inside Fly Details */}
                <div className="fly-tier-toggle-box" id="fly-fare-tier-toggle">
                  <div
                    className="segmented"
                    role="group"
                    aria-label="Flight fare tier"
                    style={{ width: '100%' }}
                  >
                    <button
                      id="btn-fly-tier-standard"
                      type="button"
                      className={`seg-btn ${flightFareTier === 'standard' ? 'active' : ''}`}
                      style={{ flex: '1 1 50%' }}
                      onClick={() => onSelectFlightFareTier('standard')}
                    >
                      Standard / Main Cabin (Default)
                    </button>
                    <button
                      id="btn-fly-tier-budget"
                      type="button"
                      className={`seg-btn ${flightFareTier === 'budget' ? 'active' : ''}`}
                      style={{ flex: '1 1 50%' }}
                      onClick={() => onSelectFlightFareTier('budget')}
                    >
                      Basic Economy / Budget
                    </button>
                  </div>
                  {budgetVsStandardHint ? (
                    <div id="fly-tier-comparison-hint" className="fly-tier-hint tabular-nums">
                      {budgetVsStandardHint}
                    </div>
                  ) : null}
                </div>

                {/* Selected Outbound Flight Schedule Callout */}
                {activeFlyCol.itineraryScheduleLine ? (
                  <div
                    id="step2-outbound-itinerary-line"
                    className="editorial-note tabular-nums"
                    style={{ marginBottom: '0.9rem' }}
                  >
                    <div className="itinerary-schedule-line">
                      {activeFlyCol.itineraryScheduleLine}
                    </div>
                    <div className="itinerary-return-note">{RETURN_FLIGHT_TIMES_FALLBACK}</div>
                  </div>
                ) : null}

                {flightFareTier === 'budget' ? (
                  <>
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
                        <span>
                          RT Airfare / Person (
                          {flyBudget.fareSource === 'live_serpapi' ? 'Live' : 'Manual'})
                        </span>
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
                          Carry-On Bag ({trip.travelers}{' '}
                          {trip.travelers === 1 ? 'traveler' : 'travelers'})
                        </span>
                        <span className="toggle-desc">
                          {budgetCol.carryOnWaiverLabel ? (
                            <strong className="text-savings">
                              {budgetCol.carryOnWaiverLabel}
                            </strong>
                          ) : flyBudget.includeCarryOn ? (
                            `${formatUsd(
                              trip.travelers *
                                (flyBudget.useCarrierDefaultBags
                                  ? AIRLINE_FEE_PROFILES[flyBudget.carrierId].carryOnIncludedBasic
                                    ? 0
                                    : AIRLINE_FEE_PROFILES[flyBudget.carrierId]
                                        .carryOnFeeRoundTripUsd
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
                        onClick={() =>
                          onUpdateFlyBudget({ includeCarryOn: !flyBudget.includeCarryOn })
                        }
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
                            <strong className="text-savings">
                              {budgetCol.checkedBagWaiverLabel}
                            </strong>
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
                              ? AIRLINE_FEE_PROFILES[flyBudget.carrierId]
                                  .firstCheckedBagFeeRoundTripUsd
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

                    {(() => {
                      const budgetSeatFee = flyBudget.includeSeatSelection
                        ? flyBudget.useCarrierDefaultBags
                          ? AIRLINE_FEE_PROFILES[flyBudget.carrierId]
                              .basicSeatSelectionFeeRoundTripUsd
                          : flyBudget.roundTripSeatFeePerPerson
                        : 0;
                      const showSeatInline = budgetSeatFee > 0;
                      const showParkingInExtras =
                        flyGround.destGroundMode === 'rental' &&
                        flyGround.destHotelDailyParking === 0;
                      const showSeatInExtras = !showSeatInline;
                      const hasCollapsedExtras = showSeatInExtras || showParkingInExtras;
                      const extrasParts = [
                        ...(showParkingInExtras ? ['parking'] : []),
                        ...(showSeatInExtras ? ['seat selection'] : []),
                      ];

                      return (
                        <>
                          {showSeatInline ? (
                            <div className="ledger-row">
                              <label className="ledger-row-label" htmlFor="input-budget-seat">
                                <span>Seat Selection (RT / Person)</span>
                              </label>
                              <NumericInput
                                id="input-budget-seat"
                                className="inline-num"
                                value={budgetSeatFee}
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
                          ) : null}

                          {renderSharedGroundControls()}

                          {hasCollapsedExtras ? (
                            <div className="optional-extras-wrap">
                              <button
                                id="btn-toggle-fly-extras"
                                type="button"
                                className="disclosure-btn"
                                aria-expanded={showFlyExtras}
                                onClick={() => setShowFlyExtras((prev) => !prev)}
                              >
                                {showFlyExtras
                                  ? '- Hide optional extras'
                                  : `+ Optional extras (${extrasParts.join(', ')})`}
                              </button>
                              {showFlyExtras ? (
                                <>
                                  {showSeatInExtras ? (
                                    <div className="ledger-row">
                                      <label
                                        className="ledger-row-label"
                                        htmlFor="input-budget-seat"
                                      >
                                        <span>Seat Selection (RT / Person)</span>
                                      </label>
                                      <NumericInput
                                        id="input-budget-seat"
                                        className="inline-num"
                                        value={budgetSeatFee}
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
                                  ) : null}
                                  {showParkingInExtras ? (
                                    <div className="ledger-row">
                                      <label
                                        className="ledger-row-label"
                                        htmlFor="input-fly-dest-parking"
                                      >
                                        <span>Hotel Parking / Nt</span>
                                      </label>
                                      <NumericInput
                                        id="input-fly-dest-parking"
                                        className="inline-num"
                                        value={flyGround.destHotelDailyParking}
                                        prefix="$"
                                        suffix="/nt"
                                        onChange={(val) =>
                                          onUpdateFlyGround({ destHotelDailyParking: val })
                                        }
                                      />
                                    </div>
                                  ) : null}
                                </>
                              ) : null}
                            </div>
                          ) : null}
                        </>
                      );
                    })()}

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
                        <span>
                          Main Cabin RT / Person (
                          {flyStandard.fareSource === 'live_serpapi' ? 'Live' : 'Manual'})
                        </span>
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
                          onUpdateFlyStandard({
                            includeCheckedBags: !flyStandard.includeCheckedBags,
                          })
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
                              ? AIRLINE_FEE_PROFILES[flyStandard.carrierId]
                                  .firstCheckedBagFeeRoundTripUsd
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

                    {(() => {
                      const showSeatInline = flyStandard.preferredSeatUpgradePerPerson > 0;
                      const showParkingInExtras =
                        flyGround.destGroundMode === 'rental' &&
                        flyGround.destHotelDailyParking === 0;
                      const showSeatInExtras = !showSeatInline;
                      const hasCollapsedExtras = showSeatInExtras || showParkingInExtras;
                      const extrasParts = [
                        ...(showParkingInExtras ? ['parking'] : []),
                        ...(showSeatInExtras ? ['seat upgrade'] : []),
                      ];

                      return (
                        <>
                          {showSeatInline ? (
                            <div className="ledger-row">
                              <label
                                className="ledger-row-label"
                                htmlFor="input-standard-seat-upgrade"
                              >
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
                          ) : null}

                          {renderSharedGroundControls()}

                          {hasCollapsedExtras ? (
                            <div className="optional-extras-wrap">
                              <button
                                id="btn-toggle-fly-extras"
                                type="button"
                                className="disclosure-btn"
                                aria-expanded={showFlyExtras}
                                onClick={() => setShowFlyExtras((prev) => !prev)}
                              >
                                {showFlyExtras
                                  ? '- Hide optional extras'
                                  : `+ Optional extras (${extrasParts.join(', ')})`}
                              </button>
                              {showFlyExtras ? (
                                <>
                                  {showSeatInExtras ? (
                                    <div className="ledger-row">
                                      <label
                                        className="ledger-row-label"
                                        htmlFor="input-standard-seat-upgrade"
                                      >
                                        <span>Seat Upgrade (RT / Person)</span>
                                      </label>
                                      <NumericInput
                                        id="input-standard-seat-upgrade"
                                        className="inline-num"
                                        value={flyStandard.preferredSeatUpgradePerPerson}
                                        prefix="$"
                                        onChange={(val) =>
                                          onUpdateFlyStandard({
                                            preferredSeatUpgradePerPerson: val,
                                          })
                                        }
                                      />
                                    </div>
                                  ) : null}
                                  {showParkingInExtras ? (
                                    <div className="ledger-row">
                                      <label
                                        className="ledger-row-label"
                                        htmlFor="input-fly-dest-parking"
                                      >
                                        <span>Hotel Parking / Nt</span>
                                      </label>
                                      <NumericInput
                                        id="input-fly-dest-parking"
                                        className="inline-num"
                                        value={flyGround.destHotelDailyParking}
                                        prefix="$"
                                        suffix="/nt"
                                        onChange={(val) =>
                                          onUpdateFlyGround({ destHotelDailyParking: val })
                                        }
                                      />
                                    </div>
                                  ) : null}
                                </>
                              ) : null}
                            </div>
                          ) : null}
                        </>
                      );
                    })()}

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
                              onChange={(val) =>
                                onUpdateFlyStandard({ airportBufferHoursRT: val })
                              }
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
                              onChange={(val) =>
                                onUpdateFlyStandard({ groundTransferHoursRT: val })
                              }
                            />
                          </div>
                        </div>
                      ) : null}
                    </div>
                  </>
                )}
              </>
            )}
          </div>

          <div className="detail-ledger-col">{renderLedgerReconciliation(activeCol)}</div>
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
