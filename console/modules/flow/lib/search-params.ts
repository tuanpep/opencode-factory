import {
  createLoader,
  parseAsBoolean,
  parseAsString,
  parseAsStringLiteral,
} from "nuqs/server";

export const FLOW_GROUPS = ["phase", "epic"] as const;

export const flowSearchParams = {
  q: parseAsString.withDefault(""),
  canceled: parseAsBoolean.withDefault(false),
  group: parseAsStringLiteral(FLOW_GROUPS).withDefault("phase"),
};

export const loadFlowSearchParams = createLoader(flowSearchParams);
