import { createLoader, parseAsBoolean, parseAsString } from "nuqs/server";

export const boardSearchParams = {
  q: parseAsString.withDefault(""),
  canceled: parseAsBoolean.withDefault(false),
};

export const loadBoardSearchParams = createLoader(boardSearchParams);
