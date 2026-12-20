"use client";

import {
  Alert,
  Button,
  Code,
  Group,
  Modal,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { useTranslations } from "next-intl";
import { useEffect, useState, type FormEvent } from "react";

import { ApproverError, type ApproverFailure } from "@/lib/factory/approver";
import { useApprover } from "@/lib/factory/approver-context";
import { CopyButton } from "@/modules/ui/components/copy-button";

import { failureMessage } from "../lib/failure";

export const CODE_LENGTH = 8;
export const SERVE_COMMAND = "factory serve --approvals";

/** The one dialog behind the header chip: the code form when locked, the command when off, lock or end-session otherwise. */
export function UnlockDialog() {
  const t = useTranslations("Approver");
  const approver = useApprover();
  const { status, unlockOpen, closeUnlock } = approver;
  const [code, setCode] = useState("");
  const [failure, setFailure] = useState<ApproverFailure | undefined>();
  const [busy, setBusy] = useState(false);
  const [waitUntil, setWaitUntil] = useState<number | undefined>();
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (waitUntil === undefined) return;
    const timer = setInterval(() => setTick(Date.now()), 500);
    return () => clearInterval(timer);
  }, [waitUntil]);

  const secondsLeft =
    waitUntil === undefined
      ? 0
      : Math.max(0, Math.ceil((waitUntil - tick) / 1000));
  const waiting = secondsLeft > 0;

  const close = () => {
    setCode("");
    setFailure(undefined);
    closeUnlock();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (code.length !== CODE_LENGTH || busy || waiting) return;
    setBusy(true);
    setFailure(undefined);
    try {
      await approver.unlock(code);
      setCode("");
    } catch (error) {
      const next =
        error instanceof ApproverError
          ? error.failure
          : ({ status: 0, code: "unknown" } as ApproverFailure);
      setFailure(next);
      setCode("");
      if (next.retryAfter) {
        setTick(Date.now());
        setWaitUntil(Date.now() + next.retryAfter * 1000);
      }
    } finally {
      setBusy(false);
    }
  };

  const shown = failure ? failureMessage(failure) : undefined;
  const message = shown
    ? t(shown.key, {
        ...shown.values,
        seconds: waiting ? secondsLeft : shown.values.seconds,
      })
    : undefined;

  return (
    <Modal
      opened={unlockOpen}
      onClose={close}
      title={
        status === "off"
          ? t("off.title")
          : status === "unlocked"
            ? t("session.title")
            : status === "detached"
              ? t("detached.title")
              : t("unlock.title")
      }
      size="md"
    >
      {status === "off" && (
        <Stack gap="sm">
          <Text size="sm" data-testid="approvals-off-reason">
            {approver.reason ?? t("off.fallback")}
          </Text>
          <Text size="sm">{t("off.hint")}</Text>
          <Group gap="xs" wrap="nowrap">
            <Code flex={1} data-testid="serve-command">
              {SERVE_COMMAND}
            </Code>
            <CopyButton value={SERVE_COMMAND} />
          </Group>
        </Stack>
      )}

      {status === "unlocked" && (
        <Stack gap="sm">
          <Text size="sm">
            {t("session.until", {
              minutes: Math.max(
                1,
                Math.ceil(
                  (Date.parse(approver.expiresAt ?? "") - approver.now) /
                    60_000,
                ),
              ),
            })}
          </Text>
          <Group justify="flex-end">
            <Button
              variant="default"
              onClick={() => {
                void approver.lock().finally(close);
              }}
            >
              {t("session.lock")}
            </Button>
          </Group>
        </Stack>
      )}

      {status === "detached" && (
        <Stack gap="sm">
          <Text size="sm">{t("detached.body")}</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => void approver.lock()}>
              {t("detached.end")}
            </Button>
          </Group>
        </Stack>
      )}

      {status === "locked" && (
        <form onSubmit={submit}>
          <Stack gap="sm">
            <TextInput
              label={t("unlock.code")}
              placeholder={t("unlock.placeholder")}
              value={code}
              maxLength={CODE_LENGTH}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              data-autofocus
              styles={{ input: { fontFamily: "monospace", letterSpacing: 2 } }}
              onChange={(event) =>
                setCode(event.currentTarget.value.toUpperCase().trim())
              }
            />
            {message && (
              <Alert color="red" role="alert" p="xs" data-testid="unlock-error">
                {message}
                {failure?.remaining !== undefined &&
                  failure.code === "bad_code" && (
                    <Text size="sm" data-testid="unlock-remaining">
                      {t("unlock.remaining", { remaining: failure.remaining })}
                    </Text>
                  )}
              </Alert>
            )}
            <Group justify="flex-end">
              <Button
                type="submit"
                loading={busy}
                disabled={code.length !== CODE_LENGTH || waiting}
              >
                {waiting
                  ? t("unlock.wait", { seconds: secondsLeft })
                  : t("unlock.submit")}
              </Button>
            </Group>
          </Stack>
        </form>
      )}
    </Modal>
  );
}
