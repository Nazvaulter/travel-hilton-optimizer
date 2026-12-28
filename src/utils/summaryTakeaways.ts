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

function selectComparisonFlightColumn(
  state: OptimizerState,
  results: OptimizerResults,
): TravelModeResult | null {
  const budget = results.columns.fly_budget;
  const standard = results.columns.fly_standard;
  const budgetValid = !budget.noMatchingFlightsLabel;
  const standardValid = !standard.noMatchingFlightsLabel;

  if (state.chosenMode === 'fly_budget' && budgetValid) return budget;
  if (state.chosenMode === 'fly_standard' && standardValid) return standard;

  if (budgetValid && standardValid) {
    if (standard.netEffectiveCostUsd < budget.netEffectiveCostUsd - 0.005) {
      return standard;
    }
    if (budget.netEffectiveCostUsd < standard.netEffectiveCostUsd - 0.005) {
      return budget;
    }
    return standard.postCreditCashOutOfPocketUsd <= budget.postCreditCashOutOfPocketUsd
      ? standard
      : budget;
  }
  if (budgetValid) return budget;
  if (standardValid) return standard;
  return null;
}

function formatModeCostClause(
  col: TravelModeResult,
  travelers: 1 | 2,
  label: string,
): string {
  if (col.noMatchingFlightsLabel) {
    return `${label} (${col.noMatchingFlightsLabel.toLowerCase()})`;
  }
  const cashStr = formatUsd(col.postCreditCashOutOfPocketUsd);
  const netStr = formatUsd(col.netEffectiveCostUsd);
  if (travelers === 2) {
    const netPerPerson = formatUsd(col.netEffectiveCostUsd / 2);
    return `${label} ${cashStr} cash / ${netStr} net RT (${netPerPerson}/person net)`;
  }
  return `${label} ${cashStr} cash / ${netStr} net RT`;
}

