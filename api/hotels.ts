import type { IncomingMessage, ServerResponse } from 'node:http';
import type { HotelsApiResponse, LiveHotelProperty } from '../src/types/optimizer.ts';
import { matchHiltonProperty } from '../src/utils/hiltonPropertyMatcher.ts';
import { getQueryParams, sendJson } from './_lib/http.ts';
import {
  checkSerpApiQuota,
  recordSerpApiSearchConsumed,
  type SerpQuotaPolicyConfig,
} from './_lib/serpQuotaGuard.ts';
import { SIX_HOURS_MS, getServerCached, setServerCached } from './_lib/serverCache.ts';

interface SerpApiHotelRateBlock {
  lowest?: string;
  extracted_lowest?: number;
  extracted_before_taxes_fees?: number;
}

interface SerpApiHotelProperty {
  name?: string;
  type?: string;
  link?: string;
  overall_rating?: number;
  reviews?: number;
  rate_per_night?: SerpApiHotelRateBlock;
  total_rate?: SerpApiHotelRateBlock;
}

interface SerpApiHotelsRawResponse {
  error?: string;
  properties?: SerpApiHotelProperty[];
}

function diffNights(checkInDate: string, checkOutDate: string): number {
  const start = new Date(`${checkInDate}T00:00:00Z`).getTime();
  const end = new Date(`${checkOutDate}T00:00:00Z`).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 1;
  return Math.max(1, Math.round((end - start) / (24 * 60 * 60 * 1000)));
}

