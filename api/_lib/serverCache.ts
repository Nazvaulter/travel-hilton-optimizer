export const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
export const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

interface CacheEntry<T> {
  expiresAt: number;
  data: T;
}

const memoryStore = new Map<string, CacheEntry<unknown>>();

export function getServerCached<T>(key: string, nowMs = Date.now()): T | null {
  const entry = memoryStore.get(key);
  if (!entry) return null;
  if (nowMs >= entry.expiresAt) {
    memoryStore.delete(key);
    return null;
  }
  return entry.data as T;
}

export function setServerCached<T>(
  key: string,
  data: T,
  ttlMs = SIX_HOURS_MS,
  nowMs = Date.now(),
): void {
  memoryStore.set(key, {
    expiresAt: nowMs + ttlMs,
    data,
  });
}

export function updateServerCachedInPlace<T>(
  key: string,
  updater: (current: T) => T,
  nowMs = Date.now(),
): void {
  const entry = memoryStore.get(key);
  if (!entry || nowMs >= entry.expiresAt) return;
  entry.data = updater(entry.data as T);
}

export function clearServerCache(): void {
  memoryStore.clear();
}
