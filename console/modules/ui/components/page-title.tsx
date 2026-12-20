import { Badge, Group, Stack, Title } from "@mantine/core";
import type { ReactNode } from "react";

import { COUNT_BADGE_COLOR } from "@/theme/status";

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
    <Group justify="space-between" align="center" gap="sm" mih={24}>
      <Title order={2} fw={600}>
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
    <Stack gap="xs" mt={leadingGap ? "md" : 0}>
      <SectionTitle count={count} aside={aside}>
        {title}
      </SectionTitle>
      {children}
    </Stack>
  );
}
