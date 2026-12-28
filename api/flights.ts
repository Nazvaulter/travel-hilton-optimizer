import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  ULCC_CARRIER_IDS,
  matchCarrierIdFromName,
} from '../src/data/airlineFees.ts';
import type {
  FlightsApiResponse,
  LiveFlightItinerary,
  PriceInsightLevel,
} from '../src/types/optimizer.ts';
import {
  normalizeMaxDurationMinutes,
  normalizeSerpApiStops,
  selectBudgetAndStandardSlots,
  serpApiStopsToMaxStops,
} from '../src/utils/flightStopFilter.ts';
import { getQueryParams, sendJson } from './_lib/http.ts';
import {
  checkSerpApiQuota,
  recordSerpApiSearchConsumed,
  type SerpQuotaPolicyConfig,
} from './_lib/serpQuotaGuard.ts';
import { SIX_HOURS_MS, getServerCached, setServerCached } from './_lib/serverCache.ts';

interface SerpApiFlightLeg {
  airline?: string;
  flight_number?: string;
  duration?: number;
  travel_class?: string;
  extensions?: string[];
  departure_airport?: { id?: string; time?: string };
  arrival_airport?: { id?: string; time?: string };
}

interface SerpApiLayover {
  duration?: number;
  id?: string;
  name?: string;
}

interface SerpApiFlightOption {
  flights?: SerpApiFlightLeg[];
  layovers?: SerpApiLayover[];
  total_duration?: number;
  price?: number;
  type?: string;
  extensions?: string[];
  departure_token?: string;
}

interface SerpApiFlightsRawResponse {
  error?: string;
  best_flights?: SerpApiFlightOption[];
  other_flights?: SerpApiFlightOption[];
  price_insights?: {
    lowest_price?: number;
    price_level?: string;
    typical_price_range?: [number, number];
  };
}

function normalizePriceLevel(raw?: string): PriceInsightLevel | null {
  if (!raw) return null;
  const lower = raw.toLowerCase();
  if (lower.includes('low')) return 'low';
  if (lower.includes('high')) return 'high';
  if (lower.includes('typical')) return 'typical';
  return null;
}

function normalizeIataList(raw: string): string {
  const codes = raw
    .split(',')
    .map((part) => part.trim().toUpperCase())
    .filter((code) => /^[A-Z]{3}$/.test(code));
  return Array.from(new Set(codes)).slice(0, 5).join(',');
}

