import type {
  HiltonBrandRule,
  HiltonHotelTierId,
  HiltonHotelTierProfile,
  HiltonTierId,
  HiltonTierRule,
  PointsValuationPresetConfig,
  PointsValuationPresetId,
} from '../types/optimizer';

export const HILTON_POINT_VALUATION_PRESET_ORDER: PointsValuationPresetId[] = [
  'saver',
  'balanced',
  'burn',
];

export const HILTON_POINT_VALUATION_PRESETS: Record<
  PointsValuationPresetId,
  PointsValuationPresetConfig
> = {
  saver: {
    id: 'saver',
    label: 'Saver (0.50¢)',
    shortLabel: 'Saver',
    pointValuationUsd: 0.005,
    payCashBelowUsd: 0.0045,
    usePointsAtOrAboveUsd: 0.006,
    description: 'Hold points for stronger redemptions (0.60¢+ Use Points)',
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced (0.40¢)',
    shortLabel: 'Balanced',
    pointValuationUsd: 0.004,
    payCashBelowUsd: 0.0035,
    usePointsAtOrAboveUsd: 0.005,
    description: 'Default everyday benchmark for large point balances (0.50¢+ Use Points)',
  },
  burn: {
    id: 'burn',
    label: 'Burn (0.35¢)',
    shortLabel: 'Burn',
    pointValuationUsd: 0.0035,
    payCashBelowUsd: 0.003,
    usePointsAtOrAboveUsd: 0.0045,
    description: 'Spend down a large balance more freely (0.45¢+ Use Points)',
  },
};

export function normalizePointsValuationPreset(
  val: unknown,
): PointsValuationPresetId {
  if (val === 'saver' || val === 'balanced' || val === 'burn') {
    return val;
  }
  return 'balanced';
}

export function matchPointsValuationPresetByUsd(
  pointValuationUsd: number,
): PointsValuationPresetId | null {
  for (const id of HILTON_POINT_VALUATION_PRESET_ORDER) {
    if (Math.abs(pointValuationUsd - HILTON_POINT_VALUATION_PRESETS[id].pointValuationUsd) < 1e-6) {
      return id;
    }
  }
  return null;
}

export function resolvePointsValuationLabel(
  pointValuationUsd: number,
): 'Saver' | 'Balanced' | 'Burn' | 'Custom' {
  const matched = matchPointsValuationPresetByUsd(pointValuationUsd);
  if (!matched) return 'Custom';
  return HILTON_POINT_VALUATION_PRESETS[matched].shortLabel as 'Saver' | 'Balanced' | 'Burn';
}

export const HILTON_POINTS_PERK_COPY = {
  fifthNightActiveHeading: 'Silver+ 5th Night Free active:',
  fifthNightFourNightTip:
    'On a 5th consecutive night booked 100% with points, your lowest-point night is free with Silver+ 5th Night Free.',
  summaryFourNightTip:
    '4-night tip: with Silver+ 5th Night Free on a 5-night 100% points Standard Room stay, your lowest-point night is free.',
  standardRoomAndResortFeeRule:
    '5th Night Free applies to Standard Room Rewards booked 100% with points; $0 resort fees apply to stays booked entirely with points or Free Night Rewards (not Points & Money).',
} as const;

export const HILTON_2026_POLICY_FLAGS = {
  effectiveDateLabel: 'January 1, 2026',
  reducedBrandEffectiveDateLabel: 'January 8, 2026',
  basePointsQualifyForStatus: false,
  rolloverNights2026To2027: 0 as const,
  fifthNightFreeMinTier: 'silver' as HiltonTierId,
  fifthNightFreeBlockSize: 5,
  awardStayResortFeeUsd: 0,
  myWayMaxGuestsPerRoom: 2,
  defaultPointValuationUsd: 0.004,
  defaultPointValuationPreset: 'balanced' as PointsValuationPresetId,
  defaultWearAndTearPerMileUsd: 0.2,
  defaultIrsMileageRate2026Usd: 0.76,
  irsMileageCitation: 'IRS IR-2026-29 ($0.76/mi, eff. Jul 1 – Dec 31, 2026)',
} as const;

