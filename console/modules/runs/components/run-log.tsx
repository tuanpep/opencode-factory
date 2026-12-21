"use client";

import { Paper, ScrollArea, Stack, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { apiPath } from "@/lib/factory/client";
import { logPanelColors } from "@/theme";

const CAP = 200_000;

/** Appends a chunk and keeps the newest CAP characters. */
export function appendLog(current: string, chunk: string, cap = CAP): string {
  const next = current + chunk;
  return next.length > cap ? next.slice(next.length - cap) : next;
}

type LogState = "connecting" | "streaming" | "ended" | "error";

export function RunLog({ run, fill }: { run: string; fill?: boolean }) {
  const t = useTranslations("Runs");
  const [text, setText] = useState("");
  const [state, setState] = useState<LogState>("connecting");

  useEffect(() => {
    const source = new EventSource(
      apiPath(`runs/${encodeURIComponent(run)}/log`),
    );
    source.onopen = () => setState("streaming");
    source.onmessage = (message: MessageEvent<string>) => {
      try {
        const chunk: unknown = JSON.parse(message.data);
        if (typeof chunk === "string")
          setText((current) => appendLog(current, chunk));
      } catch {
        // Ignore a malformed chunk.
      }
    };
    source.addEventListener("end", () => {
      setState("ended");
      source.close();
    });
    source.onerror = () => {
      setState((current) => (current === "ended" ? current : "error"));
      source.close();
    };
    return () => source.close();
  }, [run]);

  return (
    <Stack
      gap="xs"
      flex={fill ? 1 : undefined}
      mih={fill ? 0 : undefined}
      style={fill ? { minHeight: 0 } : undefined}
    >
      <Text size="sm" c="dimmed" role="status">
        {t(`log_${state}`)}
      </Text>
      {/* Logs are untrusted: they render as text inside a <pre>, never as HTML. */}
      <ScrollArea
        type="auto"
        offsetScrollbars
        overscrollBehavior="contain"
        flex={fill ? 1 : undefined}
        mih={fill ? 160 : undefined}
        mah={fill ? undefined : 520}
        style={fill ? { minHeight: 0 } : undefined}
      >
        <Paper
          component="pre"
          p="md"
          m={0}
          ff="monospace"
          fz={12}
          lh={1.55}
          tabIndex={0}
          aria-label={t("log")}
          withBorder
          style={{
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
            minHeight: fill ? "100%" : undefined,
            background: logPanelColors.bg,
            color: text ? logPanelColors.fg : logPanelColors.muted,
            borderColor: logPanelColors.border,
          }}
        >
          {text || t("logEmpty")}
        </Paper>
      </ScrollArea>
    </Stack>
  );
}
