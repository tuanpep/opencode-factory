/** A small bar sparkline: one bar per bucket, scaled to the largest. Decorative; the label carries the numbers. */
export function Sparkline({
  values,
  label,
  width = 100,
  height = 24,
}: {
  values: readonly number[];
  label: string;
  width?: number;
  height?: number;
}) {
  const max = Math.max(1, ...values);
  const gap = 2;
  const bar = Math.max(1, (width - gap * (values.length - 1)) / values.length);
  return (
    <svg
      role="img"
      aria-label={label}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      data-testid="sparkline"
    >
      <title>{label}</title>
      {values.map((value, index) => {
        const h = value === 0 ? 1 : Math.max(2, (value / max) * height);
        return (
          <rect
            key={index}
            x={index * (bar + gap)}
            y={height - h}
            width={bar}
            height={h}
            rx={1}
            fill="var(--mantine-color-blue-filled)"
            opacity={value === 0 ? 0.25 : 1}
          />
        );
      })}
    </svg>
  );
}
