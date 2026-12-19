export function formatCost(usd: number | undefined): string {
  if (usd === undefined || !Number.isFinite(usd)) return "-";
  return `$${usd < 0.01 && usd > 0 ? usd.toFixed(4) : usd.toFixed(2)}`;
}

export function formatDuration(seconds: number | undefined): string {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0)
    return "-";
  const total = Math.round(seconds);
  if (total < 60) return `${total}s`;
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return `${minutes}m ${total % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/** Seconds between two ISO times, or undefined when either does not parse. */
export function secondsBetween(
  start: string | undefined,
  end: string | undefined,
): number | undefined {
  const a = Date.parse(start ?? "");
  const b = Date.parse(end ?? "");
  return Number.isFinite(a) && Number.isFinite(b)
    ? Math.max(0, (b - a) / 1000)
    : undefined;
}

export function formatTokens(
  tokens: { input: number; output: number } | undefined,
): string {
  if (!tokens) return "-";
  const total = tokens.input + tokens.output;
  return total >= 1000 ? `${(total / 1000).toFixed(1)}k` : String(total);
}

export function isToday(
  iso: string | undefined,
  now: Date = new Date(),
): boolean {
  const date = new Date(iso ?? "");
  return (
    Number.isFinite(date.getTime()) &&
    date.toDateString() === now.toDateString()
  );
}

export function formatTime(iso: string | undefined, locale?: string): string {
  const date = new Date(iso ?? "");
  return Number.isFinite(date.getTime()) ? date.toLocaleString(locale) : "-";
}

/** Like the built-in monitor timestamps: short relative text, full time when older than a day. */
export function formatRelativeTime(
  iso: string | undefined,
  nowMs: number = Date.now(),
  locale?: string,
): string {
  const at = Date.parse(iso ?? "");
  if (!Number.isFinite(at)) return "-";
  const seconds = (nowMs - at) / 1000;
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  if (seconds < 45) return rtf.format(0, "second");
  if (seconds < 3600) return rtf.format(-Math.round(seconds / 60), "minute");
  if (seconds < 86_400) return rtf.format(-Math.round(seconds / 3600), "hour");
  return formatTime(iso, locale);
}
