import { useEffect, useState } from 'react';
import {
  HILTON_POINT_VALUATION_PRESETS,
  getHiltonBrandById,
  getHiltonHotelTierById,
  getHiltonHotelTierForBrand,
  matchPointsValuationPresetByUsd,
  normalizePointsValuationPreset,
} from '../constants/hilton2026';
import {
  createDefaultOptimizerState,
  formatIsoDateLocal,
  getDefaultTripDates,
} from '../constants/presets';
import { getAirlineFeeProfile } from '../data/airlineFees';
import type {
  AirportAccessMode,
  CarrierId,
  DestGroundMode,
  DriveInputs,
  FlightFareTier,
  FlyBudgetInputs,
  FlyGroundInputs,
  FlyStandardInputs,
  GlobalAssumptions,
  HiltonHotelTierId,
  HiltonStayInputs,
  LiveFlightItinerary,
  LiveHotelProperty,
  LodgingMode,
  NearbyHiltonProperty,
  OptimizerResults,
  OptimizerState,
  TopLevelTravelMode,
  TravelModeId,
  TravelModeResult,
  TravelerCardWallet,
  TripBasics,
  YtdStatusInputs,
} from '../types/optimizer';
import {
  RETURN_FLIGHT_TIMES_FALLBACK,
  formatFlightSlotScheduleLine,
} from '../utils/flightItinerary';
import { formatCpp, formatHours, formatPlaceDisplay, formatPoints, formatUsd } from '../utils/formatters';
import { buildAnalyticalTakeaways } from '../utils/summaryTakeaways';
import {
  DEFAULT_MAX_DURATION_MINUTES,
  evaluateFlightSlotCap,
  normalizeMaxStops,
} from '../utils/flightStopFilter';

const STORAGE_STATE_KEY = 'hilton_travel_optimizer_2026_v2';
export const DEFAULTS_MIGRATION_KEY_V1 = 'hilton_travel_optimizer_defaults_migration_v1';
export const DEFAULTS_MIGRATION_VERSION_V1 = '2026_040c_nonstop_v1';
export const DEFAULTS_MIGRATION_KEY = 'hilton_travel_optimizer_defaults_migration_v2';
export const DEFAULTS_MIGRATION_VERSION = '2026_040c_balanced_v2';

export interface FlightTierSelectionSummary {
  lowerNetFlightMode: 'fly_budget' | 'fly_standard' | null;
  effectiveSelectedMode: TravelModeId | null;
  effectiveFlightMode: 'fly_budget' | 'fly_standard' | null;
  isManualSelection: boolean;
  budgetMoreExpensive: boolean;
  budgetExtraOverStandardNetUsd: number;
  budgetExtraOverStandardCashUsd: number;
  budgetMoreExpensiveAmountUsd: number;
}

export function getActiveFlightModeId(tier: FlightFareTier | undefined): 'fly_budget' | 'fly_standard' {
  return tier === 'budget' ? 'fly_budget' : 'fly_standard';
}

export function getActiveFlightTierLabel(tier: FlightFareTier | undefined): string {
  return tier === 'budget' ? 'Basic Economy' : 'Standard';
}

export function getActiveFlyColumn(
  state: Pick<OptimizerState, 'flightFareTier'>,
  results: OptimizerResults,
): TravelModeResult {
  return results.columns[getActiveFlightModeId(state.flightFareTier)];
}

export function isFlightColumnPriced(col: TravelModeResult): boolean {
  return !col.noMatchingFlightsLabel && !col.isUnpricedFlight;
}

export function getBudgetVsStandardHint(results: OptimizerResults): string | null {
  const budgetCol = results.columns.fly_budget;
  const standardCol = results.columns.fly_standard;
  if (!isFlightColumnPriced(budgetCol) || !isFlightColumnPriced(standardCol)) {
    return null;
  }
  const diff = budgetCol.netEffectiveCostUsd - standardCol.netEffectiveCostUsd;
  if (diff < -0.5) {
    return `Basic Economy saves ${formatUsd(Math.abs(diff), 0)} after bags/seats`;
  }
  if (diff > 0.5) {
    return `Basic Economy is ${formatUsd(diff, 0)} more after bags/seats`;
  }
  return 'Basic Economy and Standard are tied after bags/seats';
}

/**
 * Resolves the lower-net flight default and `budgetMoreExpensive` comparison flag
 * without ever overriding an explicit manual `chosenMode` click.
 */
export function resolveFlightTierSelection(
  results: OptimizerResults,
  chosenMode: TopLevelTravelMode | TravelModeId | null,
  flightFareTier: FlightFareTier = 'standard',
): FlightTierSelectionSummary {
  const budgetCol = results.columns.fly_budget;
  const standardCol = results.columns.fly_standard;
  const budgetValid = isFlightColumnPriced(budgetCol);
  const standardValid = isFlightColumnPriced(standardCol);

  let lowerNetFlightMode: 'fly_budget' | 'fly_standard' | null = null;
  if (budgetValid && standardValid) {
    if (standardCol.netEffectiveCostUsd < budgetCol.netEffectiveCostUsd - 0.005) {
      lowerNetFlightMode = 'fly_standard';
    } else if (budgetCol.netEffectiveCostUsd < standardCol.netEffectiveCostUsd - 0.005) {
      lowerNetFlightMode = 'fly_budget';
    } else if (
      standardCol.postCreditCashOutOfPocketUsd <
      budgetCol.postCreditCashOutOfPocketUsd - 0.005
    ) {
      lowerNetFlightMode = 'fly_standard';
    } else if (
      budgetCol.postCreditCashOutOfPocketUsd <
      standardCol.postCreditCashOutOfPocketUsd - 0.005
    ) {
      lowerNetFlightMode = 'fly_budget';
    } else {
      lowerNetFlightMode = 'fly_standard';
    }
  } else if (budgetValid) {
    lowerNetFlightMode = 'fly_budget';
  } else if (standardValid) {
    lowerNetFlightMode = 'fly_standard';
  }

  const budgetExtraOverStandardNetUsd =
    budgetValid && standardValid
      ? budgetCol.netEffectiveCostUsd - standardCol.netEffectiveCostUsd
      : 0;
  const budgetExtraOverStandardCashUsd =
    budgetValid && standardValid
      ? budgetCol.postCreditCashOutOfPocketUsd - standardCol.postCreditCashOutOfPocketUsd
      : 0;

  const budgetMoreExpensive =
    budgetValid &&
    standardValid &&
    (budgetExtraOverStandardNetUsd > 0.005 || budgetExtraOverStandardCashUsd > 0.005);

  const budgetMoreExpensiveAmountUsd = budgetMoreExpensive
    ? budgetExtraOverStandardNetUsd > 0.005
      ? budgetExtraOverStandardNetUsd
      : budgetExtraOverStandardCashUsd
    : 0;

  const isManualSelection = chosenMode !== null;
  const resolvedChosenMode: TravelModeId | null =
    chosenMode === 'fly'
      ? getActiveFlightModeId(flightFareTier)
      : chosenMode === 'drive' || chosenMode === 'fly_budget' || chosenMode === 'fly_standard'
        ? chosenMode
        : null;

  const effectiveSelectedMode: TravelModeId | null = resolvedChosenMode ?? lowerNetFlightMode;

  let effectiveFlightMode: 'fly_budget' | 'fly_standard' | null = lowerNetFlightMode;
  if (resolvedChosenMode === 'fly_budget' && budgetValid) {
    effectiveFlightMode = 'fly_budget';
  } else if (resolvedChosenMode === 'fly_standard' && standardValid) {
    effectiveFlightMode = 'fly_standard';
  }

  return {
    lowerNetFlightMode,
    effectiveSelectedMode,
    effectiveFlightMode,
    isManualSelection,
    budgetMoreExpensive,
    budgetExtraOverStandardNetUsd,
    budgetExtraOverStandardCashUsd,
    budgetMoreExpensiveAmountUsd,
  };
}

