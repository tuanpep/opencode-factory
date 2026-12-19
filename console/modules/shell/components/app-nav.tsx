"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname } from "next/navigation";

import classes from "./shell.module.css";

const ITEMS = [
  { href: "/", key: "overview" },
  { href: "/board", key: "board" },
  { href: "/runs", key: "runs" },
  { href: "/epics", key: "epics" },
] as const;

export function isActive(pathname: string | null, href: string): boolean {
  if (!pathname) return false;
  return href === "/"
    ? pathname === "/"
    : pathname === href || pathname.startsWith(`${href}/`);
}

export function AppNav() {
  const t = useTranslations("Nav");
  const pathname = usePathname();
  return (
    <nav aria-label={t("label")} className={classes.nav}>
      {ITEMS.map(({ href, key }) => (
        <Link
          key={href}
          href={href}
          className={classes.link}
          aria-current={isActive(pathname, href) ? "page" : undefined}
        >
          {t(key)}
        </Link>
      ))}
    </nav>
  );
}
