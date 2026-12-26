import { beforeEach, describe, expect, it } from 'vitest';
import { clearServerCache } from '../api/_lib/serverCache.ts';
import {
  GOOGLE_PLACES_FIELD_MASK,
  GOOGLE_PLACES_TEXT_SEARCH_URL,
  queryHiltonNearbyProxy,
} from '../api/hilton-nearby.ts';
import {
  HILTON_2026_BRANDS,
  HILTON_BRAND_TO_HOTEL_TIER,
  HILTON_HOTEL_TIERS,
  detectHiltonBrandFromPropertyName,
  getHiltonBrandById,
  getHiltonHotelTierForBrand,
} from '../src/constants/hilton2026.ts';
import {
  matchHiltonProperty,
  shouldShowTierEstimateSanityHint,
} from '../src/utils/hiltonPropertyMatcher.ts';

describe('Hilton 2026 4-Tier Brand Cash & Points Defaults + Earn Rates', () => {
  it('maps every Hilton brand to one of the 4 hotel tiers with exact cash midpoints and points ranges', () => {
    for (const brand of HILTON_2026_BRANDS) {
      expect(HILTON_BRAND_TO_HOTEL_TIER[brand.id]).toBeDefined();
      const tier = getHiltonHotelTierForBrand(brand.id);
      expect(['essentials', 'midscale', 'upscale', 'luxury']).toContain(tier.id);
    }

    // Essentials: ~$145/nt, 20,000-35,000 pts/nt (midpoint 27,500)
    expect(HILTON_HOTEL_TIERS.essentials.midpointCashUsd).toBe(145);
    expect(HILTON_HOTEL_TIERS.essentials.pointsMin).toBe(20000);
    expect(HILTON_HOTEL_TIERS.essentials.pointsMax).toBe(35000);
    expect(HILTON_HOTEL_TIERS.essentials.midpointPoints).toBe(27500);
    for (const id of ['spark', 'tru', 'home2_suites', 'hampton', 'livsmart_studios']) {
      expect(getHiltonHotelTierForBrand(id).id).toBe('essentials');
    }
    expect(getHiltonBrandById('hampton').basePointsPerDollar).toBe(10);
    expect(getHiltonBrandById('spark').basePointsPerDollar).toBe(5);
    expect(getHiltonBrandById('tru').basePointsPerDollar).toBe(5);
    expect(getHiltonBrandById('home2_suites').basePointsPerDollar).toBe(5);
    expect(getHiltonBrandById('livsmart_studios').basePointsPerDollar).toBe(3);

    // Midscale / Extended: ~$190/nt, 35,000-55,000 pts/nt (midpoint 45,000)
    expect(HILTON_HOTEL_TIERS.midscale.midpointCashUsd).toBe(190);
    expect(HILTON_HOTEL_TIERS.midscale.pointsMin).toBe(35000);
    expect(HILTON_HOTEL_TIERS.midscale.pointsMax).toBe(55000);
    expect(HILTON_HOTEL_TIERS.midscale.midpointPoints).toBe(45000);
    for (const id of ['hilton_garden_inn', 'homewood_suites', 'embassy_suites']) {
      expect(getHiltonHotelTierForBrand(id).id).toBe('midscale');
    }
    expect(getHiltonBrandById('hilton_garden_inn').basePointsPerDollar).toBe(10);
    expect(getHiltonBrandById('embassy_suites').basePointsPerDollar).toBe(10);
    expect(getHiltonBrandById('homewood_suites').basePointsPerDollar).toBe(5);

    // Full-Service / Upscale: ~$255/nt, 55,000-80,000 pts/nt (midpoint 67,500)
    expect(HILTON_HOTEL_TIERS.upscale.midpointCashUsd).toBe(255);
    expect(HILTON_HOTEL_TIERS.upscale.pointsMin).toBe(55000);
    expect(HILTON_HOTEL_TIERS.upscale.pointsMax).toBe(80000);
    expect(HILTON_HOTEL_TIERS.upscale.midpointPoints).toBe(67500);
    for (const id of ['hilton', 'doubletree', 'curio', 'canopy', 'tapestry', 'tempo', 'motto']) {
      expect(getHiltonHotelTierForBrand(id).id).toBe('upscale');
      expect(getHiltonBrandById(id).basePointsPerDollar).toBe(10);
    }

    // Luxury / Elite: ~$650/nt, 95,000-150,000 pts/nt (midpoint 120,000)
    expect(HILTON_HOTEL_TIERS.luxury.midpointCashUsd).toBe(650);
    expect(HILTON_HOTEL_TIERS.luxury.pointsMin).toBe(95000);
    expect(HILTON_HOTEL_TIERS.luxury.pointsMax).toBe(150000);
    expect(HILTON_HOTEL_TIERS.luxury.midpointPoints).toBe(120000);
    for (const id of ['waldorf_astoria', 'conrad', 'lxr', 'signia', 'slh']) {
      expect(getHiltonHotelTierForBrand(id).id).toBe('luxury');
      expect(getHiltonBrandById(id).basePointsPerDollar).toBe(10);
    }
    expect(getHiltonBrandById('slh').excludesAwardFolioEarn).toBe(true);
  });

  it('detects Hilton brands accurately including SLH and 3x/5x reduced-earn brands', () => {
    expect(detectHiltonBrandFromPropertyName('LivSmart Studios by Hilton Kokomo')?.id).toBe(
      'livsmart_studios',
    );
    expect(detectHiltonBrandFromPropertyName('Homewood Suites by Hilton Allentown')?.id).toBe(
      'homewood_suites',
    );
    expect(detectHiltonBrandFromPropertyName('Small Luxury Hotels of the World — The Drake')?.id).toBe(
      'slh',
    );
    expect(detectHiltonBrandFromPropertyName('Waldorf Astoria Beverly Hills')?.id).toBe(
      'waldorf_astoria',
    );
    expect(detectHiltonBrandFromPropertyName('Marriott Downtown Allentown')).toBeNull();
  });

  it('rejects non-Hilton Hilton Head rentals/resorts in shared matcher and triggers tier-estimate sanity hint only on midpoint defaults outside 0.25c-1.20c', () => {
    // Non-Hilton Hilton Head properties must fail matchHiltonProperty
    expect(matchHiltonProperty({ name: 'Hilton Head Beach & Tennis Resort' }).isHilton).toBe(false);
    expect(matchHiltonProperty({ name: '2BR Oceanfront Condo in Hilton Head Island' }).isHilton).toBe(false);
    expect(matchHiltonProperty({ name: 'The Westin Hilton Head Island Resort & Spa' }).isHilton).toBe(false);
    expect(matchHiltonProperty({ name: 'Vacation Rental near Hilton Garden Inn' }).isHilton).toBe(false);
    expect(
      matchHiltonProperty({ name: 'Hilton Garden Inn Hilton Head', type: 'vacation rental' }).isHilton,
    ).toBe(false);

    // Real Hilton properties in Hilton Head pass
    expect(
      matchHiltonProperty({ name: 'Hilton Beachfront Resort & Spa Hilton Head Island' }).brand?.id,
    ).toBe('hilton');
    expect(matchHiltonProperty({ name: 'Hilton Garden Inn Hilton Head' }).brand?.id).toBe(
      'hilton_garden_inn',
    );
    expect(matchHiltonProperty({ name: 'Home2 Suites by Hilton Hilton Head' }).brand?.id).toBe(
      'home2_suites',
    );

    // Tier-estimate sanity hint triggers ONLY on brand-tier midpoint defaults when CPP <0.25c or >1.20c
    expect(
      shouldShowTierEstimateSanityHint({ pointsPerNight: 45000, impliedCppUsd: 0.0021, nightlyCashRate: 110 }),
    ).toBe(true);
    expect(
      shouldShowTierEstimateSanityHint({ pointsPerNight: 67500, impliedCppUsd: 0.0135, nightlyCashRate: 950 }),
    ).toBe(true);
    expect(
      shouldShowTierEstimateSanityHint({ pointsPerNight: 120000, impliedCppUsd: 0.0018, nightlyCashRate: 240 }),
    ).toBe(true);
    // Normal CPP on a midpoint does NOT trigger
    expect(
      shouldShowTierEstimateSanityHint({ pointsPerNight: 45000, impliedCppUsd: 0.0042, nightlyCashRate: 190 }),
    ).toBe(false);
    // Custom (non-midpoint) points rate NEVER triggers even at extreme CPP
    expect(
      shouldShowTierEstimateSanityHint({ pointsPerNight: 50000, impliedCppUsd: 0.0015, nightlyCashRate: 90 }),
    ).toBe(false);
    expect(
      shouldShowTierEstimateSanityHint({ pointsPerNight: 40000, impliedCppUsd: 0.015, nightlyCashRate: 650 }),
    ).toBe(false);
  });
});

