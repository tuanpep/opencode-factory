import { darkColors } from "./antd-tokens";
import { DARK_SURFACE } from "./palette";

/** Run logs stay on the dark surface so a long tail is readable in both schemes. */
export const logPanelColors = {
  bg: DARK_SURFACE,
  fg: darkColors.colorText,
  muted: darkColors.colorTextSecondary,
  border: darkColors.colorBorder,
} as const;
