"use client";

import { Text } from "@mantine/core";
import { useTranslations } from "next-intl";

export function ReadOnlyNote() {
  const t = useTranslations("Common");
  return (
    <Text
      size="xs"
      c="dimmed"
      mt="auto"
      pt="md"
      style={{ borderTop: "1px solid var(--antd-color-border-secondary)" }}
    >
      {t("readOnly")}
    </Text>
  );
}
