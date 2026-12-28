export type ThemeMode = 'light' | 'dark';

export type TabId = 'setup' | 'compare' | 'hilton' | 'summary';

export type LodgingMode = 'hotel' | 'family';

export type TopLevelTravelMode = 'drive' | 'fly';

export type FlightFareTier = 'standard' | 'budget';

export type HiltonTierId =
  | 'member'
  | 'silver'
  | 'gold'
  | 'diamond'
  | 'diamond_reserve';

export type TravelModeId = 'drive' | 'fly_budget' | 'fly_standard';

export type BookingMode = 'cash' | 'points';

export type PointsValuationPresetId = 'saver' | 'balanced' | 'burn';

export type PointsVerdict = 'use_points' | 'fair_tossup' | 'pay_cash';

export interface PointsValuationPresetConfig {
  id: PointsValuationPresetId;
  label: string;
  shortLabel: string;
  pointValuationUsd: number;
  payCashBelowUsd: number;
  usePointsAtOrAboveUsd: number;
  description: string;
}

export type AirportAccessMode = 'parking' | 'dropoff' | 'rideshare';

export type DestGroundMode = 'family_pickup' | 'rideshare' | 'rental';

export type FuelGrade = 'regular' | 'midgrade' | 'premium';

export type MaxStopsOption = 0 | 1 | 2;

export type SerpApiStopsParam = 1 | 2 | 3;

export type RouteMeasureSource = 'live_route' | 'estimated' | 'manual';

export type GasPriceSource = 'eia_live' | 'regional_estimate' | 'manual';

export type FareSource = 'live_serpapi' | 'manual';

export type RateSource = 'live_serpapi' | 'brand_tier_estimate' | 'manual';

export type HiltonHotelTierId = 'essentials' | 'midscale' | 'upscale' | 'luxury';

export type NearbyHiltonSource = 'google_places' | 'overpass' | 'curated';

export interface HiltonHotelTierProfile {
  id: HiltonHotelTierId;
  label: string;
  shortLabel: string;
  midpointCashUsd: number;
  pointsMin: number;
  pointsMax: number;
  midpointPoints: number;
  pointsRangeLabel: string;
  representativeBrandId: string;
}

export type PriceInsightLevel = 'low' | 'typical' | 'high';

export type CarrierId =
  | 'allegiant'
  | 'frontier'
  | 'spirit'
  | 'breeze'
  | 'avelo'
  | 'sun_country'
  | 'american'
  | 'united'
  | 'delta'
  | 'southwest'
  | 'alaska'
  | 'jetblue';

export interface TravelerCardWallet {
  hiltonHonorsDiamond: boolean;
  amexHiltonSurpass: boolean;
  americanAirlinesCard: boolean;
  unitedAirlinesCard: boolean;
}

export interface TripBasics {
  tripName: string;
  origin: string;
  destination: string;
  roundTripMiles: number;
  nights: number;
  travelers: 1 | 2;
  startDate: string;
  endDate: string;
  quartersSpanned: 1 | 2;
  lodgingMode: LodgingMode;
  originLat?: number;
  originLng?: number;
  originState?: string;
  originAirportIata?: string;
  destLat?: number;
  destLng?: number;
  destState?: string;
  destAirportIata?: string;
  maxStops?: MaxStopsOption;
  routeMeasureSource?: RouteMeasureSource;
  oneWayDriveHours?: number;
}

export interface GlobalAssumptions {
  gasPricePerGallon: number;
  vehicleMpg: number;
  includeWearAndTear: boolean;
  perMileMaintenanceRate: number;
  useIrsStandardRate: boolean;
  irsPerMileRate: number;
  pointValuationUsd: number;
  pointsValuationPreset?: PointsValuationPresetId;
  includeTimeValue: boolean;
  valueOfTimePerHour: number;
  fuelGrade?: FuelGrade;
  gasPriceSource?: GasPriceSource;
  gasPriceProvenanceLabel?: string;
}

