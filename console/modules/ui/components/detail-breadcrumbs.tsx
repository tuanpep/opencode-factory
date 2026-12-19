"use client";

import { Anchor, Breadcrumbs } from "@mantine/core";
import { useTranslations } from "next-intl";
import Link from "next/link";

type Section = "runs" | "epics" | "issues";

const SECTION: Record<
  Section,
  { href: string; navKey: "runs" | "epics" | "board" }
> = {
  runs: { href: "/runs", navKey: "runs" },
  epics: { href: "/epics", navKey: "epics" },
  issues: { href: "/board", navKey: "board" },
};

export function DetailBreadcrumbs({
  section,
  id,
}: {
  section: Section;
  id: string;
}) {
  const nav = useTranslations("Nav");
  const crumbs = useTranslations("Breadcrumbs");
  const { href, navKey } = SECTION[section];
  const detailHref =
    section === "issues"
      ? `/issues/${id}`
      : section === "runs"
        ? `/runs/${id}`
        : `/epics/${id}`;

  return (
    <Breadcrumbs mb="sm" separatorMargin={4}>
      <Anchor component={Link} href="/" size="sm">
        {nav("overview")}
      </Anchor>
      <Anchor component={Link} href={href} size="sm">
        {nav(navKey)}
      </Anchor>
      <Anchor
        component={Link}
        href={detailHref}
        size="sm"
        aria-current="page"
        underline="hover"
      >
        {crumbs("detail", { id })}
      </Anchor>
    </Breadcrumbs>
  );
}
