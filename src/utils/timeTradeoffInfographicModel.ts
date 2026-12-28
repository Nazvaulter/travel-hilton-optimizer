import {
  getActiveFlightTierLabel,
  getActiveFlyColumn,
  isFlightColumnPriced,
} from '../state/useOptimizerState';
import type { OptimizerResults, OptimizerState } from '../types/optimizer';
import { formatHours, formatUsd } from './formatters';
import {
  buildAnalyticalTakeaways,
  type AnalyticalTakeawaysContent,
} from './summaryTakeaways';
import {
  formatEightHourDrivingDays,
  formatMinutesAsHoursMinutes,
  getStaySharePct,
} from './timeContext';

export const DOT_INTERCITY_BENCHMARK_USD_PER_HR = 28;
export const HOURS_PER_ROAD_DAY = 8;
const MAX_VISUAL_TILES = 12;

export type TimeTradeoffViewMode = 'round_trip' | 'one_way';

export interface RoadDayTile {
  index: number;
  fillRatio: number;
  isPartial: boolean;
  hoursInTile: number;
}

export interface RoadDayBlocksModel {
  hours: number;
  exactDays: number;
  roundedDays: number;
  roundedDaysLabel: string;
  tiles: RoadDayTile[];
  overflowTiles: number;
}

export type BenchmarkGaugeModel =
  | {
      kind: 'unpriced';
      headline: string;
      detail: string | null;
    }
  | {
      kind: 'drive_faster';
      headline: string;
      detail: string;
    }
  | {
      kind: 'fly_same_or_cheaper';
      headline: string;
      detail: string;
      hoursSavedLabel: string;
    }
  | {
      kind: 'hourly_gauge';
      travelers: 1 | 2;
      perPersonRateUsd: number;
      combinedRateUsd: number;
      primaryRateLabel: string;
      combinedRateLabel: string | null;
      benchmarkUsdPerHr: number;
      gaugeMaxUsd: number;
      benchmarkPct: number;
      markerPct: number;
      statusTier: 'below' | 'above' | 'high';
      statusLabel: string;
      hoursSavedLabel: string;
      costDeltaUsd: number;
      gutCheckLine: string | null;
    };

export interface TimeTradeoffInfographicModel {
  viewMode: TimeTradeoffViewMode;
  viewModeLabel: string;
  nights: number;
  stayHours: number;
  tierLabel: string;
  flyUnavailable: boolean;
  includeEnRouteStop: boolean;
  barScaleMaxHours: number;
  barScaleCaption: string;
  stayReferenceLinePct: number | null;
  stayReferenceLabel: string | null;
  drive: {
    hours: number;
    durationLabel: string;
    staySharePct: number;
    stayShareLabel: string;
    highwayMinutes: number;
    bufferMinutes: number;
    highwayLabel: string;
    bufferLabel: string;
    barTotalPct: number;
    highwayWidthPct: number;
    bufferWidthPct: number;
    roadDays: RoadDayBlocksModel;
    roadDaysLabel: string;
    overnightNote: string | null;
  };
  fly: {
    hours: number;
    durationLabel: string;
    staySharePct: number;
    stayShareLabel: string;
    barWidthPct: number;
    travelDays: RoadDayBlocksModel;
    travelDaysLabel: string;
  } | null;
  roadDaysSavedCaption: string | null;
  unpricedPanelMessage: string;
  unpricedPanelSubtext: string | null;
  gauge: BenchmarkGaugeModel;
}

export function buildRoadDayBlocks(hours: number): RoadDayBlocksModel {
  const safeHours = Number.isFinite(hours) ? Math.max(0, hours) : 0;
  const exactDays = safeHours / HOURS_PER_ROAD_DAY;
  const roundedDays = Number(exactDays.toFixed(1));
  const roundedDaysLabel = exactDays.toFixed(1);

  const fullTiles = Math.floor(exactDays);
  const remainder = exactDays - fullTiles;
  const hasPartial = remainder >= 0.04;
  const totalTileCount = fullTiles + (hasPartial ? 1 : 0);
  const renderedCount = Math.min(totalTileCount, MAX_VISUAL_TILES);
  const overflowTiles = Math.max(0, totalTileCount - MAX_VISUAL_TILES);

  const tiles: RoadDayTile[] = [];
  for (let i = 0; i < renderedCount; i += 1) {
    const isLastPartial = hasPartial && overflowTiles === 0 && i === renderedCount - 1;
    const fillRatio = isLastPartial ? Math.min(1, Math.max(0.06, remainder)) : 1;
    const hoursInTile = isLastPartial ? remainder * HOURS_PER_ROAD_DAY : HOURS_PER_ROAD_DAY;
    tiles.push({
      index: i,
      fillRatio,
      isPartial: isLastPartial,
      hoursInTile,
    });
  }

  return {
    hours: safeHours,
    exactDays,
    roundedDays,
    roundedDaysLabel,
    tiles,
    overflowTiles,
  };
}

