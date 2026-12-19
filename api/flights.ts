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
import { getQueryParams, sendJson } from './_lib/http.ts';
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

function parseSerpApiFlightOption(
  option: SerpApiFlightOption,
  adults: 1 | 2,
  index: number,
  priceLevel: PriceInsightLevel | null,
): Omit<LiveFlightItinerary, 'bucket'> | null {
  const legs = Array.isArray(option.flights) ? option.flights : [];
  if (legs.length === 0) return null;
  const rawPrice = Number(option.price);
  if (!Number.isFinite(rawPrice) || rawPrice <= 0) return null;

  const primaryAirline = legs[0]?.airline?.trim() || 'Commercial Carrier';
  const carrierId = matchCarrierIdFromName(primaryAirline);
  const flightNumbers = legs
    .map((leg) => leg.flight_number?.trim())
    .filter((fn): fn is string => Boolean(fn));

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

  // SerpApi initial type=1 response reports outbound total_duration and total party round-trip price.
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
    id: `${carrierId}_${index}_${flightNumbers.join('-') || rawPrice}`,
    carrierId,
    airlineName: primaryAirline,
    flightNumbers,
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
  refresh?: boolean;
  apiKey?: string;
  fetchImpl?: typeof fetch;
  nowMs?: number;
}): Promise<FlightsApiResponse> {
  const departureId = params.departureId.trim().toUpperCase();
  const arrivalId = params.arrivalId.trim().toUpperCase();
  const outboundDate = params.outboundDate.trim();
  const returnDate = params.returnDate.trim();
  const adults: 1 | 2 = params.adults === 1 ? 1 : 2;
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
      priceInsights: null,
      budgetItineraries: [],
      standardItineraries: [],
    };
  }

  if (!/^[A-Z]{3}$/.test(departureId) || !/^[A-Z]{3}$/.test(arrivalId) || !outboundDate || !returnDate) {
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
      priceInsights: null,
      budgetItineraries: [],
      standardItineraries: [],
    };
  }

  const cacheKey = `flights:${departureId}:${arrivalId}:${outboundDate}:${returnDate}:${adults}`;
  if (!params.refresh) {
    const cached = getServerCached<FlightsApiResponse>(cacheKey, nowMs);
    if (cached) {
      return { ...cached, cached: true };
    }
  }

  const fetchImpl = params.fetchImpl ?? fetch;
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
    api_key: apiKey,
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);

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
        priceInsights: null,
        budgetItineraries: [],
        standardItineraries: [],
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
        priceInsights: null,
        budgetItineraries: [],
        standardItineraries: [],
      };
    }

    const insights = raw.price_insights ?? null;
    const priceLevel = normalizePriceLevel(insights?.price_level);

    const rawCombined = [
      ...(Array.isArray(raw.best_flights) ? raw.best_flights : []),
      ...(Array.isArray(raw.other_flights) ? raw.other_flights : []),
    ];

    const parsedOptions = rawCombined
      .map((opt, idx) => parseSerpApiFlightOption(opt, adults, idx, priceLevel))
      .filter((item): item is Omit<LiveFlightItinerary, 'bucket'> => item !== null);

    // Budget bucket: prioritize ULCCs first, then basic-economy / lowest fares
    const ulccOptions = parsedOptions
      .filter((o) => o.isUlcc)
      .sort((a, b) => a.farePerPersonUsd - b.farePerPersonUsd);
    const basicLegacyOptions = parsedOptions
      .filter((o) => !o.isUlcc)
      .sort((a, b) => a.farePerPersonUsd - b.farePerPersonUsd);

    const budgetPool = [...ulccOptions];
    for (const candidate of basicLegacyOptions) {
      if (budgetPool.length >= 5) break;
      if (ulccOptions.length < 3 || candidate.isBasicEconomy) {
        budgetPool.push({ ...candidate, isBasicEconomy: true });
      }
    }

    const budgetItineraries: LiveFlightItinerary[] = budgetPool
      .slice(0, 5)
      .map((item) => ({ ...item, bucket: 'budget' }));

    // Standard bucket: legacy / full-service carriers
    const standardItineraries: LiveFlightItinerary[] = parsedOptions
      .filter((o) => !o.isUlcc)
      .slice(0, 5)
      .map((item) => ({ ...item, bucket: 'standard' }));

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
      priceInsights: insights
        ? {
            lowestPriceTotalUsd: Number.isFinite(Number(insights.lowest_price))
              ? Number(insights.lowest_price)
              : undefined,
            priceLevel,
            typicalPriceRangeTotalUsd: Array.isArray(insights.typical_price_range)
              ? [
                  Number(insights.typical_price_range[0]) || 0,
                  Number(insights.typical_price_range[1]) || 0,
                ]
              : null,
          }
        : null,
      budgetItineraries,
      standardItineraries,
    };

    setServerCached(cacheKey, result, SIX_HOURS_MS, nowMs);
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
      priceInsights: null,
      budgetItineraries: [],
      standardItineraries: [],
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
  const refresh = q.get('refresh') === '1' || q.get('refresh') === 'true';

  const result = await queryFlightsProxy({
    departureId,
    arrivalId,
    outboundDate,
    returnDate,
    adults,
    refresh,
  });

  sendJson(res, 200, result);
}
