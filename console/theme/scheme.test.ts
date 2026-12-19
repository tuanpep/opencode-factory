import { afterEach, describe, expect, it } from "vitest";

import {
  colorSchemeCookie,
  createCookieColorSchemeManager,
  readSchemeCookie,
  resolveColorScheme,
} from "./scheme";

afterEach(() => {
  createCookieColorSchemeManager().clear();
});

describe("color scheme cookie", () => {
  it("follows the system for missing or unknown values", () => {
    for (const value of [undefined, "", "sepia", null]) {
      expect(resolveColorScheme(value)).toBe("auto");
    }
    for (const value of ["light", "dark", "auto"] as const) {
      expect(resolveColorScheme(value)).toBe(value);
    }
  });

  it("reads only valid values from a cookie header", () => {
    expect(readSchemeCookie(`a=1; ${colorSchemeCookie}=dark; b=2`)).toBe(
      "dark",
    );
    expect(readSchemeCookie(`${colorSchemeCookie}=sepia`)).toBeNull();
    expect(readSchemeCookie("a=1")).toBeNull();
  });

  it("stores and clears the choice", () => {
    const manager = createCookieColorSchemeManager();
    expect(manager.get("auto")).toBe("auto");
    manager.set("dark");
    expect(manager.get("auto")).toBe("dark");
    manager.set("light");
    expect(manager.get("auto")).toBe("light");
    manager.clear();
    expect(manager.get("auto")).toBe("auto");
  });
});
