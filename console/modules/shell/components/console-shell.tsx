import type { ReactNode } from "react";

import { AppHeader } from "./app-header";
import classes from "./shell.module.css";

export function ConsoleShell({ children }: { children: ReactNode }) {
  return (
    <>
      <AppHeader />
      <main id="main-content" className={classes.main}>
        {children}
      </main>
    </>
  );
}
