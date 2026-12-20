"use client";

import {
  Alert,
  Button,
  Group,
  Modal,
  Stack,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import { useTranslations } from "next-intl";
import { useRef, useState, type FormEvent } from "react";
import type { Approval } from "opencode-factory/api";

import {
  ApproverError,
  isFinal,
  needsUnlock,
  type ApproverFailure,
} from "@/lib/factory/approver";
import { useApprover } from "@/lib/factory/approver-context";

import { failureMessage } from "../lib/failure";
import { NOTE_MAX, newIdempotencyKey, validateDecide } from "../lib/schema";

/**
 * Confirms one decision. The person types the issue ID; the API checks it again. One Idempotency-Key covers a
 * confirmed decision and its retries; a final refusal or a new dialog gets a fresh key.
 */
export function DecideDialog({
  approval,
  decision,
  opened,
  onClose,
}: {
  approval: Approval;
  decision: "approve" | "reject";
  opened: boolean;
  onClose: () => void;
}) {
  const t = useTranslations("Approver");
  const approver = useApprover();
  const { issue, phase, to, outcome, reason } = approval.report;
  const [typed, setTyped] = useState("");
  const [note, setNote] = useState("");
  const [failure, setFailure] = useState<ApproverFailure | undefined>();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const key = useRef<string | undefined>(undefined);

  const errors = validateDecide(issue, { issue: typed, note });
  const ready = !errors.issue && !errors.note && !busy && !done;

  const close = () => {
    key.current = undefined;
    setTyped("");
    setNote("");
    setFailure(undefined);
    setDone(false);
    onClose();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    key.current ??= newIdempotencyKey();
    setBusy(true);
    setFailure(undefined);
    try {
      await approver.decide({
        approval: approval.id,
        request: {
          decision,
          issue: typed,
          ...(note.trim() ? { note: note.trim() } : {}),
        },
        idempotencyKey: key.current,
      });
      key.current = undefined;
      setDone(true);
    } catch (error) {
      const next =
        error instanceof ApproverError
          ? error.failure
          : ({ status: 0, code: "unknown" } as ApproverFailure);
      if (isFinal(next)) key.current = undefined;
      setFailure(next);
    } finally {
      setBusy(false);
    }
  };

  const shown = failure ? failureMessage(failure) : undefined;
  const approve = decision === "approve";

  return (
    <Modal
      opened={opened}
      onClose={close}
      title={t(approve ? "decide.titleApprove" : "decide.titleReject", {
        issue,
      })}
      size="md"
    >
      <form onSubmit={submit} data-testid="decide-form">
        <Stack gap="sm">
          <Stack gap={2}>
            <Text size="sm" fw={600}>
              {t("decide.move", { phase, to: to ?? outcome ?? "-" })}
            </Text>
            {/* The reason comes from an agent: plain text only. */}
            {reason && (
              <Text size="sm" c="dimmed" style={{ overflowWrap: "anywhere" }}>
                {reason}
              </Text>
            )}
          </Stack>
          <TextInput
            label={t("decide.typeLabel", { issue })}
            value={typed}
            autoComplete="off"
            spellCheck={false}
            disabled={done}
            data-autofocus
            error={
              typed && errors.issue
                ? t("decide.mismatch", { issue })
                : undefined
            }
            onChange={(event) => setTyped(event.currentTarget.value)}
          />
          <Textarea
            label={t("decide.note")}
            value={note}
            autosize
            minRows={2}
            maxRows={5}
            disabled={done}
            error={errors.note ? t("decide.noteTooLong") : undefined}
            description={`${note.length} / ${NOTE_MAX}`}
            onChange={(event) => setNote(event.currentTarget.value)}
          />
          <Text size="xs" c="dimmed">
            {t("decide.channel")}
          </Text>
          {shown && (
            <Alert color="red" role="alert" p="xs" data-testid="decide-error">
              {t(shown.key, shown.values)}
              {failure && needsUnlock(failure.code) && (
                <Group mt={6}>
                  <Button
                    size="compact-sm"
                    variant="default"
                    onClick={() => {
                      close();
                      approver.openUnlock();
                    }}
                  >
                    {t("decide.unlockAgain")}
                  </Button>
                </Group>
              )}
            </Alert>
          )}
          {done && (
            <Alert color="green" role="status" p="xs">
              {t(approve ? "decide.approved" : "decide.rejected")}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={close}>
              {done ? t("decide.close") : t("decide.cancel")}
            </Button>
            {!done && (
              <Button
                type="submit"
                color={approve ? undefined : "red"}
                loading={busy}
                disabled={!ready}
              >
                {t(approve ? "decide.confirmApprove" : "decide.confirmReject")}
              </Button>
            )}
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