export interface DriveInputs {
  tollsUsd: number;
  includeEnRouteStop: boolean;
  enRouteHotelUsd: number;
  enRouteMealsUsd: number;
  dailyDestinationParkingUsd: number;
  autoCalcHoursFromSpeed: boolean;
  avgSpeedMph: number;
  manualDrivingHoursRT: number;
  autoRestStops: boolean;
  restStopMinutesPer3Hours: number;
  restStopHoursRT: number;
}

export interface FlyGroundInputs {
  homeAccessMode: AirportAccessMode;
  airportParkingDays: number;
  airportDailyParkingRate: number;
  homeAirportRideshareRT: number;
  destGroundMode: DestGroundMode;
  destRideshareTotal: number;
  dailyRentalRate: number;
  useNationalExecutive: boolean;
  rentalTaxesFees: number;
  rentalFuelUsd: number;
  destHotelDailyParking: number;
}

export interface FlyBudgetInputs {
  carrierId: CarrierId;
  carrierLabel?: string;
  flightNumbersLabel?: string;
  stopsLabel?: string;
  stopsCount?: number | null;
  oneWayDurationMinutes?: number | null;
  outboundDepartureTime?: string;
  outboundArrivalTime?: string;
  departureAirportIata?: string;
  arrivalAirportIata?: string;
  layoverAirportIds?: string[];
  departureToken?: string;
  slotNotice?: string | null;
  isOneStopFallback?: boolean;
  fareSource: FareSource;
  priceInsightLevel?: PriceInsightLevel | null;
  selectedItineraryId?: string | null;
  useCarrierDefaultBags: boolean;
  roundTripFarePerPerson: number;
  includeCarryOn: boolean;
  includeCheckedBags: boolean;
  includeSeatSelection: boolean;
  roundTripCarryOnFeePerPerson: number;
  roundTripCheckedBagFeePerPerson: number;
  roundTripSeatFeePerPerson: number;
  airportBufferHoursRT: number;
  flightHoursRT: number;
  layoverHoursRT: number;
  groundTransferHoursRT: number;
}

export interface FlyStandardInputs {
  carrierId: CarrierId;
  carrierLabel?: string;
  flightNumbersLabel?: string;
  stopsLabel?: string;
  stopsCount?: number | null;
  oneWayDurationMinutes?: number | null;
  outboundDepartureTime?: string;
  outboundArrivalTime?: string;
  departureAirportIata?: string;
  arrivalAirportIata?: string;
  layoverAirportIds?: string[];
  departureToken?: string;
  slotNotice?: string | null;
  isOneStopFallback?: boolean;
  fareSource: FareSource;
  priceInsightLevel?: PriceInsightLevel | null;
  selectedItineraryId?: string | null;
  useCarrierDefaultBags: boolean;
  roundTripFarePerPerson: number;
  includeCheckedBags: boolean;
  roundTripCheckedBagFeePerPerson: number;
  preferredSeatUpgradePerPerson: number;
  airportBufferHoursRT: number;
  flightHoursRT: number;
  connectionHoursRT: number;
  groundTransferHoursRT: number;
}

export type AirfarePaymentCard = 'aa_card' | 'surpass';

export interface HiltonStayInputs {
  brandId: string;
  selectedPropertyId?: string;
  selectedPropertyName?: string;
  selectedPropertyAddress?: string;
  selectedPropertyDistanceMiles?: number | null;
  selectedPropertyRating?: number | null;
  selectedPropertyReviewCount?: number | null;
  selectedPropertyEditorialSummary?: string | null;
  selectedPropertyWebsiteUri?: string | null;
  selectedPropertyGoogleMapsUri?: string | null;
  selectedPropertySource?: NearbyHiltonSource | 'live_serpapi' | 'tier_preset' | null;
  rateSource?: RateSource;
  selectedTier: HiltonTierId;
  hasSurpassCard: boolean;
  payWithSurpassCard: boolean;
  airfarePaymentCard?: AirfarePaymentCard;
  bookingMode: BookingMode;
  nightlyCashRate: number;
  taxRatePct: number;
  includeResortFee: boolean;
  dailyResortFee: number;
  pointsPerNight: number;
  awardIncidentalsUsd: number;
  unusedQuarterlyCreditsCount: 0 | 1 | 2;
  fnbEnabled: boolean;
  isOutsideUsBreakfast: boolean;
  dailyFnbValuePerPerson: number;
  amortizeAnnualFee: boolean;
  tripsPerYearForFee: number;
}

