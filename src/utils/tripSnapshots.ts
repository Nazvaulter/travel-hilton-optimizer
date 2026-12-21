import { mergeWithDefaultState } from '../state/useOptimizerState';
import type { OptimizerState } from '../types/optimizer';

export const TRIP_SNAPSHOTS_STORAGE_KEY = 'hilton_trip_snapshots_v1';
export const MAX_SAVED_SNAPSHOTS = 6;

export interface SavedTripSnapshot {
  id: string;
  name: string;
  savedAt: string;
  summary: string;
  state: OptimizerState;
}

function buildSnapshotSummary(state: OptimizerState): string {
  const origin = state.trip.origin.trim() || 'Origin';
  const dest = state.trip.destination.trim() || 'Destination';
  const adults = state.trip.travelers === 1 ? '1 adult' : '2 adults';
  const stopTag = state.drive.includeEnRouteStop ? ' · +1 overnight/way' : '';
  return `${origin} -> ${dest} · ${state.trip.nights}n · ${adults}${stopTag}`;
}

function getStorage(storage?: Storage): Storage | undefined {
  return storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
}

export function sanitizeSnapshotStateForLoad(snapshot: SavedTripSnapshot): OptimizerState {
  return mergeWithDefaultState(snapshot.state);
}

export function loadTripSnapshots(storage?: Storage): SavedTripSnapshot[] {
  try {
    const store = getStorage(storage);
    const raw = store?.getItem(TRIP_SNAPSHOTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    const valid: SavedTripSnapshot[] = [];
    for (const item of parsed) {
      if (
        !item ||
        typeof item !== 'object' ||
        typeof item.id !== 'string' ||
        typeof item.name !== 'string' ||
        !item.state ||
        typeof item.state !== 'object'
      ) {
        continue;
      }
      const sanitizedState = mergeWithDefaultState(item.state);
      valid.push({
        id: item.id,
        name: item.name.trim() || sanitizedState.trip.tripName || 'Saved Trip',
        savedAt: typeof item.savedAt === 'string' ? item.savedAt : new Date().toISOString(),
        summary:
          typeof item.summary === 'string' && item.summary.trim()
            ? item.summary.trim()
            : buildSnapshotSummary(sanitizedState),
        state: sanitizedState,
      });
      if (valid.length >= MAX_SAVED_SNAPSHOTS) break;
    }

    return valid;
  } catch {
    return [];
  }
}

function persistTripSnapshots(snapshots: SavedTripSnapshot[], storage?: Storage): void {
  try {
    const store = getStorage(storage);
    store?.setItem(
      TRIP_SNAPSHOTS_STORAGE_KEY,
      JSON.stringify(snapshots.slice(0, MAX_SAVED_SNAPSHOTS)),
    );
  } catch {
    // ignore quota errors
  }
}

export function saveTripSnapshot(params: {
  name: string;
  state: OptimizerState;
  storage?: Storage;
  nowMs?: number;
}): SavedTripSnapshot[] {
  const nowMs = params.nowMs ?? Date.now();
  const sanitizedState = mergeWithDefaultState(params.state);
  const cleanName =
    params.name.trim() ||
    sanitizedState.trip.tripName.trim() ||
    `${sanitizedState.trip.origin} to ${sanitizedState.trip.destination}`;

  const existing = loadTripSnapshots(params.storage);
  const deduped = existing.filter(
    (snap) => snap.name.toLowerCase() !== cleanName.toLowerCase(),
  );

  const nextSnapshot: SavedTripSnapshot = {
    id: `snap_${nowMs}_${Math.random().toString(36).slice(2, 7)}`,
    name: cleanName,
    savedAt: new Date(nowMs).toISOString(),
    summary: buildSnapshotSummary(sanitizedState),
    state: sanitizedState,
  };

  const updated = [nextSnapshot, ...deduped].slice(0, MAX_SAVED_SNAPSHOTS);
  persistTripSnapshots(updated, params.storage);
  return updated;
}

export function deleteTripSnapshot(id: string, storage?: Storage): SavedTripSnapshot[] {
  const existing = loadTripSnapshots(storage);
  const updated = existing.filter((snap) => snap.id !== id);
  persistTripSnapshots(updated, storage);
  return updated;
}
