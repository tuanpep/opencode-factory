import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod/v4";

// Server-only. The token never reaches the browser: there are no client variables.
export const env = createEnv({
  server: {
    NODE_ENV: z.enum(["development", "test", "production"]),
    FACTORY_URL: z.url().default("http://127.0.0.1:4477"),
    FACTORY_TOKEN_FILE: z
      .string()
      .min(1)
      .default("../.git/factory/serve.token"),
    FACTORY_TOKEN: z.string().min(1).optional(),
  },
  client: {},
  experimental__runtimeEnv: {},
  emptyStringAsUndefined: true,
});
