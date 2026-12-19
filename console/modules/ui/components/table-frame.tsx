import { Table } from "@mantine/core";
import type { ReactNode } from "react";

import classes from "./ui.module.css";

/** A table in a bordered panel that scrolls sideways on narrow screens. */
export function TableFrame({
  minWidth,
  children,
}: {
  minWidth: number;
  children: ReactNode;
}) {
  return (
    <div className={classes["table-wrap"]}>
      <Table.ScrollContainer minWidth={minWidth} type="native">
        <Table highlightOnHover>{children}</Table>
      </Table.ScrollContainer>
    </div>
  );
}
