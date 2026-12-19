import "server-only";

import { env } from "@/app/env";

import { readToken, type FactorySettings, type TokenResult } from "./config";

export function factorySettings(): FactorySettings {
  return {
    url: env.FACTORY_URL,
    token: env.FACTORY_TOKEN,
    tokenFile: env.FACTORY_TOKEN_FILE,
  };
}

/** Read per request, so a restarted factory serve with a new token needs no console restart. */
export function loadFactory(): { url: string; token: TokenResult } {
  const settings = factorySettings();
  return { url: settings.url, token: readToken(settings) };
}
