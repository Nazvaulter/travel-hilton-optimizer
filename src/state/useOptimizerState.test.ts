import { describe, expect, it } from 'vitest';
import { createDefaultOptimizerState } from '../constants/presets';
import { calculateOptimizerResults } from '../engine/calculator';
import {
  DEFAULTS_MIGRATION_KEY,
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
    const legacySaved = createDefaultOptimizerState();
    legacySaved.trip.origin = 'Bristol Township, PA';
    legacySaved.trip.destination = 'Bluffton, SC';
    legacySaved.trip.originAirportIata = 'PHL';
    legacySaved.trip.destAirportIata = 'SAV';
    legacySaved.trip.roundTripMiles = 1453;
    legacySaved.trip.maxStops = 1; // legacy <=1 stop default
    legacySaved.assumptions.pointValuationUsd = 0.005; // legacy 0.50c/pt default
    legacySaved.assumptions.pointsValuationPreset = 'saver';
    legacySaved.wallet.unitedAirlinesCard = false;
    legacySaved.hilton.selectedPropertyName = 'Hilton Garden Inn Hilton Head';
    legacySaved.hilton.nightlyCashRate = 215;
    legacySaved.hilton.pointsPerNight = 48000;
    legacySaved.hilton.bookingMode = 'points';
    legacySaved.chosenMode = 'fly_standard';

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
    expect(migrated.chosenMode).toBe('fly_standard');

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
});
