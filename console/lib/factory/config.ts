import { readFileSync } from "node:fs";
import path from "node:path";

export interface FactorySettings {
  url: string;
  token?: string | undefined;
  tokenFile: string;
}

export type TokenResult =
  { ok: true; token: string } | { ok: false; reason: string };

const TOKEN_SHAPE = /^[A-Za-z0-9_-]{8,200}$/;

export interface ReadTokenDeps {
  cwd?: string;
  readFile?: (file: string) => string;
}

/** The token from FACTORY_TOKEN, else from the token file. Pure apart from the injected file read. */
export function readToken(
  settings: Pick<FactorySettings, "token" | "tokenFile">,
  {
    cwd = process.cwd(),
    readFile = (file) => readFileSync(file, "utf8"),
  }: ReadTokenDeps = {},
): TokenResult {
  const direct = settings.token?.trim();
  if (direct) {
    return TOKEN_SHAPE.test(direct)
      ? { ok: true, token: direct }
      : {
          ok: false,
          reason: "FACTORY_TOKEN does not look like a factory token.",
        };
  }
  const file = path.resolve(cwd, settings.tokenFile);
  let text: string;
  try {
    text = readFile(file);
  } catch {
    return {
      ok: false,
      reason: `No token file at ${file}. Start factory serve with --token-file, or set FACTORY_TOKEN.`,
    };
  }
  const token = text.trim();
  return TOKEN_SHAPE.test(token)
    ? { ok: true, token }
    : {
        ok: false,
        reason: `The token file ${file} does not hold a factory token.`,
      };
}