function normalizeTravelers(val: unknown): 1 | 2 {
  const num = Number(val);
  if (Number.isFinite(num) && num < 1.5) return 1;
  return 2;
}

function normalizeLodgingMode(val: unknown): LodgingMode {
  return val === 'family' ? 'family' : 'hotel';
}

function normalizeHomeAccessMode(val: unknown): AirportAccessMode {
  if (val === 'dropoff' || val === 'rideshare' || val === 'parking') return val;
  if (val === 'park') return 'parking';
  return 'parking';
}

function normalizeDestGroundMode(val: unknown): DestGroundMode {
  if (val === 'rental' || val === 'rideshare' || val === 'family_pickup') return val;
  if (val === 'rental_car') return 'rental';
  return 'family_pickup';
}

function normalizeFlightFareTier(val: unknown): FlightFareTier {
  return val === 'budget' ? 'budget' : 'standard';
}

function clearBudgetScheduleMetadata(slot: FlyBudgetInputs): FlyBudgetInputs {
  return {
    ...slot,
    flightNumbersLabel: undefined,
    outboundDepartureTime: undefined,
    outboundArrivalTime: undefined,
    departureAirportIata: undefined,
    arrivalAirportIata: undefined,
    layoverAirportIds: undefined,
    departureToken: undefined,
  };
}

function clearStandardScheduleMetadata(slot: FlyStandardInputs): FlyStandardInputs {
  return {
    ...slot,
    flightNumbersLabel: undefined,
    outboundDepartureTime: undefined,
    outboundArrivalTime: undefined,
    departureAirportIata: undefined,
    arrivalAirportIata: undefined,
    layoverAirportIds: undefined,
    departureToken: undefined,
  };
}

export function resetLiveFlightBudgetSlot(
  slot: FlyBudgetInputs,
  defaults: FlyBudgetInputs = createDefaultOptimizerState().flyBudget,
): FlyBudgetInputs {
  if (slot.fareSource !== 'live_serpapi') {
    return clearBudgetScheduleMetadata({
      ...slot,
      selectedItineraryId: null,
    });
  }
  return {
    ...slot,
    carrierId: defaults.carrierId,
    carrierLabel: defaults.carrierLabel,
    flightNumbersLabel: undefined,
    stopsLabel: defaults.stopsLabel,
    stopsCount: null,
    oneWayDurationMinutes: null,
    outboundDepartureTime: undefined,
    outboundArrivalTime: undefined,
    departureAirportIata: undefined,
    arrivalAirportIata: undefined,
    layoverAirportIds: undefined,
    departureToken: undefined,
    slotNotice: null,
    isOneStopFallback: false,
    fareSource: 'manual',
    priceInsightLevel: null,
    selectedItineraryId: null,
    roundTripFarePerPerson: 0,
    flightHoursRT: defaults.flightHoursRT,
    layoverHoursRT: defaults.layoverHoursRT,
  };
}

export function resetLiveFlightStandardSlot(
  slot: FlyStandardInputs,
  defaults: FlyStandardInputs = createDefaultOptimizerState().flyStandard,
): FlyStandardInputs {
  if (slot.fareSource !== 'live_serpapi') {
    return clearStandardScheduleMetadata({
      ...slot,
      selectedItineraryId: null,
    });
  }
  return {
    ...slot,
    carrierId: defaults.carrierId,
    carrierLabel: defaults.carrierLabel,
    flightNumbersLabel: undefined,
    stopsLabel: defaults.stopsLabel,
    stopsCount: null,
    oneWayDurationMinutes: null,
    outboundDepartureTime: undefined,
    outboundArrivalTime: undefined,
    departureAirportIata: undefined,
    arrivalAirportIata: undefined,
    layoverAirportIds: undefined,
    departureToken: undefined,
    slotNotice: null,
    isOneStopFallback: false,
    fareSource: 'manual',
    priceInsightLevel: null,
    selectedItineraryId: null,
    roundTripFarePerPerson: 0,
    flightHoursRT: defaults.flightHoursRT,
    connectionHoursRT: defaults.connectionHoursRT,
  };
}

function stripLegacyBudgetGroundFields(raw: Record<string, unknown>): Partial<FlyBudgetInputs> {
  const copy = { ...raw };
  delete copy.homeAccessMode;
  delete copy.airportParkingDays;
  delete copy.airportDailyParkingRate;
  delete copy.homeAirportRideshareRT;
  delete copy.destGroundMode;
  delete copy.destRideshareTotal;
  delete copy.dailyRentalRate;
  delete copy.useNationalExecutive;
  delete copy.rentalTaxesFees;
  delete copy.rentalFuelUsd;
  delete copy.destHotelDailyParking;
  return copy as Partial<FlyBudgetInputs>;
}

function stripLegacyStandardGroundFields(raw: Record<string, unknown>): Partial<FlyStandardInputs> {
  const copy = { ...raw };
  delete copy.homeAccessMode;
  delete copy.airportParkingDays;
  delete copy.airportDailyParkingRate;
  delete copy.homeAirportRideshareRT;
  delete copy.destGroundMode;
  delete copy.destRideshareTotal;
  delete copy.dailyRentalRate;
  delete copy.useNationalExecutive;
  delete copy.rentalTaxesFees;
  delete copy.rentalFuelUsd;
  delete copy.destHotelDailyParking;
  return copy as Partial<FlyStandardInputs>;
}

function resolveLegacyFlyGround(params: {
  rawFlyGround?: Partial<FlyGroundInputs>;
  rawTrip: Record<string, unknown>;
  rawBudget?: Record<string, unknown>;
  rawStandard?: Record<string, unknown>;
  preferBudgetLegacy: boolean;
  defaults: FlyGroundInputs;
}): FlyGroundInputs {
  const { rawFlyGround, rawTrip, rawBudget, rawStandard, preferBudgetLegacy, defaults } = params;

  if (rawFlyGround && typeof rawFlyGround === 'object') {
    return {
      ...defaults,
      ...rawFlyGround,
      homeAccessMode: normalizeHomeAccessMode(
        rawFlyGround.homeAccessMode ?? defaults.homeAccessMode,
      ),
      destGroundMode: normalizeDestGroundMode(
        rawFlyGround.destGroundMode ?? defaults.destGroundMode,
      ),
    };
  }

  const primaryLegacy = preferBudgetLegacy
    ? (rawBudget ?? rawStandard ?? {})
    : (rawStandard ?? rawBudget ?? {});
  const fallbackLegacy = preferBudgetLegacy ? (rawStandard ?? {}) : (rawBudget ?? {});

  const pick = <K extends keyof FlyGroundInputs>(key: K): FlyGroundInputs[K] => {
    if (primaryLegacy[key] !== undefined) return primaryLegacy[key] as FlyGroundInputs[K];
    if (fallbackLegacy[key] !== undefined) return fallbackLegacy[key] as FlyGroundInputs[K];
    return defaults[key];
  };

  // Replicate previous effective-mode resolution so legacy localStorage & snapshots keep identical totals
  const rawColHome = normalizeHomeAccessMode(pick('homeAccessMode'));
  const legacyTripParking = rawTrip.airportParkingMode;
  const effectiveHomeAccessMode: AirportAccessMode =
    rawColHome === 'parking' && legacyTripParking === 'dropoff' ? 'dropoff' : rawColHome;

  const rawColDest = normalizeDestGroundMode(pick('destGroundMode'));
  const legacyTripDest = rawTrip.destinationTransport;
  let effectiveDestGroundMode: DestGroundMode = rawColDest;
  if (rawColDest === 'family_pickup') {
    if (legacyTripDest === 'rental_car' || legacyTripDest === 'rental') {
      effectiveDestGroundMode = 'rental';
    } else if (legacyTripDest === 'rideshare') {
      effectiveDestGroundMode = 'rideshare';
    }
  }

  return {
    homeAccessMode: effectiveHomeAccessMode,
    airportParkingDays: Number(pick('airportParkingDays')),
    airportDailyParkingRate: Number(pick('airportDailyParkingRate')),
    homeAirportRideshareRT: Number(pick('homeAirportRideshareRT')),
    destGroundMode: effectiveDestGroundMode,
    destRideshareTotal: Number(pick('destRideshareTotal')),
    dailyRentalRate: Number(pick('dailyRentalRate')),
    useNationalExecutive: Boolean(pick('useNationalExecutive')),
    rentalTaxesFees: Number(pick('rentalTaxesFees')),
    rentalFuelUsd: Number(pick('rentalFuelUsd')),
    destHotelDailyParking: Number(pick('destHotelDailyParking')),
  };
}