export interface YtdStatusInputs {
  ytdSpendYear?: number;
  ytdNights: number;
  ytdStays: number;
  ytdEligibleHiltonSpend: number;
  ytdSurpassSpend: number;
}

export interface OptimizerState {
  version: 2;
  chosenMode: TopLevelTravelMode | null;
  flightFareTier: FlightFareTier;
  wallet: TravelerCardWallet;
  trip: TripBasics;
  assumptions: GlobalAssumptions;
  drive: DriveInputs;
  flyGround: FlyGroundInputs;
  flyBudget: FlyBudgetInputs;
  flyStandard: FlyStandardInputs;
  hilton: HiltonStayInputs;
  ytd: YtdStatusInputs;
}

export interface LiveFlightItinerary {
  id: string;
  bucket: 'budget' | 'standard';
  carrierId: CarrierId;
  airlineName: string;
  flightNumbers: string[];
  departureAirportId?: string;
  arrivalAirportId?: string;
  departureAirportIata?: string;
  arrivalAirportIata?: string;
  outboundDepartureTime?: string;
  outboundArrivalTime?: string;
  layoverAirportIds?: string[];
  departureToken?: string;
  stops: number;
  stopsLabel: string;
  oneWayDurationMinutes: number;
  roundTripDurationHours: number;
  roundTripAirHours: number;
  roundTripLayoverHours: number;
  totalPartyFareUsd: number;
  farePerPersonUsd: number;
  isUlcc: boolean;
  isBasicEconomy: boolean;
  extensions: string[];
  priceLevel?: PriceInsightLevel | null;
}

export type SerpQuotaWeek = 1 | 2 | 3 | 4 | 'reserve';

export interface SerpQuotaExceededPayload {
  code: 'WEEKLY_QUOTA_REACHED';
  week: SerpQuotaWeek;
  used: number;
  weekCeiling: number;
  monthlyUsed: number;
  monthlyLimit: number;
  nextUnlockDate: string;
  message?: string;
}

export interface SerpQuotaStatusResponse {
  configured: boolean;
  status: 'ok' | 'unconfigured' | 'error';
  week: SerpQuotaWeek;
  cycleDay: number;
  used: number;
  weekCeiling: number;
  monthlyUsed: number;
  monthlyLimit: number;
  reserveBuffer: number;
  remainingThisWeek: number;
  remainingThisMonth: number;
  quotaReached: boolean;
  nextUnlockDate: string;
  cycleStartDate: string;
  cycleEndDate: string;
  fetchedAt: string;
  cached?: boolean;
  message?: string;
}

export interface FlightsApiResponse {
  configured: boolean;
  status: 'ok' | 'unconfigured' | 'error' | 'quota_reached';
  code?: 'WEEKLY_QUOTA_REACHED';
  week?: SerpQuotaWeek;
  used?: number;
  weekCeiling?: number;
  monthlyUsed?: number;
  monthlyLimit?: number;
  nextUnlockDate?: string;
  message?: string;
  cached?: boolean;
  fetchedAt: string;
  departureId: string;
  arrivalId: string;
  outboundDate: string;
  returnDate: string;
  adults: 1 | 2;
  travelClass?: number;
  stops?: SerpApiStopsParam;
  maxDurationMinutes?: number;
  budgetSlotNotice?: string | null;
  priceInsights: {
    lowestPriceTotalUsd?: number;
    priceLevel?: PriceInsightLevel | null;
    typicalPriceRangeTotalUsd?: [number, number] | null;
  } | null;
  budgetItineraries: LiveFlightItinerary[];
  standardItineraries: LiveFlightItinerary[];
  allItineraries?: LiveFlightItinerary[];
}

