"use client";

import { ActionIcon, Badge, Group, Tooltip } from "@mantine/core";
import { IconBell, IconBellOff } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import { rankAttention } from "@/lib/factory/attention";
import { useStream } from "@/lib/factory/live";
import {
  attentionCount,
  deliverNotifications,
  faviconHref,
  readOptIn,
  tabTitle,
  writeOptIn,
  type NotifyEnv,
  type NotifySpec,
} from "@/lib/factory/notify";
import { useActiveRuns, useBoard, useEpics } from "@/lib/factory/queries";
import type { StreamEntry } from "@/lib/factory/events";

const supported = () =>
  typeof window !== "undefined" && "Notification" in window;

const permissionNow = (): NotifyEnv["permission"] =>
  supported() ? Notification.permission : undefined;

/** The attention count: in the header, the tab title, and the favicon. Browser notifications are opt-in. */
export function AttentionBadge() {
  const t = useTranslations("Notify");
  const router = useRouter();
  const pathname = usePathname();
  const board = useBoard();
  const active = useActiveRuns();
  const epics = useEpics();
  const { events } = useStream();

  const count = useMemo(
    () =>
      attentionCount(
        rankAttention({
          board: board.data,
          runs: active.data,
          epics: epics.data,
        }),
      ),
    [board.data, active.data, epics.data],
  );

  // Tab title and favicon. Next sets the title on navigation, so apply the count again then.
  useEffect(() => {
    document.title = tabTitle(document.title, count);
    let link = document.querySelector<HTMLLinkElement>(
      "link[data-attention-icon]",
    );
    if (!link) {
      link = document.createElement("link");
      link.rel = "icon";
      link.type = "image/svg+xml";
      link.dataset.attentionIcon = "true";
      document.head.appendChild(link);
    }
    link.href = faviconHref(count);
  }, [count, pathname]);

  const [optIn, setOptIn] = useState(false);
  const [permission, setPermission] =
    useState<NotifyEnv["permission"]>(undefined);
  useEffect(() => {
    // Read the stored choice after mount so the server and first client render agree.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOptIn(readOptIn(window.localStorage));
    setPermission(permissionNow());
  }, []);

  // Notify for events that arrive after the page opened, each entry once.
  const handled = useRef<WeakSet<StreamEntry> | null>(null);
  useEffect(() => {
    const seen = (handled.current ??= new WeakSet(events));
    const fresh = events.filter((entry) => !seen.has(entry));
    for (const entry of fresh) seen.add(entry);
    if (fresh.length === 0) return;
    deliverNotifications(fresh, { optIn, permission }, (spec: NotifySpec) => {
      const notification = new Notification(t(`${spec.kind}Title`), {
        body: t(`${spec.kind}Body`, spec.values),
        tag: spec.tag,
      });
      notification.onclick = () => {
        window.focus();
        router.push(spec.href);
      };
    });
  }, [events, optIn, permission, router, t]);

  const toggle = async () => {
    if (optIn) {
      writeOptIn(window.localStorage, false);
      setOptIn(false);
      return;
    }
    if (!supported()) return;
    const result =
      Notification.permission === "default"
        ? await Notification.requestPermission()
        : Notification.permission;
    setPermission(result);
    if (result === "granted") {
      writeOptIn(window.localStorage, true);
      setOptIn(true);
    }
  };

  const on = optIn && permission === "granted";
  return (
    <Group gap={4} wrap="nowrap">
      <Badge
        component={Link}
        href="/"
        variant={count > 0 ? "filled" : "light"}
        color={count > 0 ? "red" : "gray"}
        size="sm"
        aria-label={t("count", { count })}
        data-testid="attention-count"
      >
        {count}
      </Badge>
      {supported() && permission !== "denied" && (
        <Tooltip label={on ? t("turnOff") : t("turnOn")}>
          <ActionIcon
            variant="subtle"
            aria-label={on ? t("turnOff") : t("turnOn")}
            aria-pressed={on}
            onClick={() => void toggle()}
          >
            {on ? <IconBell size={16} /> : <IconBellOff size={16} />}
          </ActionIcon>
        </Tooltip>
      )}
    </Group>
  );
}
