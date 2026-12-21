"use client";

import {
  Alert,
  Anchor,
  Group,
  List,
  Progress,
  Stack,
  Text,
} from "@mantine/core";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useParams } from "next/navigation";
import type { EpicView } from "opencode-factory/api";

import { epicViewStatus } from "@/lib/factory/epic";
import { useEpic } from "@/lib/factory/queries";
import { DetailPanel } from "@/modules/ui/components/detail-panel";
import { DetailBreadcrumbs } from "@/modules/ui/components/detail-breadcrumbs";
import { PageLayout } from "@/modules/ui/components/page-layout";
import { Section } from "@/modules/ui/components/page-title";
import { QueryBoundary } from "@/modules/ui/components/query-boundary";
import { StatusBadge } from "@/modules/ui/components/status-badge";
import { EpicLog } from "./epic-log";
import { EpicWaves } from "./epic-waves";

export function EpicDetails({ view }: { view: EpicView }) {
  const t = useTranslations("Epics");
  const merged = view.rows.filter(
    (row) => row.status === "merged" || row.status === "closed",
  ).length;
  const total = view.rows.length;
  return (
    <PageLayout
      breadcrumbs={<DetailBreadcrumbs section="epics" id={view.epic} />}
      titleLines={2}
      title={
        <>
          <Text span ff="monospace" fz="0.85em" fw={600}>
            {view.epic}
          </Text>{" "}
          {view.title} <StatusBadge status={epicViewStatus(view)} />
        </>
      }
      sub={
        total > 0 ? (
          <DetailPanel padding="sm">
            <Stack gap={4} miw={240}>
              <Progress
                value={(merged / total) * 100}
                size={6}
                radius="xl"
                aria-label={t("landed", { merged, total })}
                color="green"
              />
              <Text size="sm">{t("landed", { merged, total })}</Text>
            </Stack>
          </DetailPanel>
        ) : undefined
      }
    >
      <Stack gap="sm">
        {view.problems.length > 0 && (
          <Alert color="red" title={t("problems")}>
            <List size="sm">
              {view.problems.map((problem) => (
                <List.Item key={problem}>{problem}</List.Item>
              ))}
            </List>
          </Alert>
        )}
        {view.unapproved.length > 0 && (
          <Alert color="orange" title={t("unapproved")}>
            {view.unapproved.join(", ")}
          </Alert>
        )}
      </Stack>
      <Section title={t("waves")} count={view.waves || undefined}>
        <EpicWaves view={view} />
      </Section>
      {view.state?.ship && (
        <Section title={t("ship")}>
          <Group gap="sm" wrap="wrap" data-testid="ship-summary">
            <StatusBadge status={view.state.ship.status} />
            <Anchor component={Link} href="/ship" size="sm">
              {t("openShip")}
            </Anchor>
          </Group>
        </Section>
      )}
      <Section title={t("log")}>
        <EpicLog epic={view.epic} />
      </Section>
    </PageLayout>
  );
}

export function EpicScreen() {
  const { id } = useParams<{ id: string }>();
  const epic = useEpic(id);
  return (
    <QueryBoundary query={epic}>
      {(view) => <EpicDetails view={view} />}
    </QueryBoundary>
  );
}
