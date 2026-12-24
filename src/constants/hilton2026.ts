import type { HiltonBrandRule, HiltonTierId, HiltonTierRule } from '../types/optimizer';

export const HILTON_2026_POLICY_FLAGS = {
  effectiveDateLabel: 'January 1, 2026',
  reducedBrandEffectiveDateLabel: 'January 8, 2026',
  basePointsQualifyForStatus: false,
  rolloverNights2026To2027: 0 as const,
  fifthNightFreeMinTier: 'silver' as HiltonTierId,
  fifthNightFreeBlockSize: 5,
  awardStayResortFeeUsd: 0,
  myWayMaxGuestsPerRoom: 2,
  defaultPointValuationUsd: 0.005,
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
  for (const matcher of HILTON_BRAND_MATCHERS) {
    if (matcher.pattern.test(normalized)) {
      return getHiltonBrandById(matcher.brandId);
    }
  }
  return null;
}

