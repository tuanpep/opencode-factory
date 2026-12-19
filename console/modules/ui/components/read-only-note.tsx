"use client";

import { Text } from "@mantine/core";
import { useTranslations } from "next-intl";

export function ReadOnlyNote() {
  const t = useTranslations("Common");
  return (
    <Text size="xs" c="dimmed" mt="sm">
      {t("readOnly")}
    </Text>
  );
}
