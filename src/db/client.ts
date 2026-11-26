import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { getEnv } from "@/env";
import * as schema from "./schema";

export type Db = NodePgDatabase<typeof schema>;

// Reuse one pool across Next.js dev hot reloads; otherwise every reload opens new connections.
const globalForDb = globalThis as unknown as { __jobCopilotPool?: Pool };

function getPool(): Pool {
  globalForDb.__jobCopilotPool ??= new Pool({
    connectionString: getEnv().DATABASE_URL,
    max: 5,
  });
  return globalForDb.__jobCopilotPool;
}

let dbInstance: Db | undefined;

export function getDb(): Db {
  dbInstance ??= drizzle(getPool(), { schema });
  return dbInstance;
}

/** For CLI scripts: close the pool so the process can exit. */
export async function closeDb(): Promise<void> {
  await globalForDb.__jobCopilotPool?.end();
  globalForDb.__jobCopilotPool = undefined;
  dbInstance = undefined;
}

export { schema };
