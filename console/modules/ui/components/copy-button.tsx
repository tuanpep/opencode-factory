"use client";

import { Button, CopyButton as MantineCopy } from "@mantine/core";
import { IconCheck, IconCopy } from "@tabler/icons-react";
import { useTranslations } from "next-intl";

export function CopyButton({ value }: { value: string }) {
  const t = useTranslations("Common");
  return (
    <MantineCopy value={value}>
      {({ copied, copy }) => (
        <Button
          variant="default"
          size="xs"
          onClick={copy}
          leftSection={
            copied ? <IconCheck size={14} /> : <IconCopy size={14} />
          }
        >
          {copied ? t("copied") : t("copy")}
        </Button>
      )}
    </MantineCopy>
  );
}