export const HILTON_2026_TIERS: Record<HiltonTierId, HiltonTierRule> = {
  member: {
    id: 'member',
    name: 'Hilton Honors Member',
    shortName: 'Member',
    nightsRequired: 0,
    staysRequired: 0,
    eligibleSpendRequired: 0,
    requiresBothActivityAndSpend: false,
    noCreditCardShortcut: false,
    eliteBonusRate: 0,
    highlights: ['Base points earn only', 'No 5th Night Free on award stays'],
  },
  silver: {
    id: 'silver',
    name: 'Silver',
    shortName: 'Silver',
    nightsRequired: 10,
    staysRequired: 4,
    eligibleSpendRequired: 2500,
    requiresBothActivityAndSpend: false,
    noCreditCardShortcut: false,
    eliteBonusRate: 0.2,
    highlights: ['+20% Elite Bonus Points', '5th Night Free on all-points stays'],
  },
  gold: {
    id: 'gold',
    name: 'Gold',
    shortName: 'Gold',
    nightsRequired: 25,
    staysRequired: 15,
    eligibleSpendRequired: 6000,
    requiresBothActivityAndSpend: false,
    noCreditCardShortcut: false,
    eliteBonusRate: 0.8,
    highlights: [
      '+80% Elite Bonus Points',
      'Complimentary via Amex Surpass',
      'MyWay Daily F&B Credit / Intl Breakfast',
      '5th Night Free on all-points stays',
    ],
  },
  diamond: {
    id: 'diamond',
    name: 'Diamond',
    shortName: 'Diamond',
    nightsRequired: 50,
    staysRequired: 25,
    eligibleSpendRequired: 11500,
    requiresBothActivityAndSpend: false,
    noCreditCardShortcut: false,
    eliteBonusRate: 1.0,
    highlights: [
      '+100% Elite Bonus Points',
      'Surpass $40K Spend Shortcut',
      'Executive Lounge Access & Room Upgrades',
      'MyWay Daily F&B Credit / Intl Breakfast',
    ],
  },
  diamond_reserve: {
    id: 'diamond_reserve',
    name: 'Diamond Reserve',
    shortName: 'Diamond Reserve',
    nightsRequired: 80,
    staysRequired: 40,
    eligibleSpendRequired: 18000,
    requiresBothActivityAndSpend: true,
    noCreditCardShortcut: true,
    eliteBonusRate: 1.2,
    highlights: [
      '+120% Elite Bonus Points',
      'Guaranteed 4 PM Late Checkout',
      'Confirmable Upgrade Reward',
      'Premium Club Access (No credit card shortcut)',
    ],
  },
};

export const HILTON_2026_TIER_ORDER: HiltonTierId[] = [
  'member',
  'silver',
  'gold',
  'diamond',
  'diamond_reserve',
];

