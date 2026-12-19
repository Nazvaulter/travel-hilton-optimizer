import type { FuelGrade } from '../types/optimizer';

export type PaddLabel =
  | 'PADD 1A'
  | 'PADD 1B'
  | 'PADD 1C'
  | 'PADD 2'
  | 'PADD 3'
  | 'PADD 4'
  | 'PADD 5';

export type EiaPaddDuoarea = 'R1X' | 'R1Y' | 'R1Z' | 'R20' | 'R30' | 'R40' | 'R50';

export interface StateGasProfile {
  stateCode: string;
  paddLabel: PaddLabel;
  eiaPaddDuoarea: EiaPaddDuoarea;
  eiaStateDuoarea?: string;
  baselineRegularUsd: number;
}

export const FUEL_GRADE_MULTIPLIERS: Record<FuelGrade, number> = {
  regular: 1.0,
  midgrade: 1.12,
  premium: 1.22,
};

export const NATIONAL_BASELINE_REGULAR_USD = 3.28;

export const US_STATE_GAS_PROFILES: Record<string, StateGasProfile> = {
  // PADD 1A — New England
  CT: { stateCode: 'CT', paddLabel: 'PADD 1A', eiaPaddDuoarea: 'R1X', baselineRegularUsd: 3.34 },
  MA: { stateCode: 'MA', paddLabel: 'PADD 1A', eiaPaddDuoarea: 'R1X', eiaStateDuoarea: 'SMA', baselineRegularUsd: 3.29 },
  ME: { stateCode: 'ME', paddLabel: 'PADD 1A', eiaPaddDuoarea: 'R1X', baselineRegularUsd: 3.27 },
  NH: { stateCode: 'NH', paddLabel: 'PADD 1A', eiaPaddDuoarea: 'R1X', baselineRegularUsd: 3.19 },
  RI: { stateCode: 'RI', paddLabel: 'PADD 1A', eiaPaddDuoarea: 'R1X', baselineRegularUsd: 3.25 },
  VT: { stateCode: 'VT', paddLabel: 'PADD 1A', eiaPaddDuoarea: 'R1X', baselineRegularUsd: 3.31 },

  // PADD 1B — Central Atlantic
  DC: { stateCode: 'DC', paddLabel: 'PADD 1B', eiaPaddDuoarea: 'R1Y', baselineRegularUsd: 3.45 },
  DE: { stateCode: 'DE', paddLabel: 'PADD 1B', eiaPaddDuoarea: 'R1Y', baselineRegularUsd: 3.22 },
  MD: { stateCode: 'MD', paddLabel: 'PADD 1B', eiaPaddDuoarea: 'R1Y', baselineRegularUsd: 3.29 },
  NJ: { stateCode: 'NJ', paddLabel: 'PADD 1B', eiaPaddDuoarea: 'R1Y', baselineRegularUsd: 3.24 },
  NY: { stateCode: 'NY', paddLabel: 'PADD 1B', eiaPaddDuoarea: 'R1Y', eiaStateDuoarea: 'SNY', baselineRegularUsd: 3.42 },
  PA: { stateCode: 'PA', paddLabel: 'PADD 1B', eiaPaddDuoarea: 'R1Y', baselineRegularUsd: 3.44 },

  // PADD 1C — Lower Atlantic
  FL: { stateCode: 'FL', paddLabel: 'PADD 1C', eiaPaddDuoarea: 'R1Z', eiaStateDuoarea: 'SFL', baselineRegularUsd: 3.18 },
  GA: { stateCode: 'GA', paddLabel: 'PADD 1C', eiaPaddDuoarea: 'R1Z', baselineRegularUsd: 3.04 },
  NC: { stateCode: 'NC', paddLabel: 'PADD 1C', eiaPaddDuoarea: 'R1Z', baselineRegularUsd: 3.09 },
  SC: { stateCode: 'SC', paddLabel: 'PADD 1C', eiaPaddDuoarea: 'R1Z', baselineRegularUsd: 2.98 },
  VA: { stateCode: 'VA', paddLabel: 'PADD 1C', eiaPaddDuoarea: 'R1Z', baselineRegularUsd: 3.16 },
  WV: { stateCode: 'WV', paddLabel: 'PADD 1C', eiaPaddDuoarea: 'R1Z', baselineRegularUsd: 3.21 },

  // PADD 2 — Midwest
  IA: { stateCode: 'IA', paddLabel: 'PADD 2', eiaPaddDuoarea: 'R20', baselineRegularUsd: 3.02 },
  IL: { stateCode: 'IL', paddLabel: 'PADD 2', eiaPaddDuoarea: 'R20', baselineRegularUsd: 3.48 },
  IN: { stateCode: 'IN', paddLabel: 'PADD 2', eiaPaddDuoarea: 'R20', baselineRegularUsd: 3.19 },
  KS: { stateCode: 'KS', paddLabel: 'PADD 2', eiaPaddDuoarea: 'R20', baselineRegularUsd: 2.98 },
  KY: { stateCode: 'KY', paddLabel: 'PADD 2', eiaPaddDuoarea: 'R20', baselineRegularUsd: 3.06 },
  MI: { stateCode: 'MI', paddLabel: 'PADD 2', eiaPaddDuoarea: 'R20', baselineRegularUsd: 3.29 },
  MN: { stateCode: 'MN', paddLabel: 'PADD 2', eiaPaddDuoarea: 'R20', eiaStateDuoarea: 'SMN', baselineRegularUsd: 3.14 },
  MO: { stateCode: 'MO', paddLabel: 'PADD 2', eiaPaddDuoarea: 'R20', baselineRegularUsd: 2.96 },
  ND: { stateCode: 'ND', paddLabel: 'PADD 2', eiaPaddDuoarea: 'R20', baselineRegularUsd: 3.09 },
  NE: { stateCode: 'NE', paddLabel: 'PADD 2', eiaPaddDuoarea: 'R20', baselineRegularUsd: 3.05 },
  OH: { stateCode: 'OH', paddLabel: 'PADD 2', eiaPaddDuoarea: 'R20', eiaStateDuoarea: 'SOH', baselineRegularUsd: 3.16 },
  OK: { stateCode: 'OK', paddLabel: 'PADD 2', eiaPaddDuoarea: 'R20', baselineRegularUsd: 2.89 },
  SD: { stateCode: 'SD', paddLabel: 'PADD 2', eiaPaddDuoarea: 'R20', baselineRegularUsd: 3.08 },
  TN: { stateCode: 'TN', paddLabel: 'PADD 2', eiaPaddDuoarea: 'R20', baselineRegularUsd: 2.97 },
  WI: { stateCode: 'WI', paddLabel: 'PADD 2', eiaPaddDuoarea: 'R20', baselineRegularUsd: 3.12 },

  // PADD 3 — Gulf Coast
  AL: { stateCode: 'AL', paddLabel: 'PADD 3', eiaPaddDuoarea: 'R30', baselineRegularUsd: 2.94 },
  AR: { stateCode: 'AR', paddLabel: 'PADD 3', eiaPaddDuoarea: 'R30', baselineRegularUsd: 2.93 },
  LA: { stateCode: 'LA', paddLabel: 'PADD 3', eiaPaddDuoarea: 'R30', baselineRegularUsd: 2.91 },
  MS: { stateCode: 'MS', paddLabel: 'PADD 3', eiaPaddDuoarea: 'R30', baselineRegularUsd: 2.88 },
  NM: { stateCode: 'NM', paddLabel: 'PADD 3', eiaPaddDuoarea: 'R30', baselineRegularUsd: 3.11 },
  TX: { stateCode: 'TX', paddLabel: 'PADD 3', eiaPaddDuoarea: 'R30', eiaStateDuoarea: 'STX', baselineRegularUsd: 2.92 },

  // PADD 4 — Rocky Mountain
  CO: { stateCode: 'CO', paddLabel: 'PADD 4', eiaPaddDuoarea: 'R40', eiaStateDuoarea: 'SCO', baselineRegularUsd: 3.24 },
  ID: { stateCode: 'ID', paddLabel: 'PADD 4', eiaPaddDuoarea: 'R40', baselineRegularUsd: 3.38 },
  MT: { stateCode: 'MT', paddLabel: 'PADD 4', eiaPaddDuoarea: 'R40', baselineRegularUsd: 3.29 },
  UT: { stateCode: 'UT', paddLabel: 'PADD 4', eiaPaddDuoarea: 'R40', baselineRegularUsd: 3.36 },
  WY: { stateCode: 'WY', paddLabel: 'PADD 4', eiaPaddDuoarea: 'R40', baselineRegularUsd: 3.21 },

  // PADD 5 — West Coast
  AK: { stateCode: 'AK', paddLabel: 'PADD 5', eiaPaddDuoarea: 'R50', baselineRegularUsd: 3.84 },
  AZ: { stateCode: 'AZ', paddLabel: 'PADD 5', eiaPaddDuoarea: 'R50', baselineRegularUsd: 3.49 },
  CA: { stateCode: 'CA', paddLabel: 'PADD 5', eiaPaddDuoarea: 'R50', eiaStateDuoarea: 'SCA', baselineRegularUsd: 4.72 },
  HI: { stateCode: 'HI', paddLabel: 'PADD 5', eiaPaddDuoarea: 'R50', baselineRegularUsd: 4.58 },
  NV: { stateCode: 'NV', paddLabel: 'PADD 5', eiaPaddDuoarea: 'R50', baselineRegularUsd: 3.92 },
  OR: { stateCode: 'OR', paddLabel: 'PADD 5', eiaPaddDuoarea: 'R50', baselineRegularUsd: 3.89 },
  WA: { stateCode: 'WA', paddLabel: 'PADD 5', eiaPaddDuoarea: 'R50', eiaStateDuoarea: 'SWA', baselineRegularUsd: 4.24 },
};

