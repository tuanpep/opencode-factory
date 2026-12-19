"use client";

import {
  Alert,
  Badge,
  Button,
  Paper,
  Skeleton,
  Stack,
  Text,
} from "@mantine/core";
import type { UseQueryResult } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { FactoryError } from "@/lib/factory/client";
import { useStale } from "@/lib/factory/live";

export function ErrorNotice({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry?: () => void;
}) {
  const t = useTranslations("Error");
  const code = error instanceof FactoryError ? error.code : "generic";
  const known = [
    "unreachable",
    "no-token",
    "unauthorized",
    "network",
    "not-allowed",
  ].includes(code);
  const detail =
    error instanceof FactoryError && !known ? error.message : undefined;
  return (
    <Alert color="red" title={t("title")} role="alert">
      <Stack gap="xs">
        <Text size="sm">
          {known ? t(code.replace("-", "_")) : t("generic")}
        </Text>
        {detail && (
          <Text size="sm" c="dimmed">
            {detail}
          </Text>
        )}
        {onRetry && (
          <Button variant="default" size="xs" onClick={onRetry} w="fit-content">
            {t("retry")}
          </Button>
        )}
      </Stack>
    </Alert>
  );
}

export function Loading() {
  const t = useTranslations("Common");
  return (
    <Stack gap="xs" role="status" aria-label={t("loading")}>
      <Skeleton h={20} w="40%" />
      <Skeleton h={80} />
      <Skeleton h={80} />
    </Stack>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <Paper
      withBorder
      radius="md"
      p="md"
      role="note"
      ta="center"
      c="dimmed"
      fz="sm"
      style={{
        borderStyle: "dashed",
        borderColor: "var(--antd-color-border)",
      }}
    >
      {children}
    </Paper>
  );
}

/** Small marker for a panel whose live updates have been down for over 30 seconds. */
export function StaleMarker() {
  const t = useTranslations("Live");
  return (
    <Badge
      variant="outline"
      color="orange"
      size="sm"
      role="status"
      data-testid="stale-marker"
    >
      {t("stale")}
    </Badge>
  );
}

/** Loading, error, and data states for one query. A stale marker shows while the event stream is down. */
export function QueryBoundary<T>({
  query,
  children,
}: {
  query: UseQueryResult<T>;
  children: (data: T) => ReactNode;
}) {
  if (query.isPending) return <Loading />;
  if (query.isError)
    return (
      <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />
    );
  return <StaleAware>{children(query.data)}</StaleAware>;
}

function StaleAware({ children }: { children: ReactNode }) {
  const stale = useStale();
  if (!stale) return <>{children}</>;
  return (
    <Stack gap="xs">
      <StaleMarker />
      {children}
    </Stack>
  );
}