export function buildTimeTradeoffInfographicModel(
  state: OptimizerState,
  results: OptimizerResults,
  viewMode: TimeTradeoffViewMode = 'round_trip',
  takeaways?: AnalyticalTakeawaysContent,
): TimeTradeoffInfographicModel {
  const resolvedTakeaways = takeaways ?? buildAnalyticalTakeaways(state, results);
  const safeNights = Math.max(
    1,
    Math.round(Number.isFinite(state.trip.nights) ? state.trip.nights : 1),
  );
  const stayHours = safeNights * 24;
  const travelers: 1 | 2 = state.trip.travelers === 1 ? 1 : 2;
  const scaleFactor = viewMode === 'one_way' ? 0.5 : 1;

  const driveCol = results.columns.drive;
  const flyCol = getActiveFlyColumn(state, results);
  const tierLabel = getActiveFlightTierLabel(state.flightFareTier);
  const flyUnavailable = !isFlightColumnPriced(flyCol);

  const driveHours = Math.max(0, driveCol.totalTravelHours) * scaleFactor;
  const driveHighwayMinutes =
    viewMode === 'one_way'
      ? (driveCol.driveHighwayMinutesPerWay ??
        Math.round((driveCol.driveHighwayMinutes ?? driveCol.totalTravelHours * 60) / 2))
      : (driveCol.driveHighwayMinutes ?? Math.round(driveCol.totalTravelHours * 60));
  const driveBufferMinutes =
    viewMode === 'one_way'
      ? (driveCol.driveBufferMinutesPerWay ??
        Math.round((driveCol.driveBufferMinutes ?? 0) / 2))
      : (driveCol.driveBufferMinutes ?? 0);

  const flyHours = flyUnavailable ? null : Math.max(0, flyCol.totalTravelHours) * scaleFactor;

  let barScaleMaxHours: number;
  let barScaleCaption: string;
  let stayReferenceLinePct: number | null = null;
  let stayReferenceLabel: string | null = null;

  if (viewMode === 'round_trip') {
    barScaleMaxHours = Math.max(stayHours, driveHours, flyHours ?? 0, 1);
    barScaleCaption = `${safeNights} ${safeNights === 1 ? 'night' : 'nights'} = ${stayHours} hrs stay`;
    if (driveHours > stayHours || (flyHours ?? 0) > stayHours) {
      stayReferenceLinePct = (stayHours / barScaleMaxHours) * 100;
      stayReferenceLabel = `Stay (${stayHours}h)`;
    }
  } else if (flyHours !== null) {
    const slowerLegHours = Math.max(driveHours, flyHours, 1);
    barScaleMaxHours = slowerLegHours;
    barScaleCaption = `One-way leg · scaled to slower leg (${formatHours(slowerLegHours)})`;
  } else {
    const halfStayHours = stayHours / 2;
    barScaleMaxHours = Math.max(halfStayHours, driveHours, 1);
    barScaleCaption = `One-way leg · scaled to half of ${safeNights}-night stay (${halfStayHours} hrs)`;
    if (driveHours > halfStayHours) {
      stayReferenceLinePct = (halfStayHours / barScaleMaxHours) * 100;
      stayReferenceLabel = `Half stay (${halfStayHours}h)`;
    }
  }

  const driveStaySharePct = getStaySharePct(driveHours, safeNights);
  const driveBarTotalPct = Math.min(100, (driveHours / barScaleMaxHours) * 100);
  const splitMinutesTotal = driveHighwayMinutes + driveBufferMinutes;
  const highwayRatio = splitMinutesTotal > 0 ? driveHighwayMinutes / splitMinutesTotal : 1;
  const driveHighwayWidthPct = driveBarTotalPct * highwayRatio;
  const driveBufferWidthPct = Math.max(0, driveBarTotalPct - driveHighwayWidthPct);

  const driveRoadDays = buildRoadDayBlocks(driveHours);
  const driveRoadDaysLabel = `~${driveRoadDays.roundedDaysLabel} road ${
    driveRoadDays.roundedDays === 1 ? 'day' : 'days'
  }`;

  const overnightNote = state.drive.includeEnRouteStop
    ? viewMode === 'one_way'
      ? '+ 1 overnight stop each way (driving/rest hrs only)'
      : '+ 2 overnight stops RT (driving/rest hrs only)'
    : null;

  const flyModel =
    flyHours !== null
      ? (() => {
          const flyStaySharePct = getStaySharePct(flyHours, safeNights);
          const flyTravelDays = buildRoadDayBlocks(flyHours);
          return {
            hours: flyHours,
            durationLabel: formatHours(flyHours),
            staySharePct: flyStaySharePct,
            stayShareLabel:
              viewMode === 'one_way'
                ? `~${flyStaySharePct}% of stay per leg`
                : `~${flyStaySharePct}% of stay`,
            barWidthPct: Math.min(100, (flyHours / barScaleMaxHours) * 100),
            travelDays: flyTravelDays,
            travelDaysLabel: `~${flyTravelDays.roundedDaysLabel} travel ${
              flyTravelDays.roundedDays === 1 ? 'day' : 'days'
            }`,
          };
        })()
      : null;

  const hoursSavedRT = flyUnavailable ? 0 : driveCol.totalTravelHours - flyCol.totalTravelHours;
  const hoursSavedScaled = hoursSavedRT * scaleFactor;
  const roadDaysSavedCaption =
    !flyUnavailable && hoursSavedScaled >= 4
      ? (() => {
          const gapSteps = formatEightHourDrivingDays(hoursSavedScaled);
          const unit = gapSteps === '1' ? 'day' : 'days';
          return `Flying cuts ~${gapSteps} 8-hr road ${unit}${viewMode === 'one_way' ? ' each way' : ' round-trip'} (${formatHours(hoursSavedScaled)} saved)`;
        })()
      : null;

  const unpricedPanelMessage = 'Enter airfare or refresh to compare Fly vs. Drive time cost';
  const unpricedPanelSubtext = flyCol.noMatchingFlightsLabel
    ? `${flyCol.noMatchingFlightsLabel}. Adjust Max Stops or enter a manual fare on Step 2.`
    : 'Refresh Live Data in the header or enter a manual quote on Step 2 to unlock Fly comparisons.';

  let gauge: BenchmarkGaugeModel;
  if (flyUnavailable) {
    gauge = {
      kind: 'unpriced',
      headline: unpricedPanelMessage,
      detail: unpricedPanelSubtext,
    };
  } else if (hoursSavedRT <= 0.05) {
    const flyDiffScaled = Math.max(
      0,
      (flyCol.totalTravelHours - driveCol.totalTravelHours) * scaleFactor,
    );
    const legLabel = viewMode === 'one_way' ? 'one-way' : 'round-trip';
    gauge = {
      kind: 'drive_faster',
      headline: 'Driving is faster on this route',
      detail:
        flyDiffScaled > 0.05
          ? `Driving saves ${formatHours(flyDiffScaled)} ${legLabel} door-to-door vs. Fly (${tierLabel}).`
          : `Driving matches Fly (${tierLabel}) door-to-door at ${formatHours(driveHours)} ${legLabel}.`,
    };
  } else {
    const netDeltaUsd = flyCol.netEffectiveCostUsd - driveCol.netEffectiveCostUsd;
    const savedLabel = formatHours(hoursSavedScaled);
    if (netDeltaUsd <= 0.5) {
      const savingsUsd = Math.max(0, -netDeltaUsd);
      const legSuffix = viewMode === 'one_way' ? ' (one-way)' : '';
      const headline =
        travelers === 2
          ? `Flying costs the same or less — and saves ${savedLabel} each${legSuffix}`
          : `Flying costs the same or less — and saves ${savedLabel}${legSuffix}`;
      const detail =
        savingsUsd > 0.5
          ? travelers === 2
            ? `Fly (${tierLabel}) saves ${formatUsd(savingsUsd, 0)} RT effective (${formatUsd(savingsUsd / 2, 0)}/person) compared to driving.`
            : `Fly (${tierLabel}) saves ${formatUsd(savingsUsd, 0)} RT effective compared to driving.`
          : `Fly (${tierLabel}) matches driving on effective trip cost while saving ${savedLabel}${viewMode === 'one_way' ? ' each way' : ' round-trip'}.`;
      gauge = {
        kind: 'fly_same_or_cheaper',
        headline,
        detail,
        hoursSavedLabel: savedLabel,
      };
    } else {
      const combinedRateUsd =
        resolvedTakeaways.combinedCostPerHourUsd ?? netDeltaUsd / hoursSavedRT;
      const perPersonRateUsd =
        resolvedTakeaways.perPersonCostPerHourUsd ?? combinedRateUsd / travelers;
      const gaugeMaxUsd = Math.max(
        60,
        Math.ceil((Math.max(perPersonRateUsd, 40) * 1.2) / 10) * 10,
      );
      const benchmarkPct = (DOT_INTERCITY_BENCHMARK_USD_PER_HR / gaugeMaxUsd) * 100;
      const markerPct = Math.min(97, Math.max(3, (perPersonRateUsd / gaugeMaxUsd) * 100));

      const statusTier: 'below' | 'above' | 'high' =
        perPersonRateUsd <= DOT_INTERCITY_BENCHMARK_USD_PER_HR
          ? 'below'
          : perPersonRateUsd <= DOT_INTERCITY_BENCHMARK_USD_PER_HR * 2
            ? 'above'
            : 'high';
      const statusLabel =
        statusTier === 'below'
          ? 'Below DOT benchmark'
          : statusTier === 'above'
            ? 'Above DOT benchmark'
            : 'Well above DOT benchmark';

      gauge = {
        kind: 'hourly_gauge',
        travelers,
        perPersonRateUsd,
        combinedRateUsd,
        primaryRateLabel:
          travelers === 2
            ? `${formatUsd(perPersonRateUsd, 0)}/hr per person`
            : `${formatUsd(perPersonRateUsd, 0)}/hr`,
        combinedRateLabel:
          travelers === 2 ? `${formatUsd(combinedRateUsd, 0)}/hr combined` : null,
        benchmarkUsdPerHr: DOT_INTERCITY_BENCHMARK_USD_PER_HR,
        gaugeMaxUsd,
        benchmarkPct,
        markerPct,
        statusTier,
        statusLabel,
        hoursSavedLabel: savedLabel,
        costDeltaUsd: netDeltaUsd,
        gutCheckLine: resolvedTakeaways.timeTradeoffGutCheckLine,
      };
    }
  }

  return {
    viewMode,
    viewModeLabel: viewMode === 'one_way' ? 'One-way' : 'Round-trip',
    nights: safeNights,
    stayHours,
    tierLabel,
    flyUnavailable,
    includeEnRouteStop: state.drive.includeEnRouteStop,
    barScaleMaxHours,
    barScaleCaption,
    stayReferenceLinePct,
    stayReferenceLabel,
    drive: {
      hours: driveHours,
      durationLabel: formatHours(driveHours),
      staySharePct: driveStaySharePct,
      stayShareLabel:
        viewMode === 'one_way'
          ? `~${driveStaySharePct}% of stay per leg`
          : `~${driveStaySharePct}% of stay`,
      highwayMinutes: driveHighwayMinutes,
      bufferMinutes: driveBufferMinutes,
      highwayLabel: formatMinutesAsHoursMinutes(driveHighwayMinutes),
      bufferLabel: formatMinutesAsHoursMinutes(driveBufferMinutes),
      barTotalPct: driveBarTotalPct,
      highwayWidthPct: driveHighwayWidthPct,
      bufferWidthPct: driveBufferWidthPct,
      roadDays: driveRoadDays,
      roadDaysLabel: driveRoadDaysLabel,
      overnightNote,
    },
    fly: flyModel,
    roadDaysSavedCaption,
    unpricedPanelMessage,
    unpricedPanelSubtext,
    gauge,
  };
}
