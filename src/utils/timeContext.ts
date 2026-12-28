import type { TravelModeId, TravelModeResult } from '../types/optimizer';
import { formatHours, formatUsd } from './formatters';

export interface TimeTradeoffSummaryRow {
  mode: TravelModeId;
  label: string;
  roundTripLabel: string;
  eachWayLabel: string;
  staySharePct: number;
  stayShareLabel: string;
  plainEnglishTradeoff: string;
  isLowestNet: boolean;
}

export function findLowestNetColumn(columns: TravelModeResult[]): TravelModeResult {
  const comparable = columns.filter(
    (col) => !col.noMatchingFlightsLabel && !col.isUnpricedFlight,
  );
  const pool = comparable.length > 0 ? comparable : columns;
  return pool.reduce((best, curr) => {
    if (curr.netEffectiveCostUsd < best.netEffectiveCostUsd - 0.005) return curr;
    if (
      Math.abs(curr.netEffectiveCostUsd - best.netEffectiveCostUsd) <= 0.005 &&
      curr.totalTravelHours < best.totalTravelHours
    ) {
      return curr;
    }
    return best;
  });
}

export function formatEachWayHours(totalRoundTripHours: number): string {
  const halfHours = Math.max(0, Number.isFinite(totalRoundTripHours) ? totalRoundTripHours : 0) / 2;
  const totalMinutes = Math.round(halfHours * 60);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `~${h}h ${String(m).padStart(2, '0')}m/way`;
}

export function formatMinutesAsHoursMinutes(totalMinutes: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(totalMinutes) ? totalMinutes : 0));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (h === 0) return `${m}m`;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

/**
 * Plain 1-line drive time split:
 * e.g. "~28h 06m highway + ~2h 21m stops/traffic buffer · ~15h 14m each way"
 */
export function formatDriveBreakdownLine(driveCol: TravelModeResult): string | null {
  if (driveCol.mode !== 'drive') return null;
  if (
    typeof driveCol.driveHighwayMinutes !== 'number' ||
    typeof driveCol.driveBufferMinutes !== 'number'
  ) {
    return null;
  }
  const highwayLabel = formatMinutesAsHoursMinutes(driveCol.driveHighwayMinutes);
  const bufferLabel = formatMinutesAsHoursMinutes(driveCol.driveBufferMinutes);
  const eachWayMinutes = Math.round((Math.max(0, driveCol.totalTravelHours) / 2) * 60);
  const eachWayLabel = formatMinutesAsHoursMinutes(eachWayMinutes);
  return `~${highwayLabel} highway + ~${bufferLabel} stops/traffic buffer · ~${eachWayLabel} each way`;
}

export function getStaySharePct(totalRoundTripHours: number, nights: number): number {
  const safeNights = Math.max(1, Math.round(Number.isFinite(nights) ? nights : 1));
  const safeHours = Math.max(0, Number.isFinite(totalRoundTripHours) ? totalRoundTripHours : 0);
  return Math.round((safeHours / (safeNights * 24)) * 100);
}

export function formatEightHourDrivingDays(hoursGap: number): string {
  const absHours = Math.abs(hoursGap);
  const halfDaySteps = Math.round((absHours / 8) * 2) / 2;
  return Number.isInteger(halfDaySteps) ? String(halfDaySteps) : halfDaySteps.toFixed(1);
}

function formatRoadDaysClause(hoursGap: number, adjective: 'fewer' | 'extra'): string {
  const steps = formatEightHourDrivingDays(hoursGap);
  const unit = steps === '1' ? 'day' : 'days';
  return `~${steps} ${adjective} 8-hr ${unit} on the road`;
}

export function formatCompactTradeoffLabel(
  col: TravelModeResult,
  lowestNetCol: TravelModeResult,
  driveCol: TravelModeResult,
): string | null {
  if (col.mode === lowestNetCol.mode) {
    if (
      col.mode !== 'drive' &&
      col.totalTravelHours < driveCol.totalTravelHours - 0.05 &&
      driveCol.netEffectiveCostUsd > col.netEffectiveCostUsd + 0.5
    ) {
      return 'Cheaper & faster';
    }
    return null;
  }

  const costDelta = col.netEffectiveCostUsd - lowestNetCol.netEffectiveCostUsd;
  const hoursSaved = lowestNetCol.totalTravelHours - col.totalTravelHours;

  if (hoursSaved > 0.05) {
    if (costDelta <= 0.5) return 'Same cost · faster';
    const perHour = Math.round(costDelta / hoursSaved);
    return `+${formatUsd(perHour, 0)}/hr to save ${hoursSaved.toFixed(1)}h`;
  }

  if (hoursSaved < -0.05) {
    const extraHours = Math.round(Math.abs(hoursSaved));
    if (costDelta > 0.5) {
      return extraHours >= 1
        ? `+${formatUsd(costDelta, 0)} · ~${extraHours}h slower`
        : `+${formatUsd(costDelta, 0)} · slower`;
    }
    return extraHours >= 1 ? `~${extraHours}h slower` : 'Slower';
  }

  return costDelta > 0.5 ? `+${formatUsd(costDelta, 0)} · same time` : null;
}

