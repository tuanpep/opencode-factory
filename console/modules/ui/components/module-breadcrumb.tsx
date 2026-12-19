"use client";

import { Anchor, Breadcrumbs } from "@mantine/core";
import { useTranslations } from "next-intl";
import Link from "next/link";

export type ConsoleModule = "overview" | "board" | "runs" | "epics";

const MODULE_HREF: Record<ConsoleModule, string> = {
  overview: "/",
  board: "/board",
  runs: "/runs",
  epics: "/epics",
};

export function ModuleBreadcrumb({ module }: { module: ConsoleModule }) {
  const nav = useTranslations("Nav");
  const href = MODULE_HREF[module];
  return (
    <Breadcrumbs separatorMargin={4}>
      <Anchor
        component={Link}
        href={href}
        size="sm"
        aria-current="page"
        underline="hover"
      >
        {nav(module)}
      </Anchor>
    </Breadcrumbs>
  );
}
