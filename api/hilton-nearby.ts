import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  getHiltonBrandById,
  getHiltonHotelTierForBrand,
} from '../src/constants/hilton2026.ts';
import { haversineMiles, resolveLocalPlaceFallback } from '../src/data/usAirports.ts';
import { matchHiltonProperty } from '../src/utils/hiltonPropertyMatcher.ts';
import type {
  NearbyHiltonProperty,
  NearbyHiltonsApiResponse,
  NearbyHiltonSource,
} from '../src/types/optimizer.ts';
import { getQueryParams, sendJson } from './_lib/http.ts';
import { SEVEN_DAYS_MS, getServerCached, setServerCached } from './_lib/serverCache.ts';

export const GOOGLE_PLACES_TEXT_SEARCH_URL =
  'https://places.googleapis.com/v1/places:searchText';

export const GOOGLE_PLACES_FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.shortFormattedAddress',
  'places.formattedAddress',
  'places.location',
  'places.businessStatus',
  'places.googleMapsUri',
  'places.websiteUri',
  'places.rating',
  'places.userRatingCount',
  'places.editorialSummary',
  'places.primaryTypeDisplayName',
].join(',');

export const DEFAULT_NEARBY_RADIUS_METERS = 28000;
const MAX_RESULTS = 15;
const MAX_ACCEPTED_DISTANCE_MILES = 60;
const CURATED_REGION_MATCH_MILES = 35;

interface GooglePlaceItem {
  id?: string;
  displayName?: { text?: string };
  shortFormattedAddress?: string;
  formattedAddress?: string;
  location?: { latitude?: number; longitude?: number };
  businessStatus?: string;
  googleMapsUri?: string;
  websiteUri?: string;
  rating?: number;
  userRatingCount?: number;
  editorialSummary?: { text?: string };
  primaryTypeDisplayName?: { text?: string };
}

interface GooglePlacesSearchResponse {
  places?: GooglePlaceItem[];
  error?: { message?: string; code?: number; status?: string };
}

interface OverpassElement {
  type?: string;
  id?: number;
  lat?: number;
  lon?: number;
  center?: { lat?: number; lon?: number };
  tags?: Record<string, string>;
}

interface OverpassResponse {
  elements?: OverpassElement[];
}

interface CuratedPropertySeed {
  id: string;
  name: string;
  brandId: string;
  shortAddress: string;
  formattedAddress: string;
  lat: number;
  lng: number;
  rating: number | null;
  userRatingCount: number | null;
  editorialSummary: string;
  websiteUri: string;
}

