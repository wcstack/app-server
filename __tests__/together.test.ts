/** 一つの変更が触れる、一つのデータベースの表は、一つのトランザクションで保存される。 */
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { begin, q, URL_ } from "./database.js";
import { dial, endAll, type Files, files, ORIGIN, type Page, quiet, start, until } from "./support.js";
import { Cloud } from "./workers.js";

vi.mock("cloudflare:workers", () => import("./workers.js"));
beforeEach(() => void vi.stubEnv("ORIGINS", ORIGIN));
afterEach(async () => {
  await endAll();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const tag = (name: string, at: string, list: string, more: string): string => `<wcs-server-${name} ${at} table="${list}_t" columns="id text, ${more}" data-wcs="rows: ${list}"></wcs-server-${name}>`;
/** 区画と、そこにある札。 */
const app = (name: string, at: string, at2 = at): Files => ({
  "server.html": `<wcs-state src="./state.js"></wcs-state><wcs-server-access src="./access.js"></wcs-server-access>${tag(name, at, "zones", "name text")}${tag(name, at2, "cards", `zone text${at === at2 ? " references zones_t(id)" : ""}, n integer check(n > 0)`)}`,
  "state.js": `export default { $remote: { paths: ["zones", "cards"] }, $listKeys: { zones: "id", cards: "id" }, zones: [], cards: [] };`,
  "access.js": `export default { authenticate: () => ({ user: { id: "ann" } }), room: false, write: ["zones", "cards"], shape: (t) => ({ zones: t.list({ id: t.text(9), name: t.text(9) }, 9), cards: t.list({ id: t.text(9), zone: t.text(9), n: t.integer() }, 9) }) };`,
  "index.html": `<!DOCTYPE html><html><body><wcs-state src="./state.js" enable-ssr></wcs-state></body></html>`,
});
const zone = (id: string) => ({ id, name: id }),
  card = (id: string, zone: string, n = 1) => ({ id, zone, n }),
  both = (zones: any[], cards: any[], gone: [string[], string[]] = [[], []]): any[] => [
    ["~", ["zones"], "id", gone[0], zones.map((r) => [null, r])],
    ["~", ["cards"], "id", gone[1], cards.map((r) => [null, r])],
  ];
interface World {
  a: Page;
  b: Page;
  sql(text: string): any[] | Promise<any[]>;
}
/** `log`: 一度でも書かれた区画。取り消されたトランザクションのものは、残らない。 */
const LOG = { lite: "CREATE TABLE log (id text); CREATE TRIGGER log_it AFTER INSERT ON zones_t BEGIN INSERT INTO log VALUES (new.id); END" };
const worlds: [string, boolean, () => Promise<World>][] = [
  ["SQLite", false, async () => {
    const dir = files(app("sqlite", 'path="./data/app.db"')),
      it = await start(dir),
      db = new DatabaseSync(`${dir}/data/app.db`);
    db.exec(LOG.lite);
    return { a: await dial(it, "ann"), b: await dial(it, "bob"), sql: (t) => db.prepare(t).all() };
  }],
  ["Cloudflare", false, async () => {
    const c = await Cloud.of(files(app("sqlite", 'path="./data/app.db"')));
    const [a, b] = [(await c.dial("ann")) as Page, (await c.dial("bob")) as Page];
    await a.open();
    c.cell().db.exec(LOG.lite);
    return { a, b, sql: (t) => c.cell().rows(t) };
  }],
  ["PostgreSQL", !URL_, async () => {
    await begin();
    const it = await start(files(app("postgres", 'database-env="TEST_DB"')));
    await q("CREATE TABLE log (id text)");
    await q("CREATE FUNCTION log_it() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN INSERT INTO log VALUES (new.id); RETURN new; END $$");
    await q("CREATE TRIGGER log_it AFTER INSERT ON zones_t FOR EACH ROW EXECUTE FUNCTION log_it()");
    return { a: await dial(it, "ann"), b: await dial(it, "bob"), sql: q };
  }],
];
describe.each(worlds)("%s", (_name, skip, make) => {
  it.skipIf(skip)("両方か、どちらも無しか。断られたら、途中の書き込みの跡も無い", async () => {
    const { a, b, sql } = await make(),
      said = quiet();
    await Promise.all([a.open(), b.open()]);
    expect(await a.push(...both([zone("z1")], [card("c1", "z1")]))).toMatchObject({ ok: true });
    expect(await until(() => JSON.stringify(b.got).includes("c1"))).toBe(true);
    expect(await a.push(...both([zone("z2")], [card("c2", "z2", 0)]))).toEqual({ ok: false, reason: "not saved: constraint" });
    expect([await sql("SELECT id FROM zones_t"), await sql("SELECT id FROM cards_t"), await sql("SELECT id FROM log")]).toEqual([[{ id: "z1" }], [{ id: "c1" }], [{ id: "z1" }]]);
    expect(said.join()).toMatch(/check/i);
    expect(await a.open()).toMatchObject({ zones: [zone("z1")], cards: [card("c1", "z1")] });
    // （参照される側の行は、先に入り、後に消える）
    expect(await a.push(...both([zone("z3")], [card("c3", "z3")], [["z1"], ["c1"]]))).toMatchObject({ ok: true });
    expect([await sql("SELECT id FROM zones_t"), await sql("SELECT id FROM cards_t")]).toEqual([[{ id: "z3" }], [{ id: "c3" }]]);
    expect(await until(() => JSON.stringify(b.got).includes("c3"))).toBe(true);
  });
  it.skipIf(skip)("ほかのプログラムが変えていた行があれば、読み直してから、もう一度", async () => {
    const { a, sql } = await make();
    await a.open();
    expect(await a.push(...both([zone("z1")], [card("c1", "z1")]))).toMatchObject({ ok: true });
    await sql("UPDATE cards_t SET n = 7 WHERE id = 'c1'");
    expect(await a.push(...both([zone("z2")], [card("c2", "z2")]), ["=", ["cards", ["id", "c1"], "zone"], "z2"])).toMatchObject({ ok: true });
    expect(await sql("SELECT id, zone, CAST(n AS text) AS n FROM cards_t ORDER BY id")).toEqual([{ ...card("c1", "z2"), n: "7" }, { ...card("c2", "z2"), n: "1" }]);
    expect((await a.open()).cards).toEqual([card("c1", "z2", 7), card("c2", "z2")]);
  });
});
it("違うファイルの表は、別々に保存される", async () => {
  const dir = files(app("sqlite", 'path="./data/a.db"', 'path="./data/b.db"')),
    a = await dial(await start(dir), "ann");
  await a.open();
  expect(await a.push(...both([zone("z1")], [card("c1", "z1")]))).toMatchObject({ ok: true });
  for (const [f, t] of [["a", "zones_t"], ["b", "cards_t"]]) expect(new DatabaseSync(`${dir}/data/${f}.db`).prepare(`SELECT id FROM ${t}`).all().length).toBe(1);
});
