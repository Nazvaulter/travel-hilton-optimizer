import type { CarrierId, TravelerCardWallet } from '../types/optimizer';

export interface AirlineFeeProfile {
  id: CarrierId;
  name: string;
  iataCode: string;
  classification: 'ulcc' | 'legacy';
  carryOnIncludedMain: boolean;
  carryOnIncludedBasic: boolean;
  carryOnFeeRoundTripUsd: number;
  firstCheckedBagFeeRoundTripUsd: number;
  seatSelectionFeeRoundTripUsd: number;
  basicSeatSelectionFeeRoundTripUsd: number;
  sourceNote: string;
}

export const AIRLINE_FEE_PROFILES: Record<CarrierId, AirlineFeeProfile> = {
  // Ultra-Low-Cost Carriers (ULCC)
  allegiant: {
    id: 'allegiant',
    name: 'Allegiant Air',
    iataCode: 'G4',
    classification: 'ulcc',
    carryOnIncludedMain: false,
    carryOnIncludedBasic: false,
    carryOnFeeRoundTripUsd: 90,
    firstCheckedBagFeeRoundTripUsd: 100,
    seatSelectionFeeRoundTripUsd: 44,
    basicSeatSelectionFeeRoundTripUsd: 44,
    sourceNote: 'Allegiant published ancillary range ($40–$50/seg carry-on, $50/seg 1st checked)',
  },
  frontier: {
    id: 'frontier',
    name: 'Frontier Airlines',
    iataCode: 'F9',
    classification: 'ulcc',
    carryOnIncludedMain: false,
    carryOnIncludedBasic: false,
    carryOnFeeRoundTripUsd: 118,
    firstCheckedBagFeeRoundTripUsd: 120,
    seatSelectionFeeRoundTripUsd: 46,
    basicSeatSelectionFeeRoundTripUsd: 46,
    sourceNote: 'Frontier standard bundle-less online bag & seat tariff (RT estimate)',
  },
  spirit: {
    id: 'spirit',
    name: 'Spirit Airlines',
    iataCode: 'NK',
    classification: 'ulcc',
    carryOnIncludedMain: false,
    carryOnIncludedBasic: false,
    carryOnFeeRoundTripUsd: 110,
    firstCheckedBagFeeRoundTripUsd: 112,
    seatSelectionFeeRoundTripUsd: 40,
    basicSeatSelectionFeeRoundTripUsd: 40,
    sourceNote: 'Spirit Go fare unbundled bag & standard seat tariff (RT estimate)',
  },
  breeze: {
    id: 'breeze',
    name: 'Breeze Airways',
    iataCode: 'MX',
    classification: 'ulcc',
    carryOnIncludedMain: false,
    carryOnIncludedBasic: false,
    carryOnFeeRoundTripUsd: 70,
    firstCheckedBagFeeRoundTripUsd: 70,
    seatSelectionFeeRoundTripUsd: 34,
    basicSeatSelectionFeeRoundTripUsd: 34,
    sourceNote: 'Breeze No Flex Fare ancillary tariff ($35/seg bag, $17/seg seat)',
  },
  avelo: {
    id: 'avelo',
    name: 'Avelo Airlines',
    iataCode: 'XP',
    classification: 'ulcc',
    carryOnIncludedMain: false,
    carryOnIncludedBasic: false,
    carryOnFeeRoundTripUsd: 90,
    firstCheckedBagFeeRoundTripUsd: 90,
    seatSelectionFeeRoundTripUsd: 32,
    basicSeatSelectionFeeRoundTripUsd: 32,
    sourceNote: 'Avelo standard online carry-on/checked & seat fees (RT estimate)',
  },
  sun_country: {
    id: 'sun_country',
    name: 'Sun Country Airlines',
    iataCode: 'SY',
    classification: 'ulcc',
    carryOnIncludedMain: false,
    carryOnIncludedBasic: false,
    carryOnFeeRoundTripUsd: 80,
    firstCheckedBagFeeRoundTripUsd: 80,
    seatSelectionFeeRoundTripUsd: 34,
    basicSeatSelectionFeeRoundTripUsd: 34,
    sourceNote: 'Sun Country advance online bag & seat fees (RT estimate)',
  },

  // Legacy & Full-Service / Main Cabin Carriers
  american: {
    id: 'american',
    name: 'American Airlines',
    iataCode: 'AA',
    classification: 'legacy',
    carryOnIncludedMain: true,
    carryOnIncludedBasic: true,
    carryOnFeeRoundTripUsd: 0,
    firstCheckedBagFeeRoundTripUsd: 70,
    seatSelectionFeeRoundTripUsd: 0,
    basicSeatSelectionFeeRoundTripUsd: 26,
    sourceNote: 'AA domestic Main Cabin ($35/seg online 1st checked bag; waived via AA card)',
  },
  united: {
    id: 'united',
    name: 'United Airlines',
    iataCode: 'UA',
    classification: 'legacy',
    carryOnIncludedMain: true,
    carryOnIncludedBasic: false,
    carryOnFeeRoundTripUsd: 70,
    firstCheckedBagFeeRoundTripUsd: 70,
    seatSelectionFeeRoundTripUsd: 0,
    basicSeatSelectionFeeRoundTripUsd: 28,
    sourceNote: 'United domestic ($35/seg 1st checked bag prepaid; Basic Economy restricts carry-on unless United card)',
  },
  delta: {
    id: 'delta',
    name: 'Delta Air Lines',
    iataCode: 'DL',
    classification: 'legacy',
    carryOnIncludedMain: true,
    carryOnIncludedBasic: true,
    carryOnFeeRoundTripUsd: 0,
    firstCheckedBagFeeRoundTripUsd: 70,
    seatSelectionFeeRoundTripUsd: 0,
    basicSeatSelectionFeeRoundTripUsd: 28,
    sourceNote: 'Delta Main Cabin ($35/seg 1st checked bag; free carry-on)',
  },
  southwest: {
    id: 'southwest',
    name: 'Southwest Airlines',
    iataCode: 'WN',
    classification: 'legacy',
    carryOnIncludedMain: true,
    carryOnIncludedBasic: true,
    carryOnFeeRoundTripUsd: 0,
    firstCheckedBagFeeRoundTripUsd: 70,
    seatSelectionFeeRoundTripUsd: 0,
    basicSeatSelectionFeeRoundTripUsd: 20,
    sourceNote: 'Southwest 2025/2026 standard Basic/Wanna Get Away ($35/seg 1st checked bag; free carry-on)',
  },
  alaska: {
    id: 'alaska',
    name: 'Alaska Airlines',
    iataCode: 'AS',
    classification: 'legacy',
    carryOnIncludedMain: true,
    carryOnIncludedBasic: true,
    carryOnFeeRoundTripUsd: 0,
    firstCheckedBagFeeRoundTripUsd: 70,
    seatSelectionFeeRoundTripUsd: 0,
    basicSeatSelectionFeeRoundTripUsd: 24,
    sourceNote: 'Alaska domestic Main Cabin ($35/seg 1st checked bag; free carry-on)',
  },
  jetblue: {
    id: 'jetblue',
    name: 'JetBlue',
    iataCode: 'B6',
    classification: 'legacy',
    carryOnIncludedMain: true,
    carryOnIncludedBasic: true,
    carryOnFeeRoundTripUsd: 0,
    firstCheckedBagFeeRoundTripUsd: 70,
    seatSelectionFeeRoundTripUsd: 0,
    basicSeatSelectionFeeRoundTripUsd: 26,
    sourceNote: 'JetBlue Blue fare ($35/seg 1st checked bag prepaid; free carry-on)',
  },
};

