import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@config": `${root}config`,
      "@": `${root}src`,
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "config/**/*.test.ts", "scripts/**/*.test.ts"],
    // Live tests call real APIs and cost money; they run only via `pnpm test:live`.
    exclude: ["**/node_modules/**", "**/*.live.test.ts"],
  },
});
