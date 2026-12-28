import type {
  FlyBudgetInputs,
  FlyStandardInputs,
  LiveFlightItinerary,
} from '../types/optimizer';

export const RETURN_FLIGHT_TIMES_FALLBACK =
  'Return flight times selected on Google Flights (round-trip price included).';

/**
 * Pure string parser for SerpApi local timestamp strings ("YYYY-MM-DD HH:MM" or "HH:MM").
 * Never passes through Date() so browser/server timezone offsets can never shift flight clock times.
 */
export function formatSerpApiLocalTime(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const match = /(?:^\d{4}-\d{2}-\d{2}[ T])?(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(trimmed);
  if (!match) return null;

  const hour24 = Number(match[1]);
  const minute = Number(match[2]);
  if (
    !Number.isInteger(hour24) ||
    !Number.isInteger(minute) ||
    hour24 < 0 ||
    hour24 > 23 ||
    minute < 0 ||
    minute > 59
  ) {
    return null;
  }

  const period = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${String(minute).padStart(2, '0')} ${period}`;
}

export function formatOneWayDurationCompact(minutes?: number | null): string | null {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0) {
    return null;
  }
  const rounded = Math.round(minutes);
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

export function formatFlightItineraryScheduleLine(params: {
  carrierName?: string | null;
  flightNumbers?: string | string[] | null;
  departureAirportIata?: string | null;
  arrivalAirportIata?: string | null;
  outboundDepartureTime?: string | null;
  outboundArrivalTime?: string | null;
  oneWayDurationMinutes?: number | null;
  stopsLabel?: string | null;
  layoverAirportIds?: string[] | null;
}): string | null {
  const depClock = formatSerpApiLocalTime(params.outboundDepartureTime);
  const arrClock = formatSerpApiLocalTime(params.outboundArrivalTime);
  if (!depClock || !arrClock) return null;

  const carrier = params.carrierName?.trim() || 'Flight';
  const rawFlights = Array.isArray(params.flightNumbers)
    ? params.flightNumbers.map((f) => f.trim()).filter(Boolean).join(' / ')
    : (params.flightNumbers?.trim() ?? '');
  const carrierPart = rawFlights ? `${carrier} ${rawFlights}` : carrier;

  const depIata = params.departureAirportIata?.trim().toUpperCase();
  const arrIata = params.arrivalAirportIata?.trim().toUpperCase();
  const depText = depIata ? `${depIata} ${depClock}` : depClock;
  const arrText = arrIata ? `${arrIata} ${arrClock}` : arrClock;

  const durationText = formatOneWayDurationCompact(params.oneWayDurationMinutes);
  const layovers = (params.layoverAirportIds ?? [])
    .map((id) => id.trim().toUpperCase())
    .filter((id) => /^[A-Z]{3}$/.test(id));
  const stopOrViaText =
    layovers.length > 0
      ? `via ${layovers.join(', ')}`
      : params.stopsLabel?.trim() || 'Nonstop';

  const parensParts = [durationText, stopOrViaText].filter(Boolean).join(', ');
  return `${carrierPart} · ${depText} → ${arrText}${parensParts ? ` (${parensParts})` : ''}`;
}

export function formatFlightSlotScheduleLine(
  slot: FlyBudgetInputs | FlyStandardInputs,
  fallbackOriginIata?: string | null,
  fallbackDestIata?: string | null,
): string | null {
  if (slot.fareSource !== 'live_serpapi') return null;
  return formatFlightItineraryScheduleLine({
    carrierName: slot.carrierLabel,
    flightNumbers: slot.flightNumbersLabel,
    departureAirportIata: slot.departureAirportIata || fallbackOriginIata,
    arrivalAirportIata: slot.arrivalAirportIata || fallbackDestIata,
    outboundDepartureTime: slot.outboundDepartureTime,
    outboundArrivalTime: slot.outboundArrivalTime,
    oneWayDurationMinutes: slot.oneWayDurationMinutes,
    stopsLabel: slot.stopsLabel,
    layoverAirportIds: slot.layoverAirportIds,
  });
}

export function formatLiveItineraryScheduleLine(
  itinerary: LiveFlightItinerary,
  fallbackOriginIata?: string | null,
  fallbackDestIata?: string | null,
): string | null {
  return formatFlightItineraryScheduleLine({
    carrierName: itinerary.airlineName,
    flightNumbers: itinerary.flightNumbers,
    departureAirportIata:
      itinerary.departureAirportIata || itinerary.departureAirportId || fallbackOriginIata,
    arrivalAirportIata:
      itinerary.arrivalAirportIata || itinerary.arrivalAirportId || fallbackDestIata,
    outboundDepartureTime: itinerary.outboundDepartureTime,
    outboundArrivalTime: itinerary.outboundArrivalTime,
    oneWayDurationMinutes: itinerary.oneWayDurationMinutes,
    stopsLabel: itinerary.stopsLabel,
    layoverAirportIds: itinerary.layoverAirportIds,
  });
}
