import { Anchor } from "@mantine/core";
import Link from "next/link";

import classes from "./ui.module.css";

/** An issue, run, or epic ID, in monospace, linking to its page. */
export function IdLink({
  href,
  children,
  title,
}: {
  href: string;
  children: string;
  title?: string;
}) {
  return (
    <Anchor component={Link} href={href} className={classes.id} title={title}>
      {children}
    </Anchor>
  );
}
