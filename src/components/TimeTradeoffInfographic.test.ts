import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createDefaultOptimizerState } from '../constants/presets';
import { calculateOptimizerResults } from '../engine/calculator';
import {
  formatReceiptPointsEarnNote,
  formatTransportReceiptHeader,
} from '../utils/formatters';
import {
  DOT_INTERCITY_BENCHMARK_USD_PER_HR,
  buildRoadDayBlocks,
  buildTimeTradeoffInfographicModel,
} from '../utils/timeTradeoffInfographicModel';
import { StickyHeader } from './StickyHeader';
import { TimeTradeoffInfographic } from './TimeTradeoffInfographic';

function buildBasePricedState() {
  const state = createDefaultOptimizerState();
  state.trip.nights = 4;
  state.trip.travelers = 2;
  state.trip.roundTripMiles = 1650;
  state.drive.autoCalcHoursFromSpeed = false;
  // 28h 06m highway + 3h 19m rest/buffer = 31h 25m RT (31.4167 hrs)
  state.drive.manualDrivingHoursRT = 28.1;
  state.drive.autoRestStops = false;
  state.drive.restStopHoursRT = 3 + 19 / 60;
  state.flightFareTier = 'standard';
  state.flyStandard.fareSource = 'manual';
  state.flyStandard.roundTripFarePerPerson = 420;
  // 9h 16m RT door-to-door (9.2667 hrs)
  state.flyStandard.airportBufferHoursRT = 3.0;
  state.flyStandard.flightHoursRT = 4.0;
  state.flyStandard.connectionHoursRT = 0.7667;
  state.flyStandard.groundTransferHoursRT = 1.5;
  return state;
}