export function deriveTripNightsFromDates(startDate: string, endDate: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    return null;
  }
  const [sy, sm, sd] = startDate.split('-').map(Number);
  const [ey, em, ed] = endDate.split('-').map(Number);
  const startMs = Date.UTC(sy, sm - 1, sd);
  const endMs = Date.UTC(ey, em - 1, ed);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return null;
  }
  const diffDays = Math.round((endMs - startMs) / 86_400_000);
  if (diffDays < 1) return null;
  return Math.min(60, diffDays);
}

function addDaysIsoUtc(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
    dt.getUTCDate(),
  ).padStart(2, '0')}`;
}

export function mergeWithDefaultState(raw: unknown): OptimizerState {
  const defaults = createDefaultOptimizerState();
  if (!raw || typeof raw !== 'object') {
    return defaults;
  }
  const candidate = raw as Omit<Partial<OptimizerState>, 'chosenMode' | 'flyGround'> & {
    chosenMode?: string | null;
    flyGround?: Partial<FlyGroundInputs>;
  };
  const rawTripObj = ((candidate.trip ?? {}) as unknown) as Record<string, unknown>;
  const rawTrip = { ...rawTripObj };
  delete rawTrip.destinationTransport;
  delete rawTrip.airportParkingMode;

  // Migrate legacy chosenMode ('fly_budget' | 'fly_standard') cleanly to top-level 'fly' + flightFareTier
  const rawChosen = candidate.chosenMode;
  let chosen: TopLevelTravelMode | null = null;
  let flightFareTier: FlightFareTier = normalizeFlightFareTier(candidate.flightFareTier);
  if (rawChosen === 'drive') {
    chosen = 'drive';
  } else if (rawChosen === 'fly') {
    chosen = 'fly';
  } else if (rawChosen === 'fly_budget') {
    chosen = 'fly';
    if (candidate.flightFareTier === undefined) {
      flightFareTier = 'budget';
    }
  } else if (rawChosen === 'fly_standard') {
    chosen = 'fly';
    if (candidate.flightFareTier === undefined) {
      flightFareTier = 'standard';
    }
  }

  const mergedTrip: TripBasics = {
    ...defaults.trip,
    ...(rawTrip as Partial<TripBasics>),
    travelers: normalizeTravelers(rawTrip.travelers ?? defaults.trip.travelers),
    maxStops: normalizeMaxStops(rawTrip.maxStops ?? defaults.trip.maxStops),
    lodgingMode: normalizeLodgingMode(rawTrip.lodgingMode ?? defaults.trip.lodgingMode),
  };

  // Auto-roll stale past dates (e.g. from older localStorage snapshots) to today + 30 days
  const todayIso = formatIsoDateLocal(new Date());
  let datesRolledForward = false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(mergedTrip.startDate) || mergedTrip.startDate < todayIso) {
    const rolled = getDefaultTripDates(new Date(), mergedTrip.nights);
    mergedTrip.startDate = rolled.startDate;
    mergedTrip.endDate = rolled.endDate;
    mergedTrip.quartersSpanned = rolled.quartersSpanned;
    datesRolledForward = true;
  }

  const activeMaxStops = normalizeMaxStops(mergedTrip.maxStops);

  const rawBudgetObj = (candidate.flyBudget ?? undefined) as Record<string, unknown> | undefined;
  const rawStandardObj = (candidate.flyStandard ?? undefined) as Record<string, unknown> | undefined;

  const mergedFlyGround = resolveLegacyFlyGround({
    rawFlyGround: candidate.flyGround,
    rawTrip: rawTripObj,
    rawBudget: rawBudgetObj,
    rawStandard: rawStandardObj,
    preferBudgetLegacy: rawChosen === 'fly_budget' || flightFareTier === 'budget',
    defaults: defaults.flyGround,
  });

  let mergedFlyBudget: FlyBudgetInputs = {
    ...defaults.flyBudget,
    ...(rawBudgetObj ? stripLegacyBudgetGroundFields(rawBudgetObj) : {}),
  };
  if (datesRolledForward && mergedFlyBudget.fareSource === 'live_serpapi') {
    mergedFlyBudget = clearBudgetScheduleMetadata({
      ...mergedFlyBudget,
      fareSource: 'manual',
      selectedItineraryId: null,
      priceInsightLevel: null,
      slotNotice: null,
    });
  }
  if (
    evaluateFlightSlotCap(mergedFlyBudget, activeMaxStops, DEFAULT_MAX_DURATION_MINUTES).violated
  ) {
    mergedFlyBudget = {
      ...mergedFlyBudget,
      carrierId: defaults.flyBudget.carrierId,
      carrierLabel: defaults.flyBudget.carrierLabel,
      flightNumbersLabel: undefined,
      stopsLabel: defaults.flyBudget.stopsLabel,
      stopsCount: null,
      oneWayDurationMinutes: null,
      outboundDepartureTime: undefined,
      outboundArrivalTime: undefined,
      departureAirportIata: undefined,
      arrivalAirportIata: undefined,
      layoverAirportIds: undefined,
      departureToken: undefined,
      slotNotice: null,
      isOneStopFallback: false,
      fareSource: 'manual',
      priceInsightLevel: null,
      selectedItineraryId: null,
      roundTripFarePerPerson: 0,
      flightHoursRT: defaults.flyBudget.flightHoursRT,
      layoverHoursRT: defaults.flyBudget.layoverHoursRT,
    };
  }

  let mergedFlyStandard: FlyStandardInputs = {
    ...defaults.flyStandard,
    ...(rawStandardObj ? stripLegacyStandardGroundFields(rawStandardObj) : {}),
  };
  if (datesRolledForward && mergedFlyStandard.fareSource === 'live_serpapi') {
    mergedFlyStandard = clearStandardScheduleMetadata({
      ...mergedFlyStandard,
      fareSource: 'manual',
      selectedItineraryId: null,
      priceInsightLevel: null,
      slotNotice: null,
    });
  }
  if (
    evaluateFlightSlotCap(mergedFlyStandard, activeMaxStops, DEFAULT_MAX_DURATION_MINUTES).violated
  ) {
    mergedFlyStandard = {
      ...mergedFlyStandard,
      carrierId: defaults.flyStandard.carrierId,
      carrierLabel: defaults.flyStandard.carrierLabel,
      flightNumbersLabel: undefined,
      stopsLabel: defaults.flyStandard.stopsLabel,
      stopsCount: null,
      oneWayDurationMinutes: null,
      outboundDepartureTime: undefined,
      outboundArrivalTime: undefined,
      departureAirportIata: undefined,
      arrivalAirportIata: undefined,
      layoverAirportIds: undefined,
      departureToken: undefined,
      slotNotice: null,
      isOneStopFallback: false,
      fareSource: 'manual',
      priceInsightLevel: null,
      selectedItineraryId: null,
      roundTripFarePerPerson: 0,
      flightHoursRT: defaults.flyStandard.flightHoursRT,
      connectionHoursRT: defaults.flyStandard.connectionHoursRT,
    };
  }

  let mergedHilton: HiltonStayInputs = {
    ...defaults.hilton,
    ...(candidate.hilton ?? {}),
  };
  if (datesRolledForward && mergedHilton.rateSource === 'live_serpapi') {
    mergedHilton = {
      ...mergedHilton,
      rateSource: 'manual',
    };
  }

  const rawAssumptions = (candidate.assumptions ?? {}) as Partial<GlobalAssumptions>;
  const mergedPointValuationUsd =
    typeof rawAssumptions.pointValuationUsd === 'number' &&
    Number.isFinite(rawAssumptions.pointValuationUsd)
      ? rawAssumptions.pointValuationUsd
      : defaults.assumptions.pointValuationUsd;
  const matchedPreset = matchPointsValuationPresetByUsd(mergedPointValuationUsd);
  const mergedAssumptions: GlobalAssumptions = {
    ...defaults.assumptions,
    ...rawAssumptions,
    pointValuationUsd: mergedPointValuationUsd,
    pointsValuationPreset:
      matchedPreset ??
      normalizePointsValuationPreset(
        rawAssumptions.pointsValuationPreset ?? defaults.assumptions.pointsValuationPreset,
      ),
  };

  return {
    version: 2,
    chosenMode: chosen,
    flightFareTier,
    wallet: { ...defaults.wallet, ...(candidate.wallet ?? {}) },
    trip: mergedTrip,
    assumptions: mergedAssumptions,
    drive: { ...defaults.drive, ...(candidate.drive ?? {}) },
    flyGround: mergedFlyGround,
    flyBudget: mergedFlyBudget,
    flyStandard: mergedFlyStandard,
    hilton: mergedHilton,
    ytd: { ...defaults.ytd, ...(candidate.ytd ?? {}) },
  };
}

function applyOneTimeLegacyDefaultsMigration(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return raw;
  const candidate = raw as Partial<OptimizerState>;
  const rawAssumptions = (candidate.assumptions ?? {}) as Partial<GlobalAssumptions>;
  const rawTrip = (candidate.trip ?? {}) as Partial<TripBasics>;

  const nextAssumptions: Partial<GlobalAssumptions> = { ...rawAssumptions };
  const rawCpp = Number(rawAssumptions.pointValuationUsd);
  const sittingOnLegacy050c =
    rawAssumptions.pointValuationUsd === undefined ||
    (Number.isFinite(rawCpp) && Math.abs(rawCpp - 0.005) < 1e-6);
  if (sittingOnLegacy050c) {
    nextAssumptions.pointValuationUsd = 0.004;
    nextAssumptions.pointsValuationPreset = 'balanced';
  }

  const nextTrip: Partial<TripBasics> = { ...rawTrip };
  const sittingOnLegacyOneStop =
    rawTrip.maxStops === undefined || Number(rawTrip.maxStops) === 1;
  if (sittingOnLegacyOneStop) {
    nextTrip.maxStops = 0;
  }

  return {
    ...candidate,
    assumptions: nextAssumptions,
    trip: nextTrip,
  };
}

function applyV2BalancedMismatchMigration(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return raw;
  const candidate = raw as Partial<OptimizerState>;
  const rawAssumptions = (candidate.assumptions ?? {}) as Partial<GlobalAssumptions>;
  const rawCpp = Number(rawAssumptions.pointValuationUsd);
  const isLegacy050c = Number.isFinite(rawCpp) && Math.abs(rawCpp - 0.005) < 1e-6;
  const pairedWithBalanced =
    rawAssumptions.pointsValuationPreset === undefined ||
    rawAssumptions.pointsValuationPreset === 'balanced';

  if (!isLegacy050c || !pairedWithBalanced) {
    return raw;
  }

  return {
    ...candidate,
    assumptions: {
      ...rawAssumptions,
      pointValuationUsd: 0.004,
      pointsValuationPreset: 'balanced',
    },
  };
}

export function applyAssumptionsPatch(
  prev: GlobalAssumptions,
  patch: Partial<GlobalAssumptions>,
): GlobalAssumptions {
  const next: GlobalAssumptions = { ...prev, ...patch };
  if (patch.pointsValuationPreset !== undefined) {
    const normalizedPreset = normalizePointsValuationPreset(patch.pointsValuationPreset);
    next.pointsValuationPreset = normalizedPreset;
    if (patch.pointValuationUsd === undefined) {
      next.pointValuationUsd = HILTON_POINT_VALUATION_PRESETS[normalizedPreset].pointValuationUsd;
    }
  } else if (patch.pointValuationUsd !== undefined) {
    const matched = matchPointsValuationPresetByUsd(patch.pointValuationUsd);
    if (matched) {
      next.pointsValuationPreset = matched;
    }
  }
  return next;
}

export function loadInitialState(storage?: Storage): OptimizerState {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  try {
    const raw = store?.getItem(STORAGE_STATE_KEY);
    const v2Migrated = store?.getItem(DEFAULTS_MIGRATION_KEY) === DEFAULTS_MIGRATION_VERSION;
    const v1Migrated =
      store?.getItem(DEFAULTS_MIGRATION_KEY_V1) === DEFAULTS_MIGRATION_VERSION_V1;

    if (!raw) {
      if (!v2Migrated) {
        try {
          store?.setItem(DEFAULTS_MIGRATION_KEY, DEFAULTS_MIGRATION_VERSION);
        } catch {
          // ignore storage errors
        }
      }
      return createDefaultOptimizerState();
    }

    const parsed = JSON.parse(raw);
    if (!v2Migrated) {
      const migratedRaw = v1Migrated
        ? applyV2BalancedMismatchMigration(parsed)
        : applyOneTimeLegacyDefaultsMigration(parsed);
      const merged = mergeWithDefaultState(migratedRaw);
      try {
        store?.setItem(DEFAULTS_MIGRATION_KEY, DEFAULTS_MIGRATION_VERSION);
        store?.setItem(STORAGE_STATE_KEY, JSON.stringify(merged));
      } catch {
        // ignore storage errors
      }
      return merged;
    }

    return mergeWithDefaultState(parsed);
  } catch {
    return createDefaultOptimizerState();
  }
}

function detectQuartersSpanned(startDate: string, endDate: string): 1 | 2 {
  if (!startDate || !endDate) return 1;
  const start = new Date(`${startDate}T00:00:00`);
  const end = new Date(`${endDate}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 1;
  const startKey = start.getFullYear() * 4 + Math.floor(start.getMonth() / 3);
  const endKey = end.getFullYear() * 4 + Math.floor(end.getMonth() / 3);
  return endKey > startKey ? 2 : 1;
}

