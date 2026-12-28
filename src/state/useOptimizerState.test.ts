import { describe, expect, it } from 'vitest';
import {
  HILTON_POINTS_PERK_COPY,
  resolvePointsValuationLabel,
} from '../constants/hilton2026';
import { createDefaultOptimizerState } from '../constants/presets';
import { calculateOptimizerResults } from '../engine/calculator';
import {
  DEFAULTS_MIGRATION_KEY,
  DEFAULTS_MIGRATION_KEY_V1,
  DEFAULTS_MIGRATION_VERSION,
  DEFAULTS_MIGRATION_VERSION_V1,
  applyAssumptionsPatch,
  buildTextSummary,
  loadInitialState,
  resolveFlightTierSelection,
} from './useOptimizerState';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

describe('Flight Tier Default Selection, budgetMoreExpensive Flag & One-Time Defaults Migration', () => {
  it('defaults to the lower-net flight tier, flags budgetMoreExpensive, and never overrides explicit manual clicks', () => {
    const state = createDefaultOptimizerState();
    state.chosenMode = null;
    state.trip.travelers = 2;
    state.flyBudget.carrierId = 'allegiant';
    state.flyBudget.roundTripFarePerPerson = 250; // $500 base + $268 carry-on/seats = $768
    state.flyStandard.carrierId = 'american'; // $0 checked bag via AA card
    state.flyStandard.roundTripFarePerPerson = 300; // $600 base + $0 bags = $600

    const resStandardCheaper = calculateOptimizerResults(state);
    const selAuto = resolveFlightTierSelection(resStandardCheaper, null);
    expect(selAuto.lowerNetFlightMode).toBe('fly_standard');
    expect(selAuto.effectiveSelectedMode).toBe('fly_standard');
    expect(selAuto.effectiveFlightMode).toBe('fly_standard');
    expect(selAuto.isManualSelection).toBe(false);
    expect(selAuto.budgetMoreExpensive).toBe(true);
    expect(selAuto.budgetMoreExpensiveAmountUsd).toBeGreaterThan(150);

    // Explicit manual click on Fly Budget stays sticky and is NEVER overridden by lower-net Standard
    const selManualBudget = resolveFlightTierSelection(resStandardCheaper, 'fly_budget');
    expect(selManualBudget.lowerNetFlightMode).toBe('fly_standard');
    expect(selManualBudget.effectiveSelectedMode).toBe('fly_budget');
    expect(selManualBudget.effectiveFlightMode).toBe('fly_budget');
    expect(selManualBudget.isManualSelection).toBe(true);
    expect(selManualBudget.budgetMoreExpensive).toBe(true);

    // Explicit manual click on Drive stays sticky too
    const selManualDrive = resolveFlightTierSelection(resStandardCheaper, 'drive');
    expect(selManualDrive.effectiveSelectedMode).toBe('drive');
    expect(selManualDrive.effectiveFlightMode).toBe('fly_standard');

    // When Fly Budget is cheaper than Standard after bags/seats, lower-net defaults to fly_budget
    const cheaperBudgetState = structuredClone(state);
    cheaperBudgetState.flyBudget.roundTripFarePerPerson = 120; // $240 + $268 = $508 < $600
    const resBudgetCheaper = calculateOptimizerResults(cheaperBudgetState);
    const selBudgetAuto = resolveFlightTierSelection(resBudgetCheaper, null);
    expect(selBudgetAuto.lowerNetFlightMode).toBe('fly_budget');
    expect(selBudgetAuto.effectiveSelectedMode).toBe('fly_budget');
    expect(selBudgetAuto.budgetMoreExpensive).toBe(false);
  });

  it('migrates legacy 0.50c/pt and <=1 stop defaults once while preserving saved route, cards, hotel, and future overrides', () => {
    const storage = createMemoryStorage();
    const legacySaved: Record<string, unknown> = {
      ...createDefaultOptimizerState(),
      chosenMode: 'fly_standard',
    };
    const typedLegacy = legacySaved as unknown as ReturnType<typeof createDefaultOptimizerState>;
    typedLegacy.trip.origin = 'Bristol Township, PA';
    typedLegacy.trip.destination = 'Bluffton, SC';
    typedLegacy.trip.originAirportIata = 'PHL';
    typedLegacy.trip.destAirportIata = 'SAV';
    typedLegacy.trip.roundTripMiles = 1453;
    typedLegacy.trip.maxStops = 1; // legacy <=1 stop default
    typedLegacy.assumptions.pointValuationUsd = 0.005; // legacy 0.50c/pt default
    typedLegacy.assumptions.pointsValuationPreset = 'saver';
    typedLegacy.wallet.unitedAirlinesCard = false;
    typedLegacy.hilton.selectedPropertyName = 'Hilton Garden Inn Hilton Head';
    typedLegacy.hilton.nightlyCashRate = 215;
    typedLegacy.hilton.pointsPerNight = 48000;
    typedLegacy.hilton.bookingMode = 'points';

    storage.setItem('hilton_travel_optimizer_2026_v2', JSON.stringify(legacySaved));

    // 1) First load runs the one-time migration
    const migrated = loadInitialState(storage);
    expect(migrated.assumptions.pointValuationUsd).toBe(0.004);
    expect(migrated.assumptions.pointsValuationPreset).toBe('balanced');
    expect(migrated.trip.maxStops).toBe(0);
    expect(storage.getItem(DEFAULTS_MIGRATION_KEY)).not.toBeNull();

    // Saved route, wallet, hotel, and manual selection are fully preserved
    expect(migrated.trip.origin).toBe('Bristol Township, PA');
    expect(migrated.trip.destination).toBe('Bluffton, SC');
    expect(migrated.trip.originAirportIata).toBe('PHL');
    expect(migrated.trip.destAirportIata).toBe('SAV');
    expect(migrated.trip.roundTripMiles).toBe(1453);
    expect(migrated.wallet.unitedAirlinesCard).toBe(false);
    expect(migrated.hilton.selectedPropertyName).toBe('Hilton Garden Inn Hilton Head');
    expect(migrated.hilton.nightlyCashRate).toBe(215);
    expect(migrated.hilton.pointsPerNight).toBe(48000);
    expect(migrated.hilton.bookingMode).toBe('points');
    expect(migrated.chosenMode).toBe('fly');
    expect(migrated.flightFareTier).toBe('standard');

    // 2) User explicitly switches BACK to Saver (0.50c/pt) and <=1 stop -> next reload preserves overrides
    const explicitOverride = structuredClone(migrated);
    explicitOverride.assumptions.pointValuationUsd = 0.005;
    explicitOverride.assumptions.pointsValuationPreset = 'saver';
    explicitOverride.trip.maxStops = 1;
    storage.setItem('hilton_travel_optimizer_2026_v2', JSON.stringify(explicitOverride));

    const reloaded = loadInitialState(storage);
    expect(reloaded.assumptions.pointValuationUsd).toBe(0.005);
    expect(reloaded.assumptions.pointsValuationPreset).toBe('saver');
    expect(reloaded.trip.maxStops).toBe(1);

    // 3) Returning browser already on custom non-legacy values (Burn 0.35c & <=2 stops) is untouched
    const customStorage = createMemoryStorage();
    const customLegacy = createDefaultOptimizerState();
    customLegacy.assumptions.pointValuationUsd = 0.0035;
    customLegacy.assumptions.pointsValuationPreset = 'burn';
    customLegacy.trip.maxStops = 2;
    customStorage.setItem('hilton_travel_optimizer_2026_v2', JSON.stringify(customLegacy));

    const customLoaded = loadInitialState(customStorage);
    expect(customLoaded.assumptions.pointValuationUsd).toBe(0.0035);
    expect(customLoaded.assumptions.pointsValuationPreset).toBe('burn');
    expect(customLoaded.trip.maxStops).toBe(2);
  });

  it('runs v2 migration to move legacy 0.005 + balanced to 0.004 even when v1 already ran, without touching explicit saver or custom overrides', () => {
    // 1) Browser already ran v1, but still carries mismatched 0.005 + balanced -> migrates to 0.004
    const mismatchStorage = createMemoryStorage();
    mismatchStorage.setItem(DEFAULTS_MIGRATION_KEY_V1, DEFAULTS_MIGRATION_VERSION_V1);

    const staleBalanced = createDefaultOptimizerState();
    staleBalanced.trip.origin = 'Bristol Township, PA';
    staleBalanced.trip.destination = 'Bluffton, SC';
    staleBalanced.trip.maxStops = 1; // post-v1 choice must stay untouched
    staleBalanced.wallet.unitedAirlinesCard = false;
    staleBalanced.hilton.selectedPropertyName = 'Hilton Garden Inn Hilton Head';
    staleBalanced.hilton.nightlyCashRate = 132;
    staleBalanced.hilton.pointsPerNight = 67500;
    staleBalanced.assumptions.pointValuationUsd = 0.005;
    staleBalanced.assumptions.pointsValuationPreset = 'balanced';
    mismatchStorage.setItem('hilton_travel_optimizer_2026_v2', JSON.stringify(staleBalanced));

    const migrated = loadInitialState(mismatchStorage);
    expect(migrated.assumptions.pointValuationUsd).toBe(0.004);
    expect(migrated.assumptions.pointsValuationPreset).toBe('balanced');
    expect(resolvePointsValuationLabel(migrated.assumptions.pointValuationUsd)).toBe('Balanced');
    expect(mismatchStorage.getItem(DEFAULTS_MIGRATION_KEY)).toBe(DEFAULTS_MIGRATION_VERSION);

    // Preserves saved route, wallet, hotel, and post-v1 maxStops
    expect(migrated.trip.origin).toBe('Bristol Township, PA');
    expect(migrated.trip.destination).toBe('Bluffton, SC');
    expect(migrated.trip.maxStops).toBe(1);
    expect(migrated.wallet.unitedAirlinesCard).toBe(false);
    expect(migrated.hilton.selectedPropertyName).toBe('Hilton Garden Inn Hilton Head');
    expect(migrated.hilton.nightlyCashRate).toBe(132);
    expect(migrated.hilton.pointsPerNight).toBe(67500);

    // 2) Browser already ran v1 and user explicitly chose Saver (0.005 + saver) -> preserved
    const saverStorage = createMemoryStorage();
    saverStorage.setItem(DEFAULTS_MIGRATION_KEY_V1, DEFAULTS_MIGRATION_VERSION_V1);
    const explicitSaver = createDefaultOptimizerState();
    explicitSaver.assumptions.pointValuationUsd = 0.005;
    explicitSaver.assumptions.pointsValuationPreset = 'saver';
    saverStorage.setItem('hilton_travel_optimizer_2026_v2', JSON.stringify(explicitSaver));

    const loadedSaver = loadInitialState(saverStorage);
    expect(loadedSaver.assumptions.pointValuationUsd).toBe(0.005);
    expect(loadedSaver.assumptions.pointsValuationPreset).toBe('saver');
    expect(resolvePointsValuationLabel(loadedSaver.assumptions.pointValuationUsd)).toBe('Saver');

    // 3) Browser already ran v1 and user entered a custom valuation (0.0045 + balanced) -> preserved
    const customStorage = createMemoryStorage();
    customStorage.setItem(DEFAULTS_MIGRATION_KEY_V1, DEFAULTS_MIGRATION_VERSION_V1);
    const explicitCustom = createDefaultOptimizerState();
    explicitCustom.assumptions.pointValuationUsd = 0.0045;
    explicitCustom.assumptions.pointsValuationPreset = 'balanced';
    customStorage.setItem('hilton_travel_optimizer_2026_v2', JSON.stringify(explicitCustom));

    const loadedCustom = loadInitialState(customStorage);
    expect(loadedCustom.assumptions.pointValuationUsd).toBe(0.0045);
    expect(resolvePointsValuationLabel(loadedCustom.assumptions.pointValuationUsd)).toBe('Custom');

    // 4) Browser already ran v1 and user chose Burn (0.0035 + burn) -> preserved
    const burnStorage = createMemoryStorage();
    burnStorage.setItem(DEFAULTS_MIGRATION_KEY_V1, DEFAULTS_MIGRATION_VERSION_V1);
    const explicitBurn = createDefaultOptimizerState();
    explicitBurn.assumptions.pointValuationUsd = 0.0035;
    explicitBurn.assumptions.pointsValuationPreset = 'burn';
    burnStorage.setItem('hilton_travel_optimizer_2026_v2', JSON.stringify(explicitBurn));

    const loadedBurn = loadInitialState(burnStorage);
    expect(loadedBurn.assumptions.pointValuationUsd).toBe(0.0035);
    expect(loadedBurn.assumptions.pointsValuationPreset).toBe('burn');
    expect(resolvePointsValuationLabel(loadedBurn.assumptions.pointValuationUsd)).toBe('Burn');
  });

  it('clicking Balanced preset sets 0.004 and shifts Cash vs. Points spread immediately ($901.89 -> $614.29) and uses Silver+ 5th Night Free copy', () => {
    const state = createDefaultOptimizerState();
    state.trip.nights = 4;
    state.hilton.brandId = 'hilton_garden_inn';
    state.hilton.selectedTier = 'diamond';
    state.hilton.hasSurpassCard = true;
    state.wallet.amexHiltonSurpass = true;
    state.hilton.payWithSurpassCard = true;
    state.hilton.nightlyCashRate = 132; // $528 room subtotal
    state.hilton.taxRatePct = 11; // $58.08 tax -> $586.08 gross
    state.hilton.includeResortFee = false;
    state.hilton.unusedQuarterlyCreditsCount = 1; // $50 credit
    state.hilton.pointsPerNight = 67500; // 270,000 pts total
    state.hilton.awardIncidentalsUsd = 0;
    state.assumptions.pointValuationUsd = 0.005;
    state.assumptions.pointsValuationPreset = 'saver';

    const beforeRes = calculateOptimizerResults(state);
    expect(beforeRes.hotel.cashStay.roomSubtotalUsd).toBe(528);
    expect(beforeRes.hotel.pointsStay.totalPointsRedeemed).toBe(270000);
    expect(beforeRes.hotel.cashStay.totalHotelPointsEarned).toBe(17593);
    expect(Math.abs(beforeRes.hotel.cashVsPointsNetDeltaUsd)).toBeCloseTo(901.89, 2);

    // Click Balanced preset button
    const afterState = structuredClone(state);
    afterState.assumptions = applyAssumptionsPatch(afterState.assumptions, {
      pointsValuationPreset: 'balanced',
      pointValuationUsd: 0.004,
    });
    expect(afterState.assumptions.pointValuationUsd).toBe(0.004);
    expect(afterState.assumptions.pointsValuationPreset).toBe('balanced');

    const afterRes = calculateOptimizerResults(afterState);
    expect(Math.abs(afterRes.hotel.cashVsPointsNetDeltaUsd)).toBeCloseTo(614.29, 2);

    // Verify Silver+ 5th Night Free + lowest-point night copy in summary text
    const textSummary = buildTextSummary(afterState, afterRes);
    expect(textSummary).toContain('Silver+ 5th Night Free');
    expect(textSummary).toContain('lowest-point night is free');
    expect(textSummary).not.toContain('Diamond+ 5th Night Free');
    expect(textSummary).not.toContain('costs 0 extra points');
    expect(HILTON_POINTS_PERK_COPY.standardRoomAndResortFeeRule).toBe(
      '5th Night Free applies to Standard Room Rewards booked 100% with points; $0 resort fees apply to stays booked entirely with points or Free Night Rewards (not Points & Money).',
    );
  });
});
