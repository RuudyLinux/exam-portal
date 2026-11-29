/** Small dependency-free charts. Each carries a text label for screen readers. */

export function BarChart({
  values,
  labels,
  label,
  height = 'h-40',
}: {
  values: number[];
  labels: string[];
  label: string;
  height?: string;
}) {
  const max = Math.max(1, ...values);
  return (
    <div className={`flex ${height} items-end gap-1.5 p-5`} role="img" aria-label={label}>
      {values.map((n, i) => (
        <div key={i} className="flex flex-1 flex-col items-center justify-end gap-1">
          <span className="text-ink-muted text-xs tabular-nums">{n || ''}</span>
          <div
            className="bg-brand w-full rounded-t"
            style={{ height: `${(n / max) * 100}%`, minHeight: n ? 4 : 0 }}
          />
          <span className="text-ink-subtle text-[10px]">{labels[i]}</span>
        </div>
      ))}
    </div>
  );
}

/** One horizontal bar, 0–100. */
export function Meter({
  label,
  pct,
  right,
  tone = 'brand',
}: {
  label: string;
  pct: number | null;
  right?: string;
  tone?: 'brand' | 'danger' | 'success';
}) {
  const w = Math.max(0, Math.min(100, pct ?? 0));
  const fill =
    tone === 'danger' ? 'bg-danger' : tone === 'success' ? 'bg-success' : 'bg-brand-gradient';
  return (
    <div>
      <div className="flex justify-between gap-3 text-sm">
        <span className="text-ink truncate font-medium">{label}</span>
        <span className="text-ink-muted shrink-0 tabular-nums">
          {right ?? (pct === null ? '—' : `${pct}%`)}
        </span>
      </div>
      <div className="bg-surface-sunken mt-1.5 h-2 overflow-hidden rounded-full">
        <div className={`${fill} h-2 rounded-full`} style={{ width: `${w}%` }} />
      </div>
    </div>
  );
}

export const fmt = (n: number | null | undefined, unit = ''): string =>
  n === null || n === undefined ? '—' : `${n}${unit}`;

export const minutes = (sec: number | null): string =>
  sec === null ? '—' : `${Math.floor(sec / 60)}m ${Math.round(sec % 60)}s`;
