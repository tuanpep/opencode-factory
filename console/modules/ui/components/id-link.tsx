import { Anchor } from "@mantine/core";
import Link from "next/link";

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
    <Anchor
      component={Link}
      href={href}
      title={title}
      className="mono"
      fz="sm"
      fw={600}
    >
      {children}
    </Anchor>
  );
}
