"use client";

import { Box, Stack, Text } from "@mantine/core";
import { useLocale, useTranslations } from "next-intl";

import { formatTime } from "@/lib/factory/format";
import { useRunSession } from "@/lib/factory/queries";
import { Empty, QueryBoundary } from "@/modules/ui/components/query-boundary";

export function RunSession({
  run,
  session,
  active,
}: {
  run: string;
  session: string;
  active: boolean;
}) {
  const t = useTranslations("Runs");
  const locale = useLocale();
  const query = useRunSession(run, active);
  // Never show an upstream error body in this redacted view.
  if (query.isError) return <Empty>{t("sessionUnavailable")}</Empty>;
  return (
    <QueryBoundary query={query}>
      {(transcript) => {
        if (
          !transcript ||
          transcript.status !== "available" ||
          transcript.run !== run ||
          transcript.session !== session
        )
          return <Empty>{t("sessionUnavailable")}</Empty>;

        return (
          <Stack gap="xs">
            <Text size="sm" c="dimmed">
              {t("sessionMetadataOnly")}
            </Text>
            {transcript.truncated && (
              <Text size="sm" c="dimmed">
                {t("sessionTruncated")}
              </Text>
            )}
            <Box component="ol" my={0} aria-label={t("session")}>
              {transcript.entries.map((entry, index) => (
                <Box component="li" key={`${entry.at}-${index}`}>
                  <Text size="sm" style={{ overflowWrap: "anywhere" }}>
                    <time dateTime={entry.at}>
                      {formatTime(entry.at, locale)}
                    </time>
                    {" · "}
                    {entry.kind === "tool" && entry.tool ? (
                      <code>{entry.tool}</code>
                    ) : (
                      t(`spanKind_${entry.kind}`)
                    )}
                    {" · "}
                    {t(`spanStatus_${entry.status}`)}
                  </Text>
                </Box>
              ))}
            </Box>
          </Stack>
        );
      }}
    </QueryBoundary>
  );
}
