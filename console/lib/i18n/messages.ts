import type { AbstractIntlMessages } from "next-intl";

import enApp from "@/messages/en/App.json";
import enBoard from "@/messages/en/Board.json";
import enBreadcrumbs from "@/messages/en/Breadcrumbs.json";
import enCommand from "@/messages/en/Command.json";
import enCommon from "@/messages/en/Common.json";
import enEpics from "@/messages/en/Epics.json";
import enError from "@/messages/en/Error.json";
import enIssue from "@/messages/en/Issue.json";
import enLive from "@/messages/en/Live.json";
import enNav from "@/messages/en/Nav.json";
import enOverview from "@/messages/en/Overview.json";
import enRuns from "@/messages/en/Runs.json";
import enShell from "@/messages/en/Shell.json";
import enStatus from "@/messages/en/Status.json";
import viApp from "@/messages/vi/App.json";
import viBoard from "@/messages/vi/Board.json";
import viBreadcrumbs from "@/messages/vi/Breadcrumbs.json";
import viCommand from "@/messages/vi/Command.json";
import viCommon from "@/messages/vi/Common.json";
import viEpics from "@/messages/vi/Epics.json";
import viError from "@/messages/vi/Error.json";
import viIssue from "@/messages/vi/Issue.json";
import viLive from "@/messages/vi/Live.json";
import viNav from "@/messages/vi/Nav.json";
import viOverview from "@/messages/vi/Overview.json";
import viRuns from "@/messages/vi/Runs.json";
import viShell from "@/messages/vi/Shell.json";
import viStatus from "@/messages/vi/Status.json";

export type Messages = AbstractIntlMessages;

const en: Messages = {
  App: enApp,
  Board: enBoard,
  Breadcrumbs: enBreadcrumbs,
  Command: enCommand,
  Common: enCommon,
  Epics: enEpics,
  Error: enError,
  Issue: enIssue,
  Live: enLive,
  Nav: enNav,
  Overview: enOverview,
  Runs: enRuns,
  Shell: enShell,
  Status: enStatus,
};

const vi: Messages = {
  App: viApp,
  Board: viBoard,
  Breadcrumbs: viBreadcrumbs,
  Command: viCommand,
  Common: viCommon,
  Epics: viEpics,
  Error: viError,
  Issue: viIssue,
  Live: viLive,
  Nav: viNav,
  Overview: viOverview,
  Runs: viRuns,
  Shell: viShell,
  Status: viStatus,
};

/** Add each new messages/<locale>/<Namespace>.json import above and list it in both catalogs. */
export const catalogs = { en, vi } as const;

export function loadMessages(locale: "en" | "vi"): Messages {
  return catalogs[locale];
}
