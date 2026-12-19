"use client";

import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Checkbox,
  Code,
  Input,
  Loader,
  Paper,
  Skeleton,
  Table,
  Title,
  Tooltip,
  createTheme,
  rem,
  type CSSVariablesResolver,
  type MantineColorsTuple,
} from "@mantine/core";

import classes from "./theme.module.css";

// The console wears the same clothes as the built-in monitor (`factory serve`, src/core/web-views.ts):
// warm neutrals, one teal accent, soft status tints, 8px corners, system fonts. Keep the two in step.

const sansFamily =
  'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", Ubuntu, sans-serif';
const monoFamily = 'ui-monospace, "Cascadia Code", Menlo, Consolas, monospace';

/** The monitor's design tokens, light and dark. */
export const tokens = {
  light: {
    bg: "#f5f5f3",
    fg: "#1c1c1a",
    muted: "#6b6b66",
    faint: "#9a9a94",
    card: "#fff",
    sunk: "#efefec",
    line: "#e3e3de",
    "line-strong": "#d0d0c9",
    accent: "#0f766e",
    "accent-soft": "#e6f4f2",
    warn: "#b45309",
    "warn-soft": "#fdf3e6",
    bad: "#b91c1c",
    "bad-soft": "#fdecec",
    ok: "#15803d",
    "ok-soft": "#e8f5ec",
    shadow: "0 1px 2px rgb(0 0 0 / 5%)",
  },
  dark: {
    bg: "#141413",
    fg: "#ececea",
    muted: "#a2a29b",
    faint: "#74746e",
    card: "#1d1d1b",
    sunk: "#191918",
    line: "#2e2e2b",
    "line-strong": "#3d3d39",
    accent: "#2dd4bf",
    "accent-soft": "#12302c",
    warn: "#f59e0b",
    "warn-soft": "#33260f",
    bad: "#f87171",
    "bad-soft": "#381a1a",
    ok: "#4ade80",
    "ok-soft": "#14301e",
    shadow: "none",
  },
} as const;

type Scheme = keyof typeof tokens;

const teal: MantineColorsTuple = [
  "#f0fdfa",
  "#ccfbf1",
  "#99f6e4",
  "#5eead4",
  "#2dd4bf",
  "#14b8a6",
  "#0d9488",
  "#0f766e",
  "#115e59",
  "#134e4a",
];

// Mantine's dark ramp drives its own dark-mode surfaces; point it at the monitor's dark neutrals.
const dark: MantineColorsTuple = [
  "#ececea",
  "#c9c9c4",
  "#a2a29b",
  "#74746e",
  "#3d3d39",
  "#2e2e2b",
  "#1d1d1b",
  "#191918",
  "#141413",
  "#0e0e0d",
];

/** A status tone, as the monitor names them. */
export type Tone = "ok" | "warn" | "bad" | "accent" | "neutral";

/** The tone the theme paints for a Mantine colour name. */
export function toneOf(color: string | undefined): Tone {
  switch (color) {
    case "green":
      return "ok";
    case "orange":
    case "yellow":
      return "warn";
    case "red":
      return "bad";
    case "gray":
    case "dark":
      return "neutral";
    default:
      return "accent";
  }
}

function schemeVariables(scheme: Scheme) {
  const t = tokens[scheme];
  const vars: Record<string, string> = {};
  for (const [name, value] of Object.entries(t)) vars[`--f-${name}`] = value;
  return {
    ...vars,
    "--mantine-color-body": t.bg,
    "--mantine-color-text": t.fg,
    "--mantine-color-dimmed": t.muted,
    "--mantine-color-placeholder": t.faint,
    "--mantine-color-anchor": t.accent,
    "--mantine-color-error": t.bad,
    "--mantine-color-success": t.ok,
    "--mantine-color-default": t.card,
    "--mantine-color-default-hover": t.sunk,
    "--mantine-color-default-color": t.fg,
    "--mantine-color-default-border": t["line-strong"],
    "--mantine-color-disabled": t.sunk,
    "--mantine-color-disabled-color": t.faint,
    "--mantine-color-disabled-border": t.line,
  };
}

export const cssVariablesResolver: CSSVariablesResolver = () => ({
  variables: { "--f-radius": rem(8) },
  light: schemeVariables("light"),
  dark: schemeVariables("dark"),
});

