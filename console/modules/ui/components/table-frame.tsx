import { Box, Table } from "@mantine/core";
import type { ReactNode } from "react";

/** A dense table that stacks each row into a vertical block on narrow screens. The panel draws the border. */
export function TableFrame({ children }: { children: ReactNode }) {
  return (
    <Box className="responsive-table">
      <Table
        highlightOnHover
        fz="xs"
        verticalSpacing={5}
        horizontalSpacing="sm"
      >
        {children}
      </Table>
    </Box>
  );
}