export type FlexibleDateWindowStatus =
  | 'ok'
  | 'empty'
  | 'error'
  | 'quota_reached'
  | 'unconfigured';

export interface FlexibleDateWindowResult {
  offsetDays: number;
  label: string;
  outboundDate: string;
  returnDate: string;
  tripLengthDays: number;
  status: FlexibleDateWindowStatus;
  source: 'live' | 'cached' | 'baseline';
  fetchedAt: string;
  bestItinerary: LiveFlightItinerary | null;
  estimatedTotalFareUsd: number | null;
  estimatedFarePerPersonUsd: number | null;
  stopsLabel: string | null;
  oneWayDurationMinutes: number | null;
  airlineName: string | null;
  priceInsights: FlightsApiResponse['priceInsights'];
  message?: string | null;
}

export interface FlexibleFlightScanResult {
  cacheKey: string;
  originIata: string;
  destIata: string;
  baseStartDate: string;
  baseEndDate: string;
  tripLengthDays: number;
  travelers: 1 | 2;
  maxStops: MaxStopsOption;
  maxDurationMinutes: number;
  checkedAt: string;
  fromCache: boolean;
  creditsUsed: number;
  windows: FlexibleDateWindowResult[];
  quotaNotice: SerpQuotaExceededPayload | null;
  statusMessage: string | null;
}

export interface LiveHotelProperty {
  id: string;
  name: string;
  brandId: string;
  brandName: string;
  basePointsPerDollar: 10 | 5 | 3;
  nightlyRateUsd: number;
  totalStayUsd?: number | null;
  overallRating?: number | null;
  reviews?: number | null;
  link?: string;
}

export interface NearbyHiltonProperty {
  id: string;
  name: string;
  brandId: string;
  brandName: string;
  basePointsPerDollar: 10 | 5 | 3;
  hotelTierId: HiltonHotelTierId;
  hotelTierLabel: string;
  estimatedCashUsd: number;
  estimatedPointsPerNight: number;
  pointsRangeLabel: string;
  shortAddress?: string | null;
  formattedAddress?: string | null;
  lat: number;
  lng: number;
  distanceMiles: number;
  rating?: number | null;
  userRatingCount?: number | null;
  editorialSummary?: string | null;
  primaryTypeDisplayName?: string | null;
  googleMapsUri?: string | null;
  websiteUri?: string | null;
  source: NearbyHiltonSource;
}

export interface NearbyHiltonsApiResponse {
  status: 'ok' | 'error';
  source: NearbyHiltonSource;
  configured: boolean;
  cached?: boolean;
  fetchedAt: string;
  city: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  message?: string;
  properties: NearbyHiltonProperty[];
}

export interface HotelsApiResponse {
  configured: boolean;
  status: 'ok' | 'unconfigured' | 'error' | 'quota_reached';
  code?: 'WEEKLY_QUOTA_REACHED';
  week?: SerpQuotaWeek;
  used?: number;
  weekCeiling?: number;
  monthlyUsed?: number;
  monthlyLimit?: number;
  nextUnlockDate?: string;
  message?: string;
  cached?: boolean;
  fetchedAt: string;
  destination: string;
  checkInDate: string;
  checkOutDate: string;
  adults: 1 | 2;
  properties: LiveHotelProperty[];
}

export interface GasApiResponse {
  configured: boolean;
  source: 'eia_live' | 'regional_estimate';
  cached?: boolean;
  fetchedAt: string;
  pricePerGallon: number;
  regularPricePerGallon: number;
  fuelGrade: FuelGrade;
  originState: string | null;
  destState: string | null;
  period?: string;
  periodLabel?: string;
  provenanceLabel: string;
}

