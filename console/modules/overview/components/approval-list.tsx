"use client";

import { useTranslations } from "next-intl";
import type { Approval } from "opencode-factory/api";

import { formatTime } from "@/lib/factory/format";
import type { HeldChild } from "@/lib/factory/summary";
import { IdLink } from "@/modules/ui/components/id-link";
import { Empty } from "@/modules/ui/components/query-boundary";
import { ReadOnlyNote } from "@/modules/ui/components/read-only-note";
import { StatusBadge } from "@/modules/ui/components/status-badge";
import ui from "@/modules/ui/components/ui.module.css";

export function ApprovalLine({ approval }: { approval: Approval }) {
  const { report } = approval;
  return (
    <li className={ui.row}>
      <div>
        <div className={ui.move}>
          <IdLink href={`/issues/${report.issue}`}>{report.issue}</IdLink>
          <StatusBadge status={report.phase} />
          <span className={ui.arrow} aria-hidden>
            →
          </span>
          <strong>{report.to ?? report.outcome}</strong>
          <StatusBadge status={approval.status} />
        </div>
        {report.reason && <p className={ui.reason}>{report.reason}</p>}
      </div>
      <span className={ui.muted}>{formatTime(approval.requestedAt)}</span>
    </li>
  );
}

export function WaitingList({
  approvals,
  held,
}: {
  approvals: Approval[];
  held: HeldChild[];
}) {
  const t = useTranslations("Overview");
  if (approvals.length === 0 && held.length === 0)
    return <Empty>{t("nothingWaiting")}</Empty>;
  return (
    <>
      <ul className={ui.list}>
        {approvals.map((approval) => (
          <ApprovalLine key={approval.id} approval={approval} />
        ))}
        {held.map(({ epic, child }) => (
          <li key={`${epic}/${child.issue}`} className={ui.row}>
            <div>
              <div className={ui.move}>
                <IdLink href={`/issues/${child.issue}`}>{child.issue}</IdLink>
                <span>{child.title}</span>
                <StatusBadge status="held" />
              </div>
              {child.hold && <p className={ui.reason}>{child.hold}</p>}
            </div>
            <IdLink href={`/epics/${epic}`}>{epic}</IdLink>
          </li>
        ))}
      </ul>
      <ReadOnlyNote />
    </>
  );
}
