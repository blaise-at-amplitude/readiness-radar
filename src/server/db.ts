import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import pg from "pg";

import type { PGlite } from "@electric-sql/pglite";

export type Params = readonly unknown[];

export interface Db {
  query<T = Record<string, unknown>>(text: string, params?: Params): Promise<T[]>;
}

export interface Database extends Db {
  transaction<T>(work: (tx: Db) => Promise<T>): Promise<T>;
}

const MIGRATIONS_DIR = "migrations";

async function migrationFiles(): Promise<{ name: string; sql: string }[]> {
  const names = (await readdir(MIGRATIONS_DIR).catch(() => [] as string[]))
    .filter((file) => file.endsWith(".sql"))
    .sort();
  return Promise.all(
    names.map(async (name) => ({ name, sql: await readFile(path.join(MIGRATIONS_DIR, name), "utf8") })),
  );
}

function postgres(connectionString: string): Database {
  const pool = new pg.Pool({ connectionString, max: 5 });
  return {
    async query<T>(text: string, params: Params = []) {
      return (await pool.query(text, params as unknown[])).rows as T[];
    },
    async transaction<T>(work: (tx: Db) => Promise<T>) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const result = await work({
          async query<R>(text: string, params: Params = []) {
            return (await client.query(text, params as unknown[])).rows as R[];
          },
        });
        await client.query("commit");
        return result;
      } catch (error) {
        await client.query("rollback").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
  };
}

async function embedded(): Promise<Database> {
  const { PGlite: Engine } = await import("@electric-sql/pglite");
  const engine: PGlite = new Engine();
  for (const file of await migrationFiles()) {
    await engine.exec(file.sql);
  }
  return {
    async query<T>(text: string, params: Params = []) {
      return (await engine.query<T>(text, params as unknown[])).rows;
    },
    async transaction<T>(work: (tx: Db) => Promise<T>) {
      return engine.transaction((tx) =>
        work({
          async query<R>(text: string, params: Params = []) {
            return (await tx.query<R>(text, params as unknown[])).rows;
          },
        }),
      );
    },
  };
}

/** Creates a fresh in-memory database with the schema applied. Used by tests and local development. */
export async function createEmbeddedDatabase(): Promise<Database> {
  return embedded();
}

const globalCache = globalThis as { __radarDatabase?: Promise<Database> };

/** Postgres when DATABASE_URL is set, otherwise an in-memory PGlite database that starts empty. */
export function getDatabase(): Promise<Database> {
  globalCache.__radarDatabase ??= (async () => {
    const url = process.env.DATABASE_URL?.trim() ?? "";
    if (url !== "") return postgres(url);
    const database = await embedded();
    if (process.env.RADAR_SEED_SAMPLE === "1") {
      const { seedSampleData } = await import("./seed");
      await seedSampleData(database);
    }
    return database;
  })().catch((error: unknown) => {
    globalCache.__radarDatabase = undefined;
    throw error;
  });
  return globalCache.__radarDatabase;
}
