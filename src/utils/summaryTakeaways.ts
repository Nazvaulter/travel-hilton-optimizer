import { HILTON_POINTS_PERK_COPY } from '../constants/hilton2026';
import type { OptimizerResults, OptimizerState, TravelModeResult } from '../types/optimizer';
import { formatHours, formatUsd } from './formatters';

export interface AnalyticalTakeawaysContent {
  totalTripCostText: string;
  budgetVsStandardNote: string | null;
  hotelVerdictText: string | null;
  timeTradeoffMainLine: string;
  timeTradeoffGutCheckLine: string | null;
  comparedFlightMode: 'fly_budget' | 'fly_standard' | null;
  combinedCostPerHourUsd: number | null;
  perPersonCostPerHourUsd: number | null;
}

function isFlightPricedAndValid(col: TravelModeResult): boolean {
  return !col.noMatchingFlightsLabel && !col.isUnpricedFlight;
}

function selectActiveFlightColumn(
  state: OptimizerState,
  results: OptimizerResults,
): TravelModeResult {
  return state.flightFareTier === 'budget'
    ? results.columns.fly_budget
    : results.columns.fly_standard;
}

function formatModeCostClause(
  col: TravelModeResult,
  travelers: 1 | 2,
  label: string,
): string {
  if (col.noMatchingFlightsLabel) {
    return `${label} (${col.noMatchingFlightsLabel.toLowerCase()})`;
  }
  if (col.isUnpricedFlight) {
    return `${label} (enter airfare or refresh)`;
  }
  const cashStr = formatUsd(col.postCreditCashOutOfPocketUsd);
  const netStr = formatUsd(col.netEffectiveCostUsd);
  if (travelers === 2) {
    const netPerPerson = formatUsd(col.netEffectiveCostUsd / 2);
    return `${label} ${cashStr} cash / ${netStr} effective RT (${netPerPerson}/person)`;
  }
  return `${label} ${cashStr} cash / ${netStr} effective RT`;
}