export async function queryHotelsProxy(params: {
  destination: string;
  propertyName?: string;
  checkInDate: string;
  checkOutDate: string;
  adults: 1 | 2;
  refresh?: boolean;
  allowReserve?: boolean;
  quotaPolicy?: SerpQuotaPolicyConfig;
  apiKey?: string;
  fetchImpl?: typeof fetch;
  nowMs?: number;
}): Promise<HotelsApiResponse> {
  const destination = params.destination.trim();
  const propertyName = (params.propertyName ?? '').trim();
  const checkInDate = params.checkInDate.trim();
  const checkOutDate = params.checkOutDate.trim();
  const adults: 1 | 2 = params.adults === 1 ? 1 : 2;
  const nowMs = params.nowMs ?? Date.now();
  const fetchedAt = new Date(nowMs).toISOString();
  const apiKey = (params.apiKey ?? process.env.SERPAPI_KEY ?? '').trim();

  if (!apiKey) {
    return {
      configured: false,
      status: 'unconfigured',
      message: 'SERPAPI_KEY is not configured; enter manual hotel rate or check Hilton.com.',
      fetchedAt,
      destination,
      checkInDate,
      checkOutDate,
      adults,
      properties: [],
    };
  }

  if (!destination || !checkInDate || !checkOutDate) {
    return {
      configured: true,
      status: 'error',
      message: 'Destination, check-in date, and check-out date are required.',
      fetchedAt,
      destination,
      checkInDate,
      checkOutDate,
      adults,
      properties: [],
    };
  }

  const cacheKey = propertyName
    ? `hotels:${destination.toLowerCase()}:${propertyName.toLowerCase()}:${checkInDate}:${checkOutDate}:${adults}`
    : `hotels:${destination.toLowerCase()}:${checkInDate}:${checkOutDate}:${adults}`;
  if (!params.refresh) {
    const cached = getServerCached<HotelsApiResponse>(cacheKey, nowMs);
    if (cached) {
      return { ...cached, cached: true };
    }
  }

  const fetchImpl = params.fetchImpl ?? fetch;

  // Enforce shared weekly SerpApi quota BEFORE any non-cached upstream call
  const quotaDecision = await checkSerpApiQuota({
    apiKey,
    fetchImpl,
    nowMs,
    policy: {
      ...params.quotaPolicy,
      allowReserve: params.allowReserve ?? params.quotaPolicy?.allowReserve,
    },
  });
  if (!quotaDecision.allowed && quotaDecision.quotaExceeded) {
    return {
      ...quotaDecision.quotaExceeded,
      configured: true,
      status: 'quota_reached',
      fetchedAt,
      destination,
      checkInDate,
      checkOutDate,
      adults,
      properties: [],
    };
  }

  // Never send no_cache=true so SerpApi's built-in 1-hour cache stays free
  const queryText = propertyName ? `${propertyName} ${destination}` : `Hilton ${destination}`;
  const searchParams = new URLSearchParams({
    engine: 'google_hotels',
    q: queryText,
    check_in_date: checkInDate,
    check_out_date: checkOutDate,
    adults: String(adults),
    gl: 'us',
    hl: 'en',
    currency: 'USD',
    api_key: apiKey,
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  const nights = diffNights(checkInDate, checkOutDate);

  try {
    const resp = await fetchImpl(`https://serpapi.com/search.json?${searchParams.toString()}`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });

    if (!resp.ok) {
      return {
        configured: true,
        status: 'error',
        message: `Google Hotels upstream returned HTTP ${resp.status}.`,
        fetchedAt,
        destination,
        checkInDate,
        checkOutDate,
        adults,
        properties: [],
      };
    }

    const raw = (await resp.json()) as SerpApiHotelsRawResponse;
    if (raw.error) {
      return {
        configured: true,
        status: 'error',
        message: raw.error,
        fetchedAt,
        destination,
        checkInDate,
        checkOutDate,
        adults,
        properties: [],
      };
    }

    const rawProps = Array.isArray(raw.properties) ? raw.properties : [];
    const properties: LiveHotelProperty[] = [];

    rawProps.forEach((prop, idx) => {
      const name = prop.name?.trim();
      if (!name) return;
      const hiltonMatch = matchHiltonProperty({ name, type: prop.type });
      if (!hiltonMatch.isHilton || !hiltonMatch.brand) return;
      const brand = hiltonMatch.brand;

      const perNightBeforeTax = Number(prop.rate_per_night?.extracted_before_taxes_fees);
      const perNightLowest = Number(prop.rate_per_night?.extracted_lowest);
      const totalBeforeTax = Number(prop.total_rate?.extracted_before_taxes_fees);
      const totalLowest = Number(prop.total_rate?.extracted_lowest);

      let nightlyRateUsd = 0;
      if (Number.isFinite(perNightBeforeTax) && perNightBeforeTax > 0) {
        nightlyRateUsd = Math.round(perNightBeforeTax);
      } else if (Number.isFinite(perNightLowest) && perNightLowest > 0) {
        nightlyRateUsd = Math.round(perNightLowest);
      } else if (Number.isFinite(totalBeforeTax) && totalBeforeTax > 0) {
        nightlyRateUsd = Math.round(totalBeforeTax / nights);
      } else if (Number.isFinite(totalLowest) && totalLowest > 0) {
        nightlyRateUsd = Math.round(totalLowest / nights);
      }

      if (nightlyRateUsd <= 0) return;

      properties.push({
        id: `hotel_${idx}_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
        name,
        brandId: brand.id,
        brandName: brand.name,
        basePointsPerDollar: brand.basePointsPerDollar,
        nightlyRateUsd,
        totalStayUsd:
          Number.isFinite(totalLowest) && totalLowest > 0 ? Math.round(totalLowest) : null,
        overallRating: Number.isFinite(Number(prop.overall_rating))
          ? Number(prop.overall_rating)
          : null,
        reviews: Number.isFinite(Number(prop.reviews)) ? Number(prop.reviews) : null,
        link: prop.link?.trim() || undefined,
      });
    });

    const result: HotelsApiResponse = {
      configured: true,
      status: 'ok',
      cached: false,
      fetchedAt,
      destination,
      checkInDate,
      checkOutDate,
      adults,
      properties: properties.slice(0, 6),
    };

    setServerCached(cacheKey, result, SIX_HOURS_MS, nowMs);
    recordSerpApiSearchConsumed(apiKey, nowMs);
    return result;
  } catch (err) {
    return {
      configured: true,
      status: 'error',
      message: err instanceof Error ? err.message : 'Unable to reach hotels provider.',
      fetchedAt,
      destination,
      checkInDate,
      checkOutDate,
      adults,
      properties: [],
    };
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const q = getQueryParams(req);
  const destination = q.get('destination') ?? '';
  const propertyName = q.get('property_name') ?? undefined;
  const checkInDate = q.get('check_in_date') ?? '';
  const checkOutDate = q.get('check_out_date') ?? '';
  const adults: 1 | 2 = Number(q.get('adults')) === 1 ? 1 : 2;
  const refresh = q.get('refresh') === '1' || q.get('refresh') === 'true';

  const result = await queryHotelsProxy({
    destination,
    propertyName,
    checkInDate,
    checkOutDate,
    adults,
    refresh,
  });

  const statusCode =
    result.code === 'WEEKLY_QUOTA_REACHED' || result.status === 'quota_reached' ? 429 : 200;
  sendJson(res, statusCode, result);
}
