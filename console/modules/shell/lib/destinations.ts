/** The six destinations, in the order an operator opens them. `g` then `chord` goes there. */
export const DESTINATIONS = [
  { href: "/", key: "now", chord: "n" },
  { href: "/flow", key: "flow", chord: "f" },
  { href: "/runs", key: "runs", chord: "r" },
  { href: "/ship", key: "ship", chord: "s" },
  { href: "/insights", key: "insights", chord: "i" },
  { href: "/activity", key: "activity", chord: "a" },
] as const;

export type DestinationKey = (typeof DESTINATIONS)[number]["key"];

/** Older screens that stay reachable until Flow replaces them. */
export const CLASSIC = [
  { href: "/board", key: "board" },
  { href: "/epics", key: "epics" },
] as const;

export function isActive(pathname: string | null, href: string): boolean {
  if (!pathname) return false;
  return href === "/"
    ? pathname === "/"
    : pathname === href || pathname.startsWith(`${href}/`);
}

/** How long `g` waits for the second key. */
export const CHORD_TIMEOUT_MS = 1_000;

/** The route a chord key goes to, or undefined. */
export function chordTarget(key: string): string | undefined {
  const lower = key.toLowerCase();
  return DESTINATIONS.find((item) => item.chord === lower)?.href;
}

export interface ShortcutEvent {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  target: { tagName?: string; isContentEditable?: boolean } | null;
}

/** Typing in a field must never trigger a shortcut. */
export function isTypingTarget(target: ShortcutEvent["target"]): boolean {
  if (!target) return false;
  const tag = (target.tagName ?? "").toUpperCase();
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable === true
  );
}

export type ChordState = "idle" | "armed";

/** One key press through the `g` chord. Pure: the hook keeps the state and the timer. */
export function stepChord(
  state: ChordState,
  event: ShortcutEvent,
): { state: ChordState; go?: string } {
  if (
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    isTypingTarget(event.target)
  ) {
    return { state: "idle" };
  }
  if (state === "armed") {
    const go = chordTarget(event.key);
    return go ? { state: "idle", go } : { state: "idle" };
  }
  return { state: event.key.toLowerCase() === "g" ? "armed" : "idle" };
}
