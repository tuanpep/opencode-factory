import { Paper, Table } from "@mantine/core";
import type { ReactNode } from "react";

/** A table in a bordered panel that scrolls sideways on narrow screens. */
export function TableFrame({
  minWidth,
  children,
}: {
  minWidth: number;
  children: ReactNode;
}) {
  return (
    <Paper withBorder shadow="xs" style={{ overflow: "hidden" }}>
      <Table.ScrollContainer minWidth={minWidth} type="native">
        <Table highlightOnHover>{children}</Table>
      </Table.ScrollContainer>
    </Paper>
  );
}
