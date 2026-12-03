import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    // Build output and generated files.
    ".next/**",
    ".next-e2e/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // MapLibre's worker, copied in from node_modules by scripts/prepare.mjs.
    "public/vendor/**",
    // The database and uploads.
    "data/**",
    // Test output.
    "test-results/**",
    "playwright-report/**",
    ".playwright/**",
  ]),
]);

export default eslintConfig;