export const HILTON_2026_BRANDS: HiltonBrandRule[] = [
  // 10 Base Points / $1 Standard Brands
  {
    id: 'waldorf_astoria',
    name: 'Waldorf Astoria Hotels & Resorts',
    basePointsPerDollar: 10,
    defaultUsFnbCreditPerPerson: 25,
    complimentaryBreakfastAllGuests: false,
    categoryLabel: '10x Luxury',
    ruleNote: '10 Base Pts/$1 · $25/guest U.S. MyWay F&B credit (up to 2 guests)',
  },
  {
    id: 'lxr',
    name: 'LXR Hotels & Resorts',
    basePointsPerDollar: 10,
    defaultUsFnbCreditPerPerson: 25,
    complimentaryBreakfastAllGuests: false,
    categoryLabel: '10x Luxury',
    ruleNote: '10 Base Pts/$1 · $25/guest U.S. MyWay F&B credit (up to 2 guests)',
  },
  {
    id: 'conrad',
    name: 'Conrad Hotels & Resorts',
    basePointsPerDollar: 10,
    defaultUsFnbCreditPerPerson: 25,
    complimentaryBreakfastAllGuests: false,
    categoryLabel: '10x Luxury',
    ruleNote: '10 Base Pts/$1 · $25/guest U.S. MyWay F&B credit (up to 2 guests)',
  },
  {
    id: 'slh',
    name: 'Small Luxury Hotels of the World (SLH)',
    basePointsPerDollar: 10,
    defaultUsFnbCreditPerPerson: 0,
    complimentaryBreakfastAllGuests: true,
    categoryLabel: '10x Luxury Partner',
    ruleNote:
      '10 Base Pts/$1 · Complimentary continental breakfast for Gold/Diamond; award folio incidentals do not earn base points',
    excludesAwardFolioEarn: true,
  },
  {
    id: 'canopy',
    name: 'Canopy by Hilton',
    basePointsPerDollar: 10,
    defaultUsFnbCreditPerPerson: 15,
    complimentaryBreakfastAllGuests: false,
    categoryLabel: '10x Lifestyle',
    ruleNote: '10 Base Pts/$1 · $15/guest U.S. MyWay F&B credit (up to 2 guests)',
  },
  {
    id: 'signia',
    name: 'Signia by Hilton',
    basePointsPerDollar: 10,
    defaultUsFnbCreditPerPerson: 15,
    complimentaryBreakfastAllGuests: false,
    categoryLabel: '10x Full-Service',
    ruleNote: '10 Base Pts/$1 · $15/guest U.S. MyWay F&B credit (up to 2 guests)',
  },
  {
    id: 'hilton',
    name: 'Hilton Hotels & Resorts',
    basePointsPerDollar: 10,
    defaultUsFnbCreditPerPerson: 15,
    complimentaryBreakfastAllGuests: false,
    categoryLabel: '10x Full-Service',
    ruleNote: '10 Base Pts/$1 · $15/guest U.S. MyWay F&B credit (up to 2 guests)',
  },
  {
    id: 'curio',
    name: 'Curio Collection by Hilton',
    basePointsPerDollar: 10,
    defaultUsFnbCreditPerPerson: 15,
    complimentaryBreakfastAllGuests: false,
    categoryLabel: '10x Lifestyle',
    ruleNote: '10 Base Pts/$1 · $15/guest U.S. MyWay F&B credit (up to 2 guests)',
  },
  {
    id: 'doubletree',
    name: 'DoubleTree by Hilton',
    basePointsPerDollar: 10,
    defaultUsFnbCreditPerPerson: 15,
    complimentaryBreakfastAllGuests: false,
    categoryLabel: '10x Full-Service',
    ruleNote: '10 Base Pts/$1 · $15/guest U.S. MyWay F&B credit (up to 2 guests)',
  },
  {
    id: 'tapestry',
    name: 'Tapestry Collection by Hilton',
    basePointsPerDollar: 10,
    defaultUsFnbCreditPerPerson: 15,
    complimentaryBreakfastAllGuests: false,
    categoryLabel: '10x Lifestyle',
    ruleNote: '10 Base Pts/$1 · $15/guest U.S. MyWay F&B credit (up to 2 guests)',
  },
  {
    id: 'embassy_suites',
    name: 'Embassy Suites by Hilton',
    basePointsPerDollar: 10,
    defaultUsFnbCreditPerPerson: 0,
    complimentaryBreakfastAllGuests: true,
    categoryLabel: '10x All-Suites',
    ruleNote: '10 Base Pts/$1 · Complimentary cooked-to-order breakfast included',
  },
  {
    id: 'tempo',
    name: 'Tempo by Hilton',
    basePointsPerDollar: 10,
    defaultUsFnbCreditPerPerson: 15,
    complimentaryBreakfastAllGuests: false,
    categoryLabel: '10x Lifestyle',
    ruleNote: '10 Base Pts/$1 · $15/guest U.S. MyWay F&B credit (up to 2 guests)',
  },
  {
    id: 'motto',
    name: 'Motto by Hilton',
    basePointsPerDollar: 10,
    defaultUsFnbCreditPerPerson: 10,
    complimentaryBreakfastAllGuests: false,
    categoryLabel: '10x Urban Micro',
    ruleNote: '10 Base Pts/$1 · $10/guest U.S. MyWay F&B credit (up to 2 guests)',
  },
  {
    id: 'hilton_garden_inn',
    name: 'Hilton Garden Inn',
    basePointsPerDollar: 10,
    defaultUsFnbCreditPerPerson: 10,
    complimentaryBreakfastAllGuests: false,
    categoryLabel: '10x Focused Service',
    ruleNote: '10 Base Pts/$1 · $10/guest U.S. MyWay F&B credit (up to 2 guests)',
  },
  {
    id: 'hampton',
    name: 'Hampton by Hilton',
    basePointsPerDollar: 10,
    defaultUsFnbCreditPerPerson: 0,
    complimentaryBreakfastAllGuests: true,
    categoryLabel: '10x Focused Service',
    ruleNote: '10 Base Pts/$1 · Complimentary breakfast included for all guests',
  },
  {
    id: 'hilton_grand_vacations',
    name: 'Hilton Grand Vacations',
    basePointsPerDollar: 10,
    defaultUsFnbCreditPerPerson: 0,
    complimentaryBreakfastAllGuests: false,
    categoryLabel: '10x Vacation Ownership',
    ruleNote: '10 Base Pts/$1 · No MyWay F&B credit',
  },

  // 5 Base Points / $1 Reduced-Earn Brands (2026)
  {
    id: 'tru',
    name: 'Tru by Hilton',
    basePointsPerDollar: 5,
    defaultUsFnbCreditPerPerson: 0,
    complimentaryBreakfastAllGuests: true,
    categoryLabel: '5x Reduced-Earn',
    ruleNote: '5 Base Pts/$1 · Complimentary breakfast included',
  },
  {
    id: 'home2_suites',
    name: 'Home2 Suites by Hilton',
    basePointsPerDollar: 5,
    defaultUsFnbCreditPerPerson: 0,
    complimentaryBreakfastAllGuests: true,
    categoryLabel: '5x Reduced-Earn',
    ruleNote: '5 Base Pts/$1 · Complimentary breakfast included',
  },
  {
    id: 'homewood_suites',
    name: 'Homewood Suites by Hilton',
    basePointsPerDollar: 5,
    defaultUsFnbCreditPerPerson: 0,
    complimentaryBreakfastAllGuests: true,
    categoryLabel: '5x Reduced-Earn (Jan 8, 2026)',
    ruleNote: 'Reduced from 10x to 5 Base Pts/$1 for bookings after Jan 8, 2026',
  },
  {
    id: 'spark',
    name: 'Spark by Hilton',
    basePointsPerDollar: 5,
    defaultUsFnbCreditPerPerson: 0,
    complimentaryBreakfastAllGuests: true,
    categoryLabel: '5x Reduced-Earn',
    ruleNote: '5 Base Pts/$1 · Complimentary bagel/coffee bar included',
  },

  // 3 Base Points / $1 Extended-Stay Brands (2026)
  {
    id: 'livsmart_studios',
    name: 'LivSmart Studios by Hilton',
    basePointsPerDollar: 3,
    defaultUsFnbCreditPerPerson: 0,
    complimentaryBreakfastAllGuests: false,
    categoryLabel: '3x Extended-Stay',
    ruleNote: '3 Base Pts/$1 · +3,000 Bonus Points per 10 consecutive nights',
    consecutiveNightBonus: {
      everyNights: 10,
      bonusPoints: 3000,
    },
  },
];