const CURATED_REGIONS: Array<{
  id: string;
  label: string;
  centerLat: number;
  centerLng: number;
  properties: CuratedPropertySeed[];
}> = [
  {
    id: 'allentown_lehigh_valley',
    label: 'Allentown / Lehigh Valley, PA',
    centerLat: 40.6023,
    centerLng: -75.4714,
    properties: [
      {
        id: 'curated_hgi_abe',
        name: 'Hilton Garden Inn Allentown Bethlehem Airport',
        brandId: 'hilton_garden_inn',
        shortAddress: '1787 Airport Rd, Allentown, PA',
        formattedAddress: '1787 Airport Rd, Allentown, PA 18109, USA',
        lat: 40.6485,
        lng: -75.4328,
        rating: 4.3,
        userRatingCount: 840,
        editorialSummary:
          'Modern airport-corridor hotel minutes from ABE with on-site restaurant and indoor pool.',
        websiteUri: 'https://www.hilton.com/en/hotels/abegigi-hilton-garden-inn-allentown-bethlehem-airport/',
      },
      {
        id: 'curated_home2_abe',
        name: 'Home2 Suites by Hilton Allentown Bethlehem Airport',
        brandId: 'home2_suites',
        shortAddress: '2012 City Line Rd, Bethlehem, PA',
        formattedAddress: '2012 City Line Rd, Bethlehem, PA 18017, USA',
        lat: 40.6462,
        lng: -75.4241,
        rating: 4.4,
        userRatingCount: 510,
        editorialSummary:
          'Extended-stay all-suite hotel near ABE airport with kitchens and complimentary breakfast.',
        websiteUri: 'https://www.hilton.com/en/hotels/abebtht-home2-suites-allentown-bethlehem-airport/',
      },
      {
        id: 'curated_homewood_abe',
        name: 'Homewood Suites by Hilton Allentown-Bethlehem Airport',
        brandId: 'homewood_suites',
        shortAddress: '2031 Avenue C, Bethlehem, PA',
        formattedAddress: '2031 Avenue C, Bethlehem, PA 18017, USA',
        lat: 40.6451,
        lng: -75.4212,
        rating: 4.4,
        userRatingCount: 680,
        editorialSummary:
          'Residential-style suites near Lehigh Valley Intl Airport with hot breakfast included.',
        websiteUri: 'https://www.hilton.com/en/hotels/abeahhw-homewood-suites-allentown-bethlehem-airport/',
      },
      {
        id: 'curated_hampton_allentown',
        name: 'Hampton Inn & Suites Bethlehem',
        brandId: 'hampton',
        shortAddress: '200 Gateway Dr, Bethlehem, PA',
        formattedAddress: '200 Gateway Dr, Bethlehem, PA 18017, USA',
        lat: 40.6594,
        lng: -75.3832,
        rating: 4.3,
        userRatingCount: 620,
        editorialSummary:
          'Focused-service stay off Route 22 with complimentary hot breakfast and fitness center.',
        websiteUri: 'https://www.hilton.com/en/hotels/abebmhx-hampton-suites-bethlehem/',
      },
      {
        id: 'curated_hgi_allentown_west',
        name: 'Hilton Garden Inn Allentown West',
        brandId: 'hilton_garden_inn',
        shortAddress: '230 Sycamore Rd, Breinigsville, PA',
        formattedAddress: '230 Sycamore Rd, Breinigsville, PA 18031, USA',
        lat: 40.5747,
        lng: -75.6376,
        rating: 4.3,
        userRatingCount: 790,
        editorialSummary:
          'Suburban I-78 corridor property west of Allentown with dining, bar, and meeting rooms.',
        websiteUri: 'https://www.hilton.com/en/hotels/abewgi-hilton-garden-inn-allentown-west/',
      },
      {
        id: 'curated_homewood_fogelsville',
        name: 'Homewood Suites by Hilton Allentown-West/Fogelsville',
        brandId: 'homewood_suites',
        shortAddress: '7686 Industrial Blvd, Allentown, PA',
        formattedAddress: '7686 Industrial Blvd, Allentown, PA 18106, USA',
        lat: 40.5784,
        lng: -75.6331,
        rating: 4.5,
        userRatingCount: 540,
        editorialSummary:
          'All-suite extended-stay option near I-78 with full kitchens and evening social.',
        websiteUri: 'https://www.hilton.com/en/hotels/abewshw-homewood-suites-allentown-west-fogelsville/',
      },
      {
        id: 'curated_tru_easton',
        name: 'Tru by Hilton Easton',
        brandId: 'tru',
        shortAddress: '3825 William Penn Hwy, Easton, PA',
        formattedAddress: '3825 William Penn Hwy, Easton, PA 18045, USA',
        lat: 40.6744,
        lng: -75.2912,
        rating: 4.2,
        userRatingCount: 410,
        editorialSummary:
          'Streamlined essentials hotel in the eastern Lehigh Valley with lobby lounge and breakfast bar.',
        websiteUri: 'https://www.hilton.com/en/hotels/abeteru-tru-easton/',
      },
    ],
  },
  {
    id: 'bluffton_hilton_head',
    label: 'Bluffton / Hilton Head Island, SC',
    centerLat: 32.2371,
    centerLng: -80.8604,
    properties: [
      {
        id: 'curated_spark_bluffton',
        name: 'Spark by Hilton Bluffton',
        brandId: 'spark',
        shortAddress: '1150 Fording Island Rd, Bluffton, SC',
        formattedAddress: '1150 Fording Island Rd, Bluffton, SC 29910, USA',
        lat: 32.2564,
        lng: -80.8442,
        rating: 4.1,
        userRatingCount: 280,
        editorialSummary:
          'Practical essentials hotel along US-278 with bagel bar breakfast and quick bridge access.',
        websiteUri: 'https://www.hilton.com/en/search/?query=Spark+by+Hilton+Bluffton+SC',
      },
      {
        id: 'curated_hgi_hilton_head',
        name: 'Hilton Garden Inn Hilton Head',
        brandId: 'hilton_garden_inn',
        shortAddress: '1575 Fording Island Rd, Hilton Head Island, SC',
        formattedAddress: '1575 Fording Island Rd, Hilton Head Island, SC 29926, USA',
        lat: 32.2377,
        lng: -80.8105,
        rating: 4.3,
        userRatingCount: 1120,
        editorialSummary:
          'Intracoastal bridge-side hotel between Bluffton and Hilton Head with outdoor pool and grill.',
        websiteUri: 'https://www.hilton.com/en/hotels/hhhhigi-hilton-garden-inn-hilton-head/',
      },
      {
        id: 'curated_hampton_bluffton',
        name: 'Hampton Inn & Suites Bluffton-Sun City',
        brandId: 'hampton',
        shortAddress: '29 William Pope Dr, Bluffton, SC',
        formattedAddress: '29 William Pope Dr, Bluffton, SC 29909, USA',
        lat: 32.2905,
        lng: -80.9467,
        rating: 4.5,
        userRatingCount: 890,
        editorialSummary:
          'Quiet Lowcountry stay near Sun City with hot breakfast and easy I-95 / SAV corridor access.',
        websiteUri: 'https://www.hilton.com/en/hotels/savbshx-hampton-suites-bluffton-sun-city/',
      },
      {
        id: 'curated_home2_hhi',
        name: 'Home2 Suites by Hilton Hilton Head',
        brandId: 'home2_suites',
        shortAddress: '804 William Hilton Pkwy, Hilton Head Island, SC',
        formattedAddress: '804 William Hilton Pkwy, Hilton Head Island, SC 29928, USA',
        lat: 32.2145,
        lng: -80.7018,
        rating: 4.4,
        userRatingCount: 520,
        editorialSummary:
          'All-suite island property with kitchenettes, saltwater pool, and complimentary breakfast.',
        websiteUri: 'https://www.hilton.com/en/hotels/hhhhtht-home2-suites-hilton-head/',
      },
      {
        id: 'curated_hampton_hhi',
        name: 'Hampton Inn Hilton Head',
        brandId: 'hampton',
        shortAddress: '1 Dillon Rd, Hilton Head Island, SC',
        formattedAddress: '1 Dillon Rd, Hilton Head Island, SC 29926, USA',
        lat: 32.2121,
        lng: -80.7037,
        rating: 4.3,
        userRatingCount: 910,
        editorialSummary:
          'Mid-island Hampton near HHH airport and beaches with complimentary hot breakfast.',
        websiteUri: 'https://www.hilton.com/en/hotels/hhhhihx-hampton-hilton-head/',
      },
      {
        id: 'curated_hilton_beachfront_hhi',
        name: 'Hilton Beachfront Resort & Spa Hilton Head Island',
        brandId: 'hilton',
        shortAddress: '23 Ocean Ln, Hilton Head Island, SC',
        formattedAddress: '23 Ocean Ln, Hilton Head Island, SC 29928, USA',
        lat: 32.1778,
        lng: -80.7195,
        rating: 4.3,
        userRatingCount: 3450,
        editorialSummary:
          'Oceanfront Palmetto Dunes resort with beach access, spa, pools, and multiple dining venues.',
        websiteUri: 'https://www.hilton.com/en/hotels/hhhohhf-hilton-beachfront-resort-and-spa-hilton-head-island/',
      },
    ],
  },
];