export function applyTripPatch(prev: OptimizerState, patch: Partial<TripBasics>): OptimizerState {
  const nextTrip: TripBasics = {
    ...prev.trip,
    ...patch,
    travelers:
      patch.travelers !== undefined
        ? normalizeTravelers(patch.travelers)
        : prev.trip.travelers,
    maxStops:
      patch.maxStops !== undefined
        ? normalizeMaxStops(patch.maxStops)
        : normalizeMaxStops(prev.trip.maxStops),
    lodgingMode:
      patch.lodgingMode !== undefined
        ? normalizeLodgingMode(patch.lodgingMode)
        : normalizeLodgingMode(prev.trip.lodgingMode),
  };

  let nextFlyGround = prev.flyGround;
  let nextFlyBudget = prev.flyBudget;
  let nextFlyStandard = prev.flyStandard;

  if (typeof patch.nights === 'number') {
    const safeNights = Math.max(1, Math.min(60, Math.round(patch.nights)));
    nextTrip.nights = safeNights;
    if (patch.endDate === undefined && /^\d{4}-\d{2}-\d{2}$/.test(nextTrip.startDate)) {
      nextTrip.endDate = addDaysIsoUtc(nextTrip.startDate, safeNights);
    }
  } else if (typeof patch.startDate === 'string' || typeof patch.endDate === 'string') {
    const derivedNights = deriveTripNightsFromDates(nextTrip.startDate, nextTrip.endDate);
    if (derivedNights !== null) {
      nextTrip.nights = derivedNights;
    } else if (
      typeof patch.startDate === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(nextTrip.startDate)
    ) {
      const keepNights = Math.max(1, Math.round(prev.trip.nights));
      nextTrip.nights = keepNights;
      nextTrip.endDate = addDaysIsoUtc(nextTrip.startDate, keepNights);
    }
  }

  if (nextTrip.nights !== prev.trip.nights) {
    const prevDefaultDays = prev.trip.nights + 1;
    const nextDefaultDays = Math.max(1, Math.round(nextTrip.nights)) + 1;
    if (
      prev.flyGround.airportParkingDays === prevDefaultDays ||
      prev.flyGround.airportParkingDays === prev.trip.nights
    ) {
      nextFlyGround = { ...nextFlyGround, airportParkingDays: nextDefaultDays };
    }
  }

  const prevOriginIata = (prev.trip.originAirportIata ?? '').trim().toUpperCase();
  const prevDestIata = (prev.trip.destAirportIata ?? '').trim().toUpperCase();
  const nextOriginIata = (nextTrip.originAirportIata ?? '').trim().toUpperCase();
  const nextDestIata = (nextTrip.destAirportIata ?? '').trim().toUpperCase();
  const airportChanged =
    (patch.originAirportIata !== undefined && nextOriginIata !== prevOriginIata) ||
    (patch.destAirportIata !== undefined && nextDestIata !== prevDestIata);

  const datesChanged =
    nextTrip.startDate !== prev.trip.startDate || nextTrip.endDate !== prev.trip.endDate;

  if (airportChanged) {
    const defaults = createDefaultOptimizerState();
    nextFlyBudget = resetLiveFlightBudgetSlot(nextFlyBudget, defaults.flyBudget);
    nextFlyStandard = resetLiveFlightStandardSlot(nextFlyStandard, defaults.flyStandard);
  } else if (datesChanged) {
    nextFlyBudget = clearBudgetScheduleMetadata(nextFlyBudget);
    nextFlyStandard = clearStandardScheduleMetadata(nextFlyStandard);
  }

  if (
    (typeof patch.startDate === 'string' ||
      typeof patch.endDate === 'string' ||
      typeof patch.nights === 'number') &&
    patch.quartersSpanned === undefined
  ) {
    nextTrip.quartersSpanned = detectQuartersSpanned(nextTrip.startDate, nextTrip.endDate);
  }

  return {
    ...prev,
    trip: nextTrip,
    flyGround: nextFlyGround,
    flyBudget: nextFlyBudget,
    flyStandard: nextFlyStandard,
  };
}

