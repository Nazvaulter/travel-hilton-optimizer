import { describe, expect, it } from 'vitest';
import { createDefaultOptimizerState, getDefaultTripDates } from '../constants/presets';
import { calculateOptimizerResults } from '../engine/calculator';
import { buildTextSummary } from '../state/useOptimizerState';
import type { TravelModeResult } from '../types/optimizer';
import { buildAnalyticalTakeaways } from './summaryTakeaways';
import {
  buildTimeTradeoffRow,
  findLowestNetColumn,
  formatCompactTradeoffLabel,
  formatEachWayHours,
  formatEightHourDrivingDays,
  getStaySharePct,
} from './timeContext';

function makeMode(
  mode: TravelModeResult['mode'],
  label: string,
  netEffectiveCostUsd: number,
  totalTravelHours: number,
): TravelModeResult {
  return {
    mode,
    label,
    subtitle: label,
    carrierSummaryLabel: label,
    fareProvenanceLabel: 'MANUAL',
    checkedBagWaiverLabel: null,
    carryOnWaiverLabel: null,
    lines: [],
    baseTransportUsd: 0,
    ancillaryFeesUsd: 0,
    groundAndParkingUsd: 0,
    transportSubtotalUsd: 0,
    transportPointsEarned: 0,
    transportPointsValueUsd: 0,
    hotelGrossCashUsd: 0,
    hotelCashAfterCreditUsd: 0,
    surpassCreditAppliedUsd: 0,
    fnbCashOffsetAppliedUsd: 0,
    amortizedCardFeeUsd: 0,
    fnbCreditValueUsd: 0,
    grossCashOutOfPocketUsd: netEffectiveCostUsd,
    postCreditCashOutOfPocketUsd: netEffectiveCostUsd,
    totalPointsEarned: 0,
    totalPointsEarnedValueUsd: 0,
    pointsRedeemedValueUsd: 0,
    netEffectiveCostUsd,
    totalTravelHours,
    hoursSavedVsDrive: 0,
    costPerHourSavedVsDrive: null,
    totalCardSpendUsd: 0,
    nationalExecutiveSavingsUsd: 0,
  };
}

