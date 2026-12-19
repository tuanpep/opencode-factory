import type { ReactNode } from "react";

import { ConsoleShell } from "@/modules/shell/components/console-shell";

export default function ConsoleLayout({ children }: { children: ReactNode }) {
  return <ConsoleShell>{children}</ConsoleShell>;
}
