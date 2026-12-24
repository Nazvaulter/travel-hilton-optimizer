import type {
  SerpQuotaExceededPayload,
  SerpQuotaStatusResponse,
  SerpQuotaWeek,
} from '../../src/types/optimizer.ts';
import {
  getServerCached,
  setServerCached,
  updateServerCachedInPlace,
} from './serverCache.ts';

export const ACCOUNT_CACHE_TTL_MS = 60 * 1000; // ~60 seconds
export const DEFAULT_MONTHLY_LIMIT = 250;
export const DEFAULT_WEEKLY_LIMIT = 55;
export const DEFAULT_RESERVE_BUFFER = 30;
export const DEFAULT_CYCLE_START_DAY = 1;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface SerpApiAccountRaw {
  account_id?: string;
  plan_name?: string;
  searches_per_month?: number;
  plan_searches_left?: number;
  this_month_usage?: number;
  plan_renewal_date?: string | null;
  error?: string;
}

export interface SerpQuotaPolicyConfig {
  cycleStartDay?: number;
  weeklyLimit?: number;
  reserveBuffer?: number;
  strictQuota?: boolean;
  allowReserve?: boolean;
}

export interface BillingCycleWindow {
  cycleStartUtcMs: number;
  nextRenewalUtcMs: number;
  cycleStartDate: string;
  cycleEndDate: string;
  cycleDay: number;
  week: SerpQuotaWeek;
  nextUnlockDate: string;
}

export interface QuotaCheckDecision {
  allowed: boolean;
  status: SerpQuotaStatusResponse | null;
  quotaExceeded: SerpQuotaExceededPayload | null;
  errorMessage?: string;
}

function formatIsoDateUtc(ms: number): string {
  const dt = new Date(ms);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function clampDayOfMonth(year: number, monthIndex: number, day: number): number {
  const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  return Math.max(1, Math.min(lastDay, day));
}

function shiftMonthUtc(year: number, monthIndex: number, day: number, deltaMonths: number): number {
  const targetMonthTotal = year * 12 + monthIndex + deltaMonths;
  const targetYear = Math.floor(targetMonthTotal / 12);
  const targetMonth = ((targetMonthTotal % 12) + 12) % 12;
  const safeDay = clampDayOfMonth(targetYear, targetMonth, day);
  return Date.UTC(targetYear, targetMonth, safeDay);
}

function parseRenewalDateUtc(raw?: string | null): { year: number; month: number; day: number } | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const ymdMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (ymdMatch) {
    const year = Number(ymdMatch[1]);
    const month = Number(ymdMatch[2]) - 1;
    const day = Number(ymdMatch[3]);
    if (
      Number.isFinite(year) &&
      Number.isFinite(month) &&
      Number.isFinite(day) &&
      month >= 0 &&
      month <= 11 &&
      day >= 1 &&
      day <= 31
    ) {
      return { year, month, day };
    }
  }

  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) {
    const dt = new Date(parsed);
    return {
      year: dt.getUTCFullYear(),
      month: dt.getUTCMonth(),
      day: dt.getUTCDate(),
    };
  }

  return null;
}

function parseOptionalPositiveInt(raw?: string | number | null): number | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return undefined;
  return Math.round(num);
}

function parseEnvBoolean(raw?: string | null): boolean {
  if (!raw) return false;
  const normalized = raw.trim().toLowerCase();
  return normalized === '1' || normalized === 'true' || normalized === 'yes';
}

