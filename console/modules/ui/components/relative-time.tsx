"use client";

import { Text, type TextProps } from "@mantine/core";
import { useInterval, useMounted } from "@mantine/hooks";
import { useLocale } from "next-intl";
import { useState } from "react";

import { formatRelativeTime, formatTime } from "@/lib/factory/format";

export function RelativeTime({
  iso,
  ...props
}: { iso: string | undefined } & Omit<TextProps, "children">) {
  const locale = useLocale();
  const mounted = useMounted();
  const [now, setNow] = useState(() => Date.now());
  useInterval(() => setNow(Date.now()), 30_000);

  if (!iso) {
    return (
      <Text span c="dimmed" {...props}>
        -
      </Text>
    );
  }

  const full = formatTime(iso, locale);
  return (
    <Text
      component="time"
      dateTime={iso}
      title={full}
      ff="tabular-nums"
      {...props}
    >
      {mounted ? formatRelativeTime(iso, now, locale) : full}
    </Text>
  );
}