export const AMEX_SURPASS_2026 = {
  cardName: 'American Express Hilton Honors Surpass',
  annualFeeUsd: 150,
  quarterlyHiltonCreditUsd: 50,
  maxAnnualHiltonCreditUsd: 200,
  spendMilestones: {
    freeNightRewardSpendUsd: 15000,
    diamondUpgradeSpendUsd: 40000,
  },
  multipliers: {
    hiltonDirect: 12,
    usRestaurants: 6,
    usSupermarkets: 6,
    usGas: 6,
    usOnlineRetail: 4,
    otherEligible: 3,
  },
  nationalExecutiveDefaultDiscountRate: 0.12,
  includedPerks: [
    'Complimentary Hilton Honors Gold Status',
    'Complimentary National Car Rental Emerald Club Executive Status (enrollment required)',
    'Up to $50/quarter ($200/yr) Hilton statement credits on direct charges',
    'No Foreign Transaction Fees',
  ],
} as const;

export const HILTON_HOTEL_TIER_ORDER: HiltonHotelTierId[] = [
  'essentials',
  'midscale',
  'upscale',
  'luxury',
];

export const HILTON_HOTEL_TIERS: Record<HiltonHotelTierId, HiltonHotelTierProfile> = {
  essentials: {
    id: 'essentials',
    label: 'Essentials',
    shortLabel: 'Essentials',
    midpointCashUsd: 145,
    pointsMin: 20000,
    pointsMax: 35000,
    midpointPoints: 27500,
    pointsRangeLabel: '20,000–35,000 pts/nt',
    representativeBrandId: 'hampton',
  },
  midscale: {
    id: 'midscale',
    label: 'Midscale / Extended',
    shortLabel: 'Midscale',
    midpointCashUsd: 190,
    pointsMin: 35000,
    pointsMax: 55000,
    midpointPoints: 45000,
    pointsRangeLabel: '35,000–55,000 pts/nt',
    representativeBrandId: 'hilton_garden_inn',
  },
  upscale: {
    id: 'upscale',
    label: 'Full-Service / Upscale',
    shortLabel: 'Upscale',
    midpointCashUsd: 255,
    pointsMin: 55000,
    pointsMax: 80000,
    midpointPoints: 67500,
    pointsRangeLabel: '55,000–80,000 pts/nt',
    representativeBrandId: 'hilton',
  },
  luxury: {
    id: 'luxury',
    label: 'Luxury / Elite',
    shortLabel: 'Luxury',
    midpointCashUsd: 650,
    pointsMin: 95000,
    pointsMax: 150000,
    midpointPoints: 120000,
    pointsRangeLabel: '95,000–150,000 pts/nt',
    representativeBrandId: 'waldorf_astoria',
  },
};

