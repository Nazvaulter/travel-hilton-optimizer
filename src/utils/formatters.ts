export function formatUsd(amount: number, decimals = 0): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const abs = Math.abs(safe);
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return safe < -0.004 ? `-$${formatted}` : `$${formatted}`;
}

export function formatSignedUsd(amount: number, decimals = 0): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const abs = Math.abs(safe);
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  if (safe > 0.004) return `+$${formatted}`;
  if (safe < -0.004) return `-$${formatted}`;
  return `$${formatted}`;
}

export function formatPoints(points: number): string {
  const safe = Number.isFinite(points) ? Math.round(points) : 0;
  return `${safe.toLocaleString('en-US')} pts`;
}

export function formatCpp(usdPerPoint: number): string {
  const safe = Number.isFinite(usdPerPoint) ? usdPerPoint : 0;
  return `${(safe * 100).toFixed(2)}¢/pt`;
}

export function formatHours(hours: number): string {
  const safe = Number.isFinite(hours) ? Math.max(0, hours) : 0;
  const totalMinutes = Math.round(safe * 60);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

export function formatCostPerHourSaved(costPerHour: number | null): string {
  if (costPerHour === null) return '—';
  if (costPerHour <= 0) return 'Lower net & faster';
  return `${formatUsd(costPerHour, 0)}/hr saved`;
}
