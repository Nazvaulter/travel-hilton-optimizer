import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import {
  HILTON_2026_POLICY_FLAGS,
  HILTON_POINT_VALUATION_PRESET_ORDER,
  HILTON_POINT_VALUATION_PRESETS,
  matchPointsValuationPresetByUsd,
  resolvePointsValuationLabel,
} from '../constants/hilton2026';
import { findNearestAirports } from '../data/usAirports';
import { buildAaaGasPricesUrl, buildGoogleFlightsUrl } from '../services/deepLinks';
import {
  estimateAirportGroundTransferHoursRT,
  fetchLiveGas,
  fetchLiveRoute,
} from '../services/liveDataClient';
import {
  extractUsStateCode,
  getBrowserCoordinates,
  reverseGeocodeCoordinates,
} from '../services/locationRouteService';
import type {
  AirportAccessMode,
  DestGroundMode,
  DriveInputs,
  FlexibleFlightScanResult,
  FlightsApiResponse,
  FlyBudgetInputs,
  FlyGroundInputs,
  FlyStandardInputs,
  FuelGrade,
  GlobalAssumptions,
  HiltonStayInputs,
  LiveFlightItinerary,
  MaxStopsOption,
  OptimizerState,
  SerpQuotaExceededPayload,
  SerpQuotaStatusResponse,
  TabId,
  TravelerCardWallet,
  TripBasics,
} from '../types/optimizer';
import {
  correlateCityToNearbyAirports,
  rankAirportPairs,
  type RankedAirportPair,
} from '../utils/airportPairRanker';
import {
  formatNoMatchingFlightsLabel,
  normalizeMaxStops,
} from '../utils/flightStopFilter';
import {
  MAX_SAVED_SNAPSHOTS,
  deleteTripSnapshot,
  loadTripSnapshots,
  sanitizeSnapshotStateForLoad,
  saveTripSnapshot,
  type SavedTripSnapshot,
} from '../utils/tripSnapshots';
import { formatCpp, formatUsd } from '../utils/formatters';
import { NumericInput } from './NumericInput';
import { StepNavFooter } from './StepNavFooter';

const FlexibleDatesPanel = lazy(() =>
  import('./FlexibleDatesPanel').then((m) => ({ default: m.FlexibleDatesPanel })),
);

interface Tab1TripSetupProps {
  state: OptimizerState;
  baselineFlightsData: FlightsApiResponse | null;
  flexibleScanResult: FlexibleFlightScanResult | null;
  onFlexibleScanChange: (result: FlexibleFlightScanResult | null) => void;
  onApplyFlexibleDates: (params: {
    startDate: string;
    endDate: string;
    nights: number;
    originIata: string;
    destIata: string;
    bestItinerary: LiveFlightItinerary | null;
    cachedFlightsResponse: FlightsApiResponse | null;
  }) => void;
  quotaStatus: SerpQuotaStatusResponse | null;
  quotaNotice: SerpQuotaExceededPayload | null;
  hasCachedHotels: boolean;
  onQuotaExceeded: (payload: SerpQuotaExceededPayload) => void;
  onSyncQuota: (forceRefresh?: boolean) => Promise<void>;
  pairRankItineraries: LiveFlightItinerary[];
  pairRankMaxStops?: MaxStopsOption;
  nonstopFallbackBanner?: string | null;
  pairRankLoading: boolean;
  pairRankConfigured: boolean;
  checkingPairKeys: string[];
  checkedEmptyPairs: string[];
  canSearchNonstopOnly: boolean;
  nonstopSearching: boolean;
  onSearchNonstopOnly: () => Promise<void>;
  onCheckAirportPair: (originIata: string, destIata: string) => Promise<void>;
  onCheckAllAirportPairs: () => Promise<void>;
  onDestinationConfirmed: (coords: { lat: number; lng: number; city: string }) => void;
  onApplyFlightItinerary: (
    bucket: 'budget' | 'standard',
    itinerary: LiveFlightItinerary,
    options?: { slotNotice?: string | null; isOneStopFallback?: boolean },
  ) => void;
  onUpdateTrip: (patch: Partial<TripBasics>) => void;
  onSwapRoute: () => void;
  onUpdateWallet: (patch: Partial<TravelerCardWallet>) => void;
  onUpdateAssumptions: (patch: Partial<GlobalAssumptions>) => void;
  onUpdateDrive: (patch: Partial<DriveInputs>) => void;
  onUpdateFlyGround: (patch: Partial<FlyGroundInputs>) => void;
  onUpdateFlyBudget: (patch: Partial<FlyBudgetInputs>) => void;
  onUpdateFlyStandard: (patch: Partial<FlyStandardInputs>) => void;
  onUpdateHilton: (patch: Partial<HiltonStayInputs>) => void;
  onLoadSnapshot: (snapshotState: OptimizerState) => void;
  onResetDefaults: () => void;
  onGoToTab: (tab: TabId) => void;
}