export interface RouteApiResponse {
  source: 'live_route' | 'estimated';
  cached?: boolean;
  fetchedAt: string;
  origin: {
    query: string;
    formattedName: string;
    city: string;
    stateCode: string | null;
    lat: number;
    lng: number;
  };
  destination: {
    query: string;
    formattedName: string;
    city: string;
    stateCode: string | null;
    lat: number;
    lng: number;
  };
  oneWayMiles: number;
  roundTripMiles: number;
  oneWayDriveHours: number;
  roundTripDriveHours: number;
  originAirportIata?: string;
  destAirportIata?: string;
}

export interface HiltonBrandRule {
  id: string;
  name: string;
  basePointsPerDollar: 10 | 5 | 3;
  defaultUsFnbCreditPerPerson: number;
  complimentaryBreakfastAllGuests: boolean;
  categoryLabel: string;
  ruleNote: string;
  consecutiveNightBonus?: {
    everyNights: number;
    bonusPoints: number;
  };
  excludesAwardFolioEarn?: boolean;
}

export interface HiltonTierRule {
  id: HiltonTierId;
  name: string;
  shortName: string;
  nightsRequired: number;
  staysRequired: number;
  eligibleSpendRequired: number;
  requiresBothActivityAndSpend: boolean;
  noCreditCardShortcut: boolean;
  eliteBonusRate: number;
  highlights: string[];
}

export interface MultiplierBreakdown {
  basePerDollar: number;
  eliteBonusPerDollar: number;
  surpassPerDollar: number;
  totalPerDollar: number;
}

export interface HotelStayValuation {
  mode: BookingMode;
  nights: number;
  roomSubtotalUsd: number;
  taxesUsd: number;
  resortFeesUsd: number;
  grossHotelCashUsd: number;
  availableSurpassCreditUsd: number;
  surpassCreditAppliedUsd: number;
  hotelCashAfterCreditUsd: number;
  amortizedCardFeeUsd: number;
  eligibleBaseSpendUsd: number;
  basePointsEarned: number;
  eliteBonusPointsEarned: number;
  brandBonusPointsEarned: number;
  surpassCardPointsEarned: number;
  totalHotelPointsEarned: number;
  hotelPointsEarnedValueUsd: number;
  freeNightsApplied: number;
  paidPointNights: number;
  totalPointsRedeemed: number;
  pointsRedeemedValueUsd: number;
  fnbEligibleGuests: number;
  fnbCreditValueUsd: number;
  netEffectiveHotelCostUsd: number;
}

export interface HotelEvaluationSummary {
  brand: HiltonBrandRule;
  selectedTier: HiltonTierRule;
  effectiveTier: HiltonTierRule;
  tierUpgradedReason: string | null;
  multipliers: MultiplierBreakdown;
  cashStay: HotelStayValuation;
  pointsStay: HotelStayValuation;
  activeStay: HotelStayValuation;
  headlineCppUsd: number;
  trueNetCppUsd: number;
  pointsVerdict: PointsVerdict;
  pointsVerdictLabel: string;
  pointsVerdictReason: string;
  pointsVerdictThresholds: {
    payCashBelowUsd: number;
    usePointsAtOrAboveUsd: number;
  };
  breakEvenPointsTotal: number;
  breakEvenPointsPerNight: number;
  resortFeeWaiverSavingsUsd: number;
  showFifthNightNudge: boolean;
  recommendedBookingMode: BookingMode;
  cashVsPointsNetDeltaUsd: number;
  resortFeeSavingsOnPointsUsd: number;
  fifthNightFreePointSavings: number;
}

export interface ColumnBreakdownLine {
  key: string;
  label: string;
  amountUsd: number;
  pointsEarned: number;
  surpassMultiplierLabel?: string;
  note?: string;
}

