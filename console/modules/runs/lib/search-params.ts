import { createLoader, parseAsString } from "nuqs/server";

export const runsSearchParams = {
  issue: parseAsString.withDefault(""),
};

export const loadRunsSearchParams = createLoader(runsSearchParams);