export function applyFlyGroundPatch(
  prev: OptimizerState,
  patch: Partial<FlyGroundInputs>,
): OptimizerState {
  return {
    ...prev,
    flyGround: {
      ...prev.flyGround,
      ...patch,
      homeAccessMode:
        patch.homeAccessMode !== undefined
          ? normalizeHomeAccessMode(patch.homeAccessMode)
          : prev.flyGround.homeAccessMode,
      destGroundMode:
        patch.destGroundMode !== undefined
          ? normalizeDestGroundMode(patch.destGroundMode)
          : prev.flyGround.destGroundMode,
    },
  };
}

export function swapTripRoute(prev: OptimizerState): OptimizerState {
  const nextOrigin = prev.trip.destination;
  const nextDest = prev.trip.origin;
  const originCity = nextOrigin.split(',')[0]?.trim() || 'Origin';
  const destCity = nextDest.split(',')[0]?.trim() || 'Destination';

  const nextTrip: TripBasics = {
    ...prev.trip,
    tripName: `${originCity} to ${destCity}`,
    origin: nextOrigin,
    destination: nextDest,
    originLat: prev.trip.destLat,
    originLng: prev.trip.destLng,
    originState: prev.trip.destState,
    originAirportIata: prev.trip.destAirportIata,
    destLat: prev.trip.originLat,
    destLng: prev.trip.originLng,
    destState: prev.trip.originState,
    destAirportIata: prev.trip.originAirportIata,
  };

  // Clear stale live SerpApi slots from the reversed direction while keeping state.flyGround
  // and any manual fare entries intact.
  const defaults = createDefaultOptimizerState();
  const nextFlyBudget = resetLiveFlightBudgetSlot(prev.flyBudget, defaults.flyBudget);
  const nextFlyStandard = resetLiveFlightStandardSlot(prev.flyStandard, defaults.flyStandard);

  return {
    ...prev,
    trip: nextTrip,
    flyGround: prev.flyGround,
    flyBudget: nextFlyBudget,
    flyStandard: nextFlyStandard,
  };
}