export function buildNearbyCacheKey(lat: number, lng: number): string {
  return `hilton_nearby:${lat.toFixed(2)}:${lng.toFixed(2)}`;
}

function buildFallbackMapsUrl(name: string, address?: string | null): string {
  const q = address ? `${name}, ${address}` : name;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
}

function toNearbyHiltonProperty(params: {
  id: string;
  name: string;
  brandId: string;
  lat: number;
  lng: number;
  originLat: number;
  originLng: number;
  shortAddress?: string | null;
  formattedAddress?: string | null;
  rating?: number | null;
  userRatingCount?: number | null;
  editorialSummary?: string | null;
  primaryTypeDisplayName?: string | null;
  googleMapsUri?: string | null;
  websiteUri?: string | null;
  source: NearbyHiltonSource;
}): NearbyHiltonProperty {
  const brand = getHiltonBrandById(params.brandId);
  const tier = getHiltonHotelTierForBrand(brand.id);
  const rawMiles = haversineMiles(params.originLat, params.originLng, params.lat, params.lng);
  const distanceMiles = Number(Math.max(0.1, rawMiles).toFixed(1));

  return {
    id: params.id,
    name: params.name,
    brandId: brand.id,
    brandName: brand.name,
    basePointsPerDollar: brand.basePointsPerDollar,
    hotelTierId: tier.id,
    hotelTierLabel: tier.label,
    estimatedCashUsd: tier.midpointCashUsd,
    estimatedPointsPerNight: tier.midpointPoints,
    pointsRangeLabel: tier.pointsRangeLabel,
    shortAddress: params.shortAddress ?? null,
    formattedAddress: params.formattedAddress ?? null,
    lat: params.lat,
    lng: params.lng,
    distanceMiles,
    rating: typeof params.rating === 'number' && Number.isFinite(params.rating) ? params.rating : null,
    userRatingCount:
      typeof params.userRatingCount === 'number' && Number.isFinite(params.userRatingCount)
        ? Math.round(params.userRatingCount)
        : null,
    editorialSummary: params.editorialSummary?.trim() || null,
    primaryTypeDisplayName: params.primaryTypeDisplayName?.trim() || null,
    googleMapsUri:
      params.googleMapsUri?.trim() ||
      buildFallbackMapsUrl(params.name, params.shortAddress || params.formattedAddress),
    websiteUri: params.websiteUri?.trim() || null,
    source: params.source,
  };
}