export function Tab1TripSetup({
  state,
  baselineFlightsData,
  flexibleScanResult,
  onFlexibleScanChange,
  onApplyFlexibleDates,
  quotaStatus,
  quotaNotice,
  hasCachedHotels,
  onQuotaExceeded,
  onSyncQuota,
  pairRankItineraries,
  pairRankMaxStops,
  nonstopFallbackBanner,
  pairRankLoading,
  pairRankConfigured,
  checkingPairKeys,
  checkedEmptyPairs,
  canSearchNonstopOnly,
  nonstopSearching,
  onSearchNonstopOnly,
  onCheckAirportPair,
  onCheckAllAirportPairs,
  onDestinationConfirmed,
  onApplyFlightItinerary,
  onUpdateTrip,
  onSwapRoute,
  onUpdateWallet,
  onUpdateAssumptions,
  onUpdateDrive,
  onUpdateFlyGround,
  onUpdateFlyBudget,
  onUpdateFlyStandard,
  onUpdateHilton,
  onLoadSnapshot,
  onResetDefaults,
  onGoToTab,
}: Tab1TripSetupProps) {
  const [showSavedSetup, setShowSavedSetup] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showAllPairs, setShowAllPairs] = useState(false);
  const [isLocating, setIsLocating] = useState(false);
  const [isRouting, setIsRouting] = useState(false);
  const [isRefreshingGas, setIsRefreshingGas] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [snapshots, setSnapshots] = useState<SavedTripSnapshot[]>(() => loadTripSnapshots());
  const [snapshotName, setSnapshotName] = useState('');
  const [snapshotStatus, setSnapshotStatus] = useState<string | null>(null);

  const blurDebounceRef = useRef<number | null>(null);
  const lastRoutedPairRef = useRef<string>('');

  useEffect(() => {
    return () => {
      if (blurDebounceRef.current !== null) {
        window.clearTimeout(blurDebounceRef.current);
      }
    };
  }, []);

  const { trip, assumptions, wallet, drive, flyGround, flyStandard, hilton } = state;
  const maxStops = normalizeMaxStops(trip.maxStops);
  const noMatchStopLabel = formatNoMatchingFlightsLabel(maxStops);
  const fuelGrade: FuelGrade = assumptions.fuelGrade ?? 'regular';
  const estPumpGasCost =
    (trip.roundTripMiles / Math.max(1, assumptions.vehicleMpg)) * assumptions.gasPricePerGallon;

  const originCorrelation = useMemo(
    () =>
      correlateCityToNearbyAirports({
        query: trip.origin,
        lat: trip.originLat,
        lng: trip.originLng,
        stateCode: trip.originState,
        preferredIata: trip.originAirportIata,
        limit: 3,
      }),
    [trip.origin, trip.originLat, trip.originLng, trip.originState, trip.originAirportIata],
  );

  const destCorrelation = useMemo(
    () =>
      correlateCityToNearbyAirports({
        query: trip.destination,
        lat: trip.destLat,
        lng: trip.destLng,
        stateCode: trip.destState,
        preferredIata: trip.destAirportIata,
        limit: 3,
      }),
    [trip.destination, trip.destLat, trip.destLng, trip.destState, trip.destAirportIata],
  );

  const originResolved = originCorrelation.resolvedCoords;
  const destResolved = destCorrelation.resolvedCoords;
  const originNearestAirports = originCorrelation.nearestAirports;
  const destNearestAirports = destCorrelation.nearestAirports;
  const activeOriginIata = originCorrelation.selectedIata;
  const activeDestIata = destCorrelation.selectedIata;

  const effectivePairMaxStops = pairRankMaxStops ?? maxStops;
  const pairRankResult = useMemo(
    () =>
      rankAirportPairs({
        originMatches: originNearestAirports.slice(0, 3),
        destMatches: destNearestAirports.slice(0, 3),
        itineraries: pairRankItineraries,
        state,
        maxStops: effectivePairMaxStops,
        checkedEmptyPairs,
      }),
    [
      originNearestAirports,
      destNearestAirports,
      pairRankItineraries,
      state,
      effectivePairMaxStops,
      checkedEmptyPairs,
    ],
  );

  const visiblePairRows = showAllPairs ? pairRankResult.allRows : pairRankResult.topRows;

  const handleSelectRankedPair = (row: RankedAirportPair) => {
    onUpdateTrip({
      originAirportIata: row.originIata,
      destAirportIata: row.destIata,
    });
    syncAirportTransferHours(row.originIata, row.destIata);
    if (row.bestItinerary) {
      const bucket =
        row.bestItinerary.isUlcc || row.bestItinerary.isBasicEconomy ? 'budget' : 'standard';
      onApplyFlightItinerary(bucket, row.bestItinerary, {
        isOneStopFallback: maxStops === 0 && row.bestItinerary.stops === 1,
      });
    }
  };

  const routeProvenanceText = useMemo(() => {
    if (trip.routeMeasureSource === 'manual') {
      return 'Custom distance';
    }
    if (typeof trip.oneWayDriveHours === 'number') {
      return `~${trip.oneWayDriveHours.toFixed(1)}h each way (est.)`;
    }
    return 'Est. driving distance';
  }, [trip.routeMeasureSource, trip.oneWayDriveHours]);

  const gasProvenanceText = useMemo(() => {
    if (assumptions.gasPriceSource === 'manual') return 'Custom price';
    if (assumptions.gasPriceSource === 'eia_live') {
      return assumptions.gasPriceProvenanceLabel || 'Live regional avg';
    }
    const raw = assumptions.gasPriceProvenanceLabel ?? '';
    if (!raw || /SET EIA KEY|REGIONAL BASELINE/i.test(raw)) {
      return 'Est. gas price';
    }
    return raw;
  }, [assumptions.gasPriceSource, assumptions.gasPriceProvenanceLabel]);

  const savedSetupSummary = useMemo(() => {
    const cards: string[] = [];
    if (wallet.americanAirlinesCard) cards.push('AA');
    if (wallet.unitedAirlinesCard) cards.push('United');
    if (wallet.hiltonHonorsDiamond && wallet.amexHiltonSurpass) {
      cards.push('Hilton Diamond/Surpass');
    } else if (wallet.hiltonHonorsDiamond) {
      cards.push('Hilton Diamond');
    } else if (wallet.amexHiltonSurpass) {
      cards.push('Hilton Surpass');
    }
    const cardsPart = cards.length > 0 ? cards.join(' + ') : 'No loyalty cards';
    return `${assumptions.vehicleMpg} MPG · ${formatUsd(assumptions.gasPricePerGallon, 2)}/gal · ${cardsPart}`;
  }, [
    assumptions.vehicleMpg,
    assumptions.gasPricePerGallon,
    wallet.americanAirlinesCard,
    wallet.unitedAirlinesCard,
    wallet.hiltonHonorsDiamond,
    wallet.amexHiltonSurpass,
  ]);

  const handleSwapOriginDestination = () => {
    if (blurDebounceRef.current !== null) {
      window.clearTimeout(blurDebounceRef.current);
      blurDebounceRef.current = null;
    }
    const nextOriginText = trip.destination;
    const nextDestText = trip.origin;
    const nextOrigIata = activeDestIata || trip.destAirportIata || '';
    const nextDestIata = activeOriginIata || trip.originAirportIata || '';
    lastRoutedPairRef.current = `${nextOriginText.trim()}|${nextDestText.trim()}`;

    onSwapRoute();

    const estTransfer = estimateAirportGroundTransferHoursRT(
      destResolved?.lat,
      destResolved?.lng,
      nextOrigIata,
      originResolved?.lat,
      originResolved?.lng,
      nextDestIata,
    );
    onUpdateFlyBudget({ groundTransferHoursRT: estTransfer });
    onUpdateFlyStandard({ groundTransferHoursRT: estTransfer });

    if (originResolved) {
      onDestinationConfirmed({
        lat: originResolved.lat,
        lng: originResolved.lng,
        city: nextDestText,
      });
    }
    setStatusNote(null);
  };

  const refreshGasForRoute = async (params: {
    originState: string | null;
    destState: string | null;
    grade: FuelGrade;
    bypassCache?: boolean;
    forceOverwriteManual?: boolean;
  }) => {
    if (assumptions.gasPriceSource === 'manual' && !params.forceOverwriteManual) {
      return;
    }
    setIsRefreshingGas(true);
    try {
      const resolved = await fetchLiveGas({
        originState: params.originState,
        destState: params.destState,
        fuelGrade: params.grade,
        forceRefresh: params.bypassCache,
      });
      onUpdateAssumptions({
        gasPricePerGallon: resolved.pricePerGallon,
        fuelGrade: resolved.fuelGrade,
        gasPriceSource: resolved.source,
        gasPriceProvenanceLabel: resolved.provenanceLabel,
      });
    } finally {
      setIsRefreshingGas(false);
    }
  };

  const syncAirportTransferHours = (nextOriginIata: string, nextDestIata: string) => {
    const estTransfer = estimateAirportGroundTransferHoursRT(
      originResolved?.lat,
      originResolved?.lng,
      nextOriginIata,
      destResolved?.lat,
      destResolved?.lng,
      nextDestIata,
    );
    onUpdateFlyBudget({ groundTransferHoursRT: estTransfer });
    onUpdateFlyStandard({ groundTransferHoursRT: estTransfer });
  };

  const runRouteCalculation = async (overrides?: {
    originQuery?: string;
    destQuery?: string;
    originCoords?: { lat: number; lng: number; stateCode?: string | null };
    destCoords?: { lat: number; lng: number; stateCode?: string | null };
    forceRefresh?: boolean;
  }) => {
    if (blurDebounceRef.current !== null) {
      window.clearTimeout(blurDebounceRef.current);
      blurDebounceRef.current = null;
    }
    const originQuery = (overrides?.originQuery ?? trip.origin).trim();
    const destQuery = (overrides?.destQuery ?? trip.destination).trim();
    if (!originQuery || !destQuery) return;

    setIsRouting(true);
    setStatusNote(null);
    lastRoutedPairRef.current = `${originQuery}|${destQuery}`;

    try {
      const result = await fetchLiveRoute({
        origin: originQuery,
        destination: destQuery,
        originCoords: overrides?.originCoords,
        destCoords: overrides?.destCoords,
        forceRefresh: overrides?.forceRefresh,
      });

      if (!result) {
        setStatusNote('Could not match one of the route endpoints. Try "City, ST" or a ZIP code.');
        return;
      }

      const correlatedOrig = correlateCityToNearbyAirports({
        query: originQuery,
        lat: result.origin.lat,
        lng: result.origin.lng,
        stateCode: result.origin.stateCode,
        preferredIata: trip.originAirportIata,
        limit: 3,
      });
      const correlatedDest = correlateCityToNearbyAirports({
        query: destQuery,
        lat: result.destination.lat,
        lng: result.destination.lng,
        stateCode: result.destination.stateCode,
        preferredIata: trip.destAirportIata,
        limit: 3,
      });

      const nextOrigIata = correlatedOrig.selectedIata || result.originAirportIata || '';
      const nextDestIata = correlatedDest.selectedIata || result.destAirportIata || '';

      onUpdateTrip({
        tripName: `${result.origin.city || originQuery.split(',')[0]} to ${result.destination.city || destQuery.split(',')[0]}`,
        originLat: result.origin.lat,
        originLng: result.origin.lng,
        originState: result.origin.stateCode ?? undefined,
        originAirportIata: nextOrigIata || undefined,
        destLat: result.destination.lat,
        destLng: result.destination.lng,
        destState: result.destination.stateCode ?? undefined,
        destAirportIata: nextDestIata || undefined,
        roundTripMiles: result.roundTripMiles,
        oneWayDriveHours: result.oneWayDriveHours,
        routeMeasureSource: result.source,
      });

      onUpdateDrive({
        autoCalcHoursFromSpeed: false,
        manualDrivingHoursRT: result.roundTripDriveHours,
      });

      const transferHours = estimateAirportGroundTransferHoursRT(
        result.origin.lat,
        result.origin.lng,
        nextOrigIata,
        result.destination.lat,
        result.destination.lng,
        nextDestIata,
      );
      onUpdateFlyBudget({ groundTransferHoursRT: transferHours });
      onUpdateFlyStandard({ groundTransferHoursRT: transferHours });

      onDestinationConfirmed({
        lat: result.destination.lat,
        lng: result.destination.lng,
        city: result.destination.formattedName || destQuery,
      });

      if (assumptions.gasPriceSource !== 'manual') {
        await refreshGasForRoute({
          originState: result.origin.stateCode,
          destState: result.destination.stateCode,
          grade: fuelGrade,
          bypassCache: overrides?.forceRefresh,
        });
      }
    } finally {
      setIsRouting(false);
    }
  };

  const handleUseCurrentLocation = async () => {
    if (blurDebounceRef.current !== null) {
      window.clearTimeout(blurDebounceRef.current);
      blurDebounceRef.current = null;
    }
    setIsLocating(true);
    setStatusNote(null);
    try {
      const coords = await getBrowserCoordinates();
      const place = await reverseGeocodeCoordinates(coords.lat, coords.lng);
      const nearest = findNearestAirports(place.lat, place.lng, 1)[0]?.airport.iata;

      onUpdateTrip({
        origin: place.formattedName,
        originLat: place.lat,
        originLng: place.lng,
        originState: place.stateCode ?? undefined,
        originAirportIata: nearest,
      });

      if (trip.destination.trim()) {
        await runRouteCalculation({
          originQuery: place.formattedName,
          destQuery: trip.destination,
          originCoords: {
            lat: place.lat,
            lng: place.lng,
            stateCode: place.stateCode,
          },
        });
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Unable to determine browser location; enter Origin manually.';
      setStatusNote(msg);
    } finally {
      setIsLocating(false);
    }
  };

  const scheduleDebouncedRouteOnBlur = () => {
    if (blurDebounceRef.current !== null) {
      window.clearTimeout(blurDebounceRef.current);
    }
    const key = `${trip.origin.trim()}|${trip.destination.trim()}`;
    if (!trip.origin.trim() || !trip.destination.trim() || key === lastRoutedPairRef.current) {
      return;
    }
    blurDebounceRef.current = window.setTimeout(() => {
      blurDebounceRef.current = null;
      void runRouteCalculation();
    }, 350);
  };

  return (
    <div className="container-narrow editorial-stack">
      <div className="section-head">
        <div>
          <span className="section-eyebrow">Step 1 of 4</span>
          <h2 className="section-title">Trip Setup</h2>
          <p className="section-deck">
            Choose your route, dates, travelers, lodging, and ground transport.
          </p>
        </div>
        <button
          id="btn-reset-defaults"
          type="button"
          className="btn-link"
          onClick={() => {
            onResetDefaults();
            setShowSavedSetup(false);
            setShowAdvanced(false);
            setStatusNote(null);
            lastRoutedPairRef.current = '';
            onDestinationConfirmed({
              lat: 40.6023,
              lng: -75.4714,
              city: 'Allentown, PA',
            });
          }}
        >
          Reset
        </button>
      </div>

      {/* Essential Route, Airport Pair & Swap Controls */}
      <section className="sub-section">
        <div className="sub-section-head">
          <h3 className="sub-section-title">Route &amp; Airports</h3>
          <button
            id="btn-swap-route"
            type="button"
            className="btn btn-sm swap-route-btn"
            onClick={handleSwapOriginDestination}
          >
            Swap Origin &lt;-&gt; Destination
          </button>
        </div>

        {statusNote ? <div className="editorial-note">{statusNote}</div> : null}

        <div className="grid-2">
          <div className="field">
            <label className="field-label" htmlFor="input-trip-origin">
              <span>Origin</span>
              <button
                id="btn-use-location"
                type="button"
                className="btn-link"
                disabled={isLocating}
                onClick={() => void handleUseCurrentLocation()}
              >
                {isLocating ? 'Locating...' : 'Use Current Location'}
              </button>
            </label>
            <input
              id="input-trip-origin"
              type="text"
              className="input-control"
              placeholder="City, ST or ZIP"
              value={trip.origin}
              onChange={(e) => {
                const nextOrigin = e.target.value;
                const localCorr = correlateCityToNearbyAirports({
                  query: nextOrigin,
                  preferredIata: trip.originAirportIata,
                  limit: 3,
                });
                onUpdateTrip({
                  origin: nextOrigin,
                  originLat: undefined,
                  originLng: undefined,
                  originState: undefined,
                  ...(localCorr.selectedIata ? { originAirportIata: localCorr.selectedIata } : {}),
                });
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  void runRouteCalculation();
                }
              }}
              onBlur={scheduleDebouncedRouteOnBlur}
            />
            <div className="airport-select-wrap">
              <label className="airport-select-label" htmlFor="select-origin-airport">
                Origin Airport (3 Nearest)
              </label>
              <select
                id="select-origin-airport"
                className="select-control airport-select tabular-nums"
                value={activeOriginIata}
                disabled={originNearestAirports.length === 0}
                onChange={(e) => {
                  const nextIata = e.target.value;
                  onUpdateTrip({ originAirportIata: nextIata });
                  syncAirportTransferHours(nextIata, activeDestIata);
                }}
              >
                {originNearestAirports.length === 0 ? (
                  <option value="">Enter a U.S. city or ZIP to match airports</option>
                ) : (
                  originNearestAirports.map((match) => (
                    <option key={match.airport.iata} value={match.airport.iata}>
                      {match.airport.iata} — {match.airport.name} ({match.drivingMiles} mi)
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="input-trip-destination">
              <span>Destination</span>
              <button
                id="btn-calculate-route"
                type="button"
                className="btn-link"
                disabled={isRouting}
                onClick={() => void runRouteCalculation({ forceRefresh: true })}
              >
                {isRouting ? 'Routing...' : 'Calculate Route'}
              </button>
            </label>
            <input
              id="input-trip-destination"
              type="text"
              className="input-control"
              placeholder="City, ST or ZIP"
              value={trip.destination}
              onChange={(e) => {
                const nextDest = e.target.value;
                const localCorr = correlateCityToNearbyAirports({
                  query: nextDest,
                  preferredIata: trip.destAirportIata,
                  limit: 3,
                });
                onUpdateTrip({
                  destination: nextDest,
                  destLat: undefined,
                  destLng: undefined,
                  destState: undefined,
                  ...(localCorr.selectedIata ? { destAirportIata: localCorr.selectedIata } : {}),
                });
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  void runRouteCalculation();
                }
              }}
              onBlur={scheduleDebouncedRouteOnBlur}
            />
            <div className="airport-select-wrap">
              <label className="airport-select-label" htmlFor="select-dest-airport">
                Destination Airport (3 Nearest)
              </label>
              <select
                id="select-dest-airport"
                className="select-control airport-select tabular-nums"
                value={activeDestIata}
                disabled={destNearestAirports.length === 0}
                onChange={(e) => {
                  const nextIata = e.target.value;
                  onUpdateTrip({ destAirportIata: nextIata });
                  syncAirportTransferHours(activeOriginIata, nextIata);
                }}
              >
                {destNearestAirports.length === 0 ? (
                  <option value="">Enter a U.S. city or ZIP to match airports</option>
                ) : (
                  destNearestAirports.map((match) => (
                    <option key={match.airport.iata} value={match.airport.iata}>
                      {match.airport.iata} — {match.airport.name} ({match.drivingMiles} mi)
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>

          {pairRankResult.allRows.length > 0 ? (
            <div className="max-stops-bar" id="setup-max-stops-control">
              <div className="max-stops-bar-left">
                <span className="max-stops-label">Max Stops</span>
                <div className="segmented segmented-compact" role="group" aria-label="Max stops filter">
                  <button
                    id="btn-setup-max-stops-0"
                    type="button"
                    className={`seg-btn ${maxStops === 0 ? 'active' : ''}`}
                    onClick={() => onUpdateTrip({ maxStops: 0 })}
                  >
                    Nonstop
                  </button>
                  <button
                    id="btn-setup-max-stops-1"
                    type="button"
                    className={`seg-btn ${maxStops === 1 ? 'active' : ''}`}
                    onClick={() => onUpdateTrip({ maxStops: 1 })}
                  >
                    &lt;=1 stop
                  </button>
                  <button
                    id="btn-setup-max-stops-2"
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
                    id="btn-setup-search-nonstop"
                    type="button"
                    className="btn btn-sm"
                    disabled={nonstopSearching}
                    onClick={() => void onSearchNonstopOnly()}
                  >
                    {nonstopSearching ? 'Searching nonstop...' : 'Search nonstop only'}
                  </button>
                ) : (
                  <span className="field-hint">Max 15h/leg · excludes 3+ stops</span>
                )}
              </div>
            </div>
          ) : null}

          {nonstopFallbackBanner ? (
            <div
              id="setup-nonstop-fallback-banner"
              className="editorial-note"
              style={{ gridColumn: '1 / -1', padding: '0.55rem 0.85rem' }}
            >
              {nonstopFallbackBanner}
            </div>
          ) : null}

          {pairRankResult.allRows.length > 0 ? (
            <div className="pair-ranker" id="top-airport-pairs">
              <div className="pair-ranker-head">
                <div className="pair-ranker-title-wrap">
                  <span className="pair-ranker-eyebrow">Top Airport Pairs</span>
                  <span className="pair-ranker-note">
                    Est. total = RT fare + wallet bags/seats + extra airport drive
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                  {pairRankResult.pricedPairCount === 0 && !pairRankLoading ? (
                    <button
                      id="btn-check-all-pairs"
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void onCheckAllAirportPairs()}
                    >
                      Check 3x3 Fares (1 search)
                    </button>
                  ) : null}
                  <span className="provenance-tag tabular-nums">
                    {pairRankLoading
                      ? 'Checking 3x3 pairs...'
                      : pairRankResult.pricedPairCount > 0
                        ? `${pairRankResult.pricedPairCount}/${pairRankResult.allRows.length} priced`
                        : pairRankConfigured
                          ? 'On-demand (0 searches used)'
                          : 'Manual mode'}
                  </span>
                </div>
              </div>

              <div className="pair-ranker-list" role="list">
                {visiblePairRows.map((row) => {
                  const isSelected =
                    activeOriginIata === row.originIata && activeDestIata === row.destIata;
                  const isChecking = checkingPairKeys.includes(row.pairKey);
                  const wasCheckedEmpty = checkedEmptyPairs.includes(row.pairKey);
                  const showDistinctDriveTag =
                    !row.winnerBadge ||
                    (row.winnerBadge !== 'Closest' && row.extraDriveTag !== row.winnerBadge);

                  return (
                    <div
                      key={row.pairKey}
                      role="listitem"
                      className={`pair-row ${isSelected ? 'active' : ''}`}
                    >
                      <button
                        id={`pair-row-${row.originIata}-${row.destIata}`}
                        type="button"
                        className="pair-row-select"
                        aria-pressed={isSelected}
                        onClick={() => handleSelectRankedPair(row)}
                      >
                        <span className="pair-row-main">
                          <span className="pair-row-top">
                            <strong className="pair-route tabular-nums">
                              {row.originIata} → {row.destIata}
                            </strong>
                            {row.winnerBadge ? (
                              <span className="pair-tag">{row.winnerBadge}</span>
                            ) : null}
                            {showDistinctDriveTag ? (
                              <span className="pair-drive-tag tabular-nums">
                                {row.extraDriveTag}
                              </span>
                            ) : null}
                          </span>
                          <span className="pair-row-sub">
                            {row.airlineStopsLabel
                              ? row.airlineStopsLabel
                              : wasCheckedEmpty
                                ? maxStops === 0
                                  ? 'No direct flights found'
                                  : noMatchStopLabel
                                : 'Not checked yet'}
                          </span>
                        </span>

                        {row.estDoorToDoorTotalUsd !== null ? (
                          <span className="pair-row-metrics tabular-nums">
                            <strong className="pair-total">
                              {formatUsd(row.estDoorToDoorTotalUsd)}
                            </strong>
                            <span className="pair-time">{row.eachWayTimeLabel}</span>
                          </span>
                        ) : null}
                      </button>

                      <div className="pair-row-action">
                        {row.estDoorToDoorTotalUsd === null ? (
                          pairRankConfigured && !wasCheckedEmpty ? (
                            <button
                              id={`btn-check-pair-${row.originIata}-${row.destIata}`}
                              type="button"
                              className="pair-check-btn"
                              disabled={isChecking}
                              onClick={() => void onCheckAirportPair(row.originIata, row.destIata)}
                            >
                              {isChecking ? 'Checking...' : 'Check'}
                            </button>
                          ) : (
                            <span className="pair-unpriced-label">
                              {wasCheckedEmpty ? 'No fares' : 'Manual'}
                            </span>
                          )
                        ) : null}
                        <a
                          id={`link-track-pair-${row.originIata}-${row.destIata}`}
                          className="pair-track-link"
                          href={buildGoogleFlightsUrl({
                            originIata: row.originIata,
                            destIata: row.destIata,
                            startDate: trip.startDate,
                            endDate: trip.endDate,
                            nights: trip.nights,
                            travelers: trip.travelers,
                          })}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={`Track ${row.originIata} to ${row.destIata} on Google Flights`}
                        >
                          Track on Google Flights
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>

              {pairRankResult.allRows.length > pairRankResult.topRows.length ? (
                <div className="pair-ranker-foot">
                  <button
                    id="btn-toggle-all-pairs"
                    type="button"
                    className="btn-link"
                    style={{ fontSize: '0.8125rem' }}
                    aria-expanded={showAllPairs}
                    onClick={() => setShowAllPairs((prev) => !prev)}
                  >
                    {showAllPairs
                      ? `Show top ${pairRankResult.topRows.length} pairs`
                      : `Show all pairs (${pairRankResult.allRows.length})`}
                  </button>
                  {pairRankResult.missingPairCount > 0 && pairRankConfigured && !showAllPairs ? (
                    <span className="pair-ranker-foot-note">
                      Tap a row to select both airports; expand to check unlisted pairs
                    </span>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="field" style={{ gridColumn: '1 / -1' }}>
            <label className="field-label" htmlFor="input-trip-miles">
              <span>Round-Trip Driving Distance</span>
              <span id="route-provenance-tag" className="provenance-tag tabular-nums">
                {routeProvenanceText}
              </span>
            </label>
            <NumericInput
              id="input-trip-miles"
              value={trip.roundTripMiles}
              min={0}
              suffix="mi"
              onChange={(val) => {
                onUpdateTrip({
                  roundTripMiles: val,
                  routeMeasureSource: 'manual',
                  oneWayDriveHours: undefined,
                });
                onUpdateDrive({ autoCalcHoursFromSpeed: true });
              }}
            />
          </div>

          <div className="field" style={{ gridColumn: '1 / -1' }}>
            <div className="dates-header-row">
              <span className="field-label" style={{ margin: 0 }}>
                Trip Dates
              </span>
              <span id="derived-trip-nights" className="derived-nights-pill tabular-nums">
                {trip.nights} {trip.nights === 1 ? 'night' : 'nights'}
              </span>
            </div>
            <div className="grid-2" style={{ gap: '0.85rem' }}>
              <div className="field">
                <label className="field-label" htmlFor="input-trip-start">
                  Departure
                </label>
                <input
                  id="input-trip-start"
                  type="date"
                  className="input-control tabular-nums"
                  value={trip.startDate}
                  onChange={(e) => onUpdateTrip({ startDate: e.target.value })}
                />
              </div>

              <div className="field">
                <label className="field-label" htmlFor="input-trip-end">
                  Return
                </label>
                <input
                  id="input-trip-end"
                  type="date"
                  className="input-control tabular-nums"
                  value={trip.endDate}
                  onChange={(e) => onUpdateTrip({ endDate: e.target.value })}
                />
              </div>
            </div>
          </div>

          <div className="field">
            <span className="field-label">
              <span>Where Are You Staying?</span>
              <span className="field-hint">
                {trip.lodgingMode === 'family' ? '$0 destination lodging' : 'Hilton cash or points'}
              </span>
            </span>
            <div className="segmented" role="group" aria-label="Lodging mode">
              <button
                id="btn-lodging-hotel"
                type="button"
                className={`seg-btn ${trip.lodgingMode !== 'family' ? 'active' : ''}`}
                onClick={() => onUpdateTrip({ lodgingMode: 'hotel' })}
              >
                Hotel (Hilton)
              </button>
              <button
                id="btn-lodging-family"
                type="button"
                className={`seg-btn ${trip.lodgingMode === 'family' ? 'active' : ''}`}
                onClick={() => onUpdateTrip({ lodgingMode: 'family' })}
              >
                Staying with Family / $0
              </button>
            </div>
            {trip.lodgingMode === 'family' ? (
              <span className="field-hint">
                Destination hotel, taxes, points, and dining credits are set to $0.
              </span>
            ) : null}
          </div>

          <div className="field">
            <span className="field-label">
              <span>Adult Travelers</span>
              <span className="field-hint">1-2 adults · includes dining credits</span>
            </span>
            <div className="segmented" role="group" aria-label="Travelers">
              <button
                id="btn-travelers-1"
                type="button"
                className={`seg-btn ${trip.travelers === 1 ? 'active' : ''}`}
                onClick={() => onUpdateTrip({ travelers: 1 })}
              >
                1 Traveler
              </button>
              <button
                id="btn-travelers-2"
                type="button"
                className={`seg-btn ${trip.travelers === 2 ? 'active' : ''}`}
                onClick={() => onUpdateTrip({ travelers: 2 })}
              >
                2 Travelers
              </button>
            </div>
          </div>

          <Suspense
            fallback={
              <div className="flex-dates-wrap">
                <div className="disclosure-bar flex-dates-bar">
                  <span className="disclosure-summary">Loading flexible dates...</span>
                </div>
              </div>
            }
          >
            <FlexibleDatesPanel
              originIata={activeOriginIata || pairRankResult.topRows[0]?.originIata || ''}
              destIata={activeDestIata || pairRankResult.topRows[0]?.destIata || ''}
              startDate={trip.startDate}
              endDate={trip.endDate}
              nights={trip.nights}
              travelers={trip.travelers}
              maxStops={maxStops}
              baselineFlightsData={baselineFlightsData}
              liveScanResult={flexibleScanResult}
              onScanResultChange={onFlexibleScanChange}
              quotaStatus={quotaStatus}
              quotaNotice={quotaNotice}
              hasCachedHotels={hasCachedHotels}
              onUseDates={(params) => {
                onApplyFlexibleDates(params);
                if (params.originIata && params.destIata) {
                  syncAirportTransferHours(params.originIata, params.destIata);
                }
              }}
              onQuotaExceeded={onQuotaExceeded}
              onSyncQuota={onSyncQuota}
            />
          </Suspense>

          {/* Fly-Only At-Destination Ground Transport & Home Airport Access (Shared Fly Ground State) */}
          <div className="field" style={{ gridColumn: '1 / -1' }}>
            <div className="paper-panel setup-ground-panel">
              <div className="grid-2" style={{ gap: '1.1rem 1.5rem' }}>
                <div className="field">
                  <span className="field-label">
                    <span>Getting Around at Destination (Fly)</span>
                    <span className="field-hint tabular-nums">
                      {flyGround.destGroundMode === 'family_pickup'
                        ? '$0'
                        : flyGround.destGroundMode === 'rental'
                          ? `${formatUsd(flyGround.dailyRentalRate, 0)}/day × ${trip.nights}n`
                          : `${formatUsd(flyGround.destRideshareTotal, 0)} RT`}
                    </span>
                  </span>
                  <div className="segmented" role="group" aria-label="Destination ground transport">
                    {(
                      [
                        { id: 'family_pickup', label: 'Family Pickup / Borrow Car — $0' },
                        { id: 'rental', label: 'Rental Car' },
                        { id: 'rideshare', label: 'Rideshare' },
                      ] as Array<{ id: DestGroundMode; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        id={`btn-dest-transport-${opt.id}`}
                        type="button"
                        className={`seg-btn ${flyGround.destGroundMode === opt.id ? 'active' : ''}`}
                        onClick={() => onUpdateFlyGround({ destGroundMode: opt.id })}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  {flyGround.destGroundMode === 'rental' ? (
                    <div className="setup-inline-rate">
                      <label className="field-label" htmlFor="input-setup-rental-rate">
                        <span>Rental Car Daily Rate</span>
                        <span className="field-hint tabular-nums">
                          {formatUsd(flyGround.dailyRentalRate * trip.nights, 0)} base ({trip.nights}{' '}
                          {trip.nights === 1 ? 'night' : 'nights'})
                        </span>
                      </label>
                      <NumericInput
                        id="input-setup-rental-rate"
                        value={flyGround.dailyRentalRate}
                        min={0}
                        prefix="$"
                        suffix="/day"
                        onChange={(val) => onUpdateFlyGround({ dailyRentalRate: val })}
                      />
                      <span className="field-hint">
                        incl. est. taxes, fuel &amp; Surpass -12% discount
                      </span>
                    </div>
                  ) : null}
                  {flyGround.destGroundMode === 'rideshare' ? (
                    <div className="setup-inline-rate">
                      <label className="field-label" htmlFor="input-setup-rideshare-rt">
                        <span>Destination Rideshare / Taxi (Round-Trip)</span>
                      </label>
                      <NumericInput
                        id="input-setup-rideshare-rt"
                        value={flyGround.destRideshareTotal}
                        min={0}
                        prefix="$"
                        suffix="RT"
                        onChange={(val) => onUpdateFlyGround({ destRideshareTotal: val })}
                      />
                    </div>
                  ) : null}
                </div>

                <div className="field">
                  <span className="field-label">
                    <span>Home Airport Access (Fly)</span>
                    <span className="field-hint tabular-nums">
                      {flyGround.homeAccessMode === 'dropoff'
                        ? '$0'
                        : flyGround.homeAccessMode === 'parking'
                          ? `${flyGround.airportParkingDays}d × ${formatUsd(flyGround.airportDailyParkingRate, 0)} = ${formatUsd(flyGround.airportParkingDays * flyGround.airportDailyParkingRate, 0)}`
                          : `${formatUsd(flyGround.homeAirportRideshareRT, 0)} RT`}
                    </span>
                  </span>
                  <div className="segmented" role="group" aria-label="Home airport access">
                    {(
                      [
                        { id: 'parking', label: 'Parking' },
                        { id: 'dropoff', label: 'Drop-Off ($0)' },
                        { id: 'rideshare', label: 'Rideshare' },
                      ] as Array<{ id: AirportAccessMode; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        id={`btn-airport-access-${opt.id}`}
                        type="button"
                        className={`seg-btn ${flyGround.homeAccessMode === opt.id ? 'active' : ''}`}
                        onClick={() => onUpdateFlyGround({ homeAccessMode: opt.id })}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  {flyGround.homeAccessMode === 'parking' ? (
                    <div className="setup-inline-rate">
                      <label className="field-label" htmlFor="input-setup-parking-rate">
                        <span>Daily Airport Parking Rate</span>
                        <span className="field-hint tabular-nums">
                          {flyGround.airportParkingDays} days (synced to trip dates)
                        </span>
                      </label>
                      <NumericInput
                        id="input-setup-parking-rate"
                        value={flyGround.airportDailyParkingRate}
                        min={0}
                        prefix="$"
                        suffix="/day"
                        onChange={(val) => onUpdateFlyGround({ airportDailyParkingRate: val })}
                      />
                    </div>
                  ) : null}
                  {flyGround.homeAccessMode === 'rideshare' ? (
                    <div className="setup-inline-rate">
                      <label className="field-label" htmlFor="input-setup-home-rideshare-rt">
                        <span>Home Airport Rideshare (Round-Trip)</span>
                      </label>
                      <NumericInput
                        id="input-setup-home-rideshare-rt"
                        value={flyGround.homeAirportRideshareRT}
                        min={0}
                        prefix="$"
                        suffix="RT"
                        onChange={(val) => onUpdateFlyGround({ homeAirportRideshareRT: val })}
                      />
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          </div>

          <div className="field" style={{ gridColumn: '1 / -1' }}>
            <div className="paper-panel" style={{ padding: '0.75rem 0.95rem' }}>
              <div className="toggle-row" style={{ paddingTop: 0, borderBottom: drive.includeEnRouteStop ? undefined : 'none', paddingBottom: drive.includeEnRouteStop ? '0.55rem' : 0 }}>
                <div className="toggle-label-group">
                  <span className="toggle-title">+1 overnight stop each way (Drive)</span>
                  <span className="toggle-desc tabular-nums">
                    {drive.includeEnRouteStop
                      ? `Adds 2 nights RT: ${formatUsd(drive.enRouteHotelUsd * 2)} lodging + ${formatUsd(drive.enRouteMealsUsd * 2)} meals = +${formatUsd((drive.enRouteHotelUsd + drive.enRouteMealsUsd) * 2)} Drive cash`
                      : 'Optional highway hotel + meal stopover on outbound and return legs'}
                  </span>
                </div>
                <button
                  id="toggle-setup-drive-stopover"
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
                <div className="grid-2" style={{ gap: '0.75rem', marginTop: '0.6rem' }}>
                  <div className="field">
                    <label className="field-label" htmlFor="input-setup-stopover-hotel">
                      Nightly Lodging (each way)
                      <span className="field-hint tabular-nums">
                        {formatUsd(drive.enRouteHotelUsd * 2)} RT
                      </span>
                    </label>
                    <NumericInput
                      id="input-setup-stopover-hotel"
                      value={drive.enRouteHotelUsd}
                      min={0}
                      prefix="$"
                      suffix="/nt"
                      onChange={(val) => onUpdateDrive({ enRouteHotelUsd: val })}
                    />
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor="input-setup-stopover-meals">
                      Meal Estimate (party / stop)
                      <span className="field-hint tabular-nums">
                        {formatUsd(drive.enRouteMealsUsd * 2)} RT
                      </span>
                    </label>
                    <NumericInput
                      id="input-setup-stopover-meals"
                      value={drive.enRouteMealsUsd}
                      min={0}
                      prefix="$"
                      suffix="/stop"
                      onChange={(val) => onUpdateDrive({ enRouteMealsUsd: val })}
                    />
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </section>

      {/* Collapsible Set-Once Saved Setup (Vehicle/Fuel + Loyalty & Card Wallet) */}
      <section className="sub-section" style={{ gap: '0' }} id="saved-setup-section">
        <div className="saved-setup-bar">
          <div className="saved-setup-summary tabular-nums">
            <strong>Saved Setup:</strong> {savedSetupSummary}
          </div>
          <button
            id="btn-toggle-saved-setup"
            type="button"
            className="btn btn-sm"
            aria-expanded={showSavedSetup}
            onClick={() => setShowSavedSetup((prev) => !prev)}
          >
            {showSavedSetup ? 'Done' : 'Edit'}
          </button>
        </div>

        {showSavedSetup ? (
          <div className="paper-panel editorial-stack" style={{ gap: '1.5rem' }}>
            <div>
              <div className="sub-section-head" style={{ marginBottom: '0.9rem' }}>
                <h3 className="sub-section-title" style={{ fontSize: '1.08rem' }}>
                  Vehicle &amp; Fuel
                </h3>
                <span className="sub-section-caption tabular-nums">
                  Est. round-trip fuel: {formatUsd(estPumpGasCost, 2)}
                </span>
              </div>

              <div className="grid-2">
                <div className="field">
                  <label className="field-label" htmlFor="input-gas-price">
                    <span>Fuel Price</span>
                    <span className="field-actions">
                      <span id="gas-provenance-tag" className="provenance-tag">
                        {gasProvenanceText}
                      </span>
                      <button
                        id="btn-refresh-gas"
                        type="button"
                        className="btn-link"
                        disabled={isRefreshingGas}
                        onClick={() =>
                          void refreshGasForRoute({
                            originState:
                              originResolved?.stateCode ?? extractUsStateCode(trip.origin),
                            destState:
                              destResolved?.stateCode ?? extractUsStateCode(trip.destination),
                            grade: fuelGrade,
                            bypassCache: true,
                            forceOverwriteManual: true,
                          })
                        }
                      >
                        {isRefreshingGas ? 'Updating...' : 'Refresh'}
                      </button>
                    </span>
                  </label>
                  <NumericInput
                    id="input-gas-price"
                    value={assumptions.gasPricePerGallon}
                    min={0}
                    decimals={2}
                    prefix="$"
                    suffix="/gal"
                    onChange={(val) =>
                      onUpdateAssumptions({
                        gasPricePerGallon: val,
                        gasPriceSource: 'manual',
                        gasPriceProvenanceLabel: 'Custom price',
                      })
                    }
                  />
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '0.5rem',
                      flexWrap: 'wrap',
                    }}
                  >
                    <a
                      id="link-aaa-gas-setup"
                      className="external-rate-link"
                      href={buildAaaGasPricesUrl()}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      AAA State Averages →
                    </a>
                    <select
                      id="select-fuel-grade-inline"
                      aria-label="Fuel grade"
                      className="select-control"
                      style={{ width: 'auto', padding: '0.32rem 0.55rem', fontSize: '0.875rem' }}
                      value={fuelGrade}
                      onChange={(e) => {
                        const nextGrade = e.target.value as FuelGrade;
                        onUpdateAssumptions({ fuelGrade: nextGrade });
                        void refreshGasForRoute({
                          originState:
                            originResolved?.stateCode ?? extractUsStateCode(trip.origin),
                          destState:
                            destResolved?.stateCode ?? extractUsStateCode(trip.destination),
                          grade: nextGrade,
                          forceOverwriteManual: true,
                        });
                      }}
                    >
                      <option value="regular">Regular (1.00x)</option>
                      <option value="midgrade">Midgrade (1.12x)</option>
                      <option value="premium">Premium (1.22x)</option>
                    </select>
                  </div>
                </div>

                <div className="field">
                  <label className="field-label" htmlFor="input-vehicle-mpg">
                    Vehicle Fuel Economy
                  </label>
                  <NumericInput
                    id="input-vehicle-mpg"
                    value={assumptions.vehicleMpg}
                    min={1}
                    suffix="MPG"
                    onChange={(val) => onUpdateAssumptions({ vehicleMpg: Math.max(1, val) })}
                  />
                </div>
              </div>
            </div>

            <div>
              <div className="sub-section-head" style={{ marginBottom: '0.9rem' }}>
                <h3 className="sub-section-title" style={{ fontSize: '1.08rem' }}>
                  Traveler Loyalty &amp; Card Wallet
                </h3>
                <span className="sub-section-caption">
                  Applies 2026 Hilton perks and airline 1st checked bag waivers
                </span>
              </div>

              <div className="grid-2 card-wallet-grid">
                <label className="wallet-item" htmlFor="wallet-hilton-diamond">
                  <input
                    id="wallet-hilton-diamond"
                    type="checkbox"
                    checked={wallet.hiltonHonorsDiamond}
                    onChange={(e) => onUpdateWallet({ hiltonHonorsDiamond: e.target.checked })}
                  />
                  <span className="wallet-item-text">
                    <strong>Hilton Honors Diamond</strong>
                    <span>100% bonus points, 5th Night Free, MyWay dining credit</span>
                  </span>
                </label>

                <label className="wallet-item" htmlFor="wallet-amex-surpass">
                  <input
                    id="wallet-amex-surpass"
                    type="checkbox"
                    checked={wallet.amexHiltonSurpass}
                    onChange={(e) => onUpdateWallet({ amexHiltonSurpass: e.target.checked })}
                  />
                  <span className="wallet-item-text">
                    <strong>Amex Hilton Honors Surpass</strong>
                    <span>
                      Complimentary Gold, 12x Hilton, 6x gas/dining, $50/qtr credit, National
                      Executive
                    </span>
                  </span>
                </label>

                <label className="wallet-item" htmlFor="wallet-aa-card">
                  <input
                    id="wallet-aa-card"
                    type="checkbox"
                    checked={wallet.americanAirlinesCard}
                    onChange={(e) => onUpdateWallet({ americanAirlinesCard: e.target.checked })}
                  />
                  <span className="wallet-item-text">
                    <strong>American Airlines Credit Card</strong>
                    <span>$0 first checked bag for traveler + companion on AA flights</span>
                  </span>
                </label>

                <label className="wallet-item" htmlFor="wallet-united-card">
                  <input
                    id="wallet-united-card"
                    type="checkbox"
                    checked={wallet.unitedAirlinesCard}
                    onChange={(e) => onUpdateWallet({ unitedAirlinesCard: e.target.checked })}
                  />
                  <span className="wallet-item-text">
                    <strong>United Airlines Credit Card</strong>
                    <span>$0 first checked bag for traveler + companion on United flights</span>
                  </span>
                </label>
              </div>
            </div>
          </div>
        ) : null}
      </section>

      {/* Single Collapsible Advanced Assumptions */}
      <section className="sub-section" style={{ gap: '0' }}>
        <div className="disclosure-bar">
          <button
            id="btn-toggle-tab1-advanced"
            type="button"
            className="disclosure-btn"
            aria-expanded={showAdvanced}
            onClick={() => setShowAdvanced((prev) => !prev)}
          >
            {showAdvanced ? '- Hide Assumptions' : '+ Advanced Assumptions'}
          </button>
          <span className="disclosure-summary tabular-nums">
            Point Value: {formatCpp(assumptions.pointValuationUsd)} | Mileage:{' '}
            {assumptions.useIrsStandardRate
              ? `IRS $${assumptions.irsPerMileRate.toFixed(2)}/mi`
              : assumptions.includeWearAndTear
                ? `Fuel + $${assumptions.perMileMaintenanceRate.toFixed(2)}/mi`
                : 'Fuel only'}{' '}
            | Rest: {drive.autoRestStops ? `${drive.restStopMinutesPer3Hours}m / 3h` : `${drive.restStopHoursRT}h`}
          </span>
        </div>

        {showAdvanced ? (
          <div className="paper-panel editorial-stack" style={{ gap: '1.5rem' }}>
            {/* Mileage & Wear-and-Tear Rules */}
            <div>
              <div className="toggle-row">
                <div className="toggle-label-group">
                  <span className="toggle-title">
                    Use Official 2026 IRS Standard Mileage Rate ($0.76/mi)
                  </span>
                  <span className="toggle-desc">
                    {HILTON_2026_POLICY_FLAGS.irsMileageCitation} — replaces separate fuel &amp;
                    wear-and-tear to prevent double-counting
                  </span>
                </div>
                <button
                  id="toggle-irs-rate"
                  type="button"
                  role="switch"
                  aria-checked={assumptions.useIrsStandardRate}
                  className={`switch-btn ${assumptions.useIrsStandardRate ? 'on' : ''}`}
                  onClick={() =>
                    onUpdateAssumptions({ useIrsStandardRate: !assumptions.useIrsStandardRate })
                  }
                >
                  <span className="switch-thumb" />
                </button>
              </div>

              {assumptions.useIrsStandardRate ? (
                <div className="editorial-note" style={{ marginTop: '0.75rem' }}>
                  <strong>IRS IR-2026-29 Active:</strong> Separate pump fuel cash and per-mile
                  wear-and-tear are set to $0 to prevent double-counting. Estimated gas pump spend
                  still earns 6x Surpass gas points if paid on card.
                </div>
              ) : null}

              <div className="grid-2" style={{ marginTop: '0.85rem' }}>
                <div className="field">
                  <label className="field-label" htmlFor="input-maintenance-rate">
                    Wear &amp; Tear Rate
                    <button
                      id="toggle-wear-tear"
                      type="button"
                      className="btn-link"
                      disabled={assumptions.useIrsStandardRate}
                      onClick={() =>
                        onUpdateAssumptions({
                          includeWearAndTear: !assumptions.includeWearAndTear,
                        })
                      }
                    >
                      {assumptions.includeWearAndTear ? 'Included' : 'Excluded'}
                    </button>
                  </label>
                  <NumericInput
                    id="input-maintenance-rate"
                    value={assumptions.perMileMaintenanceRate}
                    min={0}
                    decimals={2}
                    prefix="$"
                    suffix="/mi"
                    disabled={assumptions.useIrsStandardRate || !assumptions.includeWearAndTear}
                    onChange={(val) => onUpdateAssumptions({ perMileMaintenanceRate: val })}
                  />
                </div>

                <div className="field">
                  <label className="field-label" htmlFor="input-irs-rate">
                    IRS Per-Mile Rate
                  </label>
                  <NumericInput
                    id="input-irs-rate"
                    value={assumptions.irsPerMileRate}
                    min={0}
                    decimals={2}
                    prefix="$"
                    suffix="/mi"
                    disabled={!assumptions.useIrsStandardRate}
                    onChange={(val) => onUpdateAssumptions({ irsPerMileRate: val })}
                  />
                </div>
              </div>
            </div>

            {/* Rest-stop buffer & Airport buffer + Point Valuation */}
            <div className="grid-2">
              <div className="field">
                <label className="field-label" htmlFor="input-rest-minutes">
                  <span>Drive Rest Buffer (min per 3 hrs)</span>
                  <button
                    id="toggle-auto-rest"
                    type="button"
                    className="btn-link"
                    onClick={() => onUpdateDrive({ autoRestStops: !drive.autoRestStops })}
                  >
                    {drive.autoRestStops ? 'Auto' : 'Manual'}
                  </button>
                </label>
                <NumericInput
                  id="input-rest-minutes"
                  value={drive.restStopMinutesPer3Hours}
                  min={0}
                  max={90}
                  decimals={0}
                  suffix="min/3h"
                  disabled={!drive.autoRestStops}
                  onChange={(val) => onUpdateDrive({ restStopMinutesPer3Hours: val })}
                />
              </div>

              <div className="field">
                <label className="field-label" htmlFor="input-shared-airport-buffer">
                  Airport Curb/TSA Buffer (RT total)
                  <span className="field-hint">Applies to both Fly columns</span>
                </label>
                <NumericInput
                  id="input-shared-airport-buffer"
                  value={flyStandard.airportBufferHoursRT}
                  min={0}
                  decimals={1}
                  suffix="hrs"
                  onChange={(val) => {
                    onUpdateFlyBudget({ airportBufferHoursRT: val });
                    onUpdateFlyStandard({ airportBufferHoursRT: val });
                  }}
                />
              </div>

              <div className="field">
                <label className="field-label" htmlFor="input-cpp-valuation">
                  Hilton Point Valuation
                  <span className="field-hint">
                    {formatCpp(assumptions.pointValuationUsd)} ·{' '}
                    {resolvePointsValuationLabel(assumptions.pointValuationUsd)}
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
                      const isActive =
                        matchPointsValuationPresetByUsd(assumptions.pointValuationUsd) === presetId;
                      return (
                        <button
                          key={presetId}
                          id={`btn-tab1-preset-${presetId}`}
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
                  <div style={{ flex: '1 1 130px', maxWidth: '185px' }}>
                    <NumericInput
                      id="input-cpp-valuation"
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
              </div>

              <div className="field">
                <span className="field-label">
                  Surpass Quarterly Hilton Credits
                  <span className="field-hint">
                    Dates span {trip.quartersSpanned}{' '}
                    {trip.quartersSpanned === 1 ? 'calendar quarter' : 'calendar quarters'}
                  </span>
                </span>
                <div className="segmented">
                  <button
                    id="btn-quarters-0"
                    type="button"
                    className={`seg-btn ${hilton.unusedQuarterlyCreditsCount === 0 ? 'active' : ''}`}
                    onClick={() => onUpdateHilton({ unusedQuarterlyCreditsCount: 0 })}
                  >
                    None ($0)
                  </button>
                  <button
                    id="btn-quarters-1"
                    type="button"
                    className={`seg-btn ${hilton.unusedQuarterlyCreditsCount === 1 ? 'active' : ''}`}
                    onClick={() => {
                      onUpdateTrip({ quartersSpanned: 1 });
                      onUpdateHilton({ unusedQuarterlyCreditsCount: 1 });
                    }}
                  >
                    1 Quarter ($50)
                  </button>
                  <button
                    id="btn-quarters-2"
                    type="button"
                    className={`seg-btn ${hilton.unusedQuarterlyCreditsCount === 2 ? 'active' : ''}`}
                    onClick={() => {
                      onUpdateTrip({ quartersSpanned: 2 });
                      onUpdateHilton({ unusedQuarterlyCreditsCount: 2 });
                    }}
                  >
                    2 Quarters ($100)
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </section>

      {/* Saved Trip Snapshots (localStorage, 0 API credits) */}
      <section className="sub-section" id="saved-trip-snapshots">
        <div className="sub-section-head">
          <h3 className="sub-section-title">Saved Trip Snapshots</h3>
          <span className="sub-section-caption tabular-nums">
            {snapshots.length}/{MAX_SAVED_SNAPSHOTS} saved locally · 0 live searches
          </span>
        </div>

        <div className="snapshot-save-row">
          <input
            id="input-snapshot-name"
            type="text"
            className="input-control"
            placeholder={`Scenario name (default: ${trip.tripName || `${trip.origin} to ${trip.destination}`})`}
            value={snapshotName}
            onChange={(e) => setSnapshotName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                const updated = saveTripSnapshot({ name: snapshotName, state });
                setSnapshots(updated);
                setSnapshotName('');
                setSnapshotStatus(`Saved "${updated[0]?.name ?? 'Snapshot'}".`);
              }
            }}
          />
          <button
            id="btn-save-snapshot"
            type="button"
            className="btn btn-primary"
            onClick={() => {
              const updated = saveTripSnapshot({ name: snapshotName, state });
              setSnapshots(updated);
              setSnapshotName('');
              setSnapshotStatus(`Saved "${updated[0]?.name ?? 'Snapshot'}".`);
            }}
          >
            Save Snapshot
          </button>
        </div>

        {snapshotStatus ? (
          <div className="field-hint" style={{ marginTop: '-0.35rem' }}>
            {snapshotStatus}
          </div>
        ) : null}

        {snapshots.length > 0 ? (
          <div className="snapshot-list" role="list">
            {snapshots.map((snap) => (
              <div key={snap.id} role="listitem" className="snapshot-row">
                <div className="snapshot-row-main">
                  <strong className="snapshot-name">{snap.name}</strong>
                  <span className="snapshot-meta tabular-nums">
                    {snap.summary} · Saved {new Date(snap.savedAt).toLocaleDateString()}
                  </span>
                </div>
                <div className="snapshot-row-actions">
                  <button
                    id={`btn-load-snapshot-${snap.id}`}
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      onLoadSnapshot(sanitizeSnapshotStateForLoad(snap));
                      setSnapshotStatus(`Loaded "${snap.name}".`);
                    }}
                  >
                    Load
                  </button>
                  <button
                    id={`btn-delete-snapshot-${snap.id}`}
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      const updated = deleteTripSnapshot(snap.id);
                      setSnapshots(updated);
                      setSnapshotStatus(`Deleted "${snap.name}".`);
                    }}
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="field-hint" style={{ margin: 0 }}>
            Save named trip scenarios locally to compare routes, stopovers, or date windows without
            re-spending live search quota.
          </p>
        )}
      </section>

      <StepNavFooter
        currentTab="setup"
        lodgingMode={trip.lodgingMode}
        onGoToTab={onGoToTab}
      />
    </div>
  );
}
