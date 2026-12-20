import type { Board, Card, EpicSummary } from "opencode-factory/api";

import { epicOfIssue } from "@/lib/factory/epic";

export type Phase = keyof Board["columns"];

/** Seconds since the card's last recorded event (its last move), or undefined when it has none. */
export function cardAgeSeconds(card: Card, now: number): number | undefined {
  const at = Date.parse(card.lastEvent?.at ?? card.lastEvent?.ts ?? "");
  return Number.isFinite(at)
    ? Math.max(0, Math.round((now - at) / 1000))
    : undefined;
}

export interface LaneStats {
  count: number;
  /** Age of the card that has waited longest in the lane. */
  oldestSeconds: number | undefined;
}

export function laneStats(cards: readonly Card[], now: number): LaneStats {
  const ages = cards
    .map((card) => cardAgeSeconds(card, now))
    .filter((age): age is number => age !== undefined);
  return {
    count: cards.length,
    oldestSeconds: ages.length ? Math.max(...ages) : undefined,
  };
}

/** Cards whose id, title, or a label contains the text. */
export function filterCards(cards: readonly Card[], text: string): Card[] {
  const needle = text.trim().toLowerCase();
  if (!needle) return [...cards];
  return cards.filter((card) =>
    [card.id, card.title, ...card.labels].some((value) =>
      value.toLowerCase().includes(needle),
    ),
  );
}

export interface Swimlane {
  /** The epic ID, or "" for issues no epic owns. */
  epic: string;
  title: string | undefined;
  columns: Partial<Record<Phase, Card[]>>;
  total: number;
}

/** One swimlane per epic that has cards, then one for the rest. Epics sort by ID. */
export function swimlanes(
  columns: Partial<Record<Phase, readonly Card[]>>,
  epics: readonly EpicSummary[] | undefined,
  phases: readonly Phase[],
): Swimlane[] {
  const owner = epicOfIssue(epics);
  const titles = new Map(
    (epics ?? []).map((summary) => [summary.state.epic, summary.state.title]),
  );
  const lanes = new Map<string, Swimlane>();
  for (const phase of phases) {
    for (const card of columns[phase] ?? []) {
      const epic = owner.get(card.id) ?? "";
      const lane = lanes.get(epic) ?? {
        epic,
        title: titles.get(epic),
        columns: {},
        total: 0,
      };
      (lane.columns[phase] ??= []).push(card);
      lane.total += 1;
      lanes.set(epic, lane);
    }
  }
  return [...lanes.values()].sort((a, b) =>
    a.epic === "" ? 1 : b.epic === "" ? -1 : a.epic.localeCompare(b.epic),
  );
}
