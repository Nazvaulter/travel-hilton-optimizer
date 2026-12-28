import { resolveCarrierBagAndSeatFees } from '../data/airlineFees';
import {
  extractUsStateCodeFromText,
  findNearestAirports,
  resolveLocalPlaceFallback,
  type NearestAirportMatch,
} from '../data/usAirports';
import type {
  GlobalAssumptions,
  LiveFlightItinerary,
  MaxStopsOption,
  OptimizerState,
} from '../types/optimizer';
import { filterItinerariesByStopCap, normalizeMaxStops } from './flightStopFilter';

export type PairWinnerBadge =
  | 'Lowest & Fastest'
  | 'Lowest Total'
  | 'Fastest'
  | 'Best Nonstop'
  | 'Closest';

export interface RankedAirportPair {
  pairKey: string;
  originIata: string;
  destIata: string;
  originDrivingMiles: number;
  destDrivingMiles: number;
  extraOneWayMiles: number;
  extraGroundCostUsd: number;
  extraDriveTag: string;
  isClosestPair: boolean;
  oneWayAirportDriveMinutes: number;
  bestItinerary: LiveFlightItinerary | null;
  bestNonstopItinerary: LiveFlightItinerary | null;
  estBagSeatFeesUsd: number;
  estDoorToDoorTotalUsd: number | null;
  totalEachWayMinutes: number | null;
  eachWayTimeLabel: string | null;
  airlineStopsLabel: string | null;
  winnerBadge?: PairWinnerBadge;
}

export interface AirportPairRankResult {
  topRows: RankedAirportPair[];
  allRows: RankedAirportPair[];
  pricedPairCount: number;
  missingPairCount: number;
}

export interface CityAirportCorrelation {
  resolvedCoords: { lat: number; lng: number; stateCode: string | null } | null;
  nearestAirports: NearestAirportMatch[];
  selectedIata: string;
  iataCsv: string;
}

/**
 * Pure 0-credit correlation from a U.S. city query or coordinates to its 3 nearest
 * commercial airports, preserving an existing preferred airport (e.g., Bluffton -> SAV,
 * Allentown -> ABE) when it remains inside the top-3 proximity list.
 */
export function correlateCityToNearbyAirports(params: {
  query: string;
  lat?: number;
  lng?: number;
  stateCode?: string | null;
  preferredIata?: string;
  limit?: number;
}): CityAirportCorrelation {
  const limit = Math.max(1, params.limit ?? 3);
  let resolvedCoords: { lat: number; lng: number; stateCode: string | null } | null = null;

  if (
    typeof params.lat === 'number' &&
    typeof params.lng === 'number' &&
    Number.isFinite(params.lat) &&
    Number.isFinite(params.lng)
  ) {
    resolvedCoords = {
      lat: params.lat,
      lng: params.lng,
      stateCode: params.stateCode ?? extractUsStateCodeFromText(params.query),
    };
  } else {
    const local = resolveLocalPlaceFallback(params.query);
    if (local) {
      resolvedCoords = {
        lat: local.lat,
        lng: local.lng,
        stateCode: local.stateCode,
      };
    }
  }

  if (!resolvedCoords) {
    return {
      resolvedCoords: null,
      nearestAirports: [],
      selectedIata: '',
      iataCsv: '',
    };
  }

  const nearestAirports = findNearestAirports(resolvedCoords.lat, resolvedCoords.lng, limit);
  const normalizedPreferred = params.preferredIata?.trim().toUpperCase() ?? '';
  const selectedIata =
    normalizedPreferred && nearestAirports.some((m) => m.airport.iata === normalizedPreferred)
      ? normalizedPreferred
      : (nearestAirports[0]?.airport.iata ?? '');

  return {
    resolvedCoords,
    nearestAirports,
    selectedIata,
    iataCsv: nearestAirports.map((m) => m.airport.iata).join(','),
  };
}

const AIRPORT_DRIVE_AVG_MPH = 45;

