"use client";

import { Alert, Checkbox, Group, TextInput } from "@mantine/core";
import { useTranslations } from "next-intl";
import { parseAsBoolean, parseAsString, useQueryState } from "nuqs";
import type { Board } from "opencode-factory/api";

import { useBoard } from "@/lib/factory/queries";
import { PHASE_COLUMNS } from "@/lib/factory/status";
import { PageTitle } from "@/modules/ui/components/page-title";
import { QueryBoundary } from "@/modules/ui/components/query-boundary";

import { BoardColumn, BoardScroller, filterCards } from "./board-columns";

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
  return (
    <>
      {board.problems.length > 0 && (
        <Alert color="orange" title={t("problems")} mb="md">
          {board.problems
            .map((problem) => `${problem.id}: ${problem.error}`)
            .join("; ")}
        </Alert>
      )}
      <BoardScroller>
        {phases.map((name) => {
          const cards = filterCards(board.columns[name] ?? [], text);
          return (
            <BoardColumn
              key={name}
              name={name}
              cards={cards}
              terminal={name === "done" || name === "canceled"}
              emptyLabel={t("emptyColumn")}
            />
          );
        })}
      </BoardScroller>
    </>
  );
}

export function BoardScreen() {
  const t = useTranslations("Board");
  const [text, setText] = useQueryState("q", parseAsString.withDefault(""));
  const [canceled, setCanceled] = useQueryState(
    "canceled",
    parseAsBoolean.withDefault(false),
  );
  const board = useBoard();
  return (
    <>
      <PageTitle title={t("title")}>
        <Group gap="md" align="center">
          <TextInput
            w={280}
            aria-label={t("filter")}
            placeholder={t("filter")}
            value={text}
            onChange={(event) =>
              void setText(event.currentTarget.value || null)
            }
          />
          <Checkbox
            label={t("showCanceled")}
            checked={canceled}
            onChange={(event) =>
              void setCanceled(event.currentTarget.checked || null)
            }
          />
        </Group>
      </PageTitle>
      <QueryBoundary query={board}>
        {(data) => (
          <BoardColumns board={data} text={text} showCanceled={canceled} />
        )}
      </QueryBoundary>
    </>
  );
}
