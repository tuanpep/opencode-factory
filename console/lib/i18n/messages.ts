import type { AbstractIntlMessages } from "next-intl";

import enActivity from "@/messages/en/Activity.json";
import enApp from "@/messages/en/App.json";
import enApprover from "@/messages/en/Approver.json";
import enBreadcrumbs from "@/messages/en/Breadcrumbs.json";
import enCommand from "@/messages/en/Command.json";
import enCommon from "@/messages/en/Common.json";
import enEpics from "@/messages/en/Epics.json";
import enFlow from "@/messages/en/Flow.json";
import enError from "@/messages/en/Error.json";
import enInsights from "@/messages/en/Insights.json";
import enIssue from "@/messages/en/Issue.json";
import enLive from "@/messages/en/Live.json";
import enNav from "@/messages/en/Nav.json";
import enNotify from "@/messages/en/Notify.json";
import enNow from "@/messages/en/Now.json";
import enRuns from "@/messages/en/Runs.json";
import enShip from "@/messages/en/Ship.json";
import enShell from "@/messages/en/Shell.json";
import enStatus from "@/messages/en/Status.json";
import viActivity from "@/messages/vi/Activity.json";
import viApp from "@/messages/vi/App.json";
import viApprover from "@/messages/vi/Approver.json";
import viBreadcrumbs from "@/messages/vi/Breadcrumbs.json";
import viCommand from "@/messages/vi/Command.json";
import viCommon from "@/messages/vi/Common.json";
import viEpics from "@/messages/vi/Epics.json";
import viFlow from "@/messages/vi/Flow.json";
import viError from "@/messages/vi/Error.json";
import viInsights from "@/messages/vi/Insights.json";
import viIssue from "@/messages/vi/Issue.json";
import viLive from "@/messages/vi/Live.json";
import viNav from "@/messages/vi/Nav.json";
import viNotify from "@/messages/vi/Notify.json";
import viNow from "@/messages/vi/Now.json";
import viRuns from "@/messages/vi/Runs.json";
import viShip from "@/messages/vi/Ship.json";
import viShell from "@/messages/vi/Shell.json";
import viStatus from "@/messages/vi/Status.json";

export type Messages = AbstractIntlMessages;

const en: Messages = {
  Activity: enActivity,
  App: enApp,
  Approver: enApprover,
  Breadcrumbs: enBreadcrumbs,
  Command: enCommand,
  Common: enCommon,
  Epics: enEpics,
  Flow: enFlow,
  Error: enError,
  Insights: enInsights,
  Issue: enIssue,
  Live: enLive,
  Nav: enNav,
  Notify: enNotify,
  Now: enNow,
  Runs: enRuns,
  Shell: enShell,
  Ship: enShip,
  Status: enStatus,
};

const vi: Messages = {
  Activity: viActivity,
  App: viApp,
  Approver: viApprover,
  Breadcrumbs: viBreadcrumbs,
  Command: viCommand,
  Common: viCommon,
  Epics: viEpics,
  Flow: viFlow,
  Error: viError,
  Insights: viInsights,
  Issue: viIssue,
  Live: viLive,
  Nav: viNav,
  Notify: viNotify,
  Now: viNow,
  Runs: viRuns,
  Shell: viShell,
  Ship: viShip,
  Status: viStatus,
};

/** Add each new messages/<locale>/<Namespace>.json import above and list it in both catalogs. */
export const catalogs = { en, vi } as const;

export function loadMessages(locale: "en" | "vi"): Messages {
  return catalogs[locale];
}