function sortAndDedupProperties(properties: NearbyHiltonProperty[]): NearbyHiltonProperty[] {
  const sorted = [...properties].sort((a, b) => {
    if (a.distanceMiles !== b.distanceMiles) return a.distanceMiles - b.distanceMiles;
    const rA = a.rating ?? 0;
    const rB = b.rating ?? 0;
    if (rA !== rB) return rB - rA;
    return a.name.localeCompare(b.name);
  });

  const seenNames = new Set<string>();
  const deduped: NearbyHiltonProperty[] = [];
  for (const prop of sorted) {
    const norm = prop.name.toLowerCase().replace(/[^a-z0-9]+/g, '');
    if (seenNames.has(norm)) continue;
    seenNames.add(norm);
    deduped.push(prop);
    if (deduped.length >= MAX_RESULTS) break;
  }
  return deduped;
}

function getCuratedPropertiesForCoords(lat: number, lng: number): NearbyHiltonProperty[] | null {
  for (const region of CURATED_REGIONS) {
    const milesFromCenter = haversineMiles(lat, lng, region.centerLat, region.centerLng);
    if (milesFromCenter <= CURATED_REGION_MATCH_MILES) {
      const mapped = region.properties.map((seed) =>
        toNearbyHiltonProperty({
          id: seed.id,
          name: seed.name,
          brandId: seed.brandId,
          lat: seed.lat,
          lng: seed.lng,
          originLat: lat,
          originLng: lng,
          shortAddress: seed.shortAddress,
          formattedAddress: seed.formattedAddress,
          rating: seed.rating,
          userRatingCount: seed.userRatingCount,
          editorialSummary: seed.editorialSummary,
          primaryTypeDisplayName: 'Hotel',
          googleMapsUri: buildFallbackMapsUrl(seed.name, seed.shortAddress),
          websiteUri: seed.websiteUri,
          source: 'curated',
        }),
      );
      return sortAndDedupProperties(mapped);
    }
  }
  return null;
}

