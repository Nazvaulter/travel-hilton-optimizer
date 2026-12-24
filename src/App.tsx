import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DataProvenanceFooter } from './components/DataProvenanceFooter';
import { PwaInstallBanner } from './components/PwaInstallBanner';
import { StickyHeader } from './components/StickyHeader';
import { Tab1TripSetup } from './components/Tab1TripSetup';
import { Tab2CostEngine } from './components/Tab2CostEngine';
import { Tab3HiltonEngine } from './components/Tab3HiltonEngine';
import { Tab4DecisionSummary } from './components/Tab4DecisionSummary';
import { findNearestAirports, resolveLocalPlaceFallback } from './data/usAirports';
import { calculateOptimizerResults } from './engine/calculator';
import {
  clearFlexibleScanCache,
} from './services/flexibleFlightsService';
import {
  clearLiveBrowserCache,
  fetchLiveFlights,
  fetchLiveGas,
  fetchLiveHotels,
  fetchLiveQuotaStatus,
  fetchLiveRoute,
  getCachedLiveFlights,
  refreshLiveTripData,
} from './services/liveDataClient';
import { useOptimizerState } from './state/useOptimizerState';
import type {
  FlexibleFlightScanResult,
  FlightsApiResponse,
  HotelsApiResponse,
  LiveFlightItinerary,
  MaxStopsOption,
  OptimizerState,
  SerpApiStopsParam,
  SerpQuotaExceededPayload,
  SerpQuotaStatusResponse,
  TabId,
  TravelModeId,
} from './types/optimizer';
import {
  DEFAULT_MAX_DURATION_MINUTES,
  filterItinerariesByStopCap,
  formatMaxStopsLabel,
  formatNoMatchingFlightsLabel,
  maxStopsToSerpApiStops,
  normalizeMaxStops,
  selectBudgetAndStandardSlots,
} from './utils/flightStopFilter';