function parseSerpApiFlightOption(
  option: SerpApiFlightOption,
  adults: 1 | 2,
  index: number,
  priceLevel: PriceInsightLevel | null,
  fallbackDepartureId: string,
  fallbackArrivalId: string,
): LiveFlightItinerary | null {
  const legs = Array.isArray(option.flights) ? option.flights : [];
  if (legs.length === 0) return null;
  const rawPrice = Number(option.price);
  if (!Number.isFinite(rawPrice) || rawPrice <= 0) return null;

  const primaryAirline = legs[0]?.airline?.trim() || 'Commercial Carrier';
  const carrierId = matchCarrierIdFromName(primaryAirline);
  const flightNumbers = legs
    .map((leg) => leg.flight_number?.trim())
    .filter((fn): fn is string => Boolean(fn));

  const departureAirportId =
    legs[0]?.departure_airport?.id?.trim().toUpperCase() ||
    (fallbackDepartureId.includes(',') ? undefined : fallbackDepartureId);
  const arrivalAirportId =
    legs[legs.length - 1]?.arrival_airport?.id?.trim().toUpperCase() ||
    (fallbackArrivalId.includes(',') ? undefined : fallbackArrivalId);

  const outboundDepartureTime = legs[0]?.departure_airport?.time?.trim() || undefined;
  const outboundArrivalTime =
    legs[legs.length - 1]?.arrival_airport?.time?.trim() || undefined;

  const layoverAirportIds = (option.layovers ?? [])
    .map((layover) => layover.id?.trim().toUpperCase())
    .filter((id): id is string => Boolean(id && /^[A-Z]{3}$/.test(id)));

  const departureToken = option.departure_token?.trim() || undefined;

  const stops = Math.max(0, legs.length - 1);
  const stopsLabel = stops === 0 ? 'Nonstop' : `${stops} ${stops === 1 ? 'stop' : 'stops'}`;

  const oneWayDurationMinutes =
    Number.isFinite(Number(option.total_duration)) && Number(option.total_duration) > 0
      ? Number(option.total_duration)
      : legs.reduce((sum, leg) => sum + (Number(leg.duration) || 0), 0) +
        (option.layovers ?? []).reduce((sum, l) => sum + (Number(l.duration) || 0), 0);

  const layoverMinutesOneWay = (option.layovers ?? []).reduce(
    (sum, layover) => sum + (Number(layover.duration) || 0),
    0,
  );
  const airMinutesOneWay = Math.max(20, oneWayDurationMinutes - layoverMinutesOneWay);

  const roundTripDurationHours = Number(((oneWayDurationMinutes * 2) / 60).toFixed(2));
  const roundTripAirHours = Number(((airMinutesOneWay * 2) / 60).toFixed(2));
  const roundTripLayoverHours = Number(((layoverMinutesOneWay * 2) / 60).toFixed(2));

  const totalPartyFareUsd = Math.round(rawPrice);
  const farePerPersonUsd = Number((rawPrice / adults).toFixed(2));

  const extensions = [
    ...(Array.isArray(option.extensions) ? option.extensions : []),
    ...legs.flatMap((leg) => (Array.isArray(leg.extensions) ? leg.extensions : [])),
  ].slice(0, 4);

  const isUlcc = ULCC_CARRIER_IDS.has(carrierId);
  const isBasicEconomy =
    isUlcc ||
    extensions.some((ext) => /basic\s*economy|no\s*(free\s*)?carry-on|overhead\s*bin/i.test(ext));

  return {
    id: `${departureAirportId || 'ORG'}-${arrivalAirportId || 'DST'}_${carrierId}_${index}_${flightNumbers.join('-') || rawPrice}`,
    bucket: isUlcc ? 'budget' : 'standard',
    carrierId,
    airlineName: primaryAirline,
    flightNumbers,
    departureAirportId,
    arrivalAirportId,
    departureAirportIata: departureAirportId,
    arrivalAirportIata: arrivalAirportId,
    outboundDepartureTime,
    outboundArrivalTime,
    layoverAirportIds: layoverAirportIds.length > 0 ? layoverAirportIds : undefined,
    departureToken,
    stops,
    stopsLabel,
    oneWayDurationMinutes,
    roundTripDurationHours,
    roundTripAirHours,
    roundTripLayoverHours,
    totalPartyFareUsd,
    farePerPersonUsd,
    isUlcc,
    isBasicEconomy,
    extensions,
    priceLevel,
  };
}

