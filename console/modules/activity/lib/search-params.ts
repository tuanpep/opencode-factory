import { createLoader, parseAsString } from "nuqs/server";

export const activitySearchParams = {
  issue: parseAsString.withDefault(""),
  epic: parseAsString.withDefault(""),
  kind: parseAsString.withDefault(""),
  actor: parseAsString.withDefault(""),
};

export const loadActivitySearchParams = createLoader(activitySearchParams);
