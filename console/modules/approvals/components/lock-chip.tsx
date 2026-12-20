"use client";

import { Button } from "@mantine/core";
import { IconLock, IconLockOpen } from "@tabler/icons-react";
import { useTranslations } from "next-intl";

import { useApprover } from "@/lib/factory/approver-context";

import { UnlockDialog } from "./unlock-dialog";

/** The header chip: locked, unlocked with the time left, or approvals off. It also hosts the unlock dialog. */
export function LockChip() {
  const t = useTranslations("Approver");
  const approver = useApprover();
  const { status } = approver;
  if (status === "loading" || status === "unavailable") return null;

  const open = status === "unlocked" || status === "detached";
  const minutes = approver.expiresAt
    ? Math.max(
        1,
        Math.ceil((Date.parse(approver.expiresAt) - approver.now) / 60_000),
      )
    : 1;
  const label =
    status === "unlocked"
      ? t("chip.unlocked", { minutes })
      : status === "detached"
        ? t("chip.detached")
        : status === "off"
          ? t("chip.off")
          : t("chip.locked");

  return (
    <>
      <Button
        variant={open ? "light" : "default"}
        color={open ? "green" : undefined}
        size="compact-sm"
        fw={400}
        data-testid="lock-chip"
        data-state={status}
        aria-label={`${t("chipLabel")}: ${label}`}
        leftSection={open ? <IconLockOpen size={14} /> : <IconLock size={14} />}
        onClick={approver.openUnlock}
      >
        {label}
      </Button>
      <UnlockDialog />
    </>
  );
}