export function resolveCycleWindow(params: {
  nowMs: number;
  planRenewalDate?: string | null;
  cycleStartDay?: number;
}): BillingCycleWindow {
  const nowDt = new Date(params.nowMs);
  const todayYear = nowDt.getUTCFullYear();
  const todayMonth = nowDt.getUTCMonth();
  const todayDay = nowDt.getUTCDate();
  const todayStartUtcMs = Date.UTC(todayYear, todayMonth, todayDay);

  let cycleStartUtcMs: number;
  let nextRenewalUtcMs: number;

  const parsedRenewal = parseRenewalDateUtc(params.planRenewalDate);
  if (parsedRenewal) {
    let anchorYear = parsedRenewal.year;
    let anchorMonth = parsedRenewal.month;
    const anchorDay = parsedRenewal.day;
    let renewalMs = Date.UTC(
      anchorYear,
      anchorMonth,
      clampDayOfMonth(anchorYear, anchorMonth, anchorDay),
    );

    // Roll forward if renewal date is in the past; roll back if >1 month ahead
    let guard = 0;
    while (renewalMs <= todayStartUtcMs && guard < 36) {
      renewalMs = shiftMonthUtc(anchorYear, anchorMonth, anchorDay, 1);
      const nextDt = new Date(renewalMs);
      anchorYear = nextDt.getUTCFullYear();
      anchorMonth = nextDt.getUTCMonth();
      guard += 1;
    }

    let prevMs = shiftMonthUtc(anchorYear, anchorMonth, anchorDay, -1);
    while (prevMs > todayStartUtcMs && guard < 72) {
      renewalMs = prevMs;
      const prevDt = new Date(prevMs);
      anchorYear = prevDt.getUTCFullYear();
      anchorMonth = prevDt.getUTCMonth();
      prevMs = shiftMonthUtc(anchorYear, anchorMonth, anchorDay, -1);
      guard += 1;
    }

    cycleStartUtcMs = prevMs;
    nextRenewalUtcMs = renewalMs;
  } else {
    const startDay = Math.max(
      1,
      Math.min(28, Math.round(params.cycleStartDay ?? DEFAULT_CYCLE_START_DAY)),
    );
    if (todayDay >= startDay) {
      cycleStartUtcMs = Date.UTC(todayYear, todayMonth, startDay);
      nextRenewalUtcMs = shiftMonthUtc(todayYear, todayMonth, startDay, 1);
    } else {
      cycleStartUtcMs = shiftMonthUtc(todayYear, todayMonth, startDay, -1);
      nextRenewalUtcMs = Date.UTC(todayYear, todayMonth, startDay);
    }
  }

  const cycleDay = Math.max(1, Math.floor((todayStartUtcMs - cycleStartUtcMs) / DAY_MS) + 1);

  let week: SerpQuotaWeek;
  let nextUnlockUtcMs: number;
  if (cycleDay <= 7) {
    week = 1;
    nextUnlockUtcMs = Math.min(nextRenewalUtcMs, cycleStartUtcMs + 7 * DAY_MS);
  } else if (cycleDay <= 14) {
    week = 2;
    nextUnlockUtcMs = Math.min(nextRenewalUtcMs, cycleStartUtcMs + 14 * DAY_MS);
  } else if (cycleDay <= 21) {
    week = 3;
    nextUnlockUtcMs = Math.min(nextRenewalUtcMs, cycleStartUtcMs + 21 * DAY_MS);
  } else if (cycleDay <= 28) {
    week = 4;
    nextUnlockUtcMs = Math.min(nextRenewalUtcMs, cycleStartUtcMs + 28 * DAY_MS);
  } else {
    week = 'reserve';
    nextUnlockUtcMs = nextRenewalUtcMs;
  }

  return {
    cycleStartUtcMs,
    nextRenewalUtcMs,
    cycleStartDate: formatIsoDateUtc(cycleStartUtcMs),
    cycleEndDate: formatIsoDateUtc(nextRenewalUtcMs),
    cycleDay,
    week,
    nextUnlockDate: formatIsoDateUtc(nextUnlockUtcMs),
  };
}

