import { Title } from "@mantine/core";
import type { ReactNode } from "react";

import classes from "./ui.module.css";

/** The page heading: title with inline badges, an optional subline, and an aside on the right. */
export function PageTitle({
  title,
  sub,
  children,
}: {
  title: ReactNode;
  sub?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className={classes["page-head"]}>
      <div>
        <Title order={1} className={classes.h1}>
          {title}
        </Title>
        {sub && <div className={classes.sub}>{sub}</div>}
      </div>
      {children}
    </div>
  );
}

/** A count pill, as next to section titles. */
export function Count({ value }: { value: number }) {
  return <span className={classes.count}>{value}</span>;
}

export function SectionTitle({
  children,
  count,
  aside,
}: {
  children: ReactNode;
  count?: number;
  aside?: ReactNode;
}) {
  return (
    <div className={classes["section-head"]}>
      <Title order={2} className={classes.h2}>
        {children}
        {count !== undefined && (
          <>
            {" "}
            <Count value={count} />
          </>
        )}
      </Title>
      {aside}
    </div>
  );
}

/** A titled block with the monitor's spacing. */
export function Section({
  title,
  count,
  aside,
  children,
}: {
  title: ReactNode;
  count?: number;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className={classes.section}>
      <SectionTitle count={count} aside={aside}>
        {title}
      </SectionTitle>
      {children}
    </section>
  );
}