export function App() {
  const [activeTab, setActiveTab] = useState<TabId>('compare');
  const [activeCompareModeTab, setActiveCompareModeTab] = useState<TravelModeId>('drive');
  const [flightsData, setFlightsData] = useState<FlightsApiResponse | null>(null);
  const [nonstopByKey, setNonstopByKey] = useState<Record<string, FlightsApiResponse>>({});
  const [nonstopSearching, setNonstopSearching] = useState(false);
  const [nonstopSearchedKeys, setNonstopSearchedKeys] = useState<string[]>([]);
  const [hotelsData, setHotelsData] = useState<HotelsApiResponse | null>(null);
  const [flightsLoading, setFlightsLoading] = useState(false);
  const [hotelsLoading, setHotelsLoading] = useState(false);
  const [pairFlightsData, setPairFlightsData] = useState<FlightsApiResponse | null>(null);
  const [pairFlightsLoading, setPairFlightsLoading] = useState(false);
  const [checkedPairItineraries, setCheckedPairItineraries] = useState<LiveFlightItinerary[]>([]);
  const [checkingPairKeys, setCheckingPairKeys] = useState<string[]>([]);
  const [checkedEmptyPairs, setCheckedEmptyPairs] = useState<string[]>([]);
  const [isRefreshingAll, setIsRefreshingAll] = useState(false);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string | null>(null);
  const [quotaStatus, setQuotaStatus] = useState<SerpQuotaStatusResponse | null>(null);
  const [quotaNotice, setQuotaNotice] = useState<SerpQuotaExceededPayload | null>(null);
  const [flexibleScanResult, setFlexibleScanResult] = useState<FlexibleFlightScanResult | null>(
    null,
  );
  const skipNextFlightsSyncRef = useRef<string | null>(null);
  const skipNextPairSyncRef = useRef<string | null>(null);

  const syncQuotaReadout = useCallback(async (forceRefresh = false) => {
    const q = await fetchLiveQuotaStatus({ forceRefresh });
    if (q) {
      setQuotaStatus(q);
      if (q.status === 'ok' && !q.quotaReached) {
        setQuotaNotice(null);
      }
    }
  }, []);

  const recordQuotaExceeded = useCallback(
    (resp: {
      code?: 'WEEKLY_QUOTA_REACHED';
      week?: SerpQuotaExceededPayload['week'];
      used?: number;
      weekCeiling?: number;
      monthlyUsed?: number;
      monthlyLimit?: number;
      nextUnlockDate?: string;
      message?: string;
    }) => {
      if (resp.code !== 'WEEKLY_QUOTA_REACHED') return;
      const payload: SerpQuotaExceededPayload = {
        code: 'WEEKLY_QUOTA_REACHED',
        week: resp.week ?? 1,
        used: resp.used ?? 0,
        weekCeiling: resp.weekCeiling ?? 55,
        monthlyUsed: resp.monthlyUsed ?? resp.used ?? 0,
        monthlyLimit: resp.monthlyLimit ?? 250,
        nextUnlockDate: resp.nextUnlockDate ?? '',
        message: resp.message,
      };
      setQuotaNotice(payload);
      setQuotaStatus((prev) =>
        prev
          ? {
              ...prev,
              status: 'ok',
              configured: true,
              week: payload.week,
              used: payload.used,
              weekCeiling: payload.weekCeiling,
              monthlyUsed: payload.monthlyUsed,
              monthlyLimit: payload.monthlyLimit,
              remainingThisWeek: Math.max(0, payload.weekCeiling - payload.used),
              remainingThisMonth: Math.max(0, payload.monthlyLimit - payload.monthlyUsed),
              quotaReached: true,
              nextUnlockDate: payload.nextUnlockDate || prev.nextUnlockDate,
            }
          : null,
      );
    },
    [],
  );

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
    loadSnapshotState,
    importStateFromJson,
  } = useOptimizerState();

  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const rawResults = useMemo(() => calculateOptimizerResults(state), [state]);
  const maxStops: MaxStopsOption = normalizeMaxStops(state.trip.maxStops);
  // Quota-saving auto-fetch tier: <=1 stop & Nonstop share the cached stops=2 batch;
  // <=2 stops uses a separate cached stops=3 batch so toggling back stays instant & free.
  const autoSerpStops: SerpApiStopsParam = maxStops === 2 ? 3 : 2;

  const selectedPairSearchKey =
    state.trip.originAirportIata && state.trip.destAirportIata
      ? `${state.trip.originAirportIata}->${state.trip.destAirportIata}|${state.trip.startDate}|${state.trip.endDate}|${state.trip.travelers}`
      : '';
  const nonstopFlightsData = selectedPairSearchKey
    ? (nonstopByKey[selectedPairSearchKey] ?? null)
    : null;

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
      void syncQuotaReadout(false);
    };
    void init();
    return () => {
      active = false;
    };
    // Only run on initial mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-sync live flights whenever airport pair, dates, party size, or server stop tier changes
  useEffect(() => {
    const dep = state.trip.originAirportIata;
    const arr = state.trip.destAirportIata;
    if (!dep || !arr || !state.trip.startDate || !state.trip.endDate) return;

    const currentPairKey = `${dep}->${arr}|${state.trip.startDate}|${state.trip.endDate}|${state.trip.travelers}`;

    // Snapshot Load (already rehydrated from cache in handler) or Flexible Dates handoff: 0 API calls
    if (
      skipNextFlightsSyncRef.current === '__SNAPSHOT__' ||
      skipNextFlightsSyncRef.current === currentPairKey
    ) {
      skipNextFlightsSyncRef.current = null;
      return;
    }

    let active = true;
    const syncFlights = async () => {
      // In Nonstop mode, reuse any already-cached stops=1 response before firing a stops=2 call
      if (maxStops === 0) {
        const cachedNonstop = getCachedLiveFlights({
          departureId: dep,
          arrivalId: arr,
          outboundDate: state.trip.startDate,
          returnDate: state.trip.endDate,
          adults: state.trip.travelers,
          stops: 1,
          maxDurationMinutes: DEFAULT_MAX_DURATION_MINUTES,
        });
        if (cachedNonstop) {
          if (!active) return;
          setNonstopByKey((prev) => ({ ...prev, [currentPairKey]: cachedNonstop }));
          setNonstopSearchedKeys((prev) =>
            prev.includes(currentPairKey) ? prev : [...prev, currentPairKey],
          );
          setFlightsData(cachedNonstop);
          return;
        }
      }

      setFlightsLoading(true);
      try {
        const resp = await fetchLiveFlights({
          departureId: dep,
          arrivalId: arr,
          outboundDate: state.trip.startDate,
          returnDate: state.trip.endDate,
          adults: state.trip.travelers,
          stops: autoSerpStops,
          maxDurationMinutes: DEFAULT_MAX_DURATION_MINUTES,
        });
        if (!active) return;
        if (resp.status === 'quota_reached' || resp.code === 'WEEKLY_QUOTA_REACHED') {
          recordQuotaExceeded(resp);
          setFlightsData((prev) => (prev?.status === 'ok' ? prev : resp));
        } else {
          setFlightsData(resp);
          if (resp.status === 'ok') {
            setLastRefreshedAt(resp.fetchedAt);
          }
        }
        void syncQuotaReadout(false);
      } finally {
        if (active) setFlightsLoading(false);
      }
    };
    void syncFlights();
    return () => {
      active = false;
    };
  }, [
    state.trip.originAirportIata,
    state.trip.destAirportIata,
    state.trip.startDate,
    state.trip.endDate,
    state.trip.travelers,
    maxStops,
    autoSerpStops,
    recordQuotaExceeded,
    syncQuotaReadout,
  ]);

  const handleSearchNonstopOnly = useCallback(async () => {
    const current = stateRef.current;
    const dep = current.trip.originAirportIata;
    const arr = current.trip.destAirportIata;
    if (!dep || !arr || !current.trip.startDate || !current.trip.endDate) return;

    const key = `${dep}->${arr}|${current.trip.startDate}|${current.trip.endDate}|${current.trip.travelers}`;
    setNonstopSearching(true);
    try {
      const resp = await fetchLiveFlights({
        departureId: dep,
        arrivalId: arr,
        outboundDate: current.trip.startDate,
        returnDate: current.trip.endDate,
        adults: current.trip.travelers,
        stops: 1,
        maxDurationMinutes: DEFAULT_MAX_DURATION_MINUTES,
      });
      if (resp.status === 'quota_reached' || resp.code === 'WEEKLY_QUOTA_REACHED') {
        recordQuotaExceeded(resp);
      } else {
        setNonstopByKey((prev) => ({ ...prev, [key]: resp }));
        setNonstopSearchedKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
        if (resp.status === 'ok') {
          setLastRefreshedAt(resp.fetchedAt);
        }
      }
      void syncQuotaReadout(false);
    } finally {
      setNonstopSearching(false);
    }
  }, [recordQuotaExceeded, syncQuotaReadout]);

  const effectiveFlightsSelection = useMemo(() => {
    const rawPool: LiveFlightItinerary[] = [];
    const seen = new Set<string>();
    const add = (list: LiveFlightItinerary[] | undefined) => {
      if (!list) return;
      for (const it of list) {
        if (!seen.has(it.id)) {
          seen.add(it.id);
          rawPool.push(it);
        }
      }
    };

    if (flightsData?.status === 'ok') {
      add(
        flightsData.allItineraries && flightsData.allItineraries.length > 0
          ? flightsData.allItineraries
          : [...flightsData.budgetItineraries, ...flightsData.standardItineraries],
      );
    }

    if (
      maxStops === 0 &&
      nonstopFlightsData?.status === 'ok' &&
      nonstopFlightsData.departureId === state.trip.originAirportIata &&
      nonstopFlightsData.arrivalId === state.trip.destAirportIata
    ) {
      add(
        nonstopFlightsData.allItineraries && nonstopFlightsData.allItineraries.length > 0
          ? nonstopFlightsData.allItineraries
          : [...nonstopFlightsData.budgetItineraries, ...nonstopFlightsData.standardItineraries],
      );
    }

    const slots = selectBudgetAndStandardSlots(rawPool, maxStops, DEFAULT_MAX_DURATION_MINUTES);
    const baseResp =
      flightsData?.status === 'ok'
        ? flightsData
        : nonstopFlightsData?.status === 'ok'
          ? nonstopFlightsData
          : flightsData;

    const effectiveFlightsData: FlightsApiResponse | null = baseResp
      ? {
          ...baseResp,
          stops: maxStops === 0 && nonstopFlightsData?.status === 'ok' ? 1 : autoSerpStops,
          maxDurationMinutes: DEFAULT_MAX_DURATION_MINUTES,
          budgetSlotNotice: slots.budgetSlotNotice,
          budgetItineraries: slots.budgetItineraries,
          standardItineraries: slots.standardItineraries,
          allItineraries: slots.eligibleItineraries,
        }
      : null;

    return { effectiveFlightsData, slots };
  }, [
    flightsData,
    nonstopFlightsData,
    maxStops,
    autoSerpStops,
    state.trip.originAirportIata,
    state.trip.destAirportIata,
  ]);

  // Apply filtered Budget & Standard slots whenever live flight results or maxStops change
  useEffect(() => {
    const { effectiveFlightsData, slots } = effectiveFlightsSelection;
    if (effectiveFlightsData?.status !== 'ok') return;

    const current = stateRef.current;
    if (
      slots.selectedBudget &&
      (current.flyBudget.fareSource === 'live_serpapi' ||
        current.flyBudget.roundTripFarePerPerson === 0)
    ) {
      const sameBudget =
        current.flyBudget.selectedItineraryId === slots.selectedBudget.id &&
        current.flyBudget.roundTripFarePerPerson === slots.selectedBudget.farePerPersonUsd &&
        (current.flyBudget.slotNotice ?? null) === (slots.budgetSlotNotice ?? null);
      if (!sameBudget) {
        applyLiveFlightItinerary('budget', slots.selectedBudget, {
          slotNotice: slots.budgetSlotNotice,
        });
      }
    }

    if (
      slots.selectedStandard &&
      (current.flyStandard.fareSource === 'live_serpapi' ||
        current.flyStandard.roundTripFarePerPerson === 0)
    ) {
      const sameStandard =
        current.flyStandard.selectedItineraryId === slots.selectedStandard.id &&
        current.flyStandard.roundTripFarePerPerson === slots.selectedStandard.farePerPersonUsd;
      if (!sameStandard) {
        applyLiveFlightItinerary('standard', slots.selectedStandard);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveFlightsSelection]);

  const multiOriginIataCsv = useMemo(() => {
    const resolved =
      typeof state.trip.originLat === 'number' && typeof state.trip.originLng === 'number'
        ? { lat: state.trip.originLat, lng: state.trip.originLng }
        : resolveLocalPlaceFallback(state.trip.origin);
    if (!resolved) return '';
    return findNearestAirports(resolved.lat, resolved.lng, 3)
      .map((m) => m.airport.iata)
      .join(',');
  }, [state.trip.originLat, state.trip.originLng, state.trip.origin]);

  const multiDestIataCsv = useMemo(() => {
    const resolved =
      typeof state.trip.destLat === 'number' && typeof state.trip.destLng === 'number'
        ? { lat: state.trip.destLat, lng: state.trip.destLng }
        : resolveLocalPlaceFallback(state.trip.destination);
    if (!resolved) return '';
    return findNearestAirports(resolved.lat, resolved.lng, 3)
      .map((m) => m.airport.iata)
      .join(',');
  }, [state.trip.destLat, state.trip.destLng, state.trip.destination]);

  // Single multi-airport SerpApi query covering all 3x3 nearest airport pairs (cached 6h)
  useEffect(() => {
    if (!multiOriginIataCsv || !multiDestIataCsv || !state.trip.startDate || !state.trip.endDate) {
      return;
    }

    const dateKey = `${state.trip.startDate}|${state.trip.endDate}`;
    if (
      skipNextPairSyncRef.current === '__SNAPSHOT__' ||
      skipNextPairSyncRef.current === dateKey
    ) {
      skipNextPairSyncRef.current = null;
      return;
    }

    let active = true;
    const syncMultiAirportPairs = async () => {
      setPairFlightsLoading(true);
      try {
        const resp = await fetchLiveFlights({
          departureId: multiOriginIataCsv,
          arrivalId: multiDestIataCsv,
          outboundDate: state.trip.startDate,
          returnDate: state.trip.endDate,
          adults: state.trip.travelers,
          travelClass: 1,
          stops: autoSerpStops,
          maxDurationMinutes: DEFAULT_MAX_DURATION_MINUTES,
        });
        if (!active) return;
        if (resp.status === 'quota_reached' || resp.code === 'WEEKLY_QUOTA_REACHED') {
          recordQuotaExceeded(resp);
          setPairFlightsData((prev) => (prev?.status === 'ok' ? prev : resp));
        } else {
          setCheckedPairItineraries([]);
          setCheckedEmptyPairs([]);
          setPairFlightsData(resp);
        }
        void syncQuotaReadout(false);
      } finally {
        if (active) setPairFlightsLoading(false);
      }
    };
    void syncMultiAirportPairs();
    return () => {
      active = false;
    };
  }, [
    multiOriginIataCsv,
    multiDestIataCsv,
    state.trip.startDate,
    state.trip.endDate,
    state.trip.travelers,
    autoSerpStops,
    recordQuotaExceeded,
    syncQuotaReadout,
  ]);

  const handleCheckAirportPair = useCallback(
    async (originIata: string, destIata: string) => {
      const current = stateRef.current;
      const activeMaxStops = normalizeMaxStops(current.trip.maxStops);
      const pairKey = `${originIata}->${destIata}`;
      const emptyKey = `${pairKey}|s${activeMaxStops}`;
      setCheckingPairKeys((prev) => (prev.includes(pairKey) ? prev : [...prev, pairKey]));
      try {
        const resp = await fetchLiveFlights({
          departureId: originIata,
          arrivalId: destIata,
          outboundDate: current.trip.startDate,
          returnDate: current.trip.endDate,
          adults: current.trip.travelers,
          travelClass: 1,
          stops: maxStopsToSerpApiStops(activeMaxStops),
          maxDurationMinutes: DEFAULT_MAX_DURATION_MINUTES,
        });
        if (resp.status === 'quota_reached' || resp.code === 'WEEKLY_QUOTA_REACHED') {
          recordQuotaExceeded(resp);
          void syncQuotaReadout(false);
          return;
        }
        const returned =
          resp.allItineraries && resp.allItineraries.length > 0
            ? resp.allItineraries
            : [...resp.budgetItineraries, ...resp.standardItineraries];

        if (returned.length > 0) {
          const tagged = returned.map((it) => ({
            ...it,
            departureAirportId: it.departureAirportId || originIata,
            arrivalAirportId: it.arrivalAirportId || destIata,
          }));
          setCheckedPairItineraries((prev) => {
            const seen = new Set(prev.map((item) => item.id));
            const next = [...prev];
            for (const it of tagged) {
              if (!seen.has(it.id)) {
                seen.add(it.id);
                next.push(it);
              }
            }
            return next;
          });
        } else if (resp.status === 'ok') {
          setCheckedEmptyPairs((prev) => (prev.includes(emptyKey) ? prev : [...prev, emptyKey]));
        }
        void syncQuotaReadout(false);
      } finally {
        setCheckingPairKeys((prev) => prev.filter((k) => k !== pairKey));
      }
    },
    [recordQuotaExceeded, syncQuotaReadout],
  );

  const combinedPairItineraries = useMemo(() => {
    const out: LiveFlightItinerary[] = [];
    const seen = new Set<string>();
    const addList = (list: LiveFlightItinerary[] | undefined, fallbackDep?: string, fallbackArr?: string) => {
      if (!list) return;
      for (const it of list) {
        const dep = it.departureAirportId || fallbackDep;
        const arr = it.arrivalAirportId || fallbackArr;
        const key = `${dep ?? ''}-${arr ?? ''}-${it.id}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push({
            ...it,
            departureAirportId: dep,
            arrivalAirportId: arr,
          });
        }
      }
    };
    addList(pairFlightsData?.allItineraries);
    addList(checkedPairItineraries);
    if (flightsData?.status === 'ok') {
      const singleDep = flightsData.departureId.includes(',') ? undefined : flightsData.departureId;
      const singleArr = flightsData.arrivalId.includes(',') ? undefined : flightsData.arrivalId;
      addList(
        flightsData.allItineraries && flightsData.allItineraries.length > 0
          ? flightsData.allItineraries
          : [...flightsData.budgetItineraries, ...flightsData.standardItineraries],
        singleDep,
        singleArr,
      );
    }
    if (nonstopFlightsData?.status === 'ok') {
      const nsDep = nonstopFlightsData.departureId.includes(',')
        ? undefined
        : nonstopFlightsData.departureId;
      const nsArr = nonstopFlightsData.arrivalId.includes(',')
        ? undefined
        : nonstopFlightsData.arrivalId;
      addList(
        nonstopFlightsData.allItineraries && nonstopFlightsData.allItineraries.length > 0
          ? nonstopFlightsData.allItineraries
          : [...nonstopFlightsData.budgetItineraries, ...nonstopFlightsData.standardItineraries],
        nsDep,
        nsArr,
      );
    }
    return filterItinerariesByStopCap(out, maxStops, DEFAULT_MAX_DURATION_MINUTES);
  }, [pairFlightsData, checkedPairItineraries, flightsData, nonstopFlightsData, maxStops]);

  const results = useMemo(() => {
    const liveOkZeroMatch =
      effectiveFlightsSelection.effectiveFlightsData?.status === 'ok' &&
      effectiveFlightsSelection.slots.eligibleItineraries.length === 0;
    if (!liveOkZeroMatch) return rawResults;

    const noMatchMsg = formatNoMatchingFlightsLabel(maxStops);
    const capTag = `${formatMaxStopsLabel(maxStops).toUpperCase()} CAP`;

    const nextBudget =
      state.flyBudget.fareSource === 'live_serpapi' && !rawResults.columns.fly_budget.noMatchingFlightsLabel
        ? {
            ...rawResults.columns.fly_budget,
            subtitle: noMatchMsg,
            carrierSummaryLabel: noMatchMsg,
            fareProvenanceLabel: capTag,
            noMatchingFlightsLabel: noMatchMsg,
            budgetSlotNotice: null,
            checkedBagWaiverLabel: null,
            carryOnWaiverLabel: null,
          }
        : rawResults.columns.fly_budget;

    const nextStandard =
      state.flyStandard.fareSource === 'live_serpapi' &&
      !rawResults.columns.fly_standard.noMatchingFlightsLabel
        ? {
            ...rawResults.columns.fly_standard,
            subtitle: noMatchMsg,
            carrierSummaryLabel: noMatchMsg,
            fareProvenanceLabel: capTag,
            noMatchingFlightsLabel: noMatchMsg,
            budgetSlotNotice: null,
            checkedBagWaiverLabel: null,
            carryOnWaiverLabel: null,
          }
        : rawResults.columns.fly_standard;

    if (
      nextBudget === rawResults.columns.fly_budget &&
      nextStandard === rawResults.columns.fly_standard
    ) {
      return rawResults;
    }

    return {
      ...rawResults,
      columns: {
        drive: rawResults.columns.drive,
        fly_budget: nextBudget,
        fly_standard: nextStandard,
      },
      columnOrder: [rawResults.columns.drive, nextBudget, nextStandard],
    };
  }, [rawResults, effectiveFlightsSelection, maxStops, state.flyBudget.fareSource, state.flyStandard.fareSource]);

  const activeCheckedEmptyPairs = useMemo(() => {
    const suffix = `|s${maxStops}`;
    return checkedEmptyPairs
      .filter((key) => key.endsWith(suffix))
      .map((key) => key.slice(0, -suffix.length));
  }, [checkedEmptyPairs, maxStops]);

  const hasNonstopForSelectedPair = useMemo(
    () => effectiveFlightsSelection.slots.eligibleItineraries.some((it) => it.stops === 0),
    [effectiveFlightsSelection],
  );
  const nonstopAlreadySearched = Boolean(
    selectedPairSearchKey && nonstopSearchedKeys.includes(selectedPairSearchKey),
  );
  const flightsConfigured = Boolean(
    flightsData?.configured || pairFlightsData?.configured || nonstopFlightsData?.configured,
  );
  const canSearchNonstopOnly =
    maxStops === 0 &&
    flightsConfigured &&
    !flightsLoading &&
    !hasNonstopForSelectedPair &&
    !nonstopAlreadySearched &&
    Boolean(state.trip.originAirportIata && state.trip.destAirportIata);

  // On-demand Google Hotels check (decoupled from mount & Refresh Live Data to save SerpApi credits)
  const handleCheckHotelRates = useCallback(async () => {
    const current = stateRef.current;
    const dest = current.trip.destination.trim();
    if (!dest || !current.trip.startDate || !current.trip.endDate) return;

    setHotelsLoading(true);
    try {
      const resp = await fetchLiveHotels({
        destination: dest,
        checkInDate: current.trip.startDate,
        checkOutDate: current.trip.endDate,
        adults: current.trip.travelers,
      });
      if (resp.status === 'quota_reached' || resp.code === 'WEEKLY_QUOTA_REACHED') {
        recordQuotaExceeded(resp);
        setHotelsData((prev) => (prev?.status === 'ok' ? prev : resp));
      } else {
        setHotelsData(resp);
        if (resp.status === 'ok' && resp.properties.length > 0) {
          applyLiveHotelProperty(resp.properties[0]);
        }
      }
      void syncQuotaReadout(false);
    } finally {
      setHotelsLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordQuotaExceeded, syncQuotaReadout]);

  const handleApplyFlexibleDates = useCallback(
    (params: {
      startDate: string;
      endDate: string;
      nights: number;
      originIata: string;
      destIata: string;
      bestItinerary: LiveFlightItinerary | null;
      cachedFlightsResponse: FlightsApiResponse | null;
    }) => {
      const current = stateRef.current;
      const targetDep = params.originIata || current.trip.originAirportIata || '';
      const targetArr = params.destIata || current.trip.destAirportIata || '';
      const targetPairKey =
        targetDep && targetArr
          ? `${targetDep}->${targetArr}|${params.startDate}|${params.endDate}|${current.trip.travelers}`
          : '';

      if (targetPairKey) {
        skipNextFlightsSyncRef.current = targetPairKey;
      }
      skipNextPairSyncRef.current = `${params.startDate}|${params.endDate}`;

      if (params.cachedFlightsResponse?.status === 'ok') {
        if (params.cachedFlightsResponse.stops === 1 && targetPairKey) {
          setNonstopByKey((prev) => ({
            ...prev,
            [targetPairKey]: params.cachedFlightsResponse!,
          }));
          setNonstopSearchedKeys((prev) =>
            prev.includes(targetPairKey) ? prev : [...prev, targetPairKey],
          );
        }
        setFlightsData(params.cachedFlightsResponse);
        setLastRefreshedAt(params.cachedFlightsResponse.fetchedAt);
      } else if (params.bestItinerary) {
        const bucket =
          params.bestItinerary.isUlcc || params.bestItinerary.isBasicEconomy
            ? 'budget'
            : 'standard';
        applyLiveFlightItinerary(bucket, params.bestItinerary);
      }

      updateTrip({
        startDate: params.startDate,
        endDate: params.endDate,
        nights: params.nights,
        originAirportIata: targetDep || undefined,
        destAirportIata: targetArr || undefined,
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const handleLoadSnapshotCacheOnly = useCallback(
    (snapshotState: OptimizerState) => {
      skipNextFlightsSyncRef.current = '__SNAPSHOT__';
      skipNextPairSyncRef.current = '__SNAPSHOT__';
      loadSnapshotState(snapshotState);

      // Rehydrate any already-cached flights for this snapshot from localStorage (strictly 0 API calls)
      const dep = snapshotState.trip.originAirportIata;
      const arr = snapshotState.trip.destAirportIata;
      const snapMaxStops = normalizeMaxStops(snapshotState.trip.maxStops);
      const snapSerpStops: SerpApiStopsParam = snapMaxStops === 2 ? 3 : 2;
      if (dep && arr && snapshotState.trip.startDate && snapshotState.trip.endDate) {
        const pairKey = `${dep}->${arr}|${snapshotState.trip.startDate}|${snapshotState.trip.endDate}|${snapshotState.trip.travelers}`;
        const cached =
          (snapMaxStops === 0
            ? getCachedLiveFlights({
                departureId: dep,
                arrivalId: arr,
                outboundDate: snapshotState.trip.startDate,
                returnDate: snapshotState.trip.endDate,
                adults: snapshotState.trip.travelers,
                stops: 1,
                maxDurationMinutes: DEFAULT_MAX_DURATION_MINUTES,
              })
            : null) ??
          getCachedLiveFlights({
            departureId: dep,
            arrivalId: arr,
            outboundDate: snapshotState.trip.startDate,
            returnDate: snapshotState.trip.endDate,
            adults: snapshotState.trip.travelers,
            stops: snapSerpStops,
            maxDurationMinutes: DEFAULT_MAX_DURATION_MINUTES,
          });
        if (cached) {
          if (cached.stops === 1) {
            setNonstopByKey((prev) => ({ ...prev, [pairKey]: cached }));
          }
          setFlightsData(cached);
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const handleRefreshAllLive = useCallback(
    async (force = true) => {
      if (force) {
        clearLiveBrowserCache();
        clearFlexibleScanCache();
        setFlexibleScanResult(null);
        setNonstopByKey({});
        setNonstopSearchedKeys([]);
        setCheckedPairItineraries([]);
        setCheckedEmptyPairs([]);
      }
      setIsRefreshingAll(true);
      try {
        const current = stateRef.current;
        const { routeRes, gasRes, flightsRes } = await refreshLiveTripData({
          origin: current.trip.origin,
          destination: current.trip.destination,
          originState: current.trip.originState ?? null,
          destState: current.trip.destState ?? null,
          fuelGrade: current.assumptions.fuelGrade ?? 'regular',
          originAirportIata: current.trip.originAirportIata,
          destAirportIata: current.trip.destAirportIata,
          startDate: current.trip.startDate,
          endDate: current.trip.endDate,
          travelers: current.trip.travelers,
          maxStops: current.trip.maxStops,
          forceRefresh: force,
        });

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
          if (flightsRes.status === 'quota_reached' || flightsRes.code === 'WEEKLY_QUOTA_REACHED') {
            recordQuotaExceeded(flightsRes);
            setFlightsData((prev) => (prev?.status === 'ok' ? prev : flightsRes));
          } else {
            setFlightsData(flightsRes);
          }
        }

        setLastRefreshedAt(new Date().toISOString());
        void syncQuotaReadout(true);
      } finally {
        setIsRefreshingAll(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [recordQuotaExceeded, syncQuotaReadout],
  );

  return (
    <div className="app-shell">
      <StickyHeader
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onSelectCompareMode={setActiveCompareModeTab}
        onRefreshLive={() => void handleRefreshAllLive(true)}
        isRefreshingLive={isRefreshingAll}
        quotaStatus={quotaStatus}
        state={state}
        results={results}
      />

      <PwaInstallBanner />

      <main className="main-content">
        {activeTab === 'setup' ? (
          <Tab1TripSetup
            state={state}
            baselineFlightsData={effectiveFlightsSelection.effectiveFlightsData}
            flexibleScanResult={flexibleScanResult}
            onFlexibleScanChange={setFlexibleScanResult}
            onApplyFlexibleDates={handleApplyFlexibleDates}
            quotaStatus={quotaStatus}
            quotaNotice={quotaNotice}
            hasCachedHotels={Boolean(hotelsData && hotelsData.status === 'ok')}
            onQuotaExceeded={recordQuotaExceeded}
            onSyncQuota={syncQuotaReadout}
            pairRankItineraries={combinedPairItineraries}
            pairRankLoading={pairFlightsLoading}
            pairRankConfigured={pairFlightsData?.configured ?? flightsData?.configured ?? false}
            checkingPairKeys={checkingPairKeys}
            checkedEmptyPairs={activeCheckedEmptyPairs}
            canSearchNonstopOnly={canSearchNonstopOnly}
            nonstopSearching={nonstopSearching}
            onSearchNonstopOnly={handleSearchNonstopOnly}
            onCheckAirportPair={handleCheckAirportPair}
            onApplyFlightItinerary={applyLiveFlightItinerary}
            onUpdateTrip={updateTrip}
            onUpdateWallet={updateWallet}
            onUpdateAssumptions={updateAssumptions}
            onUpdateDrive={updateDrive}
            onUpdateFlyBudget={updateFlyBudget}
            onUpdateFlyStandard={updateFlyStandard}
            onUpdateHilton={updateHilton}
            onLoadSnapshot={handleLoadSnapshotCacheOnly}
            onResetDefaults={resetToDefaults}
            onRefreshLive={handleRefreshAllLive}
          />
        ) : null}

        {activeTab === 'compare' ? (
          <Tab2CostEngine
            state={state}
            results={results}
            flightsData={effectiveFlightsSelection.effectiveFlightsData}
            flightsLoading={flightsLoading}
            quotaNotice={quotaNotice}
            canSearchNonstopOnly={canSearchNonstopOnly}
            nonstopSearching={nonstopSearching}
            onSearchNonstopOnly={handleSearchNonstopOnly}
            activeModeTab={activeCompareModeTab}
            onSelectModeTab={setActiveCompareModeTab}
            onChooseMode={setChosenMode}
            onUpdateTrip={updateTrip}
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
            quotaNotice={quotaNotice}
            onCheckHotelRates={handleCheckHotelRates}
            onUpdateHilton={updateHilton}
            onApplyHotelProperty={applyLiveHotelProperty}
            onUpdateAssumptions={updateAssumptions}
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
        quotaStatus={quotaStatus}
        quotaNotice={quotaNotice}
        lastRefreshedAt={lastRefreshedAt}
      />
    </div>
  );
}

export default App;
