import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  FUEL_GRADE_MULTIPLIERS,
  computeRegionalBaselineValues,
  formatPaddPairLabel,
  formatPeriodMonthYear,
  getStateGasProfile,
  type StateGasProfile,
} from '../src/data/stateGasBaselines.ts';
import type { FuelGrade, GasApiResponse } from '../src/types/optimizer.ts';
import { getQueryParams, sendJson } from './_lib/http.ts';
import { SIX_HOURS_MS, getServerCached, setServerCached } from './_lib/serverCache.ts';

interface EiaCachedAreas {
  period: string;
  pricesByDuoarea: Record<string, number>;
}

function buildBaselineResponse(params: {
  originState: string | null;
  destState: string | null;
  fuelGrade: FuelGrade;
  configured: boolean;
  fetchedAt: string;
}): GasApiResponse {
  const baseline = computeRegionalBaselineValues(
    params.originState,
    params.destState,
    params.fuelGrade,
  );
  const oCode = baseline.originProfile?.stateCode ?? null;
  const dCode = baseline.destProfile?.stateCode ?? null;
  const gradeSuffix = params.fuelGrade === 'regular' ? '' : ` · ${params.fuelGrade.toUpperCase()}`;

  return {
    configured: params.configured,
    source: 'regional_estimate',
    cached: false,
    fetchedAt: params.fetchedAt,
    pricePerGallon: baseline.pricePerGallon,
    regularPricePerGallon: baseline.regularPricePerGallon,
    fuelGrade: params.fuelGrade,
    originState: oCode,
    destState: dCode,
    provenanceLabel: `REGIONAL BASELINE (SET EIA KEY FOR LIVE)${gradeSuffix}`,
  };
}

export async function queryGasProxy(params: {
  originState: string | null;
  destState: string | null;
  fuelGrade?: FuelGrade;
  refresh?: boolean;
  apiKey?: string;
  fetchImpl?: typeof fetch;
  nowMs?: number;
}): Promise<GasApiResponse> {
  const fuelGrade: FuelGrade =
    params.fuelGrade === 'midgrade' || params.fuelGrade === 'premium'
      ? params.fuelGrade
      : 'regular';
  const nowMs = params.nowMs ?? Date.now();
  const fetchedAt = new Date(nowMs).toISOString();
  const apiKey = (params.apiKey ?? process.env.EIA_API_KEY ?? '').trim();

  const originProfile = getStateGasProfile(params.originState);
  const destProfile = getStateGasProfile(params.destState);
  const originCode = originProfile?.stateCode ?? null;
  const destCode = destProfile?.stateCode ?? null;

  if (!apiKey) {
    return buildBaselineResponse({
      originState: originCode,
      destState: destCode,
      fuelGrade,
      configured: false,
      fetchedAt,
    });
  }

  const neededSet = new Set<string>(['NUS']);
  if (originProfile) {
    neededSet.add(originProfile.eiaPaddDuoarea);
    if (originProfile.eiaStateDuoarea) neededSet.add(originProfile.eiaStateDuoarea);
  }
  if (destProfile) {
    neededSet.add(destProfile.eiaPaddDuoarea);
    if (destProfile.eiaStateDuoarea) neededSet.add(destProfile.eiaStateDuoarea);
  }
  const neededDuoareas = Array.from(neededSet).sort();
  const cacheKey = `eia_gas:${neededDuoareas.join(',')}`;

  let eiaData: EiaCachedAreas | null = params.refresh
    ? null
    : getServerCached<EiaCachedAreas>(cacheKey, nowMs);
  let servedFromCache = Boolean(eiaData);

  if (!eiaData) {
    const fetchImpl = params.fetchImpl ?? fetch;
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
    const timer = setTimeout(() => controller.abort(), 6000);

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
          const pricesByDuoarea: Record<string, number> = {};
          let latestPeriod = '';
          for (const row of rows) {
            const area = row.duoarea?.trim();
            const val = Number(row.value);
            if (!area || !Number.isFinite(val) || val <= 0) continue;
            if (!(area in pricesByDuoarea)) {
              pricesByDuoarea[area] = val;
              if (row.period && row.period > latestPeriod) {
                latestPeriod = row.period;
              }
            }
          }
          if (Object.keys(pricesByDuoarea).length > 0) {
            eiaData = { period: latestPeriod, pricesByDuoarea };
            setServerCached(cacheKey, eiaData, SIX_HOURS_MS, nowMs);
            servedFromCache = false;
          }
        }
      }
    } catch {
      // Fall back cleanly to regional baseline
    } finally {
      clearTimeout(timer);
    }
  }

  if (eiaData) {
    const pickEndpointPrice = (profile: StateGasProfile | null): number | null => {
      if (!profile) return null;
      if (profile.eiaStateDuoarea && Number.isFinite(eiaData!.pricesByDuoarea[profile.eiaStateDuoarea])) {
        return eiaData!.pricesByDuoarea[profile.eiaStateDuoarea];
      }
      if (Number.isFinite(eiaData!.pricesByDuoarea[profile.eiaPaddDuoarea])) {
        return eiaData!.pricesByDuoarea[profile.eiaPaddDuoarea];
      }
      return null;
    };

    const oPrice = pickEndpointPrice(originProfile);
    const dPrice = pickEndpointPrice(destProfile);
    const liveSamples = [oPrice, dPrice].filter((v): v is number => v !== null);
    const fallbackNational = eiaData.pricesByDuoarea.NUS;
    const regularRaw =
      liveSamples.length > 0
        ? liveSamples.reduce((a, b) => a + b, 0) / liveSamples.length
        : Number.isFinite(fallbackNational)
          ? fallbackNational
          : null;

    if (regularRaw !== null) {
      const multiplier = FUEL_GRADE_MULTIPLIERS[fuelGrade] ?? 1.0;
      const pricePerGallon = Number((regularRaw * multiplier).toFixed(2));
      const paddLabel = formatPaddPairLabel(originProfile, destProfile);
      const periodLabel = formatPeriodMonthYear(eiaData.period);
      const gradeSuffix = fuelGrade === 'regular' ? '' : ` · ${fuelGrade.toUpperCase()}`;

      return {
        configured: true,
        source: 'eia_live',
        cached: servedFromCache,
        fetchedAt,
        pricePerGallon,
        regularPricePerGallon: Number(regularRaw.toFixed(2)),
        fuelGrade,
        originState: originCode,
        destState: destCode,
        period: eiaData.period || undefined,
        periodLabel: periodLabel || undefined,
        provenanceLabel: periodLabel
          ? `LIVE · EIA WEEKLY (${periodLabel}) · ${paddLabel}${gradeSuffix}`
          : `LIVE · EIA WEEKLY · ${paddLabel}${gradeSuffix}`,
      };
    }
  }

  return buildBaselineResponse({
    originState: originCode,
    destState: destCode,
    fuelGrade,
    configured: true,
    fetchedAt,
  });
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const q = getQueryParams(req);
  const originState = q.get('origin_state');
  const destState = q.get('dest_state');
  const rawGrade = (q.get('fuel_grade') ?? 'regular').toLowerCase();
  const fuelGrade: FuelGrade =
    rawGrade === 'midgrade' || rawGrade === 'premium' ? rawGrade : 'regular';
  const refresh = q.get('refresh') === '1' || q.get('refresh') === 'true';

  const result = await queryGasProxy({
    originState,
    destState,
    fuelGrade,
    refresh,
  });

  sendJson(res, 200, result);
}