export const theme = createTheme({
  primaryColor: "teal",
  primaryShade: { light: 7, dark: 4 },
  white: tokens.light.card,
  black: tokens.light.fg,
  fontFamily: sansFamily,
  fontFamilyMonospace: monoFamily,
  fontSizes: {
    xs: rem(12),
    sm: rem(13),
    md: rem(14),
    lg: rem(16),
    xl: rem(18),
  },
  lineHeights: { xs: "1.5", sm: "1.5", md: "1.5", lg: "1.5", xl: "1.4" },
  headings: {
    fontFamily: sansFamily,
    fontWeight: "650",
    sizes: {
      h1: { fontSize: rem(22), lineHeight: "1.25" },
      h2: { fontSize: rem(12), lineHeight: "1.4" },
      h3: { fontSize: rem(13), lineHeight: "1.4" },
    },
  },
  radius: {
    xs: rem(4),
    sm: rem(6),
    md: rem(8),
    lg: rem(8),
    xl: rem(8),
  },
  defaultRadius: "md",
  spacing: {
    xs: rem(8),
    sm: rem(12),
    md: rem(16),
    lg: rem(24),
    xl: rem(32),
  },
  shadows: {
    xs: "var(--f-shadow)",
    sm: "var(--f-shadow)",
    md: "var(--f-shadow)",
    lg: "0 4px 12px rgb(0 0 0 / 12%)",
    xl: "0 4px 12px rgb(0 0 0 / 12%)",
  },
  colors: { teal, dark },
  cursorType: "pointer",
  components: {
    Title: Title.extend({
      classNames: { root: classes.title },
    }),
    Anchor: Anchor.extend({
      defaultProps: { underline: "hover" },
    }),
    Button: Button.extend({
      defaultProps: { variant: "default", radius: "sm" },
      classNames: { root: classes.button },
    }),
    ActionIcon: ActionIcon.extend({
      defaultProps: { variant: "subtle", color: "gray", radius: "sm" },
    }),
    Input: Input.extend({
      defaultProps: { radius: "sm" },
      classNames: { input: classes.input },
    }),
    Checkbox: Checkbox.extend({
      defaultProps: { size: "xs", radius: "xs" },
    }),
    Badge: Badge.extend({
      defaultProps: { variant: "light", radius: "xl" },
      classNames: { root: classes.badge },
      vars: (_theme, props) => {
        const tone = toneOf(props.color);
        if (tone === "neutral")
          return {
            root: {
              "--badge-color": "var(--f-muted)",
              "--badge-bg": "var(--f-card)",
              "--badge-bd": `${rem(1)} solid var(--f-line-strong)`,
            },
          };
        return {
          root: {
            "--badge-color": `var(--f-${tone})`,
            "--badge-bg": `var(--f-${tone}-soft)`,
            "--badge-bd": `${rem(1)} solid color-mix(in srgb, var(--f-${tone}) 50%, transparent)`,
          },
        };
      },
    }),
    Card: Card.extend({
      defaultProps: { withBorder: true, radius: "md", shadow: "xs" },
      classNames: { root: classes.surface },
    }),
    Paper: Paper.extend({
      defaultProps: { radius: "md" },
      classNames: { root: classes.surface },
    }),
    Alert: Alert.extend({
      defaultProps: { variant: "light", radius: "md" },
      classNames: { root: classes.alert, title: classes["alert-title"] },
      vars: (_theme, props) => {
        const tone = toneOf(props.color);
        return {
          root: {
            "--alert-bg":
              tone === "neutral" ? "var(--f-sunk)" : `var(--f-${tone}-soft)`,
            "--alert-color": "var(--f-fg)",
            "--alert-bd": `${rem(1)} solid var(--f-line)`,
          },
        };
      },
    }),
    Table: Table.extend({
      classNames: { th: classes.th, td: classes.td, tr: classes.tr },
      styles: {
        table: {
          "--table-border-color": "var(--f-line)",
          "--table-hover-color":
            "color-mix(in srgb, var(--f-sunk) 60%, transparent)",
        },
      },
    }),
    Code: Code.extend({
      classNames: { root: classes.code },
    }),
    Skeleton: Skeleton.extend({
      classNames: { root: classes.skeleton },
    }),
    Loader: Loader.extend({
      defaultProps: { size: "sm", color: "teal" },
    }),
    Tooltip: Tooltip.extend({
      defaultProps: { radius: "sm" },
    }),
  },
});