export function computeWeeklyCeiling(params: {
  week: SerpQuotaWeek;
  monthlyLimit: number;
  weeklyLimitOverride?: number;
  reserveBufferOverride?: number;
  allowReserve?: boolean;
}): { weekCeiling: number; reserveBuffer: number; weeklyStep: number } {
  const safeMonthly = Math.max(1, Math.round(params.monthlyLimit));

  // Scale default reserve buffer (30 for 250/mo) proportionally unless explicitly overridden
  const rawReserve =
    params.reserveBufferOverride !== undefined
      ? params.reserveBufferOverride
      : Math.round((DEFAULT_RESERVE_BUFFER / DEFAULT_MONTHLY_LIMIT) * safeMonthly);
  const reserveBuffer = Math.max(0, Math.min(safeMonthly, Math.round(rawReserve)));
  const nonReserveCap = Math.max(0, safeMonthly - reserveBuffer);

  // Scale default weekly step (55 for 250/mo) proportionally unless explicitly overridden
  const rawWeekly =
    params.weeklyLimitOverride !== undefined
      ? params.weeklyLimitOverride
      : safeMonthly === DEFAULT_MONTHLY_LIMIT && reserveBuffer === DEFAULT_RESERVE_BUFFER
        ? DEFAULT_WEEKLY_LIMIT
        : Math.max(1, Math.floor(nonReserveCap / 4));
  const weeklyStep = Math.max(1, Math.round(rawWeekly));

  if (params.allowReserve || params.week === 'reserve') {
    return {
      weekCeiling: safeMonthly,
      reserveBuffer,
      weeklyStep,
    };
  }

  const cumulativeTarget = params.week * weeklyStep;
  // Days 1-28 never touch the reserve bank (capped at monthlyLimit - reserveBuffer)
  const weekCeiling = Math.min(nonReserveCap, cumulativeTarget);

  return {
    weekCeiling,
    reserveBuffer,
    weeklyStep,
  };
}

