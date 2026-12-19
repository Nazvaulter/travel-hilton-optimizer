import {
  FUEL_GRADE_MULTIPLIERS,
  US_STATE_GAS_PROFILES,
  computeRegionalBaselineValues,
  formatPaddPairLabel,
  formatPeriodMonthYear,
  getStateGasProfile,
  type EiaPaddDuoarea,
  type PaddLabel,
  type StateGasProfile,
} from '../data/stateGasBaselines';
import type { FuelGrade, GasPriceSource } from '../types/optimizer';

export {
  FUEL_GRADE_MULTIPLIERS,
  US_STATE_GAS_PROFILES,
  getStateGasProfile,
  type EiaPaddDuoarea,
  type PaddLabel,
  type StateGasProfile,
};

export interface GasPriceResolution {
  pricePerGallon: number;
  regularPricePerGallon: number;
  fuelGrade: FuelGrade;
  source: Exclude<GasPriceSource, 'manual'>;
  provenanceLabel: string;
  originState: string | null;
  destState: string | null;
  periodLabel?: string;
}

export const STORAGE_EIA_KEY = 'hilton_optimizer_eia_api_key_v1';
export const STORAGE_EIA_CACHE_KEY = 'hilton_optimizer_eia_gas_cache_v1';
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const EIA_TIMEOUT_MS = 4500;

export function getStoredEiaApiKey(storage?: Storage): string {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    const saved = store?.getItem(STORAGE_EIA_KEY);
    if (saved && saved.trim()) return saved.trim();
  } catch {
    // ignore storage errors
  }
  return '';
}

export function getConfiguredEiaApiKey(apiKeyOverride?: string, storage?: Storage): string {
  if (apiKeyOverride && apiKeyOverride.trim()) return apiKeyOverride.trim();
  return getStoredEiaApiKey(storage);
}

interface EiaGasCachePayload {
  fetchedAt: number;
  period: string;
  pricesByDuoarea: Record<string, number>;
}

function readEiaCache(storage?: Storage, now = Date.now()): EiaGasCachePayload | null {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    const raw = store?.getItem(STORAGE_EIA_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<EiaGasCachePayload>;
    if (
      typeof parsed.fetchedAt !== 'number' ||
      now - parsed.fetchedAt > CACHE_TTL_MS ||
      !parsed.pricesByDuoarea ||
      typeof parsed.pricesByDuoarea !== 'object'
    ) {
      return null;
    }
    return {
      fetchedAt: parsed.fetchedAt,
      period: typeof parsed.period === 'string' ? parsed.period : '',
      pricesByDuoarea: parsed.pricesByDuoarea,
    };
  } catch {
    return null;
  }
}

function writeEiaCache(payload: EiaGasCachePayload, storage?: Storage): void {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    store?.setItem(STORAGE_EIA_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage quota errors
  }
}

function formatRegionalProvenance(
  originState: string | null,
  destState: string | null,
  fuelGrade: FuelGrade,
): string {
  const gradeSuffix = fuelGrade === 'regular' ? '' : ` · ${fuelGrade.toUpperCase()}`;
  if (originState || destState) {
    return `REGIONAL BASELINE (SET EIA KEY FOR LIVE)${gradeSuffix}`;
  }
  return `U.S. REGIONAL BASELINE (SET EIA KEY FOR LIVE)${gradeSuffix}`;
}

export function computeRegionalFallbackGasPrice(
  originState: string | null,
  destState: string | null,
  fuelGrade: FuelGrade = 'regular',
): GasPriceResolution {
  const baseline = computeRegionalBaselineValues(originState, destState, fuelGrade);
  const oCode = baseline.originProfile?.stateCode ?? null;
  const dCode = baseline.destProfile?.stateCode ?? null;

  return {
    pricePerGallon: baseline.pricePerGallon,
    regularPricePerGallon: baseline.regularPricePerGallon,
    fuelGrade,
    source: 'regional_estimate',
    provenanceLabel: formatRegionalProvenance(oCode, dCode, fuelGrade),
    originState: oCode,
    destState: dCode,
  };
}

