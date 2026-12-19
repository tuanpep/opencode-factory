"use client";

import { Alert, Checkbox, List, Stack, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import { useQueryState } from "nuqs";
import type { Board } from "opencode-factory/api";

import { useBoard } from "@/lib/factory/queries";
import { PHASE_COLUMNS } from "@/lib/factory/status";
import { boardSearchParams } from "@/modules/board/lib/search-params";
import { BoardScroller } from "@/modules/ui/components/board-scroller";
import { FilterBar } from "@/modules/ui/components/filter-bar";
import { PageLayout } from "@/modules/ui/components/page-layout";
import { QueryBoundary } from "@/modules/ui/components/query-boundary";

import { BoardColumn, filterCards } from "./board-columns";

export function BoardColumns({
  board,
  text,
  showCanceled,
}: {
  board: Board;
  text: string;
  showCanceled: boolean;
}) {
  const t = useTranslations("Board");
  const phases = showCanceled
    ? [...PHASE_COLUMNS, "canceled" as const]
    : PHASE_COLUMNS;
  const isFiltering = text.trim().length > 0;
  return (
    <Stack gap="md" flex={1} mih={0} style={{ minHeight: 0 }}>
      {board.problems.length > 0 && (
        <Alert color="orange" title={t("problems")}>
          <List size="sm" spacing={4}>
            {board.problems.map((problem) => (
              <List.Item key={problem.id}>
                <Text size="sm" style={{ overflowWrap: "anywhere" }}>
                  {problem.id}: {problem.error}
                </Text>
              </List.Item>
            ))}
          </List>
        </Alert>
      )}
      <BoardScroller>
        {phases.map((name) => {
          const columnCards = board.columns[name] ?? [];
          const cards = filterCards(columnCards, text);
          const emptyLabel =
            cards.length === 0
              ? isFiltering && columnCards.length > 0
                ? t("emptyNoMatch")
                : t("emptyColumn")
              : undefined;
          return (
            <BoardColumn
              key={name}
              name={name}
              cards={cards}
              terminal={name === "done" || name === "canceled"}
              emptyLabel={emptyLabel}
            />
          );
        })}
      </BoardScroller>
    </Stack>
  );
}

export function BoardScreen() {
  const t = useTranslations("Board");
  const [text, setText] = useQueryState("q", boardSearchParams.q);
  const [canceled, setCanceled] = useQueryState(
    "canceled",
    boardSearchParams.canceled,
  );
  const board = useBoard();
  const open =
    board.data !== undefined
      ? (
          ["intake", "triage", "planning", "building", "review"] as const
        ).reduce(
          (sum, phase) => sum + (board.data.columns[phase]?.length ?? 0),
          0,
        )
      : undefined;

  return (
    <PageLayout
      title={t("title")}
      sub={
        open !== undefined ? (
          <span>{t("openCount", { count: open })}</span>
        ) : undefined
      }
      body="fixed"
      actionRow={
        <FilterBar
          label={t("filter")}
          placeholder={t("filter")}
          value={text}
          onChange={(value) => void setText(value || null)}
          summary={t("filterSummary", { query: text.trim() })}
          clearLabel={t("clearFilter")}
          onClear={() => void setText(null)}
          aside={
            <Checkbox
              label={t("showCanceled")}
              checked={canceled}
              onChange={(event) =>
                void setCanceled(event.currentTarget.checked || null)
              }
            />
          }
        />
      }
    >
      <QueryBoundary query={board}>
        {(data) => (
          <BoardColumns board={data} text={text} showCanceled={canceled} />
        )}
      </QueryBoundary>
    </PageLayout>
  );
}