export function buildTimeTradeoffRow(
  col: TravelModeResult,
  lowestNetCol: TravelModeResult,
  driveCol: TravelModeResult,
  nights: number,
): TimeTradeoffSummaryRow {
  const safeNights = Math.max(1, Math.round(Number.isFinite(nights) ? nights : 1));
  const staySharePct = getStaySharePct(col.totalTravelHours, safeNights);
  const stayShareLabel = `~${staySharePct}% of a ${safeNights}-night stay`;
  const isLowestNet = col.mode === lowestNetCol.mode;

  let plainEnglishTradeoff: string;

  if (isLowestNet) {
    if (
      col.mode !== 'drive' &&
      col.totalTravelHours < driveCol.totalTravelHours - 0.05 &&
      driveCol.netEffectiveCostUsd > col.netEffectiveCostUsd + 0.5
    ) {
      const hoursFaster = driveCol.totalTravelHours - col.totalTravelHours;
      const hoursPhrase = hoursFaster >= 8 ? `~${Math.round(hoursFaster)} hrs` : formatHours(hoursFaster);
      const daysPart =
        hoursFaster >= 8 ? ` (${formatRoadDaysClause(hoursFaster, 'fewer')})` : '';
      plainEnglishTradeoff = `Cheaper and ${hoursPhrase} faster than driving${daysPart}`;
    } else {
      plainEnglishTradeoff = `Lowest net-cost baseline (${formatUsd(col.netEffectiveCostUsd)} net)`;
    }
  } else {
    const costDelta = col.netEffectiveCostUsd - lowestNetCol.netEffectiveCostUsd;
    const hoursSaved = lowestNetCol.totalTravelHours - col.totalTravelHours;

    if (hoursSaved > 0.05) {
      const savedPhrase =
        hoursSaved >= 8 ? `~${Math.round(hoursSaved)} hrs` : formatHours(hoursSaved);
      const perHour = Math.round(costDelta / hoursSaved);
      const daysPart =
        hoursSaved >= 8 && lowestNetCol.mode === 'drive' && col.mode !== 'drive'
          ? `; ${formatRoadDaysClause(hoursSaved, 'fewer')}`
          : '';
      plainEnglishTradeoff =
        costDelta > 0.5
          ? `Pay ${formatUsd(costDelta)} more to save ${savedPhrase} (~${formatUsd(perHour)}/hr${daysPart})`
          : `Same net cost and ${savedPhrase} faster than ${lowestNetCol.label}`;
    } else if (hoursSaved < -0.05) {
      const extraHours = Math.abs(hoursSaved);
      const extraPhrase =
        extraHours >= 8 ? `~${Math.round(extraHours)} hrs` : formatHours(extraHours);
      const daysPart =
        extraHours >= 8 && col.mode === 'drive'
          ? ` (${formatRoadDaysClause(extraHours, 'extra')})`
          : '';
      plainEnglishTradeoff =
        costDelta > 0.5
          ? `Costs ${formatUsd(costDelta)} more and ${extraPhrase} longer than ${lowestNetCol.label}${daysPart}`
          : `${extraPhrase} longer than ${lowestNetCol.label}${daysPart}`;
    } else {
      plainEnglishTradeoff =
        costDelta > 0.5
          ? `Pay ${formatUsd(costDelta)} more with similar door-to-door time vs. ${lowestNetCol.label}`
          : `Same net cost and door-to-door time as ${lowestNetCol.label}`;
    }
  }

  return {
    mode: col.mode,
    label: col.label,
    roundTripLabel: formatHours(col.totalTravelHours),
    eachWayLabel: formatEachWayHours(col.totalTravelHours),
    staySharePct,
    stayShareLabel,
    plainEnglishTradeoff,
    isLowestNet,
  };
}
