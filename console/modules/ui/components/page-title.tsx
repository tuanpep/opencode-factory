import { Badge, Group, Stack, Title } from "@mantine/core";
import type { ReactNode } from "react";

import { COUNT_BADGE_COLOR } from "@/theme/status";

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
    <Group
      justify="space-between"
      align="flex-end"
      wrap="wrap"
      mb="lg"
      gap="md"
    >
      <Stack gap={6}>
        <Title order={1}>{title}</Title>
        {sub && (
          <Group gap="sm" c="dimmed" wrap="wrap">
            {sub}
          </Group>
        )}
      </Stack>
      {children}
    </Group>
  );
}

/** A count pill, as next to section titles. */
export function Count({ value }: { value: number }) {
  return (
    <Badge variant="outline" color={COUNT_BADGE_COLOR} size="sm" radius="xl">
      {value}
    </Badge>
  );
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
    <Group justify="space-between" align="center" mb="sm" gap="sm">
      <Title
        order={2}
        size="xs"
        tt="uppercase"
        c="dimmed"
        lts="0.06em"
        fw={600}
      >
        <Group gap="xs" component="span">
          {children}
          {count !== undefined && <Count value={count} />}
        </Group>
      </Title>
      {aside}
    </Group>
  );
}

/** A titled block with consistent spacing. */
export function Section({
  title,
  count,
  aside,
  leadingGap = true,
  children,
}: {
  title: ReactNode;
  count?: number;
  aside?: ReactNode;
  /** When false, omits top margin so the section stacks flush in a column. */
  leadingGap?: boolean;
  children: ReactNode;
}) {
  return (
    <Stack gap="sm" mt={leadingGap ? "xl" : 0}>
      <SectionTitle count={count} aside={aside}>
        {title}
      </SectionTitle>
      {children}
    </Stack>
  );
}
