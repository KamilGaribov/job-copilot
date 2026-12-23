import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Live tests call the real APIs and cost (a little) money. Run them on purpose:
//   pnpm test:live
try {
  process.loadEnvFile(".env");
} catch {
  // no .env: keys must come from the environment
}

const root = fileURLToPath(new URL(".", import.meta.url));

// Standalone rather than merged with vitest.config.ts: merging would keep the
// unit config's exclude of *.live.test.ts.
export default defineConfig({
  resolve: {
    alias: {
      "@config": `${root}config`,
      "@": `${root}src`,
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.live.test.ts"],
    testTimeout: 120_000,
  },
});
