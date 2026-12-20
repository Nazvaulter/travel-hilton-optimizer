import { getDefaultTripDates } from '../constants/presets';
import type { BookingMode } from '../types/optimizer';

function isIsoDate(val: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(val.trim());
}

function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const year = dt.getUTCFullYear();
  const month = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const day = String(dt.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function resolveEffectiveTripDates(
  startDate: string,
  endDate: string,
  nights: number,
): { arrivalDate: string; departureDate: string } {
  const safeNights = Math.max(1, Math.round(Number.isFinite(nights) ? nights : 1));
  const dynamicDefaults = getDefaultTripDates(new Date(), safeNights);
  const arrivalDate = isIsoDate(startDate) ? startDate.trim() : dynamicDefaults.startDate;
  const departureDate =
    isIsoDate(endDate) && endDate.trim() > arrivalDate
      ? endDate.trim()
      : addDaysIso(arrivalDate, safeNights);

  return { arrivalDate, departureDate };
}

export function buildGoogleFlightsUrl(params: {
  originIata?: string;
  destIata?: string;
  originFallback?: string;
  destFallback?: string;
  startDate: string;
  endDate: string;
  nights: number;
  travelers: number;
}): string {
  const from = (params.originIata || params.originFallback || 'SAV').trim();
  const to = (params.destIata || params.destFallback || 'ABE').trim();
  const { arrivalDate, departureDate } = resolveEffectiveTripDates(
    params.startDate,
    params.endDate,
    params.nights,
  );
  const adults = params.travelers === 1 ? 1 : 2;
  const queryText = `Round trip flights from ${from} to ${to} on ${arrivalDate} returning ${departureDate} for ${adults} ${
    adults === 1 ? 'adult' : 'adults'
  }`;

  const url = new URL('https://www.google.com/travel/flights');
  url.searchParams.set('hl', 'en');
  url.searchParams.set('curr', 'USD');
  url.searchParams.set('q', queryText);
  return url.toString();
}

export function buildGoogleMapsRouteUrl(params: {
  origin: string;
  destination: string;
}): string {
  const url = new URL('https://www.google.com/maps/dir/');
  url.searchParams.set('api', '1');
  url.searchParams.set('origin', params.origin.trim() || 'Bluffton, SC');
  url.searchParams.set('destination', params.destination.trim() || 'Allentown, PA');
  url.searchParams.set('travelmode', 'driving');
  return url.toString();
}

export function buildAaaGasPricesUrl(): string {
  return 'https://gasprices.aaa.com/state-gas-price-averages/';
}

export function buildHiltonSearchUrl(params: {
  destination: string;
  startDate: string;
  endDate: string;
  nights: number;
  travelers: number;
  bookingMode: BookingMode;
}): string {
  const { arrivalDate, departureDate } = resolveEffectiveTripDates(
    params.startDate,
    params.endDate,
    params.nights,
  );
  const adults = params.travelers === 1 ? 1 : 2;

  const url = new URL('https://www.hilton.com/en/search/');
  url.searchParams.set('query', params.destination.trim() || 'Allentown, PA');
  url.searchParams.set('arrivalDate', arrivalDate);
  url.searchParams.set('departureDate', departureDate);
  url.searchParams.set('numRooms', '1');
  url.searchParams.set('numAdults', String(adults));
  url.searchParams.set('numChildren', '0');
  url.searchParams.set('displayCurrency', 'USD');
  if (params.bookingMode === 'points') {
    url.searchParams.set('redeemPoints', 'true');
  }
  return url.toString();
}