describe('TimeTradeoffInfographic & Mobile/Receipt Cleanups', () => {
  it('(a) calculates 8-hour road-day tiles and scales durations cleanly between Round-trip and One-way', () => {
    const driveBlocks = buildRoadDayBlocks(31 + 25 / 60);
    expect(driveBlocks.roundedDaysLabel).toBe('3.9');
    expect(driveBlocks.tiles).toHaveLength(4);
    expect(driveBlocks.tiles[0].fillRatio).toBe(1);
    expect(driveBlocks.tiles[2].fillRatio).toBe(1);
    expect(driveBlocks.tiles[3].isPartial).toBe(true);
    expect(driveBlocks.tiles[3].fillRatio).toBeCloseTo((31 + 25 / 60 - 24) / 8, 3);

    const flyBlocks = buildRoadDayBlocks(9 + 16 / 60);
    expect(flyBlocks.roundedDaysLabel).toBe('1.2');
    expect(flyBlocks.tiles).toHaveLength(2);
    expect(flyBlocks.tiles[0].fillRatio).toBe(1);
    expect(flyBlocks.tiles[1].isPartial).toBe(true);
    expect(flyBlocks.tiles[1].fillRatio).toBeCloseTo((9 + 16 / 60 - 8) / 8, 3);

    const state = buildBasePricedState();
    const results = calculateOptimizerResults(state);

    const rtModel = buildTimeTradeoffInfographicModel(state, results, 'round_trip');
    expect(rtModel.drive.durationLabel).toBe('31h 25m');
    expect(rtModel.drive.roadDaysLabel).toBe('~3.9 road days');
    expect(rtModel.drive.staySharePct).toBe(33);
    expect(rtModel.drive.highwayMinutes).toBe(results.columns.drive.driveHighwayMinutes);
    expect(rtModel.drive.bufferMinutes).toBe(results.columns.drive.driveBufferMinutes);
    expect(rtModel.fly?.durationLabel).toBe('9h 16m');
    expect(rtModel.fly?.travelDaysLabel).toBe('~1.2 travel days');
    expect(rtModel.barScaleMaxHours).toBe(96);

    const owModel = buildTimeTradeoffInfographicModel(state, results, 'one_way');
    expect(owModel.drive.hours).toBeCloseTo(rtModel.drive.hours / 2, 4);
    expect(owModel.fly?.hours).toBeCloseTo((rtModel.fly?.hours ?? 0) / 2, 4);
    expect(owModel.drive.durationLabel).toBe('15h 43m');
    expect(owModel.fly?.durationLabel).toBe('4h 38m');
    expect(owModel.drive.roadDaysLabel).toBe('~2.0 road days');
    expect(owModel.fly?.travelDaysLabel).toBe('~0.6 travel days');
    // One-way scales cleanly to the slower leg so bars fill proportionally
    expect(owModel.barScaleMaxHours).toBeCloseTo(owModel.drive.hours, 4);
    expect(owModel.drive.barTotalPct).toBeCloseTo(100, 2);
    expect(owModel.fly?.barWidthPct).toBeCloseTo(
      ((owModel.fly?.hours ?? 0) / owModel.drive.hours) * 100,
      2,
    );
    expect(owModel.barScaleCaption).toContain('One-way leg');
  });

  it('(b) omits Fly bar, Fly tiles, and hourly gauge when airfare is unpriced ($0, no live match)', () => {
    const state = buildBasePricedState();
    state.flyStandard.roundTripFarePerPerson = 0;
    state.flyStandard.fareSource = 'manual';
    const results = calculateOptimizerResults(state);

    const model = buildTimeTradeoffInfographicModel(state, results, 'round_trip');
    expect(model.flyUnavailable).toBe(true);
    expect(model.fly).toBeNull();
    expect(model.gauge.kind).toBe('unpriced');

    const html = renderToStaticMarkup(
      createElement(TimeTradeoffInfographic, { state, results }),
    );
    expect(html).toContain('Enter airfare or refresh to compare Fly vs. Drive time cost');
    expect(html).toContain('tti-fly-unpriced-panel');
    expect(html).toContain('~3.9 road days');
    expect(html).not.toContain('tti-hourly-benchmark-gauge');
    expect(html).not.toContain('travel days');
    expect(html).not.toContain('tti-bar-seg--fly');
  });

  it('(c) renders green savings banner instead of negative $/hr gauge when Fly costs the same or less than Drive', () => {
    const state = buildBasePricedState();
    // Make flying strictly cheaper than driving while still much faster
    state.flyStandard.roundTripFarePerPerson = 90;
    state.flyGround.homeAccessMode = 'dropoff';
    state.flyGround.destGroundMode = 'family_pickup';
    const results = calculateOptimizerResults(state);

    expect(results.columns.fly_standard.netEffectiveCostUsd).toBeLessThanOrEqual(
      results.columns.drive.netEffectiveCostUsd,
    );

    const model = buildTimeTradeoffInfographicModel(state, results, 'round_trip');
    expect(model.gauge.kind).toBe('fly_same_or_cheaper');

    const html = renderToStaticMarkup(
      createElement(TimeTradeoffInfographic, { state, results }),
    );
    expect(html).toContain('tti-fly-savings-banner');
    expect(html).toContain('Flying costs the same or less — and saves 22h 09m each');
    expect(html).not.toContain('tti-hourly-benchmark-gauge');
    expect(html).not.toContain('-$');
  });

  it('(d) renders per-person and combined gauge labels for 2 adults, collapses to single $/hr for 1 adult, and hides gauge when driving is faster', () => {
    // 2 adults: Fly costs more than Drive -> shows $/hr per person + ($/hr combined) + DOT ~$28/hr + gut check
    const state2 = buildBasePricedState();
    state2.trip.travelers = 2;
    state2.flyStandard.roundTripFarePerPerson = 600;
    const res2 = calculateOptimizerResults(state2);
    const model2 = buildTimeTradeoffInfographicModel(state2, res2, 'round_trip');

    expect(model2.gauge.kind).toBe('hourly_gauge');
    if (model2.gauge.kind === 'hourly_gauge') {
      expect(model2.gauge.benchmarkUsdPerHr).toBe(DOT_INTERCITY_BENCHMARK_USD_PER_HR);
      expect(model2.gauge.primaryRateLabel).toMatch(/^\$\d+\/hr per person$/);
      expect(model2.gauge.combinedRateLabel).toMatch(/^\$\d+\/hr combined$/);
      expect(model2.gauge.gutCheckLine).toContain(
        'Would you pay $',
      );
      expect(model2.gauge.gutCheckLine).toContain(
        'right now to skip an hour on the highway?',
      );
    }

    const html2 = renderToStaticMarkup(
      createElement(TimeTradeoffInfographic, { state: state2, results: res2 }),
    );
    expect(html2).toContain('tti-hourly-benchmark-gauge');
    expect(html2).toContain('/hr per person');
    expect(html2).toContain('/hr combined');
    expect(html2).toContain('2026 U.S. DOT benchmark (~$28/hr per person)');
    expect(html2).toContain('right now to skip an hour on the highway?');

    // 1 adult: collapses cleanly to single $/hr without "per person" or "combined" on the rate line
    const state1 = structuredClone(state2);
    state1.trip.travelers = 1;
    state1.flyStandard.roundTripFarePerPerson = 850;
    const res1 = calculateOptimizerResults(state1);
    const model1 = buildTimeTradeoffInfographicModel(state1, res1, 'round_trip');

    expect(model1.gauge.kind).toBe('hourly_gauge');
    if (model1.gauge.kind === 'hourly_gauge') {
      expect(model1.gauge.primaryRateLabel).toMatch(/^\$\d+\/hr$/);
      expect(model1.gauge.primaryRateLabel).not.toContain('per person');
      expect(model1.gauge.combinedRateLabel).toBeNull();
    }

    const html1 = renderToStaticMarkup(
      createElement(TimeTradeoffInfographic, { state: state1, results: res1 }),
    );
    expect(html1).toContain('tti-hourly-benchmark-gauge');
    expect(html1).not.toContain('tti-gauge-rate-combined');
    expect(html1).not.toContain('/hr combined');

    // Short hop where Driving is faster -> neutral banner, no hourly gauge
    const shortHop = buildBasePricedState();
    shortHop.drive.manualDrivingHoursRT = 3.0;
    shortHop.drive.restStopHoursRT = 0;
    const resShort = calculateOptimizerResults(shortHop);
    const modelShort = buildTimeTradeoffInfographicModel(shortHop, resShort, 'round_trip');
    expect(modelShort.gauge.kind).toBe('drive_faster');

    const htmlShort = renderToStaticMarkup(
      createElement(TimeTradeoffInfographic, { state: shortHop, results: resShort }),
    );
    expect(htmlShort).toContain('tti-drive-faster-banner');
    expect(htmlShort).toContain('Driving is faster on this route');
    expect(htmlShort).not.toContain('tti-hourly-benchmark-gauge');
  });

  it('(e) formats Step 2 receipt headers with dashes (no nested parens), plain-English points notes, and mobile header RT sub-line', () => {
    expect(formatTransportReceiptHeader('fly_standard', 'Standard')).toBe(
      '1. Transport — Fly (Standard)',
    );
    expect(formatTransportReceiptHeader('fly_budget', 'Basic Economy')).toBe(
      '1. Transport — Fly (Basic Economy)',
    );
    expect(formatTransportReceiptHeader('drive', 'Standard')).toBe('1. Transport — Drive');

    // Plain-English points earn notes (no cryptic "3x (210 pts)" shorthand)
    const state = buildBasePricedState();
    state.flyGround.homeAccessMode = 'parking';
    state.flyGround.airportParkingDays = 5;
    state.flyGround.airportDailyParkingRate = 14; // $70 -> 210 pts at 3x card
    const results = calculateOptimizerResults(state);
    const homeParkingLine = results.columns.fly_standard.lines.find(
      (line) => line.key === 'home_access',
    );
    expect(homeParkingLine).toBeDefined();
    expect(homeParkingLine?.surpassMultiplierLabel).toBe('3x card');
    expect(formatReceiptPointsEarnNote(homeParkingLine!)).toBe('Earns 210 pts (3x card)');

    const tollsLine = results.columns.drive.lines.find((line) => line.key === 'tolls');
    expect(tollsLine?.surpassMultiplierLabel).toBe('3x card');
    expect(formatReceiptPointsEarnNote(tollsLine!)).toBe(
      `Earns ${tollsLine!.pointsEarned.toLocaleString('en-US')} pts (3x card)`,
    );

    const fuelLine = results.columns.drive.lines.find((line) => line.key === 'fuel');
    expect(fuelLine?.surpassMultiplierLabel).toBe('6x U.S. gas');
    expect(formatReceiptPointsEarnNote(fuelLine!)).toContain('6x U.S. gas');
    expect(formatReceiptPointsEarnNote({ pointsEarned: 0, surpassMultiplierLabel: '3x card' })).toBe(
      '',
    );

    // StickyHeader includes compact masthead-mode-rtline for 2 adults (RT total · $X/ea) and 1 adult (RT total only)
    const headerHtml2 = renderToStaticMarkup(
      createElement(StickyHeader, {
        activeTab: 'summary',
        onSelectTab: () => {},
        onRefreshLive: () => {},
        isRefreshingLive: false,
        state,
        results,
      }),
    );
    expect(headerHtml2).toContain('masthead-mode-rtline');
    expect(headerHtml2).toContain('RT total');
    expect(headerHtml2).toContain('/ea');

    const state1 = structuredClone(state);
    state1.trip.travelers = 1;
    const res1 = calculateOptimizerResults(state1);
    const headerHtml1 = renderToStaticMarkup(
      createElement(StickyHeader, {
        activeTab: 'summary',
        onSelectTab: () => {},
        onRefreshLive: () => {},
        isRefreshingLive: false,
        state: state1,
        results: res1,
      }),
    );
    expect(headerHtml1).toContain('masthead-mode-rtline');
    expect(headerHtml1).toContain('RT total');
    expect(headerHtml1).not.toContain('/ea');
  });
});
