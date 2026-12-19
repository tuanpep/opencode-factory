"use client";

import { useTranslations } from "next-intl";

import classes from "./ui.module.css";

export function ReadOnlyNote() {
  const t = useTranslations("Common");
  return <p className={classes.note}>{t("readOnly")}</p>;
}
