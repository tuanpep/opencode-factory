import type {
  BoardResponse,
  EpicSummary,
  RunHealth,
  RunRecord,
} from "opencode-factory/api";

import {
  DESTINATIONS,
  type DestinationKey,
} from "@/modules/shell/lib/destinations";

export type PaletteKind = "screen" | "issue" | "run" | "epic";

export interface PaletteItem {
  /** Unique across kinds. */
  id: string;
  kind: PaletteKind;
  /** The ID people type: an issue, run, or epic ID, or a screen name key. */
  code: string;
  /** Title text. Untrusted for issues, runs, and epics: render as text. */
  title: string;
  href: string;
  /** Screen items carry their `Nav` key so the label can be translated. */
  screen?: DestinationKey;
}

export interface PaletteSources {
  board?: Pick<BoardResponse, "columns"> | undefined;
  activeRuns?: readonly RunHealth[] | undefined;
  runs?: readonly RunRecord[] | undefined;
  epics?: readonly EpicSummary[] | undefined;
}

const enc = encodeURIComponent;

/** Everything the palette can open, from data already in the query cache. Later duplicates are dropped. */
export function buildItems(sources: PaletteSources): PaletteItem[] {
  const items = new Map<string, PaletteItem>();
  const add = (item: PaletteItem) => {
    if (!items.has(item.id)) items.set(item.id, item);
  };
  for (const screen of DESTINATIONS) {
    add({
      id: `screen:${screen.key}`,
      kind: "screen",
      code: screen.key,
      title: screen.key,
      href: screen.href,
      screen: screen.key,
    });
  }
  for (const cards of Object.values(sources.board?.columns ?? {})) {
    for (const card of cards) {
      add({
        id: `issue:${card.id}`,
        kind: "issue",
        code: card.id,
        title: card.title,
        href: `/issues/${enc(card.id)}`,
      });
    }
  }
  for (const run of [...(sources.activeRuns ?? []), ...(sources.runs ?? [])]) {
    add({
      id: `run:${run.id}`,
      kind: "run",
      code: run.id,
      title: `${run.issue} ${run.phase}`,
      href: `/runs/${enc(run.id)}`,
    });
  }
  for (const { state } of sources.epics ?? []) {
    add({
      id: `epic:${state.epic}`,
      kind: "epic",
      code: state.epic,
      title: state.title,
      href: `/epics/${enc(state.epic)}`,
    });
  }
  return [...items.values()];
}

const KIND_ORDER: Record<PaletteKind, number> = {
  issue: 0,
  epic: 1,
  run: 2,
  screen: 3,
};

/**
 * Score of one item for a query. Higher is better; 0 does not match.
 * An exact ID wins, then an ID prefix, an ID part, and last the words of the title.
 */
export function scoreItem(
  item: PaletteItem,
  query: string,
  screenLabel?: string,
): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const code = item.code.toLowerCase();
  if (code === q) return 100;
  if (code.startsWith(q)) return 80;
  if (code.includes(q)) return 60;
  const haystack = `${item.title} ${screenLabel ?? ""}`.toLowerCase();
  const words = q.split(/\s+/);
  if (words.every((word) => haystack.includes(word))) return 40;
  return 0;
}

/** Items matching `query`, best first; the same score keeps the cache order of kinds. */
export function matchItems(
  items: readonly PaletteItem[],
  query: string,
  {
    limit = 30,
    screenLabel,
  }: { limit?: number; screenLabel?: (key: DestinationKey) => string } = {},
): PaletteItem[] {
  return items
    .map((item) => ({
      item,
      score: scoreItem(
        item,
        query,
        item.screen ? screenLabel?.(item.screen) : undefined,
      ),
    }))
    .filter(({ score }) => score > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        KIND_ORDER[a.item.kind] - KIND_ORDER[b.item.kind] ||
        a.item.code.localeCompare(b.item.code),
    )
    .slice(0, limit)
    .map(({ item }) => item);
}