describe('/api/hilton-nearby Serverless Proxy & Client Cache', () => {
  beforeEach(() => {
    clearServerCache();
  });

  it('calls Google Places API (New) with exact field mask, omits unsupported filters, filters active Hiltons, sorts by proximity, and caches by rounded coordinates', async () => {
    let fetchCount = 0;
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: Record<string, unknown> = {};
    let capturedUrl = '';

    const mockFetch: typeof fetch = async (input, init) => {
      fetchCount += 1;
      capturedUrl = String(input);
      const rawHeaders = init?.headers as Record<string, string> | undefined;
      capturedHeaders = rawHeaders ?? {};
      capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;

      return new Response(
        JSON.stringify({
          places: [
            {
              id: 'p_far_waldorf',
              displayName: { text: 'Waldorf Astoria Park City' },
              shortFormattedAddress: '2100 Frostwood Dr, Park City, UT',
              formattedAddress: '2100 Frostwood Dr, Park City, UT 84098, USA',
              location: { latitude: 40.6845, longitude: -111.5535 }, // ~21 mi from SLC
              businessStatus: 'OPERATIONAL',
              googleMapsUri: 'https://maps.google.com/?cid=101',
              websiteUri: 'https://www.hilton.com/en/hotels/slcdwwa/',
              rating: 4.7,
              userRatingCount: 1520,
              editorialSummary: { text: 'Alpine luxury resort with gondola access.' },
              primaryTypeDisplayName: { text: 'Resort hotel' },
            },
            {
              id: 'p_closed',
              displayName: { text: 'DoubleTree by Hilton Closed Airport' },
              location: { latitude: 40.76, longitude: -111.89 },
              businessStatus: 'CLOSED_PERMANENTLY',
            },
            {
              id: 'p_non_hilton',
              displayName: { text: 'Marriott City Center Salt Lake' },
              location: { latitude: 40.761, longitude: -111.891 },
              businessStatus: 'OPERATIONAL',
            },
            {
              id: 'p_close_hgi',
              displayName: { text: 'Hilton Garden Inn Salt Lake City Downtown' },
              shortFormattedAddress: '250 W 600 S, Salt Lake City, UT',
              location: { latitude: 40.7565, longitude: -111.8981 }, // ~0.5 mi from SLC
              // businessStatus omitted (unspecified) -> must be allowed
              googleMapsUri: 'https://maps.google.com/?cid=202',
              websiteUri: 'https://www.hilton.com/en/hotels/slcdogi/',
              rating: 4.2,
              userRatingCount: 940,
              editorialSummary: { text: 'Downtown stay with pool and grill.' },
            },
            {
              id: 'p_mid_home2',
              displayName: { text: 'Home2 Suites by Hilton Salt Lake City-East' },
              shortFormattedAddress: '2350 E Parleys Way, Salt Lake City, UT',
              location: { latitude: 40.7192, longitude: -111.8235 }, // ~4.5 mi from SLC
              businessStatus: 'OPERATIONAL',
              rating: 4.4,
              userRatingCount: 380,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const res1 = await queryHiltonNearbyProxy({
      lat: 40.7608,
      lng: -111.891,
      city: 'Salt Lake City, UT',
      apiKey: 'places-test-key',
      fetchImpl: mockFetch,
      nowMs: 10_000_000,
    });

    expect(fetchCount).toBe(1);
    expect(capturedUrl).toBe(GOOGLE_PLACES_TEXT_SEARCH_URL);
    expect(capturedHeaders['X-Goog-FieldMask']).toBe(GOOGLE_PLACES_FIELD_MASK);
    expect(capturedHeaders['X-Goog-Api-Key']).toBe('places-test-key');
    expect(capturedBody.textQuery).toBe('Hilton hotel');
    expect(capturedBody.maxResultCount).toBe(15);
    expect(capturedBody.priceLevels).toBeUndefined();
    expect(capturedBody.minRating).toBeUndefined();

    expect(res1.status).toBe('ok');
    expect(res1.source).toBe('google_places');
    expect(res1.cached).toBe(false);
    // Marriott and CLOSED_PERMANENTLY excluded; 3 active Hiltons sorted closest-first
    expect(res1.properties).toHaveLength(3);
    expect(res1.properties.map((p) => p.id)).toEqual([
      'p_close_hgi',
      'p_mid_home2',
      'p_far_waldorf',
    ]);
    expect(res1.properties[0].distanceMiles).toBeLessThan(res1.properties[1].distanceMiles);
    expect(res1.properties[1].distanceMiles).toBeLessThan(res1.properties[2].distanceMiles);

    // Enriched tier defaults & metadata
    expect(res1.properties[0].hotelTierId).toBe('midscale');
    expect(res1.properties[0].estimatedCashUsd).toBe(190);
    expect(res1.properties[0].estimatedPointsPerNight).toBe(45000);
    expect(res1.properties[0].editorialSummary).toBe('Downtown stay with pool and grill.');
    expect(res1.properties[1].basePointsPerDollar).toBe(5);
    expect(res1.properties[1].hotelTierId).toBe('essentials');
    expect(res1.properties[2].hotelTierId).toBe('luxury');
    expect(res1.properties[2].estimatedCashUsd).toBe(650);

    // Slightly shifted coords within same 2-decimal cell (40.76, -111.89) hit server cache (0 upstream calls)
    const res2 = await queryHiltonNearbyProxy({
      lat: 40.7614,
      lng: -111.894,
      city: 'Salt Lake City, UT',
      apiKey: 'places-test-key',
      fetchImpl: mockFetch,
      nowMs: 10_060_000,
    });
    expect(fetchCount).toBe(1);
    expect(res2.cached).toBe(true);
    expect(res2.properties).toHaveLength(3);
  });

  it('returns curated proximity-sorted defaults for Allentown and Bluffton when key is missing or Google Places fails', async () => {
    const allentown = await queryHiltonNearbyProxy({
      lat: 40.6023,
      lng: -75.4714,
      city: 'Allentown, PA',
      apiKey: '',
    });
    expect(allentown.status).toBe('ok');
    expect(allentown.source).toBe('curated');
    expect(allentown.properties.length).toBeGreaterThanOrEqual(5);
    for (let i = 1; i < allentown.properties.length; i += 1) {
      expect(allentown.properties[i].distanceMiles).toBeGreaterThanOrEqual(
        allentown.properties[i - 1].distanceMiles,
      );
    }

    // Rate-limited Google Places falls back seamlessly to curated Bluffton/Hilton Head properties
    const rateLimitedFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ error: { message: 'Quota exceeded' } }), { status: 429 });

    const bluffton = await queryHiltonNearbyProxy({
      lat: 32.2371,
      lng: -80.8604,
      city: 'Bluffton, SC',
      apiKey: 'rate-limited-key',
      fetchImpl: rateLimitedFetch,
    });
    expect(bluffton.status).toBe('ok');
    expect(bluffton.source).toBe('curated');
    expect(bluffton.properties.length).toBeGreaterThanOrEqual(5);
    expect(bluffton.properties[0].name).toContain('Bluffton');
  });

  it('falls back to OpenStreetMap Overpass for non-curated U.S. cities when Google Places is unavailable', async () => {
    const mockOverpassFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('places.googleapis.com')) {
        return new Response('Forbidden', { status: 403 });
      }
      return new Response(
        JSON.stringify({
          elements: [
            {
              type: 'node',
              id: 5001,
              lat: 39.744,
              lon: -104.99,
              tags: {
                name: 'Hilton Denver City Center',
                'addr:street': 'California St',
                'addr:city': 'Denver',
                'addr:state': 'CO',
                website: 'https://www.hilton.com/en/hotels/dencyhh/',
              },
            },
            {
              type: 'way',
              id: 5002,
              center: { lat: 39.752, lon: -104.996 },
              tags: {
                name: 'Tru by Hilton Denver Downtown Convention Center',
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const denver = await queryHiltonNearbyProxy({
      lat: 39.7392,
      lng: -104.9903,
      city: 'Denver, CO',
      apiKey: 'failing-key',
      fetchImpl: mockOverpassFetch,
    });

    expect(denver.status).toBe('ok');
    expect(denver.source).toBe('overpass');
    expect(denver.properties).toHaveLength(2);
    expect(denver.properties[0].name).toBe('Hilton Denver City Center');
    expect(denver.properties[0].hotelTierId).toBe('upscale');
    expect(denver.properties[1].brandId).toBe('tru');
    expect(denver.properties[1].basePointsPerDollar).toBe(5);
  });
});
