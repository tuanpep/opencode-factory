"use client";

import {
  Alert,
  Badge,
  Button,
  Group,
  Paper,
  Loader,
  Stack,
  Text,
} from "@mantine/core";
import { IconAlertCircle } from "@tabler/icons-react";
import type { UseQueryResult } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { createContext, useContext, type ReactNode } from "react";

import { FactoryError } from "@/lib/factory/client";
import { useStale } from "@/lib/factory/live";
import { VARIANT_COLOR, variantText } from "@/theme/status";

const KNOWN_ERRORS = new Set([
  "unreachable",
  "no-token",
  "unauthorized",
  "network",
  "not-allowed",
  "missing-route",
]);

/** One sentence for an error: the known cause, else the server's message, else a generic line. */
export function useErrorText() {
  const t = useTranslations("Error");
  return (error: unknown): string => {
    const code = error instanceof FactoryError ? error.code : "generic";
    if (KNOWN_ERRORS.has(code)) return t(code.replaceAll("-", "_"));
    return error instanceof FactoryError && error.message
      ? error.message
      : t("generic");
  };
}

/**
 * A failed load. `inline` is one quiet line for a strip or a bar; the default is a compact alert for a panel.
 * Either way: what failed, why in one sentence, and a retry.
 */
export function ErrorNotice({
  error,
  onRetry,
  inline = false,
}: {
  error: unknown;
  onRetry?: () => void;
  inline?: boolean;
}) {
  const t = useTranslations("Error");
  const text = useErrorText()(error);
  const retry = onRetry && (
    <Button
      variant={inline ? "subtle" : "default"}
      size="compact-xs"
      onClick={onRetry}
      style={{ flexShrink: 0 }}
    >
      {t("retry")}
    </Button>
  );
  if (inline)
    return (
      <Group gap="xs" wrap="nowrap" role="alert" miw={0} px="md" py={6}>
        <IconAlertCircle
          size={14}
          color={variantText("danger")}
          style={{ flexShrink: 0 }}
          aria-hidden
        />
        <Text size="xs" c={variantText("danger")} truncate="end" title={text}>
          {t("title")}: {text}
        </Text>
        {retry}
      </Group>
    );
  return (
    <Alert
      color={VARIANT_COLOR.danger}
      role="alert"
      p="xs"
      icon={<IconAlertCircle size={16} aria-hidden />}
    >
      <Group gap="sm" wrap="nowrap" justify="space-between">
        <Text size="sm" style={{ overflowWrap: "anywhere" }}>
          <Text span fw={600} inherit>
            {t("title")}.
          </Text>{" "}
          {text}
        </Text>
        {retry}
      </Group>
    </Alert>
  );
}

/** A spinner while data loads. `inline` is a small one for a strip or a bar; the default centres in its panel. */
export function Loading({ inline = false }: { inline?: boolean }) {
  const t = useTranslations("Common");
  if (inline)
    return (
      <Group gap={6} wrap="nowrap" role="status" px="md" py={6}>
        <Loader size={14} aria-hidden />
        <Text size="xs" c="dimmed">
          {t("loading")}
        </Text>
      </Group>
    );
  return (
    <Group
      gap="xs"
      justify="center"
      align="center"
      wrap="nowrap"
      role="status"
      flex={1}
      w="100%"
      h="100%"
      mih={240}
    >
      <Loader size="sm" aria-hidden />
      <Text size="sm" c="dimmed">
        {t("loading")}
      </Text>
    </Group>
  );
}

export function Empty({
  children,
  flush = false,
}: {
  children: ReactNode;
  /** No border, for use inside a panel. */
  flush?: boolean;
}) {
  if (flush)
    return (
      <Text role="note" ta="center" c="dimmed" fz="sm" p="md">
        {children}
      </Text>
    );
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

const StaleShown = createContext(false);

function StaleAware({ children }: { children: ReactNode }) {
  const stale = useStale();
  const shown = useContext(StaleShown);
  if (!stale || shown) return <>{children}</>;
  return (
    <StaleShown.Provider value={true}>
      <Stack gap="xs" flex={1} mih={0}>
        <StaleMarker />
        {children}
      </Stack>
    </StaleShown.Provider>
  );
}
