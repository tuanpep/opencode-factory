"use client";

import { Paper, ScrollArea, Stack, Text } from "@mantine/core";
import { useTranslations } from "next-intl";

import { useEpicLog } from "@/lib/factory/queries";
import { logPanelColors } from "@/theme";

/** The tail of the epic's `factory auto` log. The text is untrusted: it renders inside a <pre>, never as HTML. */
export function EpicLog({ epic }: { epic: string }) {
  const t = useTranslations("Epics");
  const { text, state } = useEpicLog(epic);
  return (
    <Stack gap="xs">
      <Text size="sm" c="dimmed" role="status">
        {t(`log_${state}`)}
      </Text>
      <ScrollArea
        type="auto"
        offsetScrollbars
        overscrollBehavior="contain"
        mah={320}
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