export function computePerMileGroundRateUsd(assumptions: GlobalAssumptions): number {
  if (assumptions.useIrsStandardRate) {
    return Math.max(0, Number.isFinite(assumptions.irsPerMileRate) ? assumptions.irsPerMileRate : 0.76);
  }
  const mpg = Math.max(1, Number.isFinite(assumptions.vehicleMpg) ? assumptions.vehicleMpg : 29);
  const gasPerMile = Math.max(0, assumptions.gasPricePerGallon) / mpg;
  const wearPerMile = assumptions.includeWearAndTear
    ? Math.max(0, assumptions.perMileMaintenanceRate)
    : 0;
  return gasPerMile + wearPerMile;
}

export function formatMinutesCompact(totalMinutes: number): string {
  const safe = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

function scoreItineraryForPair(
  itinerary: LiveFlightItinerary,
  extraGroundCostUsd: number,
  oneWayAirportDriveMinutes: number,
  state: OptimizerState,
): {
  estBagSeatFeesUsd: number;
  estDoorToDoorTotalUsd: number;
  totalEachWayMinutes: number;
} {
  const travelers = state.trip.travelers === 1 ? 1 : 2;
  const isBudgetTier = itinerary.isUlcc || itinerary.isBasicEconomy;

  const resolvedFees = resolveCarrierBagAndSeatFees({
    carrierId: itinerary.carrierId,
    bucket: isBudgetTier ? 'budget' : 'standard',
    includeCarryOn: isBudgetTier ? state.flyBudget.includeCarryOn : true,
    includeCheckedBags: isBudgetTier
      ? state.flyBudget.includeCheckedBags
      : state.flyStandard.includeCheckedBags,
    includeSeatSelection: isBudgetTier ? state.flyBudget.includeSeatSelection : false,
    wallet: state.wallet,
    useCarrierDefaultBags: true,
    manualCarryOnPerPersonUsd: state.flyBudget.roundTripCarryOnFeePerPerson,
    manualCheckedBagPerPersonUsd: isBudgetTier
      ? state.flyBudget.roundTripCheckedBagFeePerPerson
      : state.flyStandard.roundTripCheckedBagFeePerPerson,
    manualSeatFeePerPersonUsd: state.flyBudget.roundTripSeatFeePerPerson,
  });

  const estBagSeatFeesUsd = Math.round(
    travelers *
      (resolvedFees.carryOnPerPersonUsd +
        resolvedFees.checkedBagPerPersonUsd +
        resolvedFees.seatFeePerPersonUsd),
  );

  const estDoorToDoorTotalUsd = Math.round(
    itinerary.totalPartyFareUsd + estBagSeatFeesUsd + extraGroundCostUsd,
  );
  const totalEachWayMinutes = Math.round(
    itinerary.oneWayDurationMinutes + oneWayAirportDriveMinutes,
  );

  return {
    estBagSeatFeesUsd,
    estDoorToDoorTotalUsd,
    totalEachWayMinutes,
  };
}

export function rankAirportPairs(params: {
  originMatches: NearestAirportMatch[];
  destMatches: NearestAirportMatch[];
  itineraries: LiveFlightItinerary[];
  state: OptimizerState;
  maxStops?: MaxStopsOption;
  checkedEmptyPairs?: string[];
}): AirportPairRankResult {
  const origins = params.originMatches.slice(0, 3);
  const dests = params.destMatches.slice(0, 3);
  const activeMaxStops = normalizeMaxStops(params.maxStops ?? params.state.trip.maxStops);
  const eligibleItineraries = filterItinerariesByStopCap(params.itineraries, activeMaxStops);
  const emptySet = new Set(params.checkedEmptyPairs ?? []);

  if (origins.length === 0 || dests.length === 0) {
    return { topRows: [], allRows: [], pricedPairCount: 0, missingPairCount: 0 };
  }

  const closestOriginMiles = origins[0].drivingMiles;
  const closestDestMiles = dests[0].drivingMiles;
  const perMileRate = computePerMileGroundRateUsd(params.state.assumptions);

  const allRows: RankedAirportPair[] = [];

  for (let oi = 0; oi < origins.length; oi += 1) {
    const o = origins[oi];
    for (let di = 0; di < dests.length; di += 1) {
      const d = dests[di];
      const pairKey = `${o.airport.iata}->${d.airport.iata}`;
      const isClosestPair = oi === 0 && di === 0;
      const extraOneWayMiles =
        Math.max(0, o.drivingMiles - closestOriginMiles) +
        Math.max(0, d.drivingMiles - closestDestMiles);
      const extraGroundCostUsd = Math.round(extraOneWayMiles * 2 * perMileRate);
      const extraDriveTag =
        isClosestPair || extraGroundCostUsd === 0 ? 'Closest' : `+$${extraGroundCostUsd} drive`;
      const oneWayAirportDriveMinutes = Math.round(
        ((o.drivingMiles + d.drivingMiles) / AIRPORT_DRIVE_AVG_MPH) * 60,
      );

      const matching = eligibleItineraries.filter(
        (it) =>
          it.departureAirportId === o.airport.iata && it.arrivalAirportId === d.airport.iata,
      );

      let bestOverall: {
        itinerary: LiveFlightItinerary;
        estBagSeatFeesUsd: number;
        estDoorToDoorTotalUsd: number;
        totalEachWayMinutes: number;
      } | null = null;

      let bestNonstop: {
        itinerary: LiveFlightItinerary;
        estBagSeatFeesUsd: number;
        estDoorToDoorTotalUsd: number;
        totalEachWayMinutes: number;
      } | null = null;

      for (const it of matching) {
        const scored = scoreItineraryForPair(
          it,
          extraGroundCostUsd,
          oneWayAirportDriveMinutes,
          params.state,
        );
        if (
          !bestOverall ||
          scored.estDoorToDoorTotalUsd < bestOverall.estDoorToDoorTotalUsd ||
          (scored.estDoorToDoorTotalUsd === bestOverall.estDoorToDoorTotalUsd &&
            scored.totalEachWayMinutes < bestOverall.totalEachWayMinutes)
        ) {
          bestOverall = { itinerary: it, ...scored };
        }
        if (it.stops === 0) {
          if (
            !bestNonstop ||
            scored.estDoorToDoorTotalUsd < bestNonstop.estDoorToDoorTotalUsd ||
            (scored.estDoorToDoorTotalUsd === bestNonstop.estDoorToDoorTotalUsd &&
              scored.totalEachWayMinutes < bestNonstop.totalEachWayMinutes)
          ) {
            bestNonstop = { itinerary: it, ...scored };
          }
        }
      }

      allRows.push({
        pairKey,
        originIata: o.airport.iata,
        destIata: d.airport.iata,
        originDrivingMiles: o.drivingMiles,
        destDrivingMiles: d.drivingMiles,
        extraOneWayMiles,
        extraGroundCostUsd,
        extraDriveTag,
        isClosestPair,
        oneWayAirportDriveMinutes,
        bestItinerary: bestOverall?.itinerary ?? null,
        bestNonstopItinerary: bestNonstop?.itinerary ?? null,
        estBagSeatFeesUsd: bestOverall?.estBagSeatFeesUsd ?? 0,
        estDoorToDoorTotalUsd: bestOverall?.estDoorToDoorTotalUsd ?? null,
        totalEachWayMinutes: bestOverall?.totalEachWayMinutes ?? null,
        eachWayTimeLabel: bestOverall
          ? `${formatMinutesCompact(bestOverall.totalEachWayMinutes)}/way`
          : null,
        airlineStopsLabel: bestOverall
          ? `${bestOverall.itinerary.airlineName} · ${bestOverall.itinerary.stopsLabel}`
          : null,
      });
    }
  }

  // Sort allRows: pairs with matching flights strictly ahead of unflyable/unpriced pairs;
  // within unpriced pairs, demote confirmed-empty pairs underneath unchecked pairs, then by extra miles.
  allRows.sort((a, b) => {
    if (a.estDoorToDoorTotalUsd !== null && b.estDoorToDoorTotalUsd !== null) {
      if (a.estDoorToDoorTotalUsd !== b.estDoorToDoorTotalUsd) {
        return a.estDoorToDoorTotalUsd - b.estDoorToDoorTotalUsd;
      }
      return (a.totalEachWayMinutes ?? 0) - (b.totalEachWayMinutes ?? 0);
    }
    if (a.estDoorToDoorTotalUsd !== null) return -1;
    if (b.estDoorToDoorTotalUsd !== null) return 1;
    const aEmpty = emptySet.has(a.pairKey) ? 1 : 0;
    const bEmpty = emptySet.has(b.pairKey) ? 1 : 0;
    if (aEmpty !== bEmpty) return aEmpty - bEmpty;
    return a.extraOneWayMiles - b.extraOneWayMiles;
  });

  const pricedRows = allRows.filter((r) => r.estDoorToDoorTotalUsd !== null);
  const closestRow = allRows.find((r) => r.isClosestPair) ?? null;

  const topRows: RankedAirportPair[] = [];
  const addedKeys = new Set<string>();

  if (pricedRows.length > 0) {
    const lowestTotalRow = pricedRows[0];
    const fastestRow = pricedRows.reduce((best, curr) =>
      (curr.totalEachWayMinutes ?? Infinity) < (best.totalEachWayMinutes ?? Infinity)
        ? curr
        : best,
    );

    const nonstopCandidates = pricedRows
      .filter((r) => r.bestNonstopItinerary !== null)
      .map((r) => {
        const ns = r.bestNonstopItinerary!;
        const scored = scoreItineraryForPair(
          ns,
          r.extraGroundCostUsd,
          r.oneWayAirportDriveMinutes,
          params.state,
        );
        return {
          ...r,
          bestItinerary: ns,
          estBagSeatFeesUsd: scored.estBagSeatFeesUsd,
          estDoorToDoorTotalUsd: scored.estDoorToDoorTotalUsd,
          totalEachWayMinutes: scored.totalEachWayMinutes,
          eachWayTimeLabel: `${formatMinutesCompact(scored.totalEachWayMinutes)}/way`,
          airlineStopsLabel: `${ns.airlineName} · Nonstop`,
        };
      })
      .sort((a, b) => (a.estDoorToDoorTotalUsd ?? Infinity) - (b.estDoorToDoorTotalUsd ?? Infinity));

    const bestNonstopRow = nonstopCandidates[0] ?? null;

    if (lowestTotalRow.pairKey === fastestRow.pairKey) {
      topRows.push({ ...lowestTotalRow, winnerBadge: 'Lowest & Fastest' });
      addedKeys.add(lowestTotalRow.pairKey);
    } else {
      topRows.push({ ...lowestTotalRow, winnerBadge: 'Lowest Total' });
      addedKeys.add(lowestTotalRow.pairKey);
      topRows.push({ ...fastestRow, winnerBadge: 'Fastest' });
      addedKeys.add(fastestRow.pairKey);
    }

    if (bestNonstopRow && !addedKeys.has(bestNonstopRow.pairKey) && topRows.length < 3) {
      topRows.push({ ...bestNonstopRow, winnerBadge: 'Best Nonstop' });
      addedKeys.add(bestNonstopRow.pairKey);
    }

    // Include the closest pair in topRows ONLY when it actually has matching flights.
    // Unflyable closest pairs (e.g., TTN -> HHH) stay demoted under "Show all pairs".
    if (
      closestRow &&
      closestRow.estDoorToDoorTotalUsd !== null &&
      !addedKeys.has(closestRow.pairKey)
    ) {
      const taggedClosest: RankedAirportPair = { ...closestRow, winnerBadge: 'Closest' };
      if (topRows.length < 3) {
        topRows.push(taggedClosest);
      } else {
        topRows[2] = taggedClosest;
      }
      addedKeys.add(closestRow.pairKey);
    }

    // Fill remaining top slots up to 3 with additional flyable pairs rather than leaving unflyable pairs ahead
    for (const candidate of pricedRows) {
      if (topRows.length >= 3) break;
      if (!addedKeys.has(candidate.pairKey)) {
        topRows.push(candidate);
        addedKeys.add(candidate.pairKey);
      }
    }
  } else {
    const firstNonEmpty =
      closestRow && !emptySet.has(closestRow.pairKey)
        ? { ...closestRow, winnerBadge: 'Closest' as PairWinnerBadge }
        : allRows.find((r) => !emptySet.has(r.pairKey)) ?? null;
    if (firstNonEmpty) {
      topRows.push(firstNonEmpty);
    }
  }

  return {
    topRows,
    allRows,
    pricedPairCount: pricedRows.length,
    missingPairCount: allRows.length - pricedRows.length,
  };
}