function getAccountCacheKey(apiKey: string): string {
  // Use a short non-secret key fingerprint so different test keys do not collide
  let hash = 2166136261;
  for (let i = 0; i < apiKey.length; i += 1) {
    hash ^= apiKey.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `serpapi_account:${(hash >>> 0).toString(16)}`;
}

async function fetchSerpApiAccount(params: {
  apiKey: string;
  fetchImpl: typeof fetch;
  nowMs: number;
  forceRefresh?: boolean;
}): Promise<{ account: SerpApiAccountRaw; cached: boolean }> {
  const cacheKey = getAccountCacheKey(params.apiKey);
  if (!params.forceRefresh) {
    const cached = getServerCached<SerpApiAccountRaw>(cacheKey, params.nowMs);
    if (cached) {
      return { account: cached, cached: true };
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);

  try {
    const accountUrl = `https://serpapi.com/account.json?api_key=${encodeURIComponent(params.apiKey)}`;
    const resp = await params.fetchImpl(accountUrl, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });

    if (!resp.ok) {
      throw new Error(`SerpApi account check returned HTTP ${resp.status}`);
    }

    const raw = (await resp.json()) as SerpApiAccountRaw;
    if (raw.error) {
      throw new Error(raw.error);
    }

    setServerCached(cacheKey, raw, ACCOUNT_CACHE_TTL_MS, params.nowMs);
    return { account: raw, cached: false };
  } finally {
    clearTimeout(timer);
  }
}

export function recordSerpApiSearchConsumed(apiKey: string, nowMs = Date.now()): void {
  if (!apiKey) return;
  const cacheKey = getAccountCacheKey(apiKey);
  updateServerCachedInPlace<SerpApiAccountRaw>(
    cacheKey,
    (cached) => {
      const currentUsed =
        typeof cached.this_month_usage === 'number' && Number.isFinite(cached.this_month_usage)
          ? cached.this_month_usage
          : 0;
      return {
        ...cached,
        this_month_usage: currentUsed + 1,
        plan_searches_left:
          typeof cached.plan_searches_left === 'number' &&
          Number.isFinite(cached.plan_searches_left)
            ? Math.max(0, cached.plan_searches_left - 1)
            : cached.plan_searches_left,
      };
    },
    nowMs,
  );
}

function readPolicyFromEnv(overrides?: SerpQuotaPolicyConfig): {
  cycleStartDay: number;
  weeklyLimitOverride?: number;
  reserveBufferOverride?: number;
  strictQuota: boolean;
  allowReserve: boolean;
} {
  const envCycleDay = parseOptionalPositiveInt(process.env.SERPAPI_CYCLE_START_DAY);
  const envWeekly = parseOptionalPositiveInt(process.env.SERPAPI_WEEKLY_LIMIT);
  const envReserve = parseOptionalPositiveInt(process.env.SERPAPI_RESERVE_BUFFER);
  const envStrict = parseEnvBoolean(process.env.SERPAPI_STRICT_QUOTA);
  const envAllowReserve = parseEnvBoolean(process.env.SERPAPI_ALLOW_RESERVE);

  return {
    cycleStartDay: overrides?.cycleStartDay ?? envCycleDay ?? DEFAULT_CYCLE_START_DAY,
    weeklyLimitOverride: overrides?.weeklyLimit ?? envWeekly,
    reserveBufferOverride: overrides?.reserveBuffer ?? envReserve,
    strictQuota: overrides?.strictQuota ?? envStrict,
    allowReserve: overrides?.allowReserve ?? envAllowReserve,
  };
}

export function evaluateAccountQuotaStatus(params: {
  account: SerpApiAccountRaw;
  nowMs: number;
  cached?: boolean;
  policy?: SerpQuotaPolicyConfig;
}): SerpQuotaStatusResponse {
  const policy = readPolicyFromEnv(params.policy);
  const monthlyLimit =
    typeof params.account.searches_per_month === 'number' &&
    Number.isFinite(params.account.searches_per_month) &&
    params.account.searches_per_month > 0
      ? Math.round(params.account.searches_per_month)
      : DEFAULT_MONTHLY_LIMIT;

  const monthlyUsed =
    typeof params.account.this_month_usage === 'number' &&
    Number.isFinite(params.account.this_month_usage) &&
    params.account.this_month_usage >= 0
      ? Math.round(params.account.this_month_usage)
      : 0;

  const cycle = resolveCycleWindow({
    nowMs: params.nowMs,
    planRenewalDate: params.account.plan_renewal_date,
    cycleStartDay: policy.cycleStartDay,
  });

  const { weekCeiling, reserveBuffer } = computeWeeklyCeiling({
    week: cycle.week,
    monthlyLimit,
    weeklyLimitOverride: policy.weeklyLimitOverride,
    reserveBufferOverride: policy.reserveBufferOverride,
    allowReserve: policy.allowReserve,
  });

  const quotaReached = monthlyUsed >= weekCeiling;

  return {
    configured: true,
    status: 'ok',
    week: cycle.week,
    cycleDay: cycle.cycleDay,
    used: monthlyUsed,
    weekCeiling,
    monthlyUsed,
    monthlyLimit,
    reserveBuffer,
    remainingThisWeek: Math.max(0, weekCeiling - monthlyUsed),
    remainingThisMonth: Math.max(0, monthlyLimit - monthlyUsed),
    quotaReached,
    nextUnlockDate: cycle.nextUnlockDate,
    cycleStartDate: cycle.cycleStartDate,
    cycleEndDate: cycle.cycleEndDate,
    fetchedAt: new Date(params.nowMs).toISOString(),
    cached: params.cached ?? false,
  };
}

export async function getSerpApiQuotaStatus(params: {
  apiKey?: string;
  fetchImpl?: typeof fetch;
  nowMs?: number;
  forceRefresh?: boolean;
  policy?: SerpQuotaPolicyConfig;
}): Promise<SerpQuotaStatusResponse> {
  const nowMs = params.nowMs ?? Date.now();
  const fetchedAt = new Date(nowMs).toISOString();
  const apiKey = (params.apiKey ?? process.env.SERPAPI_KEY ?? '').trim();
  const policy = readPolicyFromEnv(params.policy);
  const fallbackCycle = resolveCycleWindow({ nowMs, cycleStartDay: policy.cycleStartDay });
  const fallbackCeil = computeWeeklyCeiling({
    week: fallbackCycle.week,
    monthlyLimit: DEFAULT_MONTHLY_LIMIT,
    weeklyLimitOverride: policy.weeklyLimitOverride,
    reserveBufferOverride: policy.reserveBufferOverride,
    allowReserve: policy.allowReserve,
  });

  if (!apiKey) {
    return {
      configured: false,
      status: 'unconfigured',
      week: fallbackCycle.week,
      cycleDay: fallbackCycle.cycleDay,
      used: 0,
      weekCeiling: fallbackCeil.weekCeiling,
      monthlyUsed: 0,
      monthlyLimit: DEFAULT_MONTHLY_LIMIT,
      reserveBuffer: fallbackCeil.reserveBuffer,
      remainingThisWeek: fallbackCeil.weekCeiling,
      remainingThisMonth: DEFAULT_MONTHLY_LIMIT,
      quotaReached: false,
      nextUnlockDate: fallbackCycle.nextUnlockDate,
      cycleStartDate: fallbackCycle.cycleStartDate,
      cycleEndDate: fallbackCycle.cycleEndDate,
      fetchedAt,
      message: 'SERPAPI_KEY is not configured.',
    };
  }

  try {
    const { account, cached } = await fetchSerpApiAccount({
      apiKey,
      fetchImpl: params.fetchImpl ?? fetch,
      nowMs,
      forceRefresh: params.forceRefresh,
    });
    return evaluateAccountQuotaStatus({
      account,
      nowMs,
      cached,
      policy: params.policy,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to check SerpApi account quota.';
    return {
      configured: true,
      status: 'error',
      week: fallbackCycle.week,
      cycleDay: fallbackCycle.cycleDay,
      used: 0,
      weekCeiling: fallbackCeil.weekCeiling,
      monthlyUsed: 0,
      monthlyLimit: DEFAULT_MONTHLY_LIMIT,
      reserveBuffer: fallbackCeil.reserveBuffer,
      remainingThisWeek: fallbackCeil.weekCeiling,
      remainingThisMonth: DEFAULT_MONTHLY_LIMIT,
      quotaReached: false,
      nextUnlockDate: fallbackCycle.nextUnlockDate,
      cycleStartDate: fallbackCycle.cycleStartDate,
      cycleEndDate: fallbackCycle.cycleEndDate,
      fetchedAt,
      message: msg,
    };
  }
}

export async function checkSerpApiQuota(params: {
  apiKey: string;
  fetchImpl?: typeof fetch;
  nowMs?: number;
  policy?: SerpQuotaPolicyConfig;
}): Promise<QuotaCheckDecision> {
  const nowMs = params.nowMs ?? Date.now();
  const policy = readPolicyFromEnv(params.policy);

  try {
    const { account, cached } = await fetchSerpApiAccount({
      apiKey: params.apiKey,
      fetchImpl: params.fetchImpl ?? fetch,
      nowMs,
    });

    const status = evaluateAccountQuotaStatus({
      account,
      nowMs,
      cached,
      policy: params.policy,
    });

    if (status.quotaReached) {
      const bucketLabel =
        status.week === 'reserve' ? 'monthly reserve' : `Week ${status.week}`;
      return {
        allowed: false,
        status,
        quotaExceeded: {
          code: 'WEEKLY_QUOTA_REACHED',
          week: status.week,
          used: status.used,
          weekCeiling: status.weekCeiling,
          monthlyUsed: status.monthlyUsed,
          monthlyLimit: status.monthlyLimit,
          nextUnlockDate: status.nextUnlockDate,
          message: `Weekly SerpApi quota reached (${status.used}/${status.weekCeiling} for ${bucketLabel}; ${status.monthlyUsed}/${status.monthlyLimit} month). Next allotment unlocks ${status.nextUnlockDate}.`,
        },
      };
    }

    return {
      allowed: true,
      status,
      quotaExceeded: null,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'SerpApi account check failed';
    if (policy.strictQuota) {
      const cycle = resolveCycleWindow({ nowMs, cycleStartDay: policy.cycleStartDay });
      const { weekCeiling } = computeWeeklyCeiling({
        week: cycle.week,
        monthlyLimit: DEFAULT_MONTHLY_LIMIT,
        weeklyLimitOverride: policy.weeklyLimitOverride,
        reserveBufferOverride: policy.reserveBufferOverride,
        allowReserve: policy.allowReserve,
      });
      return {
        allowed: false,
        status: null,
        quotaExceeded: {
          code: 'WEEKLY_QUOTA_REACHED',
          week: cycle.week,
          used: weekCeiling,
          weekCeiling,
          monthlyUsed: weekCeiling,
          monthlyLimit: DEFAULT_MONTHLY_LIMIT,
          nextUnlockDate: cycle.nextUnlockDate,
          message: `SerpApi quota check failed in strict mode (${msg}). Next allotment unlocks ${cycle.nextUnlockDate}.`,
        },
        errorMessage: msg,
      };
    }

    console.warn(`[serpQuotaGuard] Failing open after /account.json lookup error: ${msg}`);
    return {
      allowed: true,
      status: null,
      quotaExceeded: null,
      errorMessage: msg,
    };
  }
}
