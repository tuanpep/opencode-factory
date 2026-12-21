"use client";

import {
  Anchor,
  Badge,
  Code,
  Group,
  List,
  Paper,
  Stack,
  Text,
} from "@mantine/core";
import { useTranslations } from "next-intl";
import Link from "next/link";

import { shipStatus } from "@/lib/factory/status";
import { useEpics, useLimits } from "@/lib/factory/queries";
import { IdLink } from "@/modules/ui/components/id-link";
import { PageLayout } from "@/modules/ui/components/page-layout";
import { Empty, QueryBoundary } from "@/modules/ui/components/query-boundary";
import { RelativeTime } from "@/modules/ui/components/relative-time";
import {
  StatusBadge,
  VariantBadge,
} from "@/modules/ui/components/status-badge";

import { checksTone, safeHttpUrl, shipRows, type ShipRow } from "../lib/ship";

function External({ href, children }: { href: string; children: string }) {
  return (
    <Anchor href={href} target="_blank" rel="noopener noreferrer" size="sm">
      {children}
    </Anchor>
  );
}

export function ShipCard({ row }: { row: ShipRow }) {
  const t = useTranslations("Ship");
  const { ship } = row;
  const limits = useLimits();
  const pr = safeHttpUrl(ship.pr?.url);
  const failing = ship.failing ?? [];
  return (
    <Paper
      withBorder
      p="md"
      radius="md"
      data-testid="ship-row"
      data-epic={row.epic}
    >
      <Stack gap="sm">
        <Group gap="sm" wrap="wrap" justify="space-between" align="flex-start">
          <Stack gap={2} style={{ minWidth: 0 }}>
            <IdLink href={`/epics/${row.epic}`}>{row.epic}</IdLink>
            <Text
              size="sm"
              lineClamp={2}
              title={row.title}
              style={{ overflowWrap: "anywhere" }}
            >
              {row.title}
            </Text>
          </Stack>
          <Group gap="xs" wrap="wrap">
            <StatusBadge status={shipStatus(ship)} />
            <Badge variant="light" color="gray" data-testid="ship-status">
              {t(`status_${ship.status}`)}
            </Badge>
            {ship.autoMerge && (
              <Badge variant="light" color="blue" data-testid="auto-merge">
                {t("autoMerge", { method: ship.autoMerge })}
              </Badge>
            )}
          </Group>
        </Group>

        <Group gap="md" wrap="wrap">
          {ship.pr ? (
            pr ? (
              <External href={pr}>
                {t("pr", { number: ship.pr.number })}
              </External>
            ) : (
              <Text size="sm">{t("pr", { number: ship.pr.number })}</Text>
            )
          ) : (
            <Text size="sm" c="dimmed">
              {t("noPr")}
            </Text>
          )}
          <Text size="xs" c="dimmed" className="mono">
            {t("branches", { branch: ship.branch, base: ship.base })}
          </Text>
          <Text size="xs" c="dimmed">
            {t("lastRead")} <RelativeTime iso={ship.updatedAt} span size="xs" />
          </Text>
        </Group>

        <Group gap="xs" wrap="wrap">
          <VariantBadge
            variant={checksTone(ship.checks)}
            dataStatus={`checks-${ship.checks ?? "none"}`}
          >
            {t(`checks_${ship.checks ?? "none"}`)}
          </VariantBadge>
          {ship.conflict && (
            <VariantBadge variant="danger" dataStatus="conflict">
              {t("conflict")}
            </VariantBadge>
          )}
          {ship.behind && (
            <VariantBadge variant="warning" dataStatus="behind">
              {t("behind")}
            </VariantBadge>
          )}
          {ship.baseCheck && (
            <VariantBadge variant="danger" dataStatus="base-check">
              {t("baseCheck")}
            </VariantBadge>
          )}
          {(ship.fixRounds ?? 0) > 0 && (
            <VariantBadge variant="info" dataStatus="fix-round">
              {limits
                ? t("fixRoundOf", {
                    round: ship.fixRounds ?? 0,
                    max: limits.fixAttempts,
                  })
                : t("fixRound", { round: ship.fixRounds ?? 0 })}
            </VariantBadge>
          )}
          {ship.status === "fixing" && ship.fixIssue && (
            <Text size="xs" c="dimmed">
              <IdLink href={`/issues/${ship.fixIssue}`}>{ship.fixIssue}</IdLink>
            </Text>
          )}
        </Group>

        {failing.length > 0 && (
          <Stack gap={2}>
            <Text size="xs" c="dimmed" fw={600}>
              {t("failing")}
            </Text>
            <List size="sm" spacing={2} data-testid="failing-checks">
              {failing.map((check) => {
                const url = safeHttpUrl(check.url);
                return (
                  <List.Item key={check.name}>
                    {url ? (
                      <External href={url}>{check.name}</External>
                    ) : (
                      <Text span size="sm">
                        {check.name}
                      </Text>
                    )}
                  </List.Item>
                );
              })}
            </List>
          </Stack>
        )}

        {ship.baseCheck && (
          <Stack gap={2}>
            <Text size="xs" c="dimmed" fw={600}>
              {t("baseCheckTail")}
            </Text>
            {/* Command output is untrusted: text in a <pre>. */}
            <Code
              block
              style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
            >
              {ship.baseCheck}
            </Code>
          </Stack>
        )}

        {ship.note && (
          <Text size="sm" c="dimmed" style={{ overflowWrap: "anywhere" }}>
            {ship.note}
          </Text>
        )}
        <Anchor component={Link} href={`/epics/${row.epic}`} size="xs">
          {t("openEpic")}
        </Anchor>
      </Stack>
    </Paper>
  );
}

export function ShipList({ rows }: { rows: ShipRow[] }) {
  const t = useTranslations("Ship");
  if (rows.length === 0) return <Empty>{t("none")}</Empty>;
  return (
    <Stack gap="md">
      {rows.map((row) => (
        <ShipCard key={row.epic} row={row} />
      ))}
    </Stack>
  );
}

export function ShipScreen() {
  const t = useTranslations("Ship");
  const epics = useEpics();
  return (
    <PageLayout title={t("title")}>
      <QueryBoundary query={epics}>
        {(list) => <ShipList rows={shipRows(list)} />}
      </QueryBoundary>
    </PageLayout>
  );
}
