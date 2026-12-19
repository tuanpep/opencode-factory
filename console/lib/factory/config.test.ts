import path from "node:path";

import { describe, expect, it } from "vitest";

import { readToken } from "./config";

const good = "AbCdEfGhIjKlMnOpQr";

describe("readToken", () => {
  it("prefers FACTORY_TOKEN over the file", () => {
    const result = readToken(
      { token: good, tokenFile: "x" },
      {
        readFile: () => {
          throw new Error("must not read");
        },
      },
    );
    expect(result).toEqual({ ok: true, token: good });
  });

  it("reads the file and trims the newline", () => {
    const seen: string[] = [];
    const result = readToken(
      { tokenFile: "../.git/factory/serve.token" },
      {
        cwd: "/repo/console",
        readFile: (file) => (seen.push(file), `${good}\n`),
      },
    );
    expect(result).toEqual({ ok: true, token: good });
    expect(seen).toEqual([
      path.resolve("/repo/console", "../.git/factory/serve.token"),
    ]);
  });

  it("explains a missing file", () => {
    const result = readToken(
      { tokenFile: "nope" },
      {
        readFile: () => {
          throw new Error("ENOENT");
        },
      },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("--token-file");
  });

  it("rejects a file that is not a token", () => {
    expect(
      readToken({ tokenFile: "t" }, { readFile: () => "<html>nope</html>" }).ok,
    ).toBe(false);
    expect(readToken({ token: "short", tokenFile: "t" }).ok).toBe(false);
  });

  it("never puts the token in a failure reason", () => {
    const result = readToken({
      token: "bad token with spaces",
      tokenFile: "t",
    });
    expect(JSON.stringify(result)).not.toContain("bad token with spaces");
  });
});