export async function resolveRouteGasPrice(params: {
  originState: string | null;
  destState: string | null;
  fuelGrade?: FuelGrade;
  apiKeyOverride?: string;
  bypassCache?: boolean;
  fetchImpl?: typeof fetch;
  storage?: Storage;
  nowMs?: number;
}): Promise<GasPriceResolution> {
  const fuelGrade: FuelGrade = params.fuelGrade ?? 'regular';
  const fetchImpl = params.fetchImpl ?? fetch;
  const now = params.nowMs ?? Date.now();
  const originProfile = getStateGasProfile(params.originState);
  const destProfile = getStateGasProfile(params.destState);
  const apiKey = getConfiguredEiaApiKey(params.apiKeyOverride, params.storage);

  if (apiKey) {
    const neededSet = new Set<string>(['NUS']);
    if (originProfile) {
      neededSet.add(originProfile.eiaPaddDuoarea);
      if (originProfile.eiaStateDuoarea) neededSet.add(originProfile.eiaStateDuoarea);
    }
    if (destProfile) {
      neededSet.add(destProfile.eiaPaddDuoarea);
      if (destProfile.eiaStateDuoarea) neededSet.add(destProfile.eiaStateDuoarea);
    }
    const neededDuoareas = Array.from(neededSet);

    let cached = params.bypassCache ? null : readEiaCache(params.storage, now);
    const hasAllCached =
      cached &&
      neededDuoareas.every((area) => Number.isFinite(cached!.pricesByDuoarea[area]));

    if (!hasAllCached) {
      const searchParams = new URLSearchParams();
      searchParams.set('api_key', apiKey);
      searchParams.set('frequency', 'weekly');
      searchParams.append('data[0]', 'value');
      searchParams.append('facets[product][]', 'EPMR');
      for (const area of neededDuoareas) {
        searchParams.append('facets[duoarea][]', area);
      }
      searchParams.set('sort[0][column]', 'period');
      searchParams.set('sort[0][direction]', 'desc');
      searchParams.set('length', '30');

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), EIA_TIMEOUT_MS);

      try {
        const resp = await fetchImpl(
          `https://api.eia.gov/v2/petroleum/pri/gnd/data/?${searchParams.toString()}`,
          {
            signal: controller.signal,
            headers: { Accept: 'application/json' },
          },
        );
        if (resp.ok) {
          const json = (await resp.json()) as {
            response?: {
              data?: Array<{ period?: string; duoarea?: string; value?: string | number }>;
            };
          };
          const rows = json.response?.data;
          if (Array.isArray(rows) && rows.length > 0) {
            const pricesByDuoarea: Record<string, number> = {
              ...(cached?.pricesByDuoarea ?? {}),
            };
            let latestPeriod = cached?.period ?? '';
            const seenAreas = new Set<string>();
            for (const row of rows) {
              const area = row.duoarea?.trim();
              const numVal = Number(row.value);
              if (!area || !Number.isFinite(numVal) || numVal <= 0) continue;
              if (!seenAreas.has(area)) {
                pricesByDuoarea[area] = numVal;
                seenAreas.add(area);
                if (row.period && row.period > latestPeriod) {
                  latestPeriod = row.period;
                }
              }
            }
            if (Object.keys(pricesByDuoarea).length > 0) {
              cached = {
                fetchedAt: now,
                period: latestPeriod,
                pricesByDuoarea,
              };
              writeEiaCache(cached, params.storage);
            }
          }
        }
      } catch {
        // Fall through to regional baseline
      } finally {
        clearTimeout(timer);
      }
    }

    if (cached) {
      const pickEndpointPrice = (profile: StateGasProfile | null): number | null => {
        if (!profile) return null;
        if (
          profile.eiaStateDuoarea &&
          Number.isFinite(cached!.pricesByDuoarea[profile.eiaStateDuoarea])
        ) {
          return cached!.pricesByDuoarea[profile.eiaStateDuoarea];
        }
        if (Number.isFinite(cached!.pricesByDuoarea[profile.eiaPaddDuoarea])) {
          return cached!.pricesByDuoarea[profile.eiaPaddDuoarea];
        }
        return null;
      };

      const oPrice = pickEndpointPrice(originProfile);
      const dPrice = pickEndpointPrice(destProfile);
      const liveSamples = [oPrice, dPrice].filter((v): v is number => v !== null);
      const fallbackNational = cached.pricesByDuoarea.NUS;
      const regularPrice =
        liveSamples.length > 0
          ? liveSamples.reduce((a, b) => a + b, 0) / liveSamples.length
          : Number.isFinite(fallbackNational)
            ? fallbackNational
            : null;

      if (regularPrice !== null) {
        const multiplier = FUEL_GRADE_MULTIPLIERS[fuelGrade] ?? 1.0;
        const pricePerGallon = Number((regularPrice * multiplier).toFixed(2));
        const paddLabel = formatPaddPairLabel(originProfile, destProfile);
        const updatedText = formatPeriodMonthYear(cached.period);
        const gradeSuffix = fuelGrade === 'regular' ? '' : ` · ${fuelGrade.toUpperCase()}`;
        const provenanceLabel = updatedText
          ? `LIVE · EIA WEEKLY (${updatedText}) · ${paddLabel}${gradeSuffix}`
          : `LIVE · EIA WEEKLY · ${paddLabel}${gradeSuffix}`;

        return {
          pricePerGallon,
          regularPricePerGallon: Number(regularPrice.toFixed(2)),
          fuelGrade,
          source: 'eia_live',
          provenanceLabel,
          originState: originProfile?.stateCode ?? null,
          destState: destProfile?.stateCode ?? null,
          periodLabel: updatedText || undefined,
        };
      }
    }
  }

  return computeRegionalFallbackGasPrice(
    originProfile?.stateCode ?? null,
    destProfile?.stateCode ?? null,
    fuelGrade,
  );
}