export function buildAnalyticalTakeaways(
  state: OptimizerState,
  results: OptimizerResults,
): AnalyticalTakeawaysContent {
  const travelers: 1 | 2 = state.trip.travelers === 1 ? 1 : 2;
  const driveCol = results.columns.drive;
  const budgetCol = results.columns.fly_budget;
  const standardCol = results.columns.fly_standard;
  const hotel = results.hotel;
  const propertyDisplay = state.hilton.selectedPropertyName || hotel.brand.name;

  // 1) Total Trip Cost (Drive vs. Fly — RT)
  const driveClause = formatModeCostClause(driveCol, travelers, 'Drive');
  const budgetClause = formatModeCostClause(budgetCol, travelers, 'Fly Budget');
  const standardClause = formatModeCostClause(standardCol, travelers, 'Fly Standard');

  let budgetVsStandardNote: string | null = null;
  if (!budgetCol.noMatchingFlightsLabel && !standardCol.noMatchingFlightsLabel) {
    const netDiff = budgetCol.netEffectiveCostUsd - standardCol.netEffectiveCostUsd;
    const cashDiff = budgetCol.postCreditCashOutOfPocketUsd - standardCol.postCreditCashOutOfPocketUsd;
    if (netDiff > 0.5) {
      const perPersonPart =
        travelers === 2 ? ` (+${formatUsd(netDiff / 2)}/person)` : '';
      budgetVsStandardNote = `After bags and seats, Fly Budget costs ${formatUsd(netDiff)} more than Fly Standard${perPersonPart}.`;
    } else if (netDiff < -0.5) {
      const savings = Math.abs(netDiff);
      const perPersonPart =
        travelers === 2 ? ` (${formatUsd(savings / 2)}/person)` : '';
      budgetVsStandardNote = `After bags and seats, Fly Budget saves ${formatUsd(savings)} over Fly Standard${perPersonPart}.`;
    } else if (cashDiff > 0.5) {
      budgetVsStandardNote = `After bags and seats, Fly Budget requires ${formatUsd(cashDiff)} more cash than Fly Standard with similar net cost.`;
    } else {
      budgetVsStandardNote =
        'After bags and seats, Fly Budget and Fly Standard are essentially tied on RT net cost.';
    }
  }

  const totalTripCostText = `${driveClause}; ${budgetClause}; ${standardClause}.${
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
  const flightCol = selectComparisonFlightColumn(state, results);
  const driveTimeLabel = formatHours(driveCol.totalTravelHours);

  if (!flightCol) {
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

  const tierLabel = flightCol.mode === 'fly_budget' ? 'Budget' : 'Standard';
  const flightTimeLabel = formatHours(flightCol.totalTravelHours);
  const netDelta = flightCol.netEffectiveCostUsd - driveCol.netEffectiveCostUsd;
  const hoursSaved = driveCol.totalTravelHours - flightCol.totalTravelHours;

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
          ? `Flying ${tierLabel} costs ${xStr} more RT net (+${yStr}/person) to save ${savedLabel} each (${driveTimeLabel} vs. ${flightTimeLabel} RT) — ${pStr}/hr per person (${cStr}/hr combined).`
          : `Flying ${tierLabel} costs ${xStr} more RT net to save ${savedLabel} RT (${driveTimeLabel} vs. ${flightTimeLabel} RT) — ${cStr}/hr.`;

      const timeTradeoffGutCheckLine = `Quick gut check: Would you pay ${pStr} right now to skip an hour on the highway? (For context, the 2026 U.S. DOT intercity benchmark is ~$28/hr per person.)`;

      return {
        totalTripCostText,
        budgetVsStandardNote,
        hotelVerdictText,
        timeTradeoffMainLine,
        timeTradeoffGutCheckLine,
        comparedFlightMode: flightCol.mode as 'fly_budget' | 'fly_standard',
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
          ? `Flying ${tierLabel} saves ${sStr} RT net (${sPerPersonStr}/person) and saves ${savedLabel} each (${driveTimeLabel} vs. ${flightTimeLabel} RT) — cheaper and faster than driving.`
          : `Flying ${tierLabel} saves ${sStr} RT net and saves ${savedLabel} RT (${driveTimeLabel} vs. ${flightTimeLabel} RT) — cheaper and faster than driving.`;
      const timeTradeoffGutCheckLine =
        'Quick gut check: Flying already beats driving on both net cost and travel time (for context, the 2026 U.S. DOT intercity benchmark is ~$28/hr per person).';

      return {
        totalTripCostText,
        budgetVsStandardNote,
        hotelVerdictText,
        timeTradeoffMainLine,
        timeTradeoffGutCheckLine,
        comparedFlightMode: flightCol.mode as 'fly_budget' | 'fly_standard',
        combinedCostPerHourUsd: netDelta / hoursSaved,
        perPersonCostPerHourUsd: netDelta / hoursSaved / travelers,
      };
    }

    const timeTradeoffMainLine =
      travelers === 2
        ? `Flying ${tierLabel} matches driving on RT net cost while saving ${savedLabel} each (${driveTimeLabel} vs. ${flightTimeLabel} RT) — $0/hr per person ($0/hr combined).`
        : `Flying ${tierLabel} matches driving on RT net cost while saving ${savedLabel} RT (${driveTimeLabel} vs. ${flightTimeLabel} RT) — $0/hr.`;
    const timeTradeoffGutCheckLine =
      'Quick gut check: Would you pay $0 right now to skip an hour on the highway? (For context, the 2026 U.S. DOT intercity benchmark is ~$28/hr per person.)';

    return {
      totalTripCostText,
      budgetVsStandardNote,
      hotelVerdictText,
      timeTradeoffMainLine,
      timeTradeoffGutCheckLine,
      comparedFlightMode: flightCol.mode as 'fly_budget' | 'fly_standard',
      combinedCostPerHourUsd: 0,
      perPersonCostPerHourUsd: 0,
    };
  }

  // Flying does not save time vs. driving
  const extraFlightTime = formatHours(Math.abs(hoursSaved));
  const costSummary =
    netDelta > 0.5
      ? `costs ${formatUsd(netDelta, 0)} more RT net`
      : netDelta < -0.5
        ? `saves ${formatUsd(Math.abs(netDelta), 0)} RT net`
        : 'matches driving on RT net cost';

  return {
    totalTripCostText,
    budgetVsStandardNote,
    hotelVerdictText,
    timeTradeoffMainLine: `Flying ${tierLabel} ${costSummary} and takes ${extraFlightTime} longer door-to-door than driving (${flightTimeLabel} vs. ${driveTimeLabel} RT).`,
    timeTradeoffGutCheckLine: null,
    comparedFlightMode: flightCol.mode as 'fly_budget' | 'fly_standard',
    combinedCostPerHourUsd: null,
    perPersonCostPerHourUsd: null,
  };
}
