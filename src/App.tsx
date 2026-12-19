import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DataProvenanceFooter } from './components/DataProvenanceFooter';
import { PwaInstallBanner } from './components/PwaInstallBanner';
import { StickyHeader } from './components/StickyHeader';
import { Tab1TripSetup } from './components/Tab1TripSetup';
import { Tab2CostEngine } from './components/Tab2CostEngine';
import { Tab3HiltonEngine } from './components/Tab3HiltonEngine';
import { Tab4DecisionSummary } from './components/Tab4DecisionSummary';
import { calculateOptimizerResults } from './engine/calculator';
import {
  clearLiveBrowserCache,
  fetchLiveFlights,
  fetchLiveGas,
  fetchLiveHotels,
  fetchLiveRoute,
} from './services/liveDataClient';
import { useOptimizerState } from './state/useOptimizerState';
import type {
  FlightsApiResponse,
  HotelsApiResponse,
  TabId,
  TravelModeId,
} from './types/optimizer';

export function App() {
  const [activeTab, setActiveTab] = useState<TabId>('compare');
  const [activeCompareModeTab, setActiveCompareModeTab] = useState<TravelModeId>('drive');
  const [flightsData, setFlightsData] = useState<FlightsApiResponse | null>(null);
  const [hotelsData, setHotelsData] = useState<HotelsApiResponse | null>(null);
  const [flightsLoading, setFlightsLoading] = useState(false);
  const [hotelsLoading, setHotelsLoading] = useState(false);
  const [isRefreshingAll, setIsRefreshingAll] = useState(false);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string | null>(null);

  const {
    state,
    setChosenMode,
    updateWallet,
    updateTrip,
    updateAssumptions,
    updateDrive,
    updateFlyBudget,
    updateFlyStandard,
    applyLiveFlightItinerary,
    applyLiveHotelProperty,
    updateHilton,
    updateYtd,
    resetToDefaults,
    importStateFromJson,
  } = useOptimizerState();

  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const results = useMemo(() => calculateOptimizerResults(state), [state]);

  // Initial route & gas resolution on mount (cached 6h in localStorage + server)
  useEffect(() => {
    let active = true;
    const init = async () => {
      const current = stateRef.current;
      const routeRes = await fetchLiveRoute({
        origin: current.trip.origin,
        destination: current.trip.destination,
        originCoords:
          typeof current.trip.originLat === 'number' && typeof current.trip.originLng === 'number'
            ? {
                lat: current.trip.originLat,
                lng: current.trip.originLng,
                stateCode: current.trip.originState,
              }
            : undefined,
        destCoords:
          typeof current.trip.destLat === 'number' && typeof current.trip.destLng === 'number'
            ? {
                lat: current.trip.destLat,
                lng: current.trip.destLng,
                stateCode: current.trip.destState,
              }
            : undefined,
      });

      if (!active) return;
      if (routeRes && current.trip.routeMeasureSource !== 'manual') {
        updateTrip({
          roundTripMiles: routeRes.roundTripMiles,
          oneWayDriveHours: routeRes.oneWayDriveHours,
          routeMeasureSource: routeRes.source,
          originLat: routeRes.origin.lat,
          originLng: routeRes.origin.lng,
          originState: routeRes.origin.stateCode ?? undefined,
          destLat: routeRes.destination.lat,
          destLng: routeRes.destination.lng,
          destState: routeRes.destination.stateCode ?? undefined,
        });
        updateDrive({
          manualDrivingHoursRT: routeRes.roundTripDriveHours,
        });
      }

      if (current.assumptions.gasPriceSource !== 'manual') {
        const gasRes = await fetchLiveGas({
          originState: routeRes?.origin.stateCode ?? current.trip.originState ?? null,
          destState: routeRes?.destination.stateCode ?? current.trip.destState ?? null,
          fuelGrade: current.assumptions.fuelGrade ?? 'regular',
        });
        if (!active) return;
        updateAssumptions({
          gasPricePerGallon: gasRes.pricePerGallon,
          gasPriceSource: gasRes.source,
          gasPriceProvenanceLabel: gasRes.provenanceLabel,
        });
      }

      setLastRefreshedAt(new Date().toISOString());
    };
    void init();
    return () => {
      active = false;
    };
    // Only run on initial mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-sync live flights whenever airport pair, dates, or party size changes
  useEffect(() => {
    const dep = state.trip.originAirportIata;
    const arr = state.trip.destAirportIata;
    if (!dep || !arr || !state.trip.startDate || !state.trip.endDate) return;

    let active = true;
    const syncFlights = async () => {
      setFlightsLoading(true);
      try {
        const resp = await fetchLiveFlights({
          departureId: dep,
          arrivalId: arr,
          outboundDate: state.trip.startDate,
          returnDate: state.trip.endDate,
          adults: state.trip.travelers,
        });
        if (!active) return;
        setFlightsData(resp);
        setLastRefreshedAt(resp.fetchedAt);

        if (resp.status === 'ok') {
          if (
            resp.budgetItineraries.length > 0 &&
            (stateRef.current.flyBudget.fareSource === 'live_serpapi' ||
              stateRef.current.flyBudget.roundTripFarePerPerson === 0)
          ) {
            applyLiveFlightItinerary('budget', resp.budgetItineraries[0]);
          }
          if (
            resp.standardItineraries.length > 0 &&
            (stateRef.current.flyStandard.fareSource === 'live_serpapi' ||
              stateRef.current.flyStandard.roundTripFarePerPerson === 0)
          ) {
            applyLiveFlightItinerary('standard', resp.standardItineraries[0]);
          }
        }
      } finally {
        if (active) setFlightsLoading(false);
      }
    };
    void syncFlights();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    state.trip.originAirportIata,
    state.trip.destAirportIata,
    state.trip.startDate,
    state.trip.endDate,
    state.trip.travelers,
  ]);

  // Re-sync live hotels whenever destination, dates, or party size changes
  useEffect(() => {
    const dest = state.trip.destination.trim();
    if (!dest || !state.trip.startDate || !state.trip.endDate) return;

    let active = true;
    const syncHotels = async () => {
      setHotelsLoading(true);
      try {
        const resp = await fetchLiveHotels({
          destination: dest,
          checkInDate: state.trip.startDate,
          checkOutDate: state.trip.endDate,
          adults: state.trip.travelers,
        });
        if (!active) return;
        setHotelsData(resp);
        if (
          resp.status === 'ok' &&
          resp.properties.length > 0 &&
          (stateRef.current.hilton.rateSource === 'live_serpapi' ||
            !stateRef.current.hilton.selectedPropertyName)
        ) {
          applyLiveHotelProperty(resp.properties[0]);
        }
      } finally {
        if (active) setHotelsLoading(false);
      }
    };
    void syncHotels();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    state.trip.destination,
    state.trip.startDate,
    state.trip.endDate,
    state.trip.travelers,
  ]);

  const handleRefreshAllLive = useCallback(
    async (force = true) => {
      if (force) clearLiveBrowserCache();
      setIsRefreshingAll(true);
      try {
        const current = stateRef.current;
        const [routeRes, gasRes, flightsRes, hotelsRes] = await Promise.all([
          fetchLiveRoute({
            origin: current.trip.origin,
            destination: current.trip.destination,
            forceRefresh: force,
          }),
          fetchLiveGas({
            originState: current.trip.originState ?? null,
            destState: current.trip.destState ?? null,
            fuelGrade: current.assumptions.fuelGrade ?? 'regular',
            forceRefresh: force,
          }),
          current.trip.originAirportIata && current.trip.destAirportIata
            ? fetchLiveFlights({
                departureId: current.trip.originAirportIata,
                arrivalId: current.trip.destAirportIata,
                outboundDate: current.trip.startDate,
                returnDate: current.trip.endDate,
                adults: current.trip.travelers,
                forceRefresh: force,
              })
            : Promise.resolve(null),
          fetchLiveHotels({
            destination: current.trip.destination,
            checkInDate: current.trip.startDate,
            checkOutDate: current.trip.endDate,
            adults: current.trip.travelers,
            forceRefresh: force,
          }),
        ]);

        if (routeRes) {
          updateTrip({
            roundTripMiles: routeRes.roundTripMiles,
            oneWayDriveHours: routeRes.oneWayDriveHours,
            routeMeasureSource: routeRes.source,
            originLat: routeRes.origin.lat,
            originLng: routeRes.origin.lng,
            originState: routeRes.origin.stateCode ?? undefined,
            destLat: routeRes.destination.lat,
            destLng: routeRes.destination.lng,
            destState: routeRes.destination.stateCode ?? undefined,
          });
          updateDrive({
            autoCalcHoursFromSpeed: false,
            manualDrivingHoursRT: routeRes.roundTripDriveHours,
          });
        }

        if (gasRes) {
          updateAssumptions({
            gasPricePerGallon: gasRes.pricePerGallon,
            gasPriceSource: gasRes.source,
            gasPriceProvenanceLabel: gasRes.provenanceLabel,
          });
        }

        if (flightsRes) {
          setFlightsData(flightsRes);
          if (flightsRes.status === 'ok') {
            if (flightsRes.budgetItineraries.length > 0) {
              applyLiveFlightItinerary('budget', flightsRes.budgetItineraries[0]);
            }
            if (flightsRes.standardItineraries.length > 0) {
              applyLiveFlightItinerary('standard', flightsRes.standardItineraries[0]);
            }
          }
        }

        if (hotelsRes) {
          setHotelsData(hotelsRes);
          if (hotelsRes.status === 'ok' && hotelsRes.properties.length > 0) {
            applyLiveHotelProperty(hotelsRes.properties[0]);
          }
        }

        setLastRefreshedAt(new Date().toISOString());
      } finally {
        setIsRefreshingAll(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  return (
    <div className="app-shell">
      <StickyHeader
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onSelectCompareMode={setActiveCompareModeTab}
        onRefreshLive={() => void handleRefreshAllLive(true)}
        isRefreshingLive={isRefreshingAll}
        state={state}
        results={results}
      />

      <PwaInstallBanner />

      <main className="main-content">
        {activeTab === 'setup' ? (
          <Tab1TripSetup
            state={state}
            onUpdateTrip={updateTrip}
            onUpdateWallet={updateWallet}
            onUpdateAssumptions={updateAssumptions}
            onUpdateDrive={updateDrive}
            onUpdateFlyBudget={updateFlyBudget}
            onUpdateFlyStandard={updateFlyStandard}
            onResetDefaults={resetToDefaults}
            onRefreshLive={handleRefreshAllLive}
          />
        ) : null}

        {activeTab === 'compare' ? (
          <Tab2CostEngine
            state={state}
            results={results}
            flightsData={flightsData}
            flightsLoading={flightsLoading}
            activeModeTab={activeCompareModeTab}
            onSelectModeTab={setActiveCompareModeTab}
            onChooseMode={setChosenMode}
            onUpdateDrive={updateDrive}
            onUpdateFlyBudget={updateFlyBudget}
            onUpdateFlyStandard={updateFlyStandard}
            onApplyFlightItinerary={applyLiveFlightItinerary}
            onGoToTab={setActiveTab}
          />
        ) : null}

        {activeTab === 'hilton' ? (
          <Tab3HiltonEngine
            state={state}
            results={results}
            hotelsData={hotelsData}
            hotelsLoading={hotelsLoading}
            onUpdateHilton={updateHilton}
            onApplyHotelProperty={applyLiveHotelProperty}
            onUpdateYtd={updateYtd}
          />
        ) : null}

        {activeTab === 'summary' ? (
          <Tab4DecisionSummary
            state={state}
            results={results}
            flightsData={flightsData}
            hotelsData={hotelsData}
            onChooseMode={setChosenMode}
            onImportJson={importStateFromJson}
          />
        ) : null}
      </main>

      <DataProvenanceFooter
        state={state}
        results={results}
        flightsData={flightsData}
        hotelsData={hotelsData}
        lastRefreshedAt={lastRefreshedAt}
      />
    </div>
  );
}

export default App;
