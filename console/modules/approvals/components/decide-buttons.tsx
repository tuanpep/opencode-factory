"use client";

import { Button, Group, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import { useState } from "react";
import type { Approval } from "opencode-factory/api";

import { useApprover } from "@/lib/factory/approver-context";

import { DecideDialog } from "./decide-dialog";

/**
 * Approve and Reject for one pending approval. They sit outside any link. Hidden when approvals are off or the console
 * cannot tell; disabled until the person unlocks; replaced by a short note while a run for the issue is active.
 */
export function DecideButtons({
  approval,
  runActive,
}: {
  approval: Approval;
  runActive: boolean;
}) {
  const t = useTranslations("Approver");
  const { status } = useApprover();
  const [decision, setDecision] = useState<"approve" | "reject" | undefined>();
  if (approval.status !== "pending") return null;
  if (status === "loading" || status === "unavailable" || status === "off")
    return null;
  if (runActive)
    return (
      <Text size="xs" c="dimmed" data-testid="run-active-note">
        {t("buttons.runActive")}
      </Text>
    );
  const enabled = status === "unlocked";
  const issue = approval.report.issue;
  return (
    <Group
      gap={6}
      wrap="nowrap"
      role="group"
      aria-label={t("buttons.group", { issue })}
      title={enabled ? undefined : t("buttons.unlockFirst")}
    >
      <Button
        size="compact-xs"
        variant="light"
        disabled={!enabled}
        onClick={() => setDecision("approve")}
      >
        {t("buttons.approve")}
      </Button>
      <Button
        size="compact-xs"
        variant="default"
        color="red"
        disabled={!enabled}
        onClick={() => setDecision("reject")}
      >
        {t("buttons.reject")}
      </Button>
      {decision && (
        <DecideDialog
          approval={approval}
          decision={decision}
          opened
          onClose={() => setDecision(undefined)}
        />
      )}
    </Group>
  );
}
