"use client";

import { useTranslations } from "next-intl";

import { PageLayout } from "@/modules/ui/components/page-layout";
import { Empty } from "@/modules/ui/components/query-boundary";

import type { DestinationKey } from "../lib/destinations";

/** Placeholder for a destination whose screen has not landed yet. */
export function DestinationEmpty({
  destination,
}: {
  destination: DestinationKey;
}) {
  const nav = useTranslations("Nav");
  const t = useTranslations("Shell");
  return (
    <PageLayout title={nav(destination)}>
      <Empty>{t("soon")}</Empty>
    </PageLayout>
  );
}