describe('Dynamic Future Default Dates & Plain-English Time Context', () => {
  it('computes dynamic default dates as today + 30 days through today + 34 days and detects quarter span', () => {
    const fixedNow = new Date('2026-12-20T14:22:00Z');
    const dates = getDefaultTripDates(fixedNow, 4);
    expect(dates.startDate).toBe('2027-01-19');
    expect(dates.endDate).toBe('2027-01-23');
    expect(dates.quartersSpanned).toBe(1);

    const state = createDefaultOptimizerState(fixedNow);
    expect(state.trip.startDate).toBe('2027-01-19');
    expect(state.trip.endDate).toBe('2027-01-23');
    expect(state.trip.nights).toBe(4);

    // Quarter-boundary check (Mar 29 -> Apr 2 spans Q1 -> Q2)
    const boundaryNow = new Date('2027-02-27T12:00:00Z');
    const boundaryDates = getDefaultTripDates(boundaryNow, 4);
    expect(boundaryDates.startDate).toBe('2027-03-29');
    expect(boundaryDates.endDate).toBe('2027-04-02');
    expect(boundaryDates.quartersSpanned).toBe(2);
  });

  it('formats compact each-way hours, stay share percentages, and 8-hour driving day equivalents', () => {
    expect(formatEachWayHours(31.42)).toBe('~15h 43m/way');
    expect(formatEachWayHours(8.7)).toBe('~4h 21m/way');
    expect(formatEachWayHours(10.5)).toBe('~5h 15m/way');

    expect(getStaySharePct(31.42, 4)).toBe(33);
    expect(getStaySharePct(10.5, 4)).toBe(11);
    expect(getStaySharePct(8.7, 4)).toBe(9);

    expect(formatEightHourDrivingDays(20.92)).toBe('2.5');
    expect(formatEightHourDrivingDays(16)).toBe('2');
  });

  it('produces plain-English trade-offs against the lowest-net-cost option on both Compare and Summary tabs', () => {
    // Scenario where Fly Standard is lowest net ($885, 10h 30m) vs Fly Budget ($1,149, 8h 42m) vs Drive ($1,036, 31h 25m)
    const drive = makeMode('drive', 'Drive', 1036, 31 + 25 / 60);
    const budget = makeMode('fly_budget', 'Fly Budget', 1149, 8 + 42 / 60);
    const standard = makeMode('fly_standard', 'Fly Standard', 885, 10.5);

    const lowest = findLowestNetColumn([drive, budget, standard]);
    expect(lowest.mode).toBe('fly_standard');

    expect(formatCompactTradeoffLabel(standard, lowest, drive)).toBe('Cheaper & faster');
    expect(formatCompactTradeoffLabel(budget, lowest, drive)).toBe('+$147/hr to save 1.8h');
    expect(formatCompactTradeoffLabel(drive, lowest, drive)).toBe('+$151 · ~21h slower');

    const standardRow = buildTimeTradeoffRow(standard, lowest, drive, 4);
    expect(standardRow.stayShareLabel).toBe('~11% of a 4-night stay');
    expect(standardRow.plainEnglishTradeoff).toBe(
      'Cheaper and ~21 hrs faster than driving (~2.5 fewer 8-hr days on the road)',
    );

    const budgetRow = buildTimeTradeoffRow(budget, lowest, drive, 4);
    expect(budgetRow.plainEnglishTradeoff).toBe('Pay $264 more to save 1h 48m (~$147/hr)');

    const driveRow = buildTimeTradeoffRow(drive, lowest, drive, 4);
    expect(driveRow.stayShareLabel).toBe('~33% of a 4-night stay');
    expect(driveRow.plainEnglishTradeoff).toBe(
      'Costs $151 more and ~21 hrs longer than Fly Standard (~2.5 extra 8-hr days on the road)',
    );

    // Near-tie costDelta ($0.30) + faster must say "Same cost · faster" (never "Cheaper & faster")
    const tiedFasterBudget = makeMode('fly_budget', 'Fly Budget', 885.3, 8.7);
    expect(formatCompactTradeoffLabel(tiedFasterBudget, standard, drive)).toBe('Same cost · faster');

    // When driving is faster than a long layover flight, never label a flight as "days on the road"
    const shortDrive = makeMode('drive', 'Drive', 600, 3);
    const slowCheapFly = makeMode('fly_budget', 'Fly Budget', 500, 12);
    const slowFlyStd = makeMode('fly_standard', 'Fly Standard', 550, 21);
    const flyLowest = findLowestNetColumn([shortDrive, slowCheapFly, slowFlyStd]);
    expect(flyLowest.mode).toBe('fly_budget');
    expect(buildTimeTradeoffRow(shortDrive, flyLowest, shortDrive, 4).plainEnglishTradeoff).not.toContain(
      'on the road',
    );
    expect(buildTimeTradeoffRow(slowFlyStd, flyLowest, shortDrive, 4).plainEnglishTradeoff).not.toContain(
      'on the road',
    );

    // Singular "1 fewer 8-hr day" / "1 extra 8-hr day" when rounded step is 1
    const drive12h = makeMode('drive', 'Drive', 800, 12);
    const fly4h = makeMode('fly_standard', 'Fly Standard', 700, 4);
    expect(buildTimeTradeoffRow(fly4h, fly4h, drive12h, 4).plainEnglishTradeoff).toContain(
      '~1 fewer 8-hr day on the road',
    );
    expect(buildTimeTradeoffRow(drive12h, fly4h, drive12h, 4).plainEnglishTradeoff).toContain(
      '~1 extra 8-hr day on the road',
    );
  });

  it('generates dual per-person/combined hourly copy for 2 adults and collapses cleanly for 1 adult', () => {
    const state2 = createDefaultOptimizerState();
    state2.trip.travelers = 2;
    state2.trip.roundTripMiles = 1453;
    state2.drive.autoCalcHoursFromSpeed = false;
    state2.drive.manualDrivingHoursRT = 24.0;
    state2.drive.autoRestStops = true;
    state2.drive.restStopMinutesPer3Hours = 15; // 24 + 2 = 26h 00m RT
    state2.flyStandard.carrierId = 'american';
    state2.flyStandard.roundTripFarePerPerson = 420;
    state2.flyStandard.airportBufferHoursRT = 3.0;
    state2.flyStandard.flightHoursRT = 4.0;
    state2.flyStandard.connectionHoursRT = 0;
    state2.flyStandard.groundTransferHoursRT = 3.0; // 10h 00m RT -> saves 16h 00m
    state2.flyBudget.roundTripFarePerPerson = 500; // More expensive than Standard
    state2.chosenMode = null; // Auto-picks lower-net Standard

    const res2 = calculateOptimizerResults(state2);
    const takeaways2 = buildAnalyticalTakeaways(state2, res2);

    expect(takeaways2.comparedFlightMode).toBe('fly_standard');
    expect(takeaways2.timeTradeoffMainLine).toMatch(
      /^Flying \(Standard\) costs \$\d[\d,]* more RT effective \(\+\$\d[\d,]*\/person\) to save 16h 00m each \(26h 00m vs\. 10h 00m RT\) — \$\d+\/hr per person \(\$\d+\/hr combined\)\.$/,
    );
    expect(takeaways2.timeTradeoffGutCheckLine).toContain(
      'Quick gut check: Would you pay $',
    );
    expect(takeaways2.timeTradeoffGutCheckLine).toContain(
      '2026 U.S. DOT intercity benchmark is ~$28/hr per person.)',
    );
    expect(takeaways2.totalTripCostText).toContain('/person');
    expect(takeaways2.totalTripCostText).toContain('after bags/seats');

    // Copy Summary aligns with the updated 3-block text
    const summaryText = buildTextSummary(state2, res2);
    expect(summaryText).toContain('1. Total Trip Cost (Drive vs. Fly — RT):');
    expect(summaryText).toContain('2. Hotel Verdict (Cash vs. Points):');
    expect(summaryText).toContain('3. Time Tradeoff (Is Flying Worth It?):');
    expect(summaryText).toContain(takeaways2.timeTradeoffMainLine);
    expect(summaryText).toContain(takeaways2.timeTradeoffGutCheckLine!);

    // 1 adult collapses cleanly without /person or ($C/hr combined)
    const state1 = structuredClone(state2);
    state1.trip.travelers = 1;
    state1.flyStandard.roundTripFarePerPerson = 650; // Ensure flying costs more than driving for 1 adult too
    state1.flyBudget.roundTripFarePerPerson = 750; // Keep Standard lower-net for 1 adult
    const res1 = calculateOptimizerResults(state1);
    const takeaways1 = buildAnalyticalTakeaways(state1, res1);

    expect(takeaways1.timeTradeoffMainLine).toMatch(
      /^Flying \(Standard\) costs \$\d[\d,]* more RT effective to save 16h 00m RT \(26h 00m vs\. 10h 00m RT\) — \$\d+\/hr\.$/,
    );
    expect(takeaways1.timeTradeoffMainLine).not.toContain('/person');
    expect(takeaways1.timeTradeoffMainLine).not.toContain('combined');
    expect(takeaways1.timeTradeoffGutCheckLine).toContain(
      'Quick gut check: Would you pay $',
    );
  });
});
