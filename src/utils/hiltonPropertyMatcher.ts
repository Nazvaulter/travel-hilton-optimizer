import {
  HILTON_HOTEL_TIERS,
  detectHiltonBrandFromPropertyName,
} from '../constants/hilton2026.ts';
import type { HiltonBrandRule } from '../types/optimizer.ts';

export interface HiltonPropertyMatchResult {
  isHilton: boolean;
  brand: HiltonBrandRule | null;
  reason: string | null;
}

const NON_HILTON_TYPE_PATTERN =
  /\b(?:vacation\s*rental|holiday\s*rental|short[\s-]*term\s*rental|condominium|condo|apartment|private\s*home|cottage|townhome|townhouse)\b/i;

const COMPETITOR_CHAIN_PATTERN =
  /\b(?:marriott|westin|omni|sonesta|hyatt|sheraton|holiday\s*inn|best\s*western|wyndham|courtyard\s+by|residence\s*inn|fairfield\s*(?:inn|by)|springhill\s*suites|four\s*points|st\.?\s*regis|ritz[\s-]*carlton|four\s*seasons|montage|crowne\s*plaza|intercontinental|kimpton|radisson|choice\s*hotels|comfort\s*inn|quality\s*inn|la\s*quinta|airbnb|vrbo|vacasa|evolve\s+vacation)\b/i;

const VACATION_RENTAL_NAME_PATTERN =
  /\b(?:vacation\s*rental|condo|condominium|townhome|townhouse|cottage|beach\s*house|private\s*home|apartment|airbnb|vrbo|vacasa|\d+\s*(?:br|bd|bed|bedroom|bedrooms))\b/i;

const PROXIMITY_REFERENCE_PATTERN =
  /\b(?:near|across\s+from|steps\s+(?:from|to)|next\s+to|walk(?:ing)?\s+(?:distance\s+)?to|minutes?\s+(?:from|to))\s+(?:the\s+)?(?:hilton|hampton|double\s*tree|embassy|home2|homewood|waldorf|conrad|curio|tapestry|canopy|tru|spark)\b/i;

/**
 * Shared Hilton-brand and vacation-rental filter used by /api/hotels, /api/hilton-nearby,
 * and UI property warnings. Strips geographic false-positives such as "Hilton Head" /
 * "Hilton Head Island" and excludes non-Hilton chains & vacation rentals.
 */
export function matchHiltonProperty(params: {
  name: string;
  type?: string | null;
}): HiltonPropertyMatchResult {
  const rawName = (params.name ?? '').trim();
  const rawType = (params.type ?? '').trim();

  if (!rawName) {
    return {
      isHilton: false,
      brand: null,
      reason: 'Property name is empty.',
    };
  }

  if (rawType && NON_HILTON_TYPE_PATTERN.test(rawType)) {
    return {
      isHilton: false,
      brand: null,
      reason: 'Listed as a vacation rental rather than a participating Hilton Honors hotel.',
    };
  }

  if (COMPETITOR_CHAIN_PATTERN.test(rawName)) {
    return {
      isHilton: false,
      brand: null,
      reason: 'Appears to be a non-Hilton brand or third-party rental listing.',
    };
  }

  if (VACATION_RENTAL_NAME_PATTERN.test(rawName)) {
    return {
      isHilton: false,
      brand: null,
      reason: 'Appears to be a vacation rental or condo rather than a Hilton Honors hotel.',
    };
  }

  if (PROXIMITY_REFERENCE_PATTERN.test(rawName)) {
    return {
      isHilton: false,
      brand: null,
      reason: 'References proximity to a Hilton rather than being a Hilton Honors property.',
    };
  }

  const brand = detectHiltonBrandFromPropertyName(rawName);
  if (!brand) {
    return {
      isHilton: false,
      brand: null,
      reason: 'Does not match a participating Hilton Honors hotel brand.',
    };
  }

  return {
    isHilton: true,
    brand,
    reason: null,
  };
}

const TIER_MIDPOINT_POINTS_SET = new Set(
  Object.values(HILTON_HOTEL_TIERS).map((tier) => tier.midpointPoints),
);

export const TIER_ESTIMATE_MIN_CPP_USD = 0.0025;
export const TIER_ESTIMATE_MAX_CPP_USD = 0.012;

export function isTierEstimateMidpointPoints(pointsPerNight: number): boolean {
  if (!Number.isFinite(pointsPerNight) || pointsPerNight <= 0) return false;
  return TIER_MIDPOINT_POINTS_SET.has(Math.round(pointsPerNight));
}

/**
 * Shows a quiet tier-estimate sanity hint when `pointsPerNight` is still sitting
 * on one of the 4 brand-tier midpoint defaults (27.5k / 45k / 67.5k / 120k) and
 * the implied CPP falls outside 0.25c/pt – 1.20c/pt.
 */
export function shouldShowTierEstimateSanityHint(params: {
  pointsPerNight: number;
  impliedCppUsd: number;
  nightlyCashRate?: number;
}): boolean {
  const { pointsPerNight, impliedCppUsd, nightlyCashRate } = params;
  if (!isTierEstimateMidpointPoints(pointsPerNight)) return false;
  if (typeof nightlyCashRate === 'number' && nightlyCashRate <= 0) return false;
  if (!Number.isFinite(impliedCppUsd) || impliedCppUsd < 0) return false;
  return (
    impliedCppUsd < TIER_ESTIMATE_MIN_CPP_USD ||
    impliedCppUsd > TIER_ESTIMATE_MAX_CPP_USD
  );
}