export function useOptimizerState() {
  const [state, setState] = useState<OptimizerState>(() => loadInitialState());

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_STATE_KEY, JSON.stringify(state));
    } catch {
      // ignore quota errors
    }
  }, [state]);

  const setChosenMode = (mode: TopLevelTravelMode | null) => {
    setState((prev) => ({
      ...prev,
      chosenMode: prev.chosenMode === mode ? null : mode,
    }));
  };

  const selectChosenMode = (mode: TopLevelTravelMode) => {
    setState((prev) => ({
      ...prev,
      chosenMode: mode,
    }));
  };

  const setFlightFareTier = (tier: FlightFareTier) => {
    setState((prev) => ({
      ...prev,
      flightFareTier: normalizeFlightFareTier(tier),
    }));
  };

  const updateWallet = (patch: Partial<TravelerCardWallet>) => {
    setState((prev) => {
      const nextWallet = { ...prev.wallet, ...patch };
      const nextHilton = { ...prev.hilton };

      if (typeof patch.hiltonHonorsDiamond === 'boolean') {
        if (patch.hiltonHonorsDiamond) {
          if (nextHilton.selectedTier !== 'diamond_reserve') {
            nextHilton.selectedTier = 'diamond';
          }
        } else {
          nextHilton.selectedTier = nextWallet.amexHiltonSurpass ? 'gold' : 'member';
        }
      }

      if (typeof patch.amexHiltonSurpass === 'boolean') {
        nextHilton.hasSurpassCard = patch.amexHiltonSurpass;
        nextHilton.payWithSurpassCard = patch.amexHiltonSurpass;
        if (
          !patch.amexHiltonSurpass &&
          !nextWallet.hiltonHonorsDiamond &&
          nextHilton.selectedTier === 'gold'
        ) {
          nextHilton.selectedTier = 'member';
        }
      }

      if (patch.americanAirlinesCard === false) {
        nextHilton.airfarePaymentCard = 'surpass';
      }

      return {
        ...prev,
        wallet: nextWallet,
        hilton: nextHilton,
      };
    });
  };

  const updateTrip = (patch: Partial<TripBasics>) => {
    setState((prev) => applyTripPatch(prev, patch));
  };

  const swapRoute = () => {
    setState((prev) => swapTripRoute(prev));
  };

  const updateAssumptions = (patch: Partial<GlobalAssumptions>) => {
    setState((prev) => ({
      ...prev,
      assumptions: applyAssumptionsPatch(prev.assumptions, patch),
    }));
  };

  const updateDrive = (patch: Partial<DriveInputs>) => {
    setState((prev) => ({
      ...prev,
      drive: { ...prev.drive, ...patch },
    }));
  };

  const updateFlyGround = (patch: Partial<FlyGroundInputs>) => {
    setState((prev) => applyFlyGroundPatch(prev, patch));
  };

  const clearLiveFlightSlots = () => {
    setState((prev) => {
      const defaults = createDefaultOptimizerState();
      return {
        ...prev,
        flyBudget: resetLiveFlightBudgetSlot(prev.flyBudget, defaults.flyBudget),
        flyStandard: resetLiveFlightStandardSlot(prev.flyStandard, defaults.flyStandard),
      };
    });
  };

  const updateFlyBudget = (patch: Partial<FlyBudgetInputs>) => {
    setState((prev) => {
      const next: FlyBudgetInputs = { ...prev.flyBudget, ...patch };
      if (patch.fareSource === 'manual') {
        if (patch.slotNotice === undefined) next.slotNotice = null;
        if (patch.stopsCount === undefined) next.stopsCount = null;
        if (patch.oneWayDurationMinutes === undefined) next.oneWayDurationMinutes = null;
        if (patch.isOneStopFallback === undefined) next.isOneStopFallback = false;
        if (patch.selectedItineraryId === undefined) next.selectedItineraryId = null;
        if (patch.priceInsightLevel === undefined) next.priceInsightLevel = null;
        if (patch.flightNumbersLabel === undefined) next.flightNumbersLabel = undefined;
        if (patch.outboundDepartureTime === undefined) next.outboundDepartureTime = undefined;
        if (patch.outboundArrivalTime === undefined) next.outboundArrivalTime = undefined;
        if (patch.departureAirportIata === undefined) next.departureAirportIata = undefined;
        if (patch.arrivalAirportIata === undefined) next.arrivalAirportIata = undefined;
        if (patch.layoverAirportIds === undefined) next.layoverAirportIds = undefined;
        if (patch.departureToken === undefined) next.departureToken = undefined;
      }
      if (patch.carrierId && patch.carrierId !== prev.flyBudget.carrierId) {
        const prof = getAirlineFeeProfile(patch.carrierId as CarrierId);
        next.carrierLabel = prof.name;
        next.useCarrierDefaultBags = true;
        next.roundTripCarryOnFeePerPerson = prof.carryOnIncludedBasic
          ? 0
          : prof.carryOnFeeRoundTripUsd;
        next.roundTripCheckedBagFeePerPerson = prof.firstCheckedBagFeeRoundTripUsd;
        next.roundTripSeatFeePerPerson = prof.basicSeatSelectionFeeRoundTripUsd;
        if (patch.slotNotice === undefined) {
          next.slotNotice = null;
        }
      }
      return {
        ...prev,
        flyBudget: next,
      };
    });
  };

  const updateFlyStandard = (patch: Partial<FlyStandardInputs>) => {
    setState((prev) => {
      const next: FlyStandardInputs = { ...prev.flyStandard, ...patch };
      if (patch.fareSource === 'manual') {
        if (patch.slotNotice === undefined) next.slotNotice = null;
        if (patch.stopsCount === undefined) next.stopsCount = null;
        if (patch.oneWayDurationMinutes === undefined) next.oneWayDurationMinutes = null;
        if (patch.isOneStopFallback === undefined) next.isOneStopFallback = false;
        if (patch.selectedItineraryId === undefined) next.selectedItineraryId = null;
        if (patch.priceInsightLevel === undefined) next.priceInsightLevel = null;
        if (patch.flightNumbersLabel === undefined) next.flightNumbersLabel = undefined;
        if (patch.outboundDepartureTime === undefined) next.outboundDepartureTime = undefined;
        if (patch.outboundArrivalTime === undefined) next.outboundArrivalTime = undefined;
        if (patch.departureAirportIata === undefined) next.departureAirportIata = undefined;
        if (patch.arrivalAirportIata === undefined) next.arrivalAirportIata = undefined;
        if (patch.layoverAirportIds === undefined) next.layoverAirportIds = undefined;
        if (patch.departureToken === undefined) next.departureToken = undefined;
      }
      if (patch.carrierId && patch.carrierId !== prev.flyStandard.carrierId) {
        const prof = getAirlineFeeProfile(patch.carrierId as CarrierId);
        next.carrierLabel = prof.name;
        next.useCarrierDefaultBags = true;
        next.roundTripCheckedBagFeePerPerson = prof.firstCheckedBagFeeRoundTripUsd;
      }
      return {
        ...prev,
        flyStandard: next,
      };
    });
  };

  const applyLiveFlightItinerary = (
    bucket: 'budget' | 'standard',
    itinerary: LiveFlightItinerary,
    options?: { slotNotice?: string | null; isOneStopFallback?: boolean },
  ) => {
    const prof = getAirlineFeeProfile(itinerary.carrierId);
    const depIata = itinerary.departureAirportIata ?? itinerary.departureAirportId;
    const arrIata = itinerary.arrivalAirportIata ?? itinerary.arrivalAirportId;
    if (bucket === 'budget') {
      updateFlyBudget({
        carrierId: itinerary.carrierId,
        carrierLabel: itinerary.airlineName,
        flightNumbersLabel: itinerary.flightNumbers.join(' / ') || undefined,
        stopsLabel: itinerary.stopsLabel,
        stopsCount: itinerary.stops,
        oneWayDurationMinutes: itinerary.oneWayDurationMinutes,
        outboundDepartureTime: itinerary.outboundDepartureTime,
        outboundArrivalTime: itinerary.outboundArrivalTime,
        departureAirportIata: depIata,
        arrivalAirportIata: arrIata,
        layoverAirportIds: itinerary.layoverAirportIds,
        departureToken: itinerary.departureToken,
        slotNotice: options?.slotNotice ?? null,
        isOneStopFallback: Boolean(options?.isOneStopFallback),
        fareSource: 'live_serpapi',
        priceInsightLevel: itinerary.priceLevel ?? null,
        selectedItineraryId: itinerary.id,
        useCarrierDefaultBags: true,
        roundTripFarePerPerson: itinerary.farePerPersonUsd,
        roundTripCarryOnFeePerPerson: prof.carryOnIncludedBasic
          ? 0
          : prof.carryOnFeeRoundTripUsd,
        roundTripCheckedBagFeePerPerson: prof.firstCheckedBagFeeRoundTripUsd,
        roundTripSeatFeePerPerson: prof.basicSeatSelectionFeeRoundTripUsd,
        flightHoursRT: itinerary.roundTripAirHours,
        layoverHoursRT: itinerary.roundTripLayoverHours,
      });
    } else {
      updateFlyStandard({
        carrierId: itinerary.carrierId,
        carrierLabel: itinerary.airlineName,
        flightNumbersLabel: itinerary.flightNumbers.join(' / ') || undefined,
        stopsLabel: itinerary.stopsLabel,
        stopsCount: itinerary.stops,
        oneWayDurationMinutes: itinerary.oneWayDurationMinutes,
        outboundDepartureTime: itinerary.outboundDepartureTime,
        outboundArrivalTime: itinerary.outboundArrivalTime,
        departureAirportIata: depIata,
        arrivalAirportIata: arrIata,
        layoverAirportIds: itinerary.layoverAirportIds,
        departureToken: itinerary.departureToken,
        isOneStopFallback: Boolean(options?.isOneStopFallback),
        fareSource: 'live_serpapi',
        priceInsightLevel: itinerary.priceLevel ?? null,
        selectedItineraryId: itinerary.id,
        useCarrierDefaultBags: true,
        roundTripFarePerPerson: itinerary.farePerPersonUsd,
        roundTripCheckedBagFeePerPerson: prof.firstCheckedBagFeeRoundTripUsd,
        flightHoursRT: itinerary.roundTripAirHours,
        connectionHoursRT: itinerary.roundTripLayoverHours,
      });
    }
  };

  const applyNearbyHiltonProperty = (property: NearbyHiltonProperty) => {
    const brand = getHiltonBrandById(property.brandId);
    setState((prev) => ({
      ...prev,
      hilton: {
        ...prev.hilton,
        brandId: brand.id,
        selectedPropertyId: property.id,
        selectedPropertyName: property.name,
        selectedPropertyAddress:
          property.shortAddress || property.formattedAddress || undefined,
        selectedPropertyDistanceMiles: property.distanceMiles,
        selectedPropertyRating: property.rating ?? null,
        selectedPropertyReviewCount: property.userRatingCount ?? null,
        selectedPropertyEditorialSummary: property.editorialSummary ?? null,
        selectedPropertyWebsiteUri: property.websiteUri ?? null,
        selectedPropertyGoogleMapsUri: property.googleMapsUri ?? null,
        selectedPropertySource: property.source,
        rateSource: 'brand_tier_estimate',
        nightlyCashRate: property.estimatedCashUsd,
        pointsPerNight: property.estimatedPointsPerNight,
        dailyFnbValuePerPerson: brand.defaultUsFnbCreditPerPerson,
        fnbEnabled: prev.hilton.isOutsideUsBreakfast
          ? true
          : brand.defaultUsFnbCreditPerPerson > 0,
      },
    }));
  };

  const applyHiltonTierQuickEstimate = (tierId: HiltonHotelTierId) => {
    const tier = getHiltonHotelTierById(tierId);
    setState((prev) => {
      const currentBrandTier = getHiltonHotelTierForBrand(prev.hilton.brandId);
      const nextBrandId =
        currentBrandTier.id === tierId ? prev.hilton.brandId : tier.representativeBrandId;
      const brand = getHiltonBrandById(nextBrandId);
      return {
        ...prev,
        hilton: {
          ...prev.hilton,
          brandId: brand.id,
          selectedPropertyId: `tier_preset:${tierId}`,
          selectedPropertyName: `${tier.label} (Tier Quick-Estimate)`,
          selectedPropertyAddress: undefined,
          selectedPropertyDistanceMiles: null,
          selectedPropertyRating: null,
          selectedPropertyReviewCount: null,
          selectedPropertyEditorialSummary: null,
          selectedPropertyWebsiteUri: null,
          selectedPropertyGoogleMapsUri: null,
          selectedPropertySource: 'tier_preset',
          rateSource: 'brand_tier_estimate',
          nightlyCashRate: tier.midpointCashUsd,
          pointsPerNight: tier.midpointPoints,
          dailyFnbValuePerPerson: brand.defaultUsFnbCreditPerPerson,
          fnbEnabled: prev.hilton.isOutsideUsBreakfast
            ? true
            : brand.defaultUsFnbCreditPerPerson > 0,
        },
      };
    });
  };

  const applyLiveHotelProperty = (property: LiveHotelProperty) => {
    const brand = getHiltonBrandById(property.brandId);
    setState((prev) => {
      const sameProperty =
        prev.hilton.selectedPropertyName?.toLowerCase().trim() ===
        property.name.toLowerCase().trim();
      return {
        ...prev,
        hilton: {
          ...prev.hilton,
          brandId: brand.id,
          selectedPropertyName: property.name,
          selectedPropertyId: sameProperty ? prev.hilton.selectedPropertyId : property.id,
          selectedPropertyAddress: sameProperty ? prev.hilton.selectedPropertyAddress : undefined,
          selectedPropertyDistanceMiles: sameProperty
            ? prev.hilton.selectedPropertyDistanceMiles
            : null,
          selectedPropertyRating:
            property.overallRating ?? (sameProperty ? prev.hilton.selectedPropertyRating : null),
          selectedPropertyReviewCount:
            property.reviews ?? (sameProperty ? prev.hilton.selectedPropertyReviewCount : null),
          selectedPropertyEditorialSummary: sameProperty
            ? prev.hilton.selectedPropertyEditorialSummary
            : null,
          selectedPropertyWebsiteUri:
            property.link ?? (sameProperty ? prev.hilton.selectedPropertyWebsiteUri : null),
          selectedPropertyGoogleMapsUri: sameProperty
            ? prev.hilton.selectedPropertyGoogleMapsUri
            : null,
          selectedPropertySource: sameProperty
            ? (prev.hilton.selectedPropertySource ?? 'live_serpapi')
            : 'live_serpapi',
          rateSource: 'live_serpapi',
          nightlyCashRate: property.nightlyRateUsd,
          dailyFnbValuePerPerson: brand.defaultUsFnbCreditPerPerson,
          fnbEnabled: prev.hilton.isOutsideUsBreakfast
            ? true
            : brand.defaultUsFnbCreditPerPerson > 0,
        },
      };
    });
  };

  const updateHilton = (patch: Partial<HiltonStayInputs>) => {
    setState((prev) => {
      const nextHilton = { ...prev.hilton, ...patch };
      const nextWallet = { ...prev.wallet };

      if (typeof patch.brandId === 'string' && patch.brandId !== prev.hilton.brandId) {
        const brand = getHiltonBrandById(patch.brandId);
        nextHilton.dailyFnbValuePerPerson = brand.defaultUsFnbCreditPerPerson;
        if (!nextHilton.isOutsideUsBreakfast) {
          nextHilton.fnbEnabled = brand.defaultUsFnbCreditPerPerson > 0;
        }
      }
      if (typeof patch.hasSurpassCard === 'boolean') {
        nextWallet.amexHiltonSurpass = patch.hasSurpassCard;
        if (patch.hasSurpassCard) nextHilton.payWithSurpassCard = true;
      }
      if (typeof patch.selectedTier === 'string') {
        nextWallet.hiltonHonorsDiamond =
          patch.selectedTier === 'diamond' || patch.selectedTier === 'diamond_reserve';
      }

      return {
        ...prev,
        wallet: nextWallet,
        hilton: nextHilton,
      };
    });
  };

  const updateYtd = (patch: Partial<YtdStatusInputs>) => {
    setState((prev) => ({
      ...prev,
      ytd: { ...prev.ytd, ...patch },
    }));
  };

  const resetToDefaults = () => {
    setState(createDefaultOptimizerState());
  };

  const loadSnapshotState = (snapshotState: OptimizerState) => {
    setState(mergeWithDefaultState(snapshotState));
  };

  const importStateFromJson = (jsonText: string): { ok: boolean; message: string } => {
    try {
      const parsed = JSON.parse(jsonText);
      if (!parsed || typeof parsed !== 'object' || !('trip' in parsed) || !('hilton' in parsed)) {
        return {
          ok: false,
          message: 'Invalid JSON file: expected trip and hilton configuration fields.',
        };
      }
      setState(mergeWithDefaultState(parsed));
      return { ok: true, message: 'Imported trip state successfully.' };
    } catch {
      return { ok: false, message: 'Could not parse JSON file.' };
    }
  };

  return {
    state,
    setChosenMode,
    selectChosenMode,
    setFlightFareTier,
    updateWallet,
    updateTrip,
    swapRoute,
    updateAssumptions,
    updateDrive,
    updateFlyGround,
    clearLiveFlightSlots,
    updateFlyBudget,
    updateFlyStandard,
    applyLiveFlightItinerary,
    applyNearbyHiltonProperty,
    applyHiltonTierQuickEstimate,
    applyLiveHotelProperty,
    updateHilton,
    updateYtd,
    resetToDefaults,
    loadSnapshotState,
    importStateFromJson,
  };
}

