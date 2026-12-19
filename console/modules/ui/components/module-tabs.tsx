"use client";

import { Tabs } from "@mantine/core";
import type { ReactNode } from "react";

export type ModuleTabItem = {
  value: string;
  label: ReactNode;
  count?: number;
};

/** In-page facets under the page header. */
export function ModuleTabs({
  value,
  onChange,
  items,
  "aria-label": ariaLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  items: ModuleTabItem[];
  "aria-label": string;
}) {
  return (
    <Tabs
      value={value}
      onChange={(next) => {
        if (next) onChange(next);
      }}
      variant="default"
    >
      <Tabs.List aria-label={ariaLabel}>
        {items.map((item) => (
          <Tabs.Tab key={item.value} value={item.value}>
            {item.label}
            {item.count !== undefined ? (
              <span aria-hidden="true"> ({item.count})</span>
            ) : null}
          </Tabs.Tab>
        ))}
      </Tabs.List>
    </Tabs>
  );
}
