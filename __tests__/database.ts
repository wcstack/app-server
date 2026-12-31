/** `DATABASE_URL=postgres://… npm test`。テストごとに自分のスキーマを作り、終わったら消す。 */
import pg from "pg";
import { afterEach, vi } from "vitest";
import { endAll } from "./support.js";

export const URL_ = process.env.DATABASE_URL;
let db: pg.Client | null = null;
export let schema: string;
let count = 0;
export const q = async (sql: string, args?: unknown[]): Promise<any[]> => (await db!.query(sql, args)).rows;
export const begin = async (): Promise<void> => {
  schema = `t${process.pid}_${++count}`;
  const at = new URL(URL_!);
  at.searchParams.set("options", `-c search_path=${schema}`);
  process.env.TEST_DB = at.href;
  db = new pg.Client(at.href);
  await db.connect();
  await q(`CREATE SCHEMA ${schema}`);
};
afterEach(async () => {
  await endAll();
  if (db) {
    await q("ROLLBACK");
    await q(`DROP SCHEMA ${schema} CASCADE`);
    await db.end();
    db = null;
  }
  vi.restoreAllMocks();
});
