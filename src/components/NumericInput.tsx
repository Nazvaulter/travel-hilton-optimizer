import { useState } from 'react';

interface NumericInputProps {
  id: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number | string;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
}

function formatNumericValue(num: number, decimals?: number): string {
  if (!Number.isFinite(num)) return '0';
  return typeof decimals === 'number' ? num.toFixed(decimals) : String(num);
}

export function NumericInput({
  id,
  value,
  onChange,
  min = 0,
  max,
  step = 'any',
  decimals,
  prefix,
  suffix,
  disabled = false,
  className = '',
  ariaLabel,
}: NumericInputProps) {
  const [draft, setDraft] = useState<string>(() => formatNumericValue(value, decimals));
  const [focused, setFocused] = useState(false);

  const clampValue = (num: number) => {
    let clamped = num;
    if (typeof min === 'number') clamped = Math.max(min, clamped);
    if (typeof max === 'number') clamped = Math.min(max, clamped);
    return clamped;
  };

  const handleFocus = () => {
    setDraft(formatNumericValue(value, decimals));
    setFocused(true);
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    setDraft(raw);

    if (raw === '' || raw === '-' || raw === '.' || raw.endsWith('.')) {
      return;
    }

    const parsed = Number(raw);
    if (Number.isFinite(parsed)) {
      onChange(clampValue(parsed));
    }
  };

  const handleBlur = () => {
    setFocused(false);
    const parsed = Number(draft);
    const committed =
      Number.isFinite(parsed) && draft.trim() !== '' ? clampValue(parsed) : value;
    onChange(committed);
    setDraft(formatNumericValue(committed, decimals));
  };

  const displayedValue = focused ? draft : formatNumericValue(value, decimals);

  return (
    <div className="input-wrap">
      {prefix ? <span className="input-affix prefix">{prefix}</span> : null}
      <input
        id={id}
        type="text"
        inputMode="decimal"
        aria-label={ariaLabel}
        value={displayedValue}
        disabled={disabled}
        data-step={step}
        onFocus={handleFocus}
        onChange={handleChange}
        onBlur={handleBlur}
        className={`input-control tabular-nums ${prefix ? 'has-prefix' : ''} ${suffix ? 'has-suffix' : ''} ${className}`.trim()}
      />
      {suffix ? <span className="input-affix suffix">{suffix}</span> : null}
    </div>
  );
}
