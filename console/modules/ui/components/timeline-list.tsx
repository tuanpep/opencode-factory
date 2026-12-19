"use client";

import type { ReactNode } from "react";

import { ListPanel, ListRow } from "@/modules/ui/components/list-panel";

/** Vertical activity log with dividers — no elevated cards. */
export function TimelineList<T>({
  items,
  renderItem,
}: {
  items: readonly T[];
  renderItem: (item: T, index: number) => ReactNode;
}) {
  return (
    <ListPanel component="ol">
      {items.map((item, index) => (
        <ListRow key={index} component="li" divider={index > 0}>
          {renderItem(item, index)}
        </ListRow>
      ))}
    </ListPanel>
  );
}