async function queryGooglePlacesNearby(params: {
  lat: number;
  lng: number;
  radiusMeters: number;
  apiKey: string;
  fetchImpl: typeof fetch;
}): Promise<{ ok: boolean; properties: NearbyHiltonProperty[]; errorMessage?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);

  try {
    // Strictly omit unsupported hotel filters (priceLevels, minRating)
    const requestBody = {
      textQuery: 'Hilton hotel',
      locationBias: {
        circle: {
          center: {
            latitude: params.lat,
            longitude: params.lng,
          },
          radius: params.radiusMeters,
        },
      },
      maxResultCount: MAX_RESULTS,
    };

    const resp = await params.fetchImpl(GOOGLE_PLACES_TEXT_SEARCH_URL, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': params.apiKey,
        'X-Goog-FieldMask': GOOGLE_PLACES_FIELD_MASK,
      },
      body: JSON.stringify(requestBody),
    });

    if (!resp.ok) {
      return {
        ok: false,
        properties: [],
        errorMessage: `Google Places returned HTTP ${resp.status}`,
      };
    }

    const raw = (await resp.json()) as GooglePlacesSearchResponse;
    if (raw.error) {
      return {
        ok: false,
        properties: [],
        errorMessage: raw.error.message || 'Google Places API error',
      };
    }

    const rawPlaces = Array.isArray(raw.places) ? raw.places : [];
    const matched: NearbyHiltonProperty[] = [];

    for (let i = 0; i < rawPlaces.length; i += 1) {
      const place = rawPlaces[i];
      // Filter to active properties (OPERATIONAL or unspecified)
      if (place.businessStatus && place.businessStatus !== 'OPERATIONAL') {
        continue;
      }

      const name = place.displayName?.text?.trim();
      if (!name) continue;

      const hiltonMatch = matchHiltonProperty({
        name,
        type: place.primaryTypeDisplayName?.text,
      });
      if (!hiltonMatch.isHilton || !hiltonMatch.brand) continue;
      const brand = hiltonMatch.brand;

      const pLat = place.location?.latitude;
      const pLng = place.location?.longitude;
      if (typeof pLat !== 'number' || typeof pLng !== 'number' || !Number.isFinite(pLat) || !Number.isFinite(pLng)) {
        continue;
      }

      const prop = toNearbyHiltonProperty({
        id: place.id?.trim() || `gplaces_${i}_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
        name,
        brandId: brand.id,
        lat: pLat,
        lng: pLng,
        originLat: params.lat,
        originLng: params.lng,
        shortAddress: place.shortFormattedAddress ?? null,
        formattedAddress: place.formattedAddress ?? null,
        rating: place.rating ?? null,
        userRatingCount: place.userRatingCount ?? null,
        editorialSummary: place.editorialSummary?.text ?? null,
        primaryTypeDisplayName: place.primaryTypeDisplayName?.text ?? null,
        googleMapsUri: place.googleMapsUri ?? null,
        websiteUri: place.websiteUri ?? null,
        source: 'google_places',
      });

      if (prop.distanceMiles <= MAX_ACCEPTED_DISTANCE_MILES) {
        matched.push(prop);
      }
    }

    return {
      ok: true,
      properties: sortAndDedupProperties(matched),
    };
  } catch (err) {
    return {
      ok: false,
      properties: [],
      errorMessage: err instanceof Error ? err.message : 'Unable to reach Google Places API',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function queryOverpassNearbyHiltons(params: {
  lat: number;
  lng: number;
  radiusMeters: number;
  fetchImpl: typeof fetch;
}): Promise<NearbyHiltonProperty[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  const hiltonRegex =
    'Hilton|Hampton|Home2|Homewood|DoubleTree|Embassy Suites|Curio|Tapestry|Canopy|Tru by|Spark by|Waldorf|Conrad|Signia|Tempo by|Motto by|LXR|LivSmart';
  const overpassQuery = `[out:json][timeout:5];(nwr["tourism"~"hotel|motel"]["name"~"${hiltonRegex}",i](around:${Math.round(
    params.radiusMeters,
  )},${params.lat},${params.lng});nwr["tourism"~"hotel|motel"]["brand"~"${hiltonRegex}",i](around:${Math.round(
    params.radiusMeters,
  )},${params.lat},${params.lng}););out center 25;`;

  try {
    const resp = await params.fetchImpl('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8',
        Accept: 'application/json',
        'User-Agent': 'TravelHiltonOptimizer/2.0 (hilton-nearby-proxy)',
      },
      body: `data=${encodeURIComponent(overpassQuery)}`,
    });

    if (!resp.ok) return [];
    const data = (await resp.json()) as OverpassResponse;
    const elements = Array.isArray(data.elements) ? data.elements : [];
    const results: NearbyHiltonProperty[] = [];

    for (const el of elements) {
      const tags = el.tags ?? {};
      const name = tags.name?.trim() || tags.brand?.trim();
      if (!name) continue;

      const hiltonMatch = matchHiltonProperty({
        name: `${name} ${tags.brand ?? ''}`.trim(),
      });
      if (!hiltonMatch.isHilton || !hiltonMatch.brand) continue;
      const brand = hiltonMatch.brand;

      const pLat = typeof el.lat === 'number' ? el.lat : el.center?.lat;
      const pLng = typeof el.lon === 'number' ? el.lon : el.center?.lon;
      if (typeof pLat !== 'number' || typeof pLng !== 'number') continue;

      const street = [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ');
      const cityState = [tags['addr:city'], tags['addr:state']].filter(Boolean).join(', ');
      const shortAddress = [street, cityState].filter(Boolean).join(', ') || null;

      results.push(
        toNearbyHiltonProperty({
          id: `osm_${el.type ?? 'node'}_${el.id ?? results.length}`,
          name,
          brandId: brand.id,
          lat: pLat,
          lng: pLng,
          originLat: params.lat,
          originLng: params.lng,
          shortAddress,
          formattedAddress: shortAddress,
          rating: null,
          userRatingCount: null,
          editorialSummary: null,
          primaryTypeDisplayName: 'Hotel',
          googleMapsUri: buildFallbackMapsUrl(name, shortAddress),
          websiteUri: tags.website || tags['contact:website'] || null,
          source: 'overpass',
        }),
      );
    }

    return sortAndDedupProperties(results);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function queryHiltonNearbyProxy(params: {
  lat?: number;
  lng?: number;
  city?: string;
  radiusMeters?: number;
  refresh?: boolean;
  apiKey?: string;
  enableOverpassFallback?: boolean;
  fetchImpl?: typeof fetch;
  nowMs?: number;
}): Promise<NearbyHiltonsApiResponse> {
  const nowMs = params.nowMs ?? Date.now();
  const fetchedAt = new Date(nowMs).toISOString();
  const cityLabel = (params.city ?? '').trim();
  const radiusMeters = Math.min(
    50000,
    Math.max(5000, Math.round(params.radiusMeters ?? DEFAULT_NEARBY_RADIUS_METERS)),
  );

  let lat = params.lat;
  let lng = params.lng;

  if (
    typeof lat !== 'number' ||
    typeof lng !== 'number' ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng)
  ) {
    const local = cityLabel ? resolveLocalPlaceFallback(cityLabel) : null;
    if (local) {
      lat = local.lat;
      lng = local.lng;
    }
  }

  if (
    typeof lat !== 'number' ||
    typeof lng !== 'number' ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng)
  ) {
    return {
      status: 'error',
      source: 'curated',
      configured: Boolean((params.apiKey ?? process.env.GOOGLE_PLACES_API_KEY ?? '').trim()),
      fetchedAt,
      city: cityLabel,
      lat: 0,
      lng: 0,
      radiusMeters,
      message: 'Valid destination coordinates (lat, lng) or a recognized U.S. city are required.',
      properties: [],
    };
  }

  const cacheKey = buildNearbyCacheKey(lat, lng);
  if (!params.refresh) {
    const cached = getServerCached<NearbyHiltonsApiResponse>(cacheKey, nowMs);
    if (cached) {
      return { ...cached, cached: true };
    }
  }

  const apiKey = (params.apiKey ?? process.env.GOOGLE_PLACES_API_KEY ?? '').trim();
  const fetchImpl = params.fetchImpl ?? fetch;
  const configured = Boolean(apiKey);
  let primaryError: string | undefined;

  if (apiKey) {
    const placesRes = await queryGooglePlacesNearby({
      lat,
      lng,
      radiusMeters,
      apiKey,
      fetchImpl,
    });
    if (placesRes.ok && placesRes.properties.length > 0) {
      const response: NearbyHiltonsApiResponse = {
        status: 'ok',
        source: 'google_places',
        configured: true,
        cached: false,
        fetchedAt,
        city: cityLabel,
        lat,
        lng,
        radiusMeters,
        properties: placesRes.properties,
      };
      setServerCached(cacheKey, response, SEVEN_DAYS_MS, nowMs);
      return response;
    }
    primaryError = placesRes.errorMessage;
  }

  // Fallback 1: Curated defaults for Bluffton/Hilton Head and Allentown/Lehigh Valley
  const curated = getCuratedPropertiesForCoords(lat, lng);
  if (curated && curated.length > 0) {
    const response: NearbyHiltonsApiResponse = {
      status: 'ok',
      source: 'curated',
      configured,
      cached: false,
      fetchedAt,
      city: cityLabel,
      lat,
      lng,
      radiusMeters,
      message: primaryError
        ? `Using curated regional Hiltons (${primaryError}).`
        : configured
          ? 'Using curated regional Hiltons.'
          : 'Curated local Hiltons (set GOOGLE_PLACES_API_KEY for live Google Places directory).',
      properties: curated,
    };
    setServerCached(cacheKey, response, SEVEN_DAYS_MS, nowMs);
    return response;
  }

  // Fallback 2: Optional OpenStreetMap Overpass query by radius for any other U.S. city
  if (params.enableOverpassFallback !== false) {
    const overpassProps = await queryOverpassNearbyHiltons({
      lat,
      lng,
      radiusMeters,
      fetchImpl,
    });
    if (overpassProps.length > 0) {
      const response: NearbyHiltonsApiResponse = {
        status: 'ok',
        source: 'overpass',
        configured,
        cached: false,
        fetchedAt,
        city: cityLabel,
        lat,
        lng,
        radiusMeters,
        message: primaryError
          ? `Using OpenStreetMap Hilton directory (${primaryError}).`
          : 'OpenStreetMap nearby Hilton directory (0 API credits).',
        properties: overpassProps,
      };
      setServerCached(cacheKey, response, SEVEN_DAYS_MS, nowMs);
      return response;
    }
  }

  // Fallback 3: Empty curated response so UI seamlessly offers 4-tier offline estimates
  const emptyResponse: NearbyHiltonsApiResponse = {
    status: 'ok',
    source: 'curated',
    configured,
    cached: false,
    fetchedAt,
    city: cityLabel,
    lat,
    lng,
    radiusMeters,
    message: primaryError
      ? `Nearby directory unavailable (${primaryError}); use Tier Quick-Estimate below or Check Live Rate.`
      : 'No nearby Hilton properties found in fallback directory; use Tier Quick-Estimate below or Check Live Rate.',
    properties: [],
  };
  return emptyResponse;
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const q = getQueryParams(req);
  const rawLat = q.get('lat');
  const rawLng = q.get('lng');
  const lat = rawLat !== null && rawLat.trim() !== '' ? Number(rawLat) : undefined;
  const lng = rawLng !== null && rawLng.trim() !== '' ? Number(rawLng) : undefined;
  const city = q.get('city') ?? '';
  const refresh = q.get('refresh') === '1' || q.get('refresh') === 'true';

  const result = await queryHiltonNearbyProxy({
    lat,
    lng,
    city,
    refresh,
  });

  const statusCode = result.status === 'error' ? 400 : 200;
  sendJson(res, statusCode, result);
}
