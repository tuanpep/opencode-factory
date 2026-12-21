"use client";

import { Badge, Menu } from "@mantine/core";
import { IconBell, IconBellOff } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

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

interface AttentionState {
  count: number;
  on: boolean;
  canNotify: boolean;
  denied: boolean;
  toggle: () => Promise<void>;
}

const AttentionContext = createContext<AttentionState | null>(null);

/** The attention count for the tab title and favicon, and the opt-in browser notifications. Shared by the Now tab badge and the header menu. */
function useAttention(): AttentionState {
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
  // Notification support is known only in the browser; reading it during render made the server and client HTML differ.
  const [canNotify, setCanNotify] = useState(false);
  useEffect(() => {
    // Read the stored choice after mount so the server and first client render agree.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOptIn(readOptIn(window.localStorage));
    setPermission(permissionNow());
    setCanNotify(supported());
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
  return {
    count,
    on,
    canNotify,
    denied: permission === "denied",
    toggle,
  };
}

export function AttentionProvider({ children }: { children: ReactNode }) {
  const state = useAttention();
  return (
    <AttentionContext.Provider value={state}>
      {children}
    </AttentionContext.Provider>
  );
}

function CountBadge({ link = true }: { link?: boolean }) {
  const t = useTranslations("Notify");
  const state = useContext(AttentionContext);
  if (!state) return null;
  const { count } = state;
  const shared = {
    variant: count > 0 ? ("filled" as const) : ("light" as const),
    color: count > 0 ? "red" : "gray",
    size: "sm" as const,
    "aria-label": t("count", { count }),
    "data-testid": "attention-count",
    style: { flexShrink: 0 },
  };
  return link ? (
    <Badge component={Link} href="/" {...shared}>
      {count}
    </Badge>
  ) : (
    <Badge {...shared}>{count}</Badge>
  );
}

/** The attention count. Inside an AttentionProvider it reads the shared state; alone it runs its own. */
export function AttentionBadge() {
  const shared = useContext(AttentionContext);
  if (shared) return <CountBadge />;
  return (
    <AttentionProvider>
      <CountBadge />
    </AttentionProvider>
  );
}

/** The count as plain text-weight pill for inside the Now tab; nothing without a provider. */
export function AttentionPill() {
  const state = useContext(AttentionContext);
  return state ? <CountBadge link={false} /> : null;
}

/** The browser-notification opt-in, as a menu item. Hidden where the browser has none or the user blocked it. */
export function NotificationMenuItem() {
  const t = useTranslations("Notify");
  const state = useContext(AttentionContext);
  if (!state || !state.canNotify || state.denied) return null;
  const label = state.on ? t("turnOff") : t("turnOn");
  return (
    <Menu.Item
      leftSection={
        state.on ? <IconBell size={16} /> : <IconBellOff size={16} />
      }
      aria-pressed={state.on}
      closeMenuOnClick={false}
      onClick={() => void state.toggle()}
    >
      {label}
    </Menu.Item>
  );
}
