import { Table } from "@mantine/core";
import type { ReactNode } from "react";

/** A dense table that scrolls sideways on narrow screens. The surrounding panel draws the border. */
export function TableFrame({
  minWidth,
  children,
}: {
  minWidth: number;
  children: ReactNode;
}) {
  return (
    <Table.ScrollContainer minWidth={minWidth} type="native">
      <Table
        highlightOnHover
        fz="xs"
        verticalSpacing={5}
        horizontalSpacing="sm"
      >
        {children}
      </Table>
    </Table.ScrollContainer>
  );
}
