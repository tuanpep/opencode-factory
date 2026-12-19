"use client";

import { useTranslations } from "next-intl";

import type { Connection } from "@/lib/factory/events";
import { useConnection } from "@/lib/factory/live";

import classes from "./shell.module.css";

export function ConnectionBadge({ status }: { status: Connection }) {
  const t = useTranslations("Live");
  return (
    <span
      className={classes.live}
      role="status"
      aria-live="polite"
      data-connection={status}
    >
      {t(status)}
    </span>
  );
}

export function ConnectionIndicator() {
  return <ConnectionBadge status={useConnection()} />;
}
