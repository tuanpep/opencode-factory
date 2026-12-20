"use client";

import { Button, Group, Text, TextInput } from "@mantine/core";
import type { ReactNode } from "react";

/** Browse-list filter row: field, controls, and the active-filter summary with clear, on one line. */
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
    <Group gap="sm" align="center" wrap="wrap">
      <TextInput
        size="xs"
        w={240}
        style={{ flex: "0 1 240px" }}
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
      {aside}
      {trimmed && summary && clearLabel && onClear ? (
        <Group gap={4} wrap="nowrap">
          <Text size="xs" c="dimmed" id="filter-summary">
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
    </Group>
  );
}