export function getStateGasProfile(stateCode: string | null | undefined): StateGasProfile | null {
  if (!stateCode) return null;
  return US_STATE_GAS_PROFILES[stateCode.trim().toUpperCase()] ?? null;
}

export function formatPeriodMonthYear(period: string): string {
  if (!period) return '';
  const match = period.match(/^(\d{4})-(\d{2})/);
  if (!match) return period.toUpperCase();
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const idx = Number(match[2]) - 1;
  const mon = months[idx] ?? match[2];
  return `${mon} ${match[1]}`;
}

export function formatPaddPairLabel(
  originProfile: StateGasProfile | null,
  destProfile: StateGasProfile | null,
): string {
  if (originProfile && destProfile) {
    if (originProfile.paddLabel === destProfile.paddLabel) {
      return originProfile.paddLabel;
    }
    const destShort = destProfile.paddLabel.replace('PADD ', '');
    return `${originProfile.paddLabel}/${destShort}`;
  }
  return originProfile?.paddLabel ?? destProfile?.paddLabel ?? 'U.S.';
}

export function computeRegionalBaselineValues(
  originState: string | null,
  destState: string | null,
  fuelGrade: FuelGrade = 'regular',
): {
  pricePerGallon: number;
  regularPricePerGallon: number;
  originProfile: StateGasProfile | null;
  destProfile: StateGasProfile | null;
} {
  const originProfile = getStateGasProfile(originState);
  const destProfile = getStateGasProfile(destState);

  const samples: number[] = [];
  if (originProfile) samples.push(originProfile.baselineRegularUsd);
  if (destProfile) samples.push(destProfile.baselineRegularUsd);

  const regularRaw =
    samples.length > 0
      ? samples.reduce((sum, val) => sum + val, 0) / samples.length
      : NATIONAL_BASELINE_REGULAR_USD;

  const multiplier = FUEL_GRADE_MULTIPLIERS[fuelGrade] ?? 1.0;
  return {
    pricePerGallon: Number((regularRaw * multiplier).toFixed(2)),
    regularPricePerGallon: Number(regularRaw.toFixed(2)),
    originProfile,
    destProfile,
  };
}
