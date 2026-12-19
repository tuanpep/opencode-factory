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
  focusRing: "auto",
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
  other: {
    logBg: "#111110",
    logFg: "#e4e4df",
    logMuted: "#8a8a84",
    logBorder: "#2a2a27",
  },
  components: {
    Title: Title.extend({
      styles: {
        root: {
          color: "var(--f-fg)",
          letterSpacing: "-0.01em",
        },
      },
    }),
    Anchor: Anchor.extend({
      defaultProps: { underline: "hover" },
    }),
    Button: Button.extend({
      defaultProps: { variant: "default", radius: "sm" },
      styles: {
        root: {
          fontWeight: 550,
          "&[dataVariant='default']": {
            borderColor: "var(--f-line-strong)",
            backgroundColor: "var(--f-card)",
            color: "var(--f-fg)",
            "&:hover": {
              backgroundColor: "var(--f-sunk)",
            },
          },
        },
      },
    }),
    ActionIcon: ActionIcon.extend({
      defaultProps: { variant: "subtle", color: "gray", radius: "sm" },
    }),
    Input: Input.extend({
      defaultProps: { radius: "sm" },
      styles: {
        input: {
          borderColor: "var(--f-line-strong)",
          backgroundColor: "var(--f-card)",
          color: "var(--f-fg)",
          "&:focus, &:focusWithin": {
            borderColor: "var(--f-accent)",
            outline: "none",
            boxShadow:
              "0 0 0 3px color-mix(in srgb, var(--f-accent) 20%, transparent)",
          },
        },
      },
    }),
    Checkbox: Checkbox.extend({
      defaultProps: { size: "xs", radius: "xs" },
    }),
    Badge: Badge.extend({
      defaultProps: { variant: "light", radius: "xl" },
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
      styles: (_theme, props) => {
        const status = (props as { "data-status"?: string })["data-status"];
        return {
          root: {
            height: "auto",
            padding: "0 8px",
            fontSize: rem(11),
            fontWeight: 600,
            lineHeight: 1.6,
            letterSpacing: "0.01em",
            textTransform: "none",
            ...(status === "running"
              ? {
                  "&::before": {
                    content: '""',
                    display: "inline-block",
                    width: rem(6),
                    height: rem(6),
                    marginInlineEnd: rem(4),
                    borderRadius: "50%",
                    background: "currentcolor",
                    animation: "factoryPulse 1.6s ease-in-out infinite",
                  },
                }
              : {}),
            ...(status === "canceled" ? { opacity: 0.65 } : {}),
          },
        };
      },
    }),
    Card: Card.extend({
      defaultProps: { withBorder: true, radius: "md", shadow: "xs" },
      styles: {
        root: {
          borderColor: "var(--f-line)",
          backgroundColor: "var(--f-card)",
        },
      },
    }),
    Paper: Paper.extend({
      defaultProps: { radius: "md" },
      styles: {
        root: {
          borderColor: "var(--f-line)",
          backgroundColor: "var(--f-card)",
        },
      },
    }),
    Alert: Alert.extend({
      defaultProps: { variant: "light", radius: "md" },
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
      styles: {
        root: { padding: "10px 14px" },
        title: { fontSize: rem(13), fontWeight: 600 },
      },
    }),
    Table: Table.extend({
      styles: {
        table: {
          "--table-border-color": "var(--f-line)",
          "--table-hover-color":
            "color-mix(in srgb, var(--f-sunk) 60%, transparent)",
        },
        th: {
          padding: "8px 12px",
          borderBottom: `${rem(1)} solid var(--f-line)`,
          background: "var(--f-sunk)",
          color: "var(--f-muted)",
          fontSize: rem(11),
          fontWeight: 600,
          letterSpacing: "0.05em",
          textAlign: "start",
          textTransform: "uppercase",
          whiteSpace: "nowrap",
        },
        td: {
          padding: "9px 12px",
          fontSize: rem(13),
          verticalAlign: "top",
        },
        tr: {
          "& + tr": {
            borderTop: `${rem(1)} solid var(--f-line)`,
          },
        },
      },
    }),
    Code: Code.extend({
      styles: {
        root: {
          padding: "0 4px",
          border: `${rem(1)} solid var(--f-line)`,
          borderRadius: rem(4),
          background: "var(--f-sunk)",
          color: "var(--f-fg)",
          fontSize: rem(12),
          overflowWrap: "anywhere",
          "&[dataBlock]": {
            padding: "12px 14px",
            borderRadius: "var(--f-radius)",
            background: "var(--f-card)",
            lineHeight: 1.55,
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
          },
        },
      },
    }),
    Skeleton: Skeleton.extend({
      styles: {
        root: {
          "&[dataVisible]::after": {
            backgroundColor: "var(--f-sunk)",
          },
        },
      },
    }),
    Loader: Loader.extend({
      defaultProps: { size: "sm", color: "teal" },
    }),
    Tooltip: Tooltip.extend({
      defaultProps: { radius: "sm" },
    }),
  },
});

export const logPanelColors = {
  bg: "#111110",
  fg: "#e4e4df",
  muted: "#8a8a84",
  border: "#2a2a27",
} as const;
