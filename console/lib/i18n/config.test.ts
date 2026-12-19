import { describe, expect, it } from "vitest";
import { createTranslator } from "next-intl";

import { readdirSync } from "node:fs";
import { join } from "node:path";

import { catalogs, loadMessages } from "./messages";
import { isLocale, resolveLocale } from "./config";

function catalogKeys(value: unknown, prefix = ""): string[] {
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([key, child]) =>
      catalogKeys(child, prefix ? `${prefix}.${key}` : key),
    );
  }
  return [prefix];
}

describe("locale configuration", () => {
  it("defaults missing and unsupported preferences to Vietnamese", () => {
    for (const value of [undefined, "", "fr", "../../en", null]) {
      expect(resolveLocale(value)).toBe("vi");
      expect(isLocale(value)).toBe(false);
    }
  });

  it("preserves supported preferences", () => {
    expect(resolveLocale("en")).toBe("en");
    expect(resolveLocale("vi")).toBe("vi");
  });

  it("keeps both message catalogs aligned", () => {
    expect(catalogKeys(catalogs.vi).sort()).toEqual(
      catalogKeys(catalogs.en).sort(),
    );
  });

  it("has the same message files in en and vi, all registered", () => {
    const root = join(__dirname, "../../messages");
    const files = (locale: string) =>
      readdirSync(join(root, locale))
        .filter((f) => f.endsWith(".json"))
        .map((f) => f.replace(/\.json$/, ""))
        .sort();
    expect(files("vi")).toEqual(files("en"));
    expect(Object.keys(catalogs.en).sort()).toEqual(files("en"));
    expect(Object.keys(catalogs.vi).sort()).toEqual(files("vi"));
  });

  it("formats Vietnamese strings", () => {
    const t = createTranslator({
      locale: "vi",
      messages: loadMessages("vi"),
    }) as unknown as (key: string, values?: Record<string, string>) => string;
    expect(t("Nav.overview")).toBe("Tổng quan");
    expect(t("Overview.stuckRun", { issue: "bd-1" })).toBe(
      "Lượt chạy của bd-1 bị kẹt",
    );
  });
});