export const BUDGET_CARRIER_ORDER: CarrierId[] = [
  'allegiant',
  'frontier',
  'spirit',
  'breeze',
  'avelo',
  'sun_country',
  'american',
  'united',
  'delta',
];

export const STANDARD_CARRIER_ORDER: CarrierId[] = [
  'american',
  'united',
  'delta',
  'southwest',
  'jetblue',
  'alaska',
];

export const ULCC_CARRIER_IDS = new Set<CarrierId>([
  'allegiant',
  'frontier',
  'spirit',
  'breeze',
  'avelo',
  'sun_country',
]);

export function matchCarrierIdFromName(airlineName: string): CarrierId {
  const normalized = airlineName.trim().toLowerCase();
  if (normalized.includes('allegiant')) return 'allegiant';
  if (normalized.includes('frontier')) return 'frontier';
  if (normalized.includes('spirit')) return 'spirit';
  if (normalized.includes('breeze')) return 'breeze';
  if (normalized.includes('avelo')) return 'avelo';
  if (normalized.includes('sun country')) return 'sun_country';
  if (normalized.includes('american') || /\baa\b/.test(normalized)) return 'american';
  if (normalized.includes('united') || /\bua\b/.test(normalized)) return 'united';
  if (normalized.includes('delta') || /\bdl\b/.test(normalized)) return 'delta';
  if (normalized.includes('southwest') || /\bwn\b/.test(normalized)) return 'southwest';
  if (normalized.includes('alaska')) return 'alaska';
  if (normalized.includes('jetblue')) return 'jetblue';
  return 'american';
}

