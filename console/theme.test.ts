import type { MantineTheme } from "@mantine/core";
import { expect, test } from "vitest";

import { cssVariablesResolver, theme, toneOf, tokens } from "./theme";

test("uses the monitor's teal accent and 8px corners", () => {
  expect(theme.primaryColor).toBe("teal");
  expect(theme.colors?.teal?.[7]).toBe(tokens.light.accent);
  expect(theme.colors?.teal?.[4]).toBe(tokens.dark.accent);
  expect(theme.primaryShade).toEqual({ light: 7, dark: 4 });
  expect(theme.defaultRadius).toBe("md");
  expect(theme.radius?.md).toBe("calc(0.5rem * var(--mantine-scale))");
  expect(theme.fontFamily).toContain("system-ui");
});

test("resolves the monitor's tokens for both schemes", () => {
  const variables = cssVariablesResolver({} as MantineTheme);

  expect(variables.light["--f-bg"]).toBe("#f5f5f3");
  expect(variables.light["--f-accent"]).toBe("#0f766e");
  expect(variables.light["--f-line"]).toBe("#e3e3de");
  expect(variables.light["--mantine-color-body"]).toBe("#f5f5f3");
  expect(variables.light["--mantine-color-anchor"]).toBe("#0f766e");
  expect(variables.dark["--f-bg"]).toBe("#141413");
  expect(variables.dark["--f-accent"]).toBe("#2dd4bf");
  expect(variables.dark["--mantine-color-dimmed"]).toBe("#a2a29b");
});

test("maps badge colours to the monitor's tones", () => {
  expect(toneOf("green")).toBe("ok");
  expect(toneOf("orange")).toBe("warn");
  expect(toneOf("red")).toBe("bad");
  expect(toneOf("gray")).toBe("neutral");
  expect(toneOf("teal")).toBe("accent");
  expect(toneOf(undefined)).toBe("accent");
});
