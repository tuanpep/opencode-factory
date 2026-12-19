import Module, { createRequire } from "node:module";

// The repo root uses TypeScript 7, which typescript-eslint does not support yet. The console pins TypeScript 5, so
// resolve `typescript` to the console's copy while the lint config loads.
const here = createRequire(import.meta.url);
const typescriptPath = here.resolve("typescript");
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  return request === "typescript"
    ? typescriptPath
    : resolve.call(this, request, ...rest);
};

const { defineConfig, globalIgnores } = await import("eslint/config");
const { default: nextVitals } =
  await import("eslint-config-next/core-web-vitals");
const { default: nextTs } = await import("eslint-config-next/typescript");
const { default: prettier } = await import("eslint-config-prettier/flat");

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  prettier,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "coverage/**",
    "playwright-report/**",
    "test-results/**",
  ]),
]);

export default eslintConfig;
