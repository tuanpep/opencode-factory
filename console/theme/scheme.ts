import type {
  MantineColorScheme,
  MantineColorSchemeManager,
} from "@mantine/core";

/** Cookie that remembers the chosen color scheme, readable by the server so the first paint is right. */
export const colorSchemeCookie = "DX_SCHEME";

const ONE_YEAR = 60 * 60 * 24 * 365;

export function isColorScheme(value: unknown): value is MantineColorScheme {
  return value === "light" || value === "dark" || value === "auto";
}

/** Unknown or missing values follow the system. */
export function resolveColorScheme(value: unknown): MantineColorScheme {
  return isColorScheme(value) ? value : "auto";
}

export function readSchemeCookie(cookie: string): MantineColorScheme | null {
  for (const part of cookie.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === colorSchemeCookie) {
      const value = rest.join("=");
      return isColorScheme(value) ? value : null;
    }
  }
  return null;
}

/** Mantine color scheme manager that stores the choice in a cookie instead of localStorage. */
export function createCookieColorSchemeManager(): MantineColorSchemeManager {
  return {
    get: (defaultValue) => {
      if (typeof document === "undefined") {
        return defaultValue;
      }
      return readSchemeCookie(document.cookie) ?? defaultValue;
    },
    set: (value) => {
      document.cookie = `${colorSchemeCookie}=${value}; path=/; max-age=${ONE_YEAR}; samesite=lax`;
    },
    subscribe: () => {},
    unsubscribe: () => {},
    clear: () => {
      document.cookie = `${colorSchemeCookie}=; path=/; max-age=0; samesite=lax`;
    },
  };
}
