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

const US_STATE_ABBRS = new Set([
  'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'FL', 'GA',
  'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD',
  'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ',
  'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC',
  'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY',
  'DC', 'PR', 'VI',
]);

function titleCaseSegment(segment: string): string {
  const trimmed = segment.trim();
  if (!trimmed) return '';
  if (/^\d{5}(?:-\d{4})?$/.test(trimmed)) return trimmed;
  const upper = trimmed.toUpperCase();
  if (US_STATE_ABBRS.has(upper)) return upper;

  return trimmed
    .split(/\s+/)
    .map((word) => {
      if (!word) return '';
      if (US_STATE_ABBRS.has(word.toUpperCase()) && word.length === 2) {
        return word.toUpperCase();
      }
      return word
        .split('-')
        .map((part) => {
          if (!part) return '';
          // Preserve intentional inner caps (e.g. "McLean") unless the word is all-lower or all-upper
          const isUniformCase = part === part.toLowerCase() || part === part.toUpperCase();
          if (!isUniformCase) return part;
          return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
        })
        .join('-');
    })
    .join(' ');
}

export function formatPlaceDisplay(raw: string | undefined | null): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return trimmed
    .split(',')
    .map((seg) => titleCaseSegment(seg))
    .filter(Boolean)
    .join(', ');
}

export function formatTransportReceiptHeader(
  mode: 'drive' | 'fly_budget' | 'fly_standard',
  tierLabel: string,
): string {
  return mode === 'drive'
    ? '1. Transport — Drive'
    : `1. Transport — Fly (${tierLabel})`;
}

export function formatReceiptPointsEarnNote(line: {
  pointsEarned: number;
  surpassMultiplierLabel?: string;
}): string {
  if (!line.surpassMultiplierLabel || line.pointsEarned <= 0) return '';
  return `Earns ${formatPoints(line.pointsEarned)} (${line.surpassMultiplierLabel})`;
}