export function buildCsvExport(state: OptimizerState, results: OptimizerResults): string {
  const driveCol = results.columns.drive;
  const flyCol = getActiveFlyColumn(state, results);
  const tierLabel = getActiveFlightTierLabel(state.flightFareTier);
  const flyUnavailable = !isFlightColumnPriced(flyCol);
  const flyPlaceholder = flyCol.noMatchingFlightsLabel ?? 'Enter airfare or refresh';

  const rows: string[][] = [
    ['Metric', 'Drive', `Fly (${tierLabel})`],
    [
      'Route / Carrier',
      driveCol.carrierSummaryLabel,
      flyUnavailable ? flyPlaceholder : flyCol.carrierSummaryLabel,
    ],
    [
      'Personal Selection',
      state.chosenMode === 'drive' ? 'Chosen' : 'Not Selected',
      state.chosenMode === 'fly' ? 'Chosen' : 'Not Selected',
    ],
    [
      'Transport Subtotal (USD)',
      driveCol.transportSubtotalUsd.toFixed(2),
      flyUnavailable ? '' : flyCol.transportSubtotalUsd.toFixed(2),
    ],
    [
      'Hotel Cash After Surpass Credit (USD)',
      driveCol.hotelCashAfterCreditUsd.toFixed(2),
      flyUnavailable ? '' : flyCol.hotelCashAfterCreditUsd.toFixed(2),
    ],
    [
      'Total Cash Out-of-Pocket (USD)',
      driveCol.postCreditCashOutOfPocketUsd.toFixed(2),
      flyUnavailable ? '' : flyCol.postCreditCashOutOfPocketUsd.toFixed(2),
    ],
    [
      'Points Redeemed Value (USD)',
      driveCol.pointsRedeemedValueUsd.toFixed(2),
      flyUnavailable ? '' : flyCol.pointsRedeemedValueUsd.toFixed(2),
    ],
    [
      'MyWay F&B Dining Perk (USD)',
      driveCol.fnbCreditValueUsd.toFixed(2),
      flyUnavailable ? '' : flyCol.fnbCreditValueUsd.toFixed(2),
    ],
    [
      'Points Earned',
      String(driveCol.totalPointsEarned),
      flyUnavailable ? '' : String(flyCol.totalPointsEarned),
    ],
    [
      'Points Earned Value (USD)',
      driveCol.totalPointsEarnedValueUsd.toFixed(2),
      flyUnavailable ? '' : flyCol.totalPointsEarnedValueUsd.toFixed(2),
    ],
    [
      'Total Effective Trip Cost (USD)',
      driveCol.netEffectiveCostUsd.toFixed(2),
      flyUnavailable ? '' : flyCol.netEffectiveCostUsd.toFixed(2),
    ],
    [
      'Door-to-Door Travel Hours',
      driveCol.totalTravelHours.toFixed(2),
      flyUnavailable ? '' : flyCol.totalTravelHours.toFixed(2),
    ],
  ];

  return rows
    .map((row) => row.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(','))
    .join('\n');
}