export const HILTON_BRAND_TO_HOTEL_TIER: Record<string, HiltonHotelTierId> = {
  // Essentials
  spark: 'essentials',
  tru: 'essentials',
  home2_suites: 'essentials',
  hampton: 'essentials',
  livsmart_studios: 'essentials',

  // Midscale / Extended
  hilton_garden_inn: 'midscale',
  homewood_suites: 'midscale',
  embassy_suites: 'midscale',

  // Full-Service / Upscale
  hilton: 'upscale',
  doubletree: 'upscale',
  curio: 'upscale',
  canopy: 'upscale',
  tapestry: 'upscale',
  tempo: 'upscale',
  motto: 'upscale',
  hilton_grand_vacations: 'upscale',

  // Luxury / Elite
  waldorf_astoria: 'luxury',
  conrad: 'luxury',
  lxr: 'luxury',
  signia: 'luxury',
  slh: 'luxury',
};

export function getHiltonHotelTierById(tierId: HiltonHotelTierId): HiltonHotelTierProfile {
  return HILTON_HOTEL_TIERS[tierId] ?? HILTON_HOTEL_TIERS.midscale;
}

export function getHiltonHotelTierForBrand(brandId: string): HiltonHotelTierProfile {
  const tierId = HILTON_BRAND_TO_HOTEL_TIER[brandId] ?? 'upscale';
  return HILTON_HOTEL_TIERS[tierId];
}

export function getHiltonBrandById(brandId: string): HiltonBrandRule {
  return (
    HILTON_2026_BRANDS.find((brand) => brand.id === brandId) ??
    HILTON_2026_BRANDS.find((brand) => brand.id === 'hilton')!
  );
}

const HILTON_BRAND_MATCHERS: Array<{ brandId: string; pattern: RegExp }> = [
  // Check 3x and 5x reduced-earn brands FIRST before generic "Hilton"
  { brandId: 'livsmart_studios', pattern: /\bliv\s*smart(?:\s*studios)?\b/i },
  { brandId: 'homewood_suites', pattern: /\bhomewood\s*suites\b/i },
  { brandId: 'home2_suites', pattern: /\bhome2\s*suites\b/i },
  { brandId: 'spark', pattern: /\bspark\s*(?:by\s*hilton)?\b/i },
  { brandId: 'tru', pattern: /\btru\s*(?:by\s*hilton)?\b/i },

  // Specific 10x brands before generic "Hilton"
  { brandId: 'waldorf_astoria', pattern: /\bwaldorf\s*astoria\b/i },
  { brandId: 'lxr', pattern: /\blxr\b/i },
  { brandId: 'conrad', pattern: /\bconrad\b/i },
  { brandId: 'slh', pattern: /\b(?:small\s*luxury\s*hotels|\bslh\b)\b/i },
  { brandId: 'canopy', pattern: /\bcanopy\s*(?:by\s*hilton)?\b/i },
  { brandId: 'signia', pattern: /\bsignia\s*(?:by\s*hilton)?\b/i },
  { brandId: 'curio', pattern: /\bcurio\s*(?:collection)?\b/i },
  { brandId: 'doubletree', pattern: /\bdouble\s*tree\b/i },
  { brandId: 'tapestry', pattern: /\btapestry\s*(?:collection)?\b/i },
  { brandId: 'embassy_suites', pattern: /\bembassy\s*suites\b/i },
  { brandId: 'tempo', pattern: /\btempo\s*(?:by\s*hilton)?\b/i },
  { brandId: 'motto', pattern: /\bmotto\s*(?:by\s*hilton)?\b/i },
  { brandId: 'hilton_garden_inn', pattern: /\bhilton\s*garden\s*inn\b/i },
  { brandId: 'hampton', pattern: /\bhampton\s*(?:inn|by\s*hilton|suites)?\b/i },
  { brandId: 'hilton_grand_vacations', pattern: /\bhilton\s*grand\s*vacations\b/i },
  { brandId: 'hilton', pattern: /\bhilton\b/i },
];

export function detectHiltonBrandFromPropertyName(propertyName: string): HiltonBrandRule | null {
  const normalized = propertyName.trim();
  if (!normalized) return null;
  // Strip geographic place-name false positives (e.g., "Hilton Head" / "Hilton Head Island")
  // before testing brand patterns so non-Hilton resorts/condos in Hilton Head do not falsely match.
  const withoutGeoFalsePositives = normalized
    .replace(/\bhilton\s+head(?:\s+island)?\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!withoutGeoFalsePositives) return null;
  for (const matcher of HILTON_BRAND_MATCHERS) {
    if (matcher.pattern.test(withoutGeoFalsePositives)) {
      return getHiltonBrandById(matcher.brandId);
    }
  }
  return null;
}