export function getAirlineFeeProfile(carrierId: CarrierId): AirlineFeeProfile {
  return AIRLINE_FEE_PROFILES[carrierId] ?? AIRLINE_FEE_PROFILES.american;
}

export interface ResolvedCarrierFees {
  profile: AirlineFeeProfile;
  carryOnPerPersonUsd: number;
  checkedBagPerPersonUsd: number;
  seatFeePerPersonUsd: number;
  checkedBagWaiverLabel: string | null;
  carryOnWaiverLabel: string | null;
}

export function resolveCarrierBagAndSeatFees(params: {
  carrierId: CarrierId;
  bucket: 'budget' | 'standard';
  includeCarryOn: boolean;
  includeCheckedBags: boolean;
  includeSeatSelection: boolean;
  wallet: TravelerCardWallet;
  useCarrierDefaultBags: boolean;
  manualCarryOnPerPersonUsd?: number;
  manualCheckedBagPerPersonUsd?: number;
  manualSeatFeePerPersonUsd?: number;
}): ResolvedCarrierFees {
  const profile = getAirlineFeeProfile(params.carrierId);
  const isBudgetBucket = params.bucket === 'budget';

  // Carry-on resolution
  let carryOnPerPersonUsd = 0;
  let carryOnWaiverLabel: string | null = null;
  if (params.includeCarryOn) {
    if (profile.id === 'united' && isBudgetBucket && params.wallet.unitedAirlinesCard) {
      carryOnPerPersonUsd = 0;
      carryOnWaiverLabel = '$0 · United Card Perk';
    } else if (params.useCarrierDefaultBags) {
      const included = isBudgetBucket
        ? profile.carryOnIncludedBasic
        : profile.carryOnIncludedMain;
      carryOnPerPersonUsd = included ? 0 : profile.carryOnFeeRoundTripUsd;
    } else {
      carryOnPerPersonUsd = Math.max(0, params.manualCarryOnPerPersonUsd ?? 0);
    }
  }

  // First checked bag resolution (AA or United card waives 1st checked bag for cardholder + 1 companion)
  let checkedBagPerPersonUsd = 0;
  let checkedBagWaiverLabel: string | null = null;
  if (params.includeCheckedBags) {
    if (profile.id === 'american' && params.wallet.americanAirlinesCard) {
      checkedBagPerPersonUsd = 0;
      checkedBagWaiverLabel = '$0 · AA Card Perk';
    } else if (profile.id === 'united' && params.wallet.unitedAirlinesCard) {
      checkedBagPerPersonUsd = 0;
      checkedBagWaiverLabel = '$0 · United Card Perk';
    } else if (params.useCarrierDefaultBags) {
      checkedBagPerPersonUsd = profile.firstCheckedBagFeeRoundTripUsd;
    } else {
      checkedBagPerPersonUsd = Math.max(0, params.manualCheckedBagPerPersonUsd ?? 0);
    }
  }

  // Seat fee resolution
  let seatFeePerPersonUsd = 0;
  if (params.includeSeatSelection) {
    if (params.useCarrierDefaultBags) {
      seatFeePerPersonUsd = isBudgetBucket
        ? profile.basicSeatSelectionFeeRoundTripUsd
        : profile.seatSelectionFeeRoundTripUsd;
    } else {
      seatFeePerPersonUsd = Math.max(0, params.manualSeatFeePerPersonUsd ?? 0);
    }
  }

  return {
    profile,
    carryOnPerPersonUsd,
    checkedBagPerPersonUsd,
    seatFeePerPersonUsd,
    checkedBagWaiverLabel,
    carryOnWaiverLabel,
  };
}