export function buildTextSummary(state: OptimizerState, results: OptimizerResults): string {
  const hotel = results.hotel;
  const driveCol = results.columns.drive;
  const flyCol = getActiveFlyColumn(state, results);
  const tierLabel = getActiveFlightTierLabel(state.flightFareTier);
  const chosenLabel =
    state.chosenMode === 'drive'
      ? 'Drive'
      : state.chosenMode === 'fly'
        ? `Fly (${tierLabel})`
        : 'None selected';

  const originDisplay = formatPlaceDisplay(state.trip.origin) || state.trip.origin;
  const destDisplay = formatPlaceDisplay(state.trip.destination) || state.trip.destination;
  const takeaways = buildAnalyticalTakeaways(state, results);
  const isFamilyStay = state.trip.lodgingMode === 'family';

  const activeFlySlot =
    state.flightFareTier === 'budget' ? state.flyBudget : state.flyStandard;
  const scheduleLine =
    flyCol.itineraryScheduleLine ??
    formatFlightSlotScheduleLine(
      activeFlySlot,
      state.trip.originAirportIata,
      state.trip.destAirportIata,
    );

  const takeawayLines = isFamilyStay
    ? [
        `1. Total Trip Cost (Drive vs. Fly — RT): ${takeaways.totalTripCostText}`,
        `2. Time Tradeoff (Is Flying Worth It?): ${takeaways.timeTradeoffMainLine}`,
        ...(takeaways.timeTradeoffGutCheckLine ? [`   ${takeaways.timeTradeoffGutCheckLine}`] : []),
      ]
    : [
        `1. Total Trip Cost (Drive vs. Fly — RT): ${takeaways.totalTripCostText}`,
        ...(takeaways.hotelVerdictText
          ? [`2. Hotel Verdict (Cash vs. Points): ${takeaways.hotelVerdictText}`]
          : []),
        `3. Time Tradeoff (Is Flying Worth It?): ${takeaways.timeTradeoffMainLine}`,
        ...(takeaways.timeTradeoffGutCheckLine ? [`   ${takeaways.timeTradeoffGutCheckLine}`] : []),
      ];

  const formatColSummary = (col: TravelModeResult, label: string): string => {
    if (col.noMatchingFlightsLabel) {
      return `${label}: ${col.noMatchingFlightsLabel}`;
    }
    if (col.isUnpricedFlight) {
      return `${label}: Enter airfare or refresh`;
    }
    const timeLabel =
      col.mode === 'drive'
        ? `${formatHours(col.totalTravelHours)} RT`
        : `${formatHours(col.totalTravelHours)} RT door-to-door`;
    const perPersonPart =
      state.trip.travelers === 2 ? ` (${formatUsd(col.netEffectiveCostUsd / 2)}/ea)` : '';
    return `${label} (${col.carrierSummaryLabel}): Cash Out-of-Pocket ${formatUsd(col.postCreditCashOutOfPocketUsd, 2)} | Effective Trip Cost ${formatUsd(col.netEffectiveCostUsd, 2)}${perPersonPart} | ${formatPoints(col.totalPointsEarned)} | ${timeLabel}`;
  };

  const lodgingSummaryLine = isFamilyStay
    ? 'Lodging: Staying with Family ($0)'
    : state.hilton.bookingMode === 'points'
      ? `Hilton Property & Tier: ${state.hilton.selectedPropertyName || hotel.brand.name} (Points Stay: ${formatPoints(hotel.activeStay.totalPointsRedeemed)} ≈ ${formatUsd(hotel.activeStay.pointsRedeemedValueUsd, 0)} @ ${formatCpp(state.assumptions.pointValuationUsd)}) | Effective Tier: ${hotel.effectiveTier.name}`
      : `Hilton Property & Tier: ${state.hilton.selectedPropertyName || hotel.brand.name} (${hotel.brand.basePointsPerDollar}x) | Effective Tier: ${hotel.effectiveTier.name} | Total Cash Earn: ${hotel.multipliers.totalPerDollar}x`;

  const lines = [
    `=== ${state.trip.tripName} (${originDisplay} -> ${destDisplay}) ===`,
    `Party: ${state.trip.travelers} adult(s) | ${state.trip.nights} nights | ${state.trip.roundTripMiles} mi RT${
      isFamilyStay
        ? ''
        : ` | Point Value: ${formatCpp(state.assumptions.pointValuationUsd)} (cents per point)`
    }`,
    `Selection: ${chosenLabel}`,
    lodgingSummaryLine,
    ...(scheduleLine ? [`Outbound Flight: ${scheduleLine}`, `Return Flight: ${RETURN_FLIGHT_TIMES_FALLBACK}`] : []),
    '',
    '--- Analytical Takeaways ---',
    ...takeawayLines,
    '',
    '--- Side-by-Side Comparison (RT Totals) ---',
    formatColSummary(driveCol, 'Drive'),
    formatColSummary(flyCol, `Fly (${tierLabel})`),
  ];

  return lines.join('\n');
}
