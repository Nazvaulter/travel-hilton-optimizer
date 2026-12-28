import type { OptimizerState } from '../types/optimizer';
import { HILTON_2026_POLICY_FLAGS } from './hilton2026';

export const DEFAULT_TRIP_LEAD_DAYS = 30;
export const DEFAULT_TRIP_NIGHTS = 4;

export function formatIsoDateUtc(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatIsoDateLocal(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function addDaysToDateUtc(baseDate: Date, days: number): Date {
  return new Date(
    Date.UTC(baseDate.getUTCFullYear(), baseDate.getUTCMonth(), baseDate.getUTCDate() + days),
  );
}

export function getDefaultTripDates(
  now: Date = new Date(),
  nights: number = DEFAULT_TRIP_NIGHTS,
  leadDays: number = DEFAULT_TRIP_LEAD_DAYS,
): { startDate: string; endDate: string; quartersSpanned: 1 | 2 } {
  const safeNights = Math.max(1, Math.round(Number.isFinite(nights) ? nights : DEFAULT_TRIP_NIGHTS));
  const startDt = addDaysToDateUtc(now, leadDays);
  const endDt = addDaysToDateUtc(startDt, safeNights);

  const startQuarterKey = startDt.getUTCFullYear() * 4 + Math.floor(startDt.getUTCMonth() / 3);
  const endQuarterKey = endDt.getUTCFullYear() * 4 + Math.floor(endDt.getUTCMonth() / 3);
  const quartersSpanned: 1 | 2 = endQuarterKey > startQuarterKey ? 2 : 1;

  return {
    startDate: formatIsoDateUtc(startDt),
    endDate: formatIsoDateUtc(endDt),
    quartersSpanned,
  };
}

export function createDefaultOptimizerState(now: Date = new Date()): OptimizerState {
  const { startDate, endDate, quartersSpanned } = getDefaultTripDates(now, DEFAULT_TRIP_NIGHTS);

  return {
    version: 2,
    chosenMode: null,
    wallet: {
      hiltonHonorsDiamond: true,
      amexHiltonSurpass: true,
      americanAirlinesCard: true,
      unitedAirlinesCard: true,
    },
    trip: {
      tripName: 'Bluffton to Allentown',
      origin: 'Bluffton, SC',
      destination: 'Allentown, PA',
      roundTripMiles: 1536,
      nights: DEFAULT_TRIP_NIGHTS,
      travelers: 2,
      startDate,
      endDate,
      quartersSpanned,
      lodgingMode: 'hotel',
      destinationTransport: 'family_pickup',
      airportParkingMode: 'park',
      originLat: 32.2371,
      originLng: -80.8604,
      originState: 'SC',
      originAirportIata: 'SAV',
      destLat: 40.6023,
      destLng: -75.4714,
      destState: 'PA',
      destAirportIata: 'ABE',
      maxStops: 0,
      routeMeasureSource: 'estimated',
      oneWayDriveHours: 11.8,
    },
    assumptions: {
      gasPricePerGallon: 3.21,
      vehicleMpg: 29,
      includeWearAndTear: true,
      perMileMaintenanceRate: HILTON_2026_POLICY_FLAGS.defaultWearAndTearPerMileUsd,
      useIrsStandardRate: false,
      irsPerMileRate: HILTON_2026_POLICY_FLAGS.defaultIrsMileageRate2026Usd,
      pointValuationUsd: HILTON_2026_POLICY_FLAGS.defaultPointValuationUsd,
      pointsValuationPreset: HILTON_2026_POLICY_FLAGS.defaultPointValuationPreset,
      includeTimeValue: false,
      valueOfTimePerHour: 0,
      fuelGrade: 'regular',
      gasPriceSource: 'regional_estimate',
      gasPriceProvenanceLabel: 'Est. gas price',
    },
    drive: {
      tollsUsd: 42,
      includeEnRouteStop: false,
      enRouteHotelUsd: 135,
      enRouteMealsUsd: 65,
      dailyDestinationParkingUsd: 0,
      autoCalcHoursFromSpeed: false,
      avgSpeedMph: 65,
      manualDrivingHoursRT: 23.6,
      autoRestStops: true,
      restStopMinutesPer3Hours: 15,
      restStopHoursRT: 2.0,
    },
    flyBudget: {
      carrierId: 'allegiant',
      carrierLabel: 'Allegiant Air',
      flightNumbersLabel: undefined,
      stopsLabel: 'Nonstop / ULCC',
      slotNotice: null,
      fareSource: 'manual',
      priceInsightLevel: null,
      selectedItineraryId: null,
      useCarrierDefaultBags: true,
      roundTripFarePerPerson: 0,
      includeCarryOn: true,
      includeCheckedBags: false,
      includeSeatSelection: true,
      roundTripCarryOnFeePerPerson: 90,
      roundTripCheckedBagFeePerPerson: 100,
      roundTripSeatFeePerPerson: 44,
      homeAccessMode: 'parking',
      airportParkingDays: 5,
      airportDailyParkingRate: 14,
      homeAirportRideshareRT: 95,
      destGroundMode: 'family_pickup',
      destRideshareTotal: 110,
      dailyRentalRate: 54,
      useNationalExecutive: true,
      rentalTaxesFees: 72,
      rentalFuelUsd: 28,
      destHotelDailyParking: 0,
      airportBufferHoursRT: 3.0,
      flightHoursRT: 4.0,
      layoverHoursRT: 0,
      groundTransferHoursRT: 1.7,
    },
    flyStandard: {
      carrierId: 'american',
      carrierLabel: 'American Airlines',
      flightNumbersLabel: undefined,
      stopsLabel: '1 stop / Main Cabin',
      fareSource: 'manual',
      priceInsightLevel: null,
      selectedItineraryId: null,
      useCarrierDefaultBags: true,
      roundTripFarePerPerson: 0,
      includeCheckedBags: true,
      roundTripCheckedBagFeePerPerson: 0,
      preferredSeatUpgradePerPerson: 0,
      homeAccessMode: 'parking',
      airportParkingDays: 5,
      airportDailyParkingRate: 14,
      homeAirportRideshareRT: 95,
      destGroundMode: 'family_pickup',
      destRideshareTotal: 110,
      dailyRentalRate: 54,
      useNationalExecutive: true,
      rentalTaxesFees: 72,
      rentalFuelUsd: 28,
      destHotelDailyParking: 0,
      airportBufferHoursRT: 3.0,
      flightHoursRT: 4.4,
      connectionHoursRT: 1.4,
      groundTransferHoursRT: 1.7,
    },
    hilton: {
      brandId: 'hilton_garden_inn',
      selectedPropertyName: undefined,
      rateSource: 'manual',
      selectedTier: 'diamond',
      hasSurpassCard: true,
      payWithSurpassCard: true,
      airfarePaymentCard: 'aa_card',
      bookingMode: 'cash',
      nightlyCashRate: 175,
      taxRatePct: 11,
      includeResortFee: false,
      dailyResortFee: 0,
      pointsPerNight: 40000,
      awardIncidentalsUsd: 0,
      unusedQuarterlyCreditsCount: 1,
      fnbEnabled: true,
      isOutsideUsBreakfast: false,
      dailyFnbValuePerPerson: 10,
      amortizeAnnualFee: false,
      tripsPerYearForFee: 4,
    },
    ytd: {
      ytdSpendYear: 2026,
      ytdNights: 28,
      ytdStays: 12,
      ytdEligibleHiltonSpend: 5400,
      ytdSurpassSpend: 13800,
    },
  };
}

export const DEFAULT_OPTIMIZER_STATE: OptimizerState = createDefaultOptimizerState();
