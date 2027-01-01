import { createRequire } from "node:module";
import type { DatabaseSync } from "node:sqlite";

/**
 * Runs `use` on a database, opened read-only, and always closes it.
 * SQLite is loaded on first use so that Node's notice about it only appears
 * for people who have a harness that keeps its sessions in one.
 */
export function withDatabase<T>(path: string, use: (db: DatabaseSync) => T): T {
  const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return use(db);
  } finally {
    db.close();
  }
}
