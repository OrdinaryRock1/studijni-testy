import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

export interface ChartPoint {
  label: string;
  title: string;
  repeated: boolean;
  value: number | null;
}

const axis = { fill: 'var(--muted)', fontSize: 12 };

/** Plný bod = první pokus testu, prázdný = opakovaný. Rozlišuje tvar, ne barva. */
function Dot({ cx, cy, payload }: { cx?: number; cy?: number; payload?: ChartPoint }) {
  if (cx === undefined || cy === undefined || payload?.value == null) return null;
  return (
    <circle
      cx={cx}
      cy={cy}
      r={5}
      strokeWidth={2}
      stroke="var(--accent-text)"
      fill={payload.repeated ? 'var(--surface)' : 'var(--accent-text)'}
    />
  );
}

/** Jedna řada a jedna osa. Nevyhodnocený pokus je mezera v čáře, ne nula. */
export default function TrendChart({
  data,
  format,
  domain,
}: {
  data: ChartPoint[];
  format: (value: number) => string;
  domain?: [number, number];
}) {
  return (
    <ResponsiveContainer width="100%" height={220}>
      <LineChart
        accessibilityLayer={false}
        data={data}
        margin={{ top: 8, right: 12, bottom: 0, left: 0 }}
      >
        <CartesianGrid stroke="var(--border)" vertical={false} />
        <XAxis dataKey="label" tick={axis} stroke="var(--border)" minTickGap={16} />
        <YAxis tick={axis} stroke="var(--border)" width={36} domain={domain ?? ['auto', 'auto']} />
        <Tooltip
          content={({ active, payload }) => {
            const p = active ? (payload?.[0]?.payload as ChartPoint | undefined) : undefined;
            if (!p || p.value === null) return null;
            return (
              <div className="rounded-lg border border-border bg-surface px-3 py-2 text-xs text-fg">
                <p className="text-base font-bold">{format(p.value)}</p>
                <p>{p.title}</p>
                <p className="text-muted">
                  {p.label}
                  {p.repeated && ' · opakovaný pokus'}
                </p>
              </div>
            );
          }}
        />
        <Line
          dataKey="value"
          stroke="var(--accent-text)"
          strokeWidth={2}
          dot={<Dot />}
          activeDot={{ r: 7 }}
          connectNulls={false}
          isAnimationActive={false}
        />
      </LineChart>
    </ResponsiveContainer>
  );
}
