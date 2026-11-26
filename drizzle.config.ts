import { defineConfig } from "drizzle-kit";

// drizzle-kit does not read .env by itself. Missing file is fine: CI/deploys use real env vars.
try {
  process.loadEnvFile(".env");
} catch {
  // no .env file
}

const url = process.env.DATABASE_URL;
if (!url) {
  throw new Error("DATABASE_URL is not set. Copy .env.example to .env first.");
}

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dbCredentials: { url },
  strict: true,
  verbose: true,
});