export function buildAnalyticalTakeaways(
  state: OptimizerState,
  results: OptimizerResults,
): AnalyticalTakeawaysContent {
  const travelers: 1 | 2 = state.trip.travelers === 1 ? 1 : 2;
  const driveCol = results.columns.drive;
  const budgetCol = results.columns.fly_budget;
  const standardCol = results.columns.fly_standard;
  const activeFlyCol = selectActiveFlightColumn(state, results);
  const tierLabel = state.flightFareTier === 'budget' ? 'Basic Economy' : 'Standard';
  const hotel = results.hotel;
  const propertyDisplay = state.hilton.selectedPropertyName || hotel.brand.name;

  // 1) Total Trip Cost (Drive vs. Fly — RT) in clean 2-column comparison
  const driveClause = formatModeCostClause(driveCol, travelers, 'Drive');
  const flyClause = formatModeCostClause(activeFlyCol, travelers, `Fly (${tierLabel})`);

  let budgetVsStandardNote: string | null = null;
  if (isFlightPricedAndValid(budgetCol) && isFlightPricedAndValid(standardCol)) {
    const netDiff = budgetCol.netEffectiveCostUsd - standardCol.netEffectiveCostUsd;
    if (netDiff > 0.5) {
      budgetVsStandardNote = `Basic Economy is ${formatUsd(netDiff, 0)} more than Standard after bags/seats.`;
    } else if (netDiff < -0.5) {
      budgetVsStandardNote = `Basic Economy saves ${formatUsd(Math.abs(netDiff), 0)} over Standard after bags/seats.`;
    }
  }

  const totalTripCostText = `${driveClause}; ${flyClause}.${
    budgetVsStandardNote ? ` ${budgetVsStandardNote}` : ''
  }`;

  // 2) Hotel Verdict (Cash vs. Points) — omitted when staying with family
  const isFamilyStay = state.trip.lodgingMode === 'family';
  let hotelVerdictText: string | null = null;
  if (!isFamilyStay) {
    const breakEvenClause =
      hotel.breakEvenPointsTotal > 0
        ? ` Cash wins unless points are <= ${hotel.breakEvenPointsTotal.toLocaleString('en-US')} total (~${hotel.breakEvenPointsPerNight.toLocaleString('en-US')}/night).`
        : '';
    const fifthNightClause = hotel.showFifthNightNudge
      ? ` ${HILTON_POINTS_PERK_COPY.summaryFourNightTip}`
      : '';
    hotelVerdictText = `${hotel.pointsVerdictLabel} at ${propertyDisplay}. ${hotel.pointsVerdictReason}${breakEvenClause}${fifthNightClause}`;
  }

  // 3) Time Tradeoff (Is Flying Worth It?)
  const driveTimeLabel = formatHours(driveCol.totalTravelHours);

  if (activeFlyCol.noMatchingFlightsLabel) {
    return {
      totalTripCostText,
      budgetVsStandardNote,
      hotelVerdictText,
      timeTradeoffMainLine: `Driving takes ${driveTimeLabel} RT${
        state.drive.includeEnRouteStop ? ' (plus 2 overnight stops)' : ''
      }; no matching flights are available under the active stop filter to compare.`,
      timeTradeoffGutCheckLine: null,
      comparedFlightMode: null,
      combinedCostPerHourUsd: null,
      perPersonCostPerHourUsd: null,
    };
  }

  if (activeFlyCol.isUnpricedFlight) {
    return {
      totalTripCostText,
      budgetVsStandardNote,
      hotelVerdictText,
      timeTradeoffMainLine: `Driving takes ${driveTimeLabel} RT${
        state.drive.includeEnRouteStop ? ' (plus 2 overnight stops)' : ''
      }; enter airfare or refresh live flights to compare Fly vs. Drive cost and time tradeoff.`,
      timeTradeoffGutCheckLine: null,
      comparedFlightMode: null,
      combinedCostPerHourUsd: null,
      perPersonCostPerHourUsd: null,
    };
  }

  const flightTimeLabel = formatHours(activeFlyCol.totalTravelHours);
  const netDelta = activeFlyCol.netEffectiveCostUsd - driveCol.netEffectiveCostUsd;
  const hoursSaved = driveCol.totalTravelHours - activeFlyCol.totalTravelHours;

  if (hoursSaved > 0.05) {
    const savedLabel = formatHours(hoursSaved);

    if (netDelta > 0.5) {
      const combinedPerHour = netDelta / hoursSaved;
      const perPersonPerHour = combinedPerHour / travelers;
      const xStr = formatUsd(netDelta, 0);
      const yStr = formatUsd(netDelta / 2, 0);
      const pStr = formatUsd(perPersonPerHour, 0);
      const cStr = formatUsd(combinedPerHour, 0);

      const timeTradeoffMainLine =
        travelers === 2
          ? `Flying (${tierLabel}) costs ${xStr} more RT effective (+${yStr}/person) to save ${savedLabel} each (${driveTimeLabel} vs. ${flightTimeLabel} RT) — ${pStr}/hr per person (${cStr}/hr combined).`
          : `Flying (${tierLabel}) costs ${xStr} more RT effective to save ${savedLabel} RT (${driveTimeLabel} vs. ${flightTimeLabel} RT) — ${cStr}/hr.`;

      const timeTradeoffGutCheckLine = `Quick gut check: Would you pay ${pStr} right now to skip an hour on the highway? (For context, the 2026 U.S. DOT intercity benchmark is ~$28/hr per person.)`;

      return {
        totalTripCostText,
        budgetVsStandardNote,
        hotelVerdictText,
        timeTradeoffMainLine,
        timeTradeoffGutCheckLine,
        comparedFlightMode: activeFlyCol.mode as 'fly_budget' | 'fly_standard',
        combinedCostPerHourUsd: combinedPerHour,
        perPersonCostPerHourUsd: perPersonPerHour,
      };
    }

    if (netDelta < -0.5) {
      const savings = Math.abs(netDelta);
      const sStr = formatUsd(savings, 0);
      const sPerPersonStr = formatUsd(savings / 2, 0);
      const timeTradeoffMainLine =
        travelers === 2
          ? `Flying (${tierLabel}) saves ${sStr} RT effective (${sPerPersonStr}/person) and saves ${savedLabel} each (${driveTimeLabel} vs. ${flightTimeLabel} RT) — cheaper and faster than driving.`
          : `Flying (${tierLabel}) saves ${sStr} RT effective and saves ${savedLabel} RT (${driveTimeLabel} vs. ${flightTimeLabel} RT) — cheaper and faster than driving.`;
      const timeTradeoffGutCheckLine =
        'Quick gut check: Flying already beats driving on both effective cost and travel time (for context, the 2026 U.S. DOT intercity benchmark is ~$28/hr per person).';

      return {
        totalTripCostText,
        budgetVsStandardNote,
        hotelVerdictText,
        timeTradeoffMainLine,
        timeTradeoffGutCheckLine,
        comparedFlightMode: activeFlyCol.mode as 'fly_budget' | 'fly_standard',
        combinedCostPerHourUsd: netDelta / hoursSaved,
        perPersonCostPerHourUsd: netDelta / hoursSaved / travelers,
      };
    }

    const timeTradeoffMainLine =
      travelers === 2
        ? `Flying (${tierLabel}) matches driving on RT effective cost while saving ${savedLabel} each (${driveTimeLabel} vs. ${flightTimeLabel} RT) — $0/hr per person ($0/hr combined).`
        : `Flying (${tierLabel}) matches driving on RT effective cost while saving ${savedLabel} RT (${driveTimeLabel} vs. ${flightTimeLabel} RT) — $0/hr.`;
    const timeTradeoffGutCheckLine =
      'Quick gut check: Would you pay $0 right now to skip an hour on the highway? (For context, the 2026 U.S. DOT intercity benchmark is ~$28/hr per person.)';

    return {
      totalTripCostText,
      budgetVsStandardNote,
      hotelVerdictText,
      timeTradeoffMainLine,
      timeTradeoffGutCheckLine,
      comparedFlightMode: activeFlyCol.mode as 'fly_budget' | 'fly_standard',
      combinedCostPerHourUsd: 0,
      perPersonCostPerHourUsd: 0,
    };
  }

  // Flying does not save time vs. driving
  const extraFlightTime = formatHours(Math.abs(hoursSaved));
  const costSummary =
    netDelta > 0.5
      ? `costs ${formatUsd(netDelta, 0)} more RT effective`
      : netDelta < -0.5
        ? `saves ${formatUsd(Math.abs(netDelta), 0)} RT effective`
        : 'matches driving on RT effective cost';

  return {
    totalTripCostText,
    budgetVsStandardNote,
    hotelVerdictText,
    timeTradeoffMainLine: `Flying (${tierLabel}) ${costSummary} and takes ${extraFlightTime} longer door-to-door than driving (${flightTimeLabel} vs. ${driveTimeLabel} RT).`,
    timeTradeoffGutCheckLine: null,
    comparedFlightMode: activeFlyCol.mode as 'fly_budget' | 'fly_standard',
    combinedCostPerHourUsd: null,
    perPersonCostPerHourUsd: null,
  };
}