export interface TravelModeResult {
  mode: TravelModeId;
  label: string;
  subtitle: string;
  carrierSummaryLabel: string;
  fareProvenanceLabel: string;
  isUnpricedFlight?: boolean;
  itineraryScheduleLine?: string | null;
  noMatchingFlightsLabel?: string | null;
  budgetSlotNotice?: string | null;
  checkedBagWaiverLabel: string | null;
  carryOnWaiverLabel: string | null;
  lines: ColumnBreakdownLine[];
  baseTransportUsd: number;
  ancillaryFeesUsd: number;
  groundAndParkingUsd: number;
  transportSubtotalUsd: number;
  transportPointsEarned: number;
  transportPointsValueUsd: number;
  hotelGrossCashUsd: number;
  hotelCashAfterCreditUsd: number;
  surpassCreditAppliedUsd: number;
  fnbCashOffsetAppliedUsd: number;
  amortizedCardFeeUsd: number;
  fnbCreditValueUsd: number;
  grossCashOutOfPocketUsd: number;
  postCreditCashOutOfPocketUsd: number;
  totalPointsEarned: number;
  totalPointsEarnedValueUsd: number;
  pointsRedeemedValueUsd: number;
  netEffectiveCostUsd: number;
  totalTravelHours: number;
  driveHighwayMinutes?: number;
  driveBufferMinutes?: number;
  driveHighwayMinutesPerWay?: number;
  driveBufferMinutesPerWay?: number;
  hoursSavedVsDrive: number;
  costPerHourSavedVsDrive: number | null;
  totalCardSpendUsd: number;
  nationalExecutiveSavingsUsd: number;
}

export interface TierStatusCheck {
  tier: HiltonTierRule;
  qualifiedBeforeTrip: boolean;
  qualifiedAfterTrip: boolean;
  nightsProgressPct: number;
  staysProgressPct: number;
  spendProgressPct: number;
  overallProgressPct: number;
  surpassBadge: string | null;
  remainingText: string;
}

export interface TierAndMilestoneSummary {
  beforeNights: number;
  afterNights: number;
  beforeStays: number;
  afterStays: number;
  beforeEligibleSpend: number;
  afterEligibleSpend: number;
  recordedYtdNights: number;
  recordedYtdStays: number;
  recordedYtdEligibleSpend: number;
  tripCheckoutYear: number;
  hiltonCalendarYearReset: boolean;
  hiltonResetLabel: string | null;
  beforeSurpassSpend: number;
  afterSurpassSpend: number;
  tripSurpassSpendUsd: number;
  recordedYtdSurpassSpendUsd: number;
  tripDepartureYear: number;
  ytdSpendYear: number;
  surpassCalendarYearReset: boolean;
  surpassResetLabel: string | null;
  rolloverNightsTo2027: 0;
  highestEarnedTierBefore: HiltonTierRule;
  highestEarnedTierAfter: HiltonTierRule;
  tierChecks: TierStatusCheck[];
  fnrMilestone: {
    targetUsd: number;
    beforePct: number;
    afterPct: number;
    unlockedBefore: boolean;
    unlockedAfter: boolean;
    remainingAfterUsd: number;
  };
  diamondSpendMilestone: {
    targetUsd: number;
    beforePct: number;
    afterPct: number;
    unlockedBefore: boolean;
    unlockedAfter: boolean;
    remainingAfterUsd: number;
  };
}

export interface BreakEvenAnalysis {
  flyBudgetMaxRoundTripFarePerPerson: number | null;
  flyStandardMaxRoundTripFarePerPerson: number | null;
  pointsBreakEvenCppUsd: number | null;
}

export interface OptimizerResults {
  hotel: HotelEvaluationSummary;
  columns: Record<TravelModeId, TravelModeResult>;
  columnOrder: TravelModeResult[];
  tiersAndMilestones: TierAndMilestoneSummary;
  breakEven: BreakEvenAnalysis;
}
