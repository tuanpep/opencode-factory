import { DEFAULT_THEME, mergeMantineTheme } from "@mantine/core";
import { expect, test } from "vitest";

import { ANTD_COLOR_PRIMARY } from "./theme/antd-tokens";
import { VARIANT_COLOR } from "./theme/status";
import { cssVariablesResolver, theme } from "./theme";

test("uses the Studio brand seed and compact radius", () => {
  expect(theme.primaryColor).toBe("blue");
  expect(theme.defaultRadius).toBe("md");
  expect(theme.fontFamily).toContain("-apple-system");
  const resolved = mergeMantineTheme(DEFAULT_THEME, theme);
  expect(resolved.colors.blue[5]).toBe(ANTD_COLOR_PRIMARY);
});

test("resolves Studio surface tokens for both schemes", () => {
  const resolved = mergeMantineTheme(DEFAULT_THEME, theme);
  const variables = cssVariablesResolver(resolved);

  expect(variables.light["--antd-color-primary"]).toBe(ANTD_COLOR_PRIMARY);
  expect(variables.light["--mantine-color-body"]).toBe("#ffffff");
  expect(variables.dark["--antd-color-primary"]).toBe(ANTD_COLOR_PRIMARY);
  expect(variables.dark["--mantine-color-body"]).toBe(resolved.colors.dark[8]);
});

test("wires status variants to Studio palette names", () => {
  expect(VARIANT_COLOR.success).toBe("green");
  expect(VARIANT_COLOR.info).toBe("blue");
  expect(VARIANT_COLOR.brand).toBe("blue");
  expect(VARIANT_COLOR.neutral).toBe("gray");
  expect(VARIANT_COLOR.danger).toBe("red");
  expect(VARIANT_COLOR.warning).toBe("orange");
});