export async function queryFlightsProxy(params: {
  departureId: string;
  arrivalId: string;
  outboundDate: string;
  returnDate: string;
  adults: 1 | 2;
  travelClass?: number;
  stops?: number;
  maxDurationMinutes?: number;
  refresh?: boolean;
  allowReserve?: boolean;
  quotaPolicy?: SerpQuotaPolicyConfig;
  apiKey?: string;
  fetchImpl?: typeof fetch;
  nowMs?: number;
}): Promise<FlightsApiResponse> {
  const departureId = normalizeIataList(params.departureId);
  const arrivalId = normalizeIataList(params.arrivalId);
  const outboundDate = params.outboundDate.trim();
  const returnDate = params.returnDate.trim();
  const adults: 1 | 2 = params.adults === 1 ? 1 : 2;
  const travelClass =
    Number.isFinite(params.travelClass) && Number(params.travelClass) >= 1 && Number(params.travelClass) <= 4
      ? Math.round(Number(params.travelClass))
      : 1;
  const serpStops = normalizeSerpApiStops(params.stops);
  const maxAllowedStops = serpApiStopsToMaxStops(serpStops);
  const maxDurationMinutes = normalizeMaxDurationMinutes(params.maxDurationMinutes);
  const nowMs = params.nowMs ?? Date.now();
  const fetchedAt = new Date(nowMs).toISOString();
  const apiKey = (params.apiKey ?? process.env.SERPAPI_KEY ?? '').trim();

  if (!apiKey) {
    return {
      configured: false,
      status: 'unconfigured',
      message: 'SERPAPI_KEY is not configured; enter manual fares or open Google Flights.',
      fetchedAt,
      departureId,
      arrivalId,
      outboundDate,
      returnDate,
      adults,
      travelClass,
      stops: serpStops,
      maxDurationMinutes,
      budgetSlotNotice: null,
      priceInsights: null,
      budgetItineraries: [],
      standardItineraries: [],
      allItineraries: [],
    };
  }

  if (!departureId || !arrivalId || !outboundDate || !returnDate) {
    return {
      configured: true,
      status: 'error',
      message: 'Valid 3-letter origin/destination IATA codes and round-trip dates are required.',
      fetchedAt,
      departureId,
      arrivalId,
      outboundDate,
      returnDate,
      adults,
      travelClass,
      stops: serpStops,
      maxDurationMinutes,
      budgetSlotNotice: null,
      priceInsights: null,
      budgetItineraries: [],
      standardItineraries: [],
      allItineraries: [],
    };
  }

  const cacheKey = `flights:${departureId}:${arrivalId}:${outboundDate}:${returnDate}:${adults}:c${travelClass}:s${serpStops}:d${maxDurationMinutes}`;
  if (!params.refresh) {
    const cached = getServerCached<FlightsApiResponse>(cacheKey, nowMs);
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
      departureId,
      arrivalId,
      outboundDate,
      returnDate,
      adults,
      travelClass,
      stops: serpStops,
      maxDurationMinutes,
      budgetSlotNotice: null,
      priceInsights: null,
      budgetItineraries: [],
      standardItineraries: [],
      allItineraries: [],
    };
  }

  // Never send no_cache=true so SerpApi's built-in 1-hour cache stays free
  const searchParams = new URLSearchParams({
    engine: 'google_flights',
    type: '1',
    gl: 'us',
    hl: 'en',
    currency: 'USD',
    departure_id: departureId,
    arrival_id: arrivalId,
    outbound_date: outboundDate,
    return_date: returnDate,
    adults: String(adults),
    travel_class: String(travelClass),
    stops: String(serpStops),
    max_duration: String(maxDurationMinutes),
    api_key: apiKey,
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9500);

  try {
    const resp = await fetchImpl(`https://serpapi.com/search.json?${searchParams.toString()}`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });

    if (!resp.ok) {
      return {
        configured: true,
        status: 'error',
        message: `Google Flights upstream returned HTTP ${resp.status}.`,
        fetchedAt,
        departureId,
        arrivalId,
        outboundDate,
        returnDate,
        adults,
        travelClass,
        stops: serpStops,
        maxDurationMinutes,
        budgetSlotNotice: null,
        priceInsights: null,
        budgetItineraries: [],
        standardItineraries: [],
        allItineraries: [],
      };
    }

    const raw = (await resp.json()) as SerpApiFlightsRawResponse;
    if (raw.error) {
      return {
        configured: true,
        status: 'error',
        message: raw.error,
        fetchedAt,
        departureId,
        arrivalId,
        outboundDate,
        returnDate,
        adults,
        travelClass,
        stops: serpStops,
        maxDurationMinutes,
        budgetSlotNotice: null,
        priceInsights: null,
        budgetItineraries: [],
        standardItineraries: [],
        allItineraries: [],
      };
    }

    const insights = raw.price_insights ?? null;
    const priceLevel = normalizePriceLevel(insights?.price_level);

    const rawCombined = [
      ...(Array.isArray(raw.best_flights) ? raw.best_flights : []),
      ...(Array.isArray(raw.other_flights) ? raw.other_flights : []),
    ];

    const parsedOptions = rawCombined
      .map((opt, idx) =>
        parseSerpApiFlightOption(opt, adults, idx, priceLevel, departureId, arrivalId),
      )
      .filter((item): item is LiveFlightItinerary => item !== null);

    const slots = selectBudgetAndStandardSlots(parsedOptions, maxAllowedStops, maxDurationMinutes);

    const typicalRange: [number, number] | null =
      Array.isArray(insights?.typical_price_range) &&
      insights.typical_price_range.length >= 2 &&
      Number.isFinite(Number(insights.typical_price_range[0])) &&
      Number.isFinite(Number(insights.typical_price_range[1])) &&
      Number(insights.typical_price_range[0]) > 0 &&
      Number(insights.typical_price_range[1]) > 0
        ? [
            Math.round(Number(insights.typical_price_range[0])),
            Math.round(Number(insights.typical_price_range[1])),
          ]
        : null;

    const lowestInsightPrice =
      Number.isFinite(Number(insights?.lowest_price)) && Number(insights?.lowest_price) > 0
        ? Math.round(Number(insights?.lowest_price))
        : undefined;

    const result: FlightsApiResponse = {
      configured: true,
      status: 'ok',
      cached: false,
      fetchedAt,
      departureId,
      arrivalId,
      outboundDate,
      returnDate,
      adults,
      travelClass,
      stops: serpStops,
      maxDurationMinutes,
      budgetSlotNotice: slots.budgetSlotNotice,
      priceInsights:
        insights && (lowestInsightPrice !== undefined || priceLevel !== null || typicalRange !== null)
          ? {
              lowestPriceTotalUsd: lowestInsightPrice,
              priceLevel,
              typicalPriceRangeTotalUsd: typicalRange,
            }
          : null,
      budgetItineraries: slots.budgetItineraries,
      standardItineraries: slots.standardItineraries,
      allItineraries: slots.eligibleItineraries.slice(0, 40),
    };

    setServerCached(cacheKey, result, SIX_HOURS_MS, nowMs);
    recordSerpApiSearchConsumed(apiKey, nowMs);
    return result;
  } catch (err) {
    return {
      configured: true,
      status: 'error',
      message: err instanceof Error ? err.message : 'Unable to reach flights provider.',
      fetchedAt,
      departureId,
      arrivalId,
      outboundDate,
      returnDate,
      adults,
      travelClass,
      priceInsights: null,
      budgetItineraries: [],
      standardItineraries: [],
      allItineraries: [],
    };
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const q = getQueryParams(req);
  const departureId = q.get('departure_id') ?? '';
  const arrivalId = q.get('arrival_id') ?? '';
  const outboundDate = q.get('outbound_date') ?? '';
  const returnDate = q.get('return_date') ?? '';
  const adults: 1 | 2 = Number(q.get('adults')) === 1 ? 1 : 2;
  const travelClass = q.get('travel_class') ? Number(q.get('travel_class')) : 1;
  const stops = q.get('stops') !== null ? Number(q.get('stops')) : undefined;
  const maxDurationMinutes =
    q.get('max_duration') !== null ? Number(q.get('max_duration')) : undefined;
  const refresh = q.get('refresh') === '1' || q.get('refresh') === 'true';

  const result = await queryFlightsProxy({
    departureId,
    arrivalId,
    outboundDate,
    returnDate,
    adults,
    travelClass,
    stops,
    maxDurationMinutes,
    refresh,
  });

  const statusCode =
    result.code === 'WEEKLY_QUOTA_REACHED' || result.status === 'quota_reached' ? 429 : 200;
  sendJson(res, statusCode, result);
}
