import { createLoader, parseAsString } from "nuqs/server";

export const epicsSearchParams = {
  q: parseAsString.withDefault(""),
};

export const loadEpicsSearchParams = createLoader(epicsSearchParams);
