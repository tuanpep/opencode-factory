"use client";

import { Button, Group, Stack, Text, TextInput } from "@mantine/core";
import type { ReactNode } from "react";

/** Browse-list filter row: field, optional summary, and clear. */
export function FilterBar({
  label,
  placeholder,
  value,
  onChange,
  summary,
  clearLabel,
  onClear,
  aside,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  summary?: string;
  clearLabel?: string;
  onClear?: () => void;
  aside?: ReactNode;
}) {
  const trimmed = value.trim();
  return (
    <Stack gap="xs">
      <Group gap="md" align="center" wrap="wrap">
        <TextInput
          w={280}
          style={{ flex: "1 1 200px", maxWidth: 360 }}
          aria-label={label}
          placeholder={placeholder}
          value={value}
          onChange={(event) => onChange(event.currentTarget.value)}
        />
        {aside}
      </Group>
      {trimmed && summary && clearLabel && onClear ? (
        <Group gap="sm" wrap="wrap">
          <Text size="sm" c="dimmed" id="filter-summary">
            {summary}
          </Text>
          <Button
            variant="subtle"
            size="compact-xs"
            onClick={onClear}
            aria-describedby="filter-summary"
          >
            {clearLabel}
          </Button>
        </Group>
      ) : null}
    </Stack>
  );
}
