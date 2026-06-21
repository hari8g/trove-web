export function SettingToggle({
  label,
  description,
  value,
  onChange,
}: {
  label: string;
  description?: string;
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4 titlebar-no-drag">
      <div>
        <div className="text-sm text-fg-primary">{label}</div>
        {description && <div className="mt-0.5 text-xs text-fg-tertiary">{description}</div>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={value}
        onClick={() => onChange(!value)}
        className={`relative mt-0.5 inline-flex h-5 w-9 flex-none rounded-full transition-colors ${
          value ? 'bg-trove-blue' : 'border border-border-default bg-bg-overlay'
        }`}
      >
        <span
          className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white transition-transform ${
            value ? 'translate-x-4' : ''
          }`}
        />
      </button>
    </label>
  );
}

export function NumberSetting({
  label,
  description,
  min,
  max,
  value,
  onChange,
}: {
  label: string;
  description?: string;
  min: number;
  max: number;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div>
        <div className="text-sm text-fg-primary">{label}</div>
        {description && <div className="mt-0.5 text-xs text-fg-tertiary">{description}</div>}
      </div>
      <input
        type="number"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(Number.parseInt(e.target.value, 10) || min)}
        className="w-16 rounded-md border border-border-default bg-bg-base px-2 py-1 text-center text-sm text-fg-primary outline-none focus:border-trove-blue/50 titlebar-no-drag"
      />
    </div>
  );
}
