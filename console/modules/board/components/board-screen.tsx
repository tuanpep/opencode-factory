"use client";

import { Alert, Badge, Checkbox, Text, TextInput } from "@mantine/core";
import { useTranslations } from "next-intl";
import { parseAsBoolean, parseAsString, useQueryState } from "nuqs";
import type { Board, Card as BoardCard } from "opencode-factory/api";

import { useBoard } from "@/lib/factory/queries";
import { PHASE_COLUMNS } from "@/lib/factory/status";
import { IdLink } from "@/modules/ui/components/id-link";
import { Count, PageTitle } from "@/modules/ui/components/page-title";
import { Empty, QueryBoundary } from "@/modules/ui/components/query-boundary";
import { StatusBadge } from "@/modules/ui/components/status-badge";

import classes from "./board.module.css";

/** Cards whose id, title, or a label contains the text. */
export function filterCards(cards: BoardCard[], text: string): BoardCard[] {
  const needle = text.trim().toLowerCase();
  if (!needle) return cards;
  return cards.filter((card) =>
    [card.id, card.title, ...card.labels].some((value) =>
      value.toLowerCase().includes(needle),
    ),
  );
}

export function IssueCard({ card }: { card: BoardCard }) {
  const t = useTranslations("Board");
  const pending = card.approvals.some(
    (approval) => approval.status === "pending",
  );
  const event = card.lastEvent;
  const eventText = event
    ? [event.outcome ?? event.station, event.reason].filter(Boolean).join(": ")
    : "";
  const labels = card.labels.filter((label) => !label.startsWith("factory:"));
  return (
    <article className={classes.card} data-attn={pending || undefined}>
      <header>
        <IdLink href={`/issues/${card.id}`}>{card.id}</IdLink>
        {card.lastRun && <StatusBadge status={card.lastRun.result} />}
      </header>
      <p className={classes.title}>{card.title}</p>
      {eventText && (
        <Text size="xs" c="dimmed" mt={6} lineClamp={3}>
          {eventText}
        </Text>
      )}
      <div className={classes.meta}>
        {pending && <StatusBadge status="pending" />}
        {card.attempts > 0 && (
          <Badge color="red">{t("attempts", { count: card.attempts })}</Badge>
        )}
        {labels.map((label) => (
          <span key={label} className={classes.tag}>
            {label}
          </span>
        ))}
      </div>
    </article>
  );
}

export function BoardColumns({
  board,
  text,
  showCanceled,
}: {
  board: Board;
  text: string;
  showCanceled: boolean;
}) {
  const phase = useTranslations("Status");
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
      <div className={classes.board}>
        {phases.map((name) => {
          const cards = filterCards(board.columns[name] ?? [], text);
          return (
            <section
              key={name}
              className={classes.column}
              data-terminal={
                name === "done" || name === "canceled" || undefined
              }
              aria-label={phase(name)}
              role="group"
            >
              <h3 className={classes.heading}>
                {phase(name)} <Count value={cards.length} />
              </h3>
              {cards.length === 0 ? (
                <Empty>{t("emptyColumn")}</Empty>
              ) : (
                cards.map((card) => <IssueCard key={card.id} card={card} />)
              )}
            </section>
          );
        })}
      </div>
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
        <div className={classes.filters}>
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
        </div>
      </PageTitle>
      <QueryBoundary query={board}>
        {(data) => (
          <BoardColumns board={data} text={text} showCanceled={canceled} />
        )}
      </QueryBoundary>
    </>
  );
}
