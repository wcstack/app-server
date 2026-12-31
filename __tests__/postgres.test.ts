/** `DATABASE_URL=postgres://… npm test`。テストごとに自分のスキーマを作り、終わったら消す。 */
import { readFileSync } from "node:fs";
import net from "node:net";
import pg from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { App } from "../src/app.js";
import { Links } from "../src/components/links.js";
import { printSql } from "../src/open.js";
import { ACCESS, ALONE, dial, endAll, fails, files, type Files, get, item, nap, type Page, quiet, request, RULES, SQLITE, start, STATE, until } from "./support.js";

const URL_ = process.env.DATABASE_URL;
let db: pg.Client, schema: string;
let count = 0;
const q = async (sql: string, args?: unknown[]): Promise<any[]> => (await db.query(sql, args)).rows;
const begin = async (): Promise<void> => {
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
  if (URL_) {
    await q("ROLLBACK");
    await q(`DROP SCHEMA ${schema} CASCADE`);
    await db.end();
  }
  vi.restoreAllMocks();
});
const PG = SQLITE.replaceAll("wcs-server-sqlite", "wcs-server-postgres").replace('path="./data/app.db"', 'url-env="TEST_DB"'),
  // (title は、どこにも保存しない: 1台だけのアプリ)
  ONE = RULES.replace("src=\"./access.js\"", 'src="./access.js" instances="one"'),
  // (何台でも)
  MANY = RULES.replace(' unsaved="title"', ""),
  STATE_MANY = STATE.replace('["title", "items"]', '["items"]'),
  ACCESS_MANY = ALONE.replace("title: t.text(50), ", "").replace('["title", "items"]', '["items"]');
const one = (more: Files = {}): string => files({ "server.html": ONE + PG, ...more }),
  many = (more: Files = {}): string => files({ "server.html": MANY + PG, "state.js": STATE_MANY, "access.js": ACCESS_MANY, ...more }),
  rows = (order = "wcs_at"): Promise<any[]> => q(`SELECT id, text, done FROM item ORDER BY ${order}`);
const enter = async (app: App, user = "ann", query = ""): Promise<Page> => {
  const p = await dial(app, user, query);
  await p.open();
  return p;
};
const seen = async (app: App, query = ""): Promise<any[]> => (await (await dial(app, "eve", query)).open()).items;

describe.skipIf(!URL_)("<wcs-server-postgres>", () => {
  it("行は、ほかの人に見える前に保存される。サーバーが始まり直しても残る", async () => {
    await begin();
    const dir = one(),
      app = await start(dir),
      a = await enter(app),
      b = await enter(app, "bob");
    expect(await a.add("items", item("2"), item("1", "one", true))).toMatchObject({ ok: true });
    expect(await rows()).toEqual([item("2"), item("1", "one", true)]);
    expect(await until(() => b.got.length)).toBe(true);
    expect(await a.push(["=", ["items", ["id", "2"], "text"], "two"])).toMatchObject({ ok: true });
    expect(await a.add("items", item("3"))).toMatchObject({ ok: true });
    expect(await a.remove("items", "1")).toMatchObject({ ok: true });
    await endAll();
    expect(await seen(await start(dir))).toEqual([item("2", "two"), item("3")]);
  });
  it("表が断った変更は、無かったことになる。ログに行の中身は出ない", async () => {
    await begin();
    const a = await enter(await start(one({ "server.html": ONE + PG.replace("text text", "text text check(length(text) > 0)") }))),
      said = quiet();
    expect(await a.add("items", item("1", "s3cret"), item("2", ""))).toEqual({ ok: false, reason: "not saved: constraint" });
    expect(await rows()).toEqual([]);
    expect(await a.add("items", item("1", "ok"))).toMatchObject({ ok: true });
    expect(said.join()).toMatch(/TEST_DB: .*check constraint/);
    expect(said.join()).not.toMatch(/s3cret|postgres:/);
  });
  it("3台のサーバーが同じ表を同時に変えても、どれもデータベースと同じになる", async () => {
    await begin();
    const dir = many(),
      apps = [await start(dir), await start(dir), await start(dir)],
      pages = await Promise.all(apps.map((a) => enter(a)));
    // (知らせが前後しても、行の順番はデータベースのもの)
    const all = await Promise.all(pages.flatMap((p, k) => Array.from({ length: 15 }, (_, i) => p.add("items", item(`${k}-${i}`)))));
    expect(all.every((r) => r.ok)).toBe(true);
    const same = async (): Promise<boolean> => {
      const want = JSON.stringify(await rows());
      return (await Promise.all(apps.map((a) => seen(a)))).every((s) => JSON.stringify(s) === want);
    };
    expect(await until(same)).toBe(true);
    expect(await rows()).toHaveLength(45);
    // 同じ行を、全部のサーバーから
    await Promise.all(
      pages.flatMap((p, k) =>
        Array.from({ length: 15 }, (_, i) =>
          i % 5 === 4 ? p.remove("items", `0-${i}`) : i % 5 === 3 ? p.add("items", item("same", `${k}`)) : p.push(["=", ["items", ["id", `0-${i % 7}`], i % 2 ? "text" : "done"], i % 2 ? `${k}` : true]),
        ),
      ),
    );
    expect(await until(same)).toBe(true);
  });
  it("ほかのプログラムの変更は、NOTIFY で届く。知らせが無くても、その上に変更を重ねる", async () => {
    await begin();
    const a = await enter(await start(one()));
    await a.add("items", item("1"));
    await q("INSERT INTO item (id, text, done) VALUES ('2', 'by hand', true)");
    await q("SELECT pg_notify('wcs_state', '- item')");
    expect(await until(() => JSON.stringify(a.got).includes("by hand"))).toBe(true);
    // README のトリガーがあれば、どのプログラムの変更も届く
    const [, sql] = /```sql\n([^]*?)```/.exec(readFileSync(new URL("../README.md", import.meta.url), "utf8"))!;
    await q(sql!.replace(" orders ", " item "));
    await q("INSERT INTO item (id, text, done) VALUES ('3', 'by a trigger', true)");
    expect(await until(() => JSON.stringify(a.got).includes("by a trigger"))).toBe(true);
    await q("DROP TRIGGER wcs_tell ON item");
    await q("UPDATE item SET text = 'theirs' WHERE id = '1'");
    expect(await a.push(["=", ["items", ["id", "1"], "done"], true])).toMatchObject({ ok: true });
    expect((await rows())[0]).toEqual(item("1", "theirs", true));
  });
  it("room-column: 部屋は自分の行だけを読み書きし、同じ id があってもぶつからない", async () => {
    await begin();
    const dir = many({ "access.js": ACCESS_MANY.replace("room: false", 'room: (_user, params) => params.get("room")'), "server.html": MANY + PG.replace("table=", 'room-column="room" index="text" table=') }),
      app = await start(dir),
      other = await start(dir),
      red = await enter(app, "ann", "?room=red"),
      blue = await enter(app, "bob", "?room=blue"),
      far = await enter(other, "cho", "?room=red");
    await red.add("items", item("k", "red's"));
    await blue.add("items", item("k", "blue's"));
    expect(await until(() => far.got.length)).toBe(true);
    expect(JSON.stringify(far.got)).not.toContain("blue");
    await red.remove("items", "k");
    expect(await q("SELECT id, text, room FROM item")).toEqual([{ id: "k", text: "blue's", room: "blue" }]);
  });
  it("shared: どの部屋も同じ行を持ち、互いの変更がすぐ届く", async () => {
    await begin();
    const app = await start(many({ "access.js": ACCESS_MANY.replace("room: false", 'room: (_user, params) => params.get("room")'), "server.html": MANY + PG.replace("table=", "shared table=") })),
      red = await enter(app, "ann", "?room=red"),
      blue = await enter(app, "bob", "?room=blue");
    await red.add("items", item("1", "for all"));
    expect(await until(() => JSON.stringify(blue.got).includes("for all"))).toBe(true);
  });
  it("$remote.windows の一覧は、尋ねられた行だけを読む。別のサーバーの変更も届く", async () => {
    await begin();
    const state = `export default { $remote: { paths: [], windows: { items: { query: "ask", total: "n" } } }, $listKeys: { items: "id" }, title: "", items: [], n: 0, ask: { where: {}, order: ["text"], limit: 2 } };`,
      access = ACCESS_MANY.replace(/items: t\.list\((\{.*?\}), 50\)/, 'items: t.table($1, { where: { text: ["contains", "from", "to"], done: "is" }, order: ["text"], limit: 10 })').replace('"items"]', '"items.*"]'),
      dir = many({ "state.js": state, "access.js": access }),
      app = await start(dir),
      other = await enter(await start(dir), "bob");
    for (const t of ["d", "a", "c", "b"]) await q("INSERT INTO item (id, text, done) VALUES ($1, $2, $3)", [t, `${t}%x`, t < "c"]);
    const a = await enter(app),
      ask = async (o: object): Promise<string> => {
        a.got.length = 0;
        await a.call("window", "items", { where: {}, order: [], limit: 10, ...o });
        await until(() => a.got.length);
        const [[, , rows], [, , n]] = a.got.at(-1).win;
        return `${rows.map((x: any) => x.id).join("")} ${n}`;
      };
    expect(await ask({ order: ["text"], limit: 2 })).toBe("ab 4");
    expect(await ask({ order: ["-text"], limit: 2, offset: 1 })).toBe("cb 4");
    expect(await ask({})).toBe("dacb 4");
    expect(await ask({ where: { done: true }, order: ["text"] })).toBe("ab 2");
    expect(await ask({ where: { text: { contains: "%X" } }, order: ["text"] })).toBe("abcd 4");
    await q("INSERT INTO item (id, text, done) VALUES ('e', 'École', true)");
    expect(await ask({ where: { text: { contains: "éCOLE" } } })).toBe("e 1");
    await q("DELETE FROM item WHERE id = 'e'");
    expect(await ask({ where: { text: { from: "b", to: "d" } }, order: ["text"] })).toBe("bc 2");
    expect((await get(app, "/", "ann")).status).toBe(200);
    a.got.length = 0;
    await other.call("window", "items", { where: {}, order: ["text"], limit: 10 });
    expect(await other.push(["=", ["items", ["id", "b"], "text"], "bz"])).toMatchObject({ ok: true });
    expect(await until(() => JSON.stringify(a.got).includes("bz"))).toBe(true);
    expect(await q("SELECT text FROM item WHERE id = 'b'")).toEqual([{ text: "bz" }]);
  });
  it("列や表の側の仕組みが別の値にするものは、保存せずに断る", async () => {
    await begin();
    await q(`CREATE TABLE item (id varchar(20) PRIMARY KEY, text varchar(5), done boolean);
      CREATE FUNCTION low() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.text = 'no' THEN RAISE 'never'; END IF; NEW.text := lower(NEW.text); RETURN NEW; END $$;
      CREATE TRIGGER low BEFORE INSERT OR UPDATE ON item FOR EACH ROW EXECUTE FUNCTION low()`);
    quiet("warn");
    const a = await enter(await start(one())),
      said = quiet(),
      no = { ok: false, reason: "not saved: constraint" };
    expect(await a.add("items", item("1", "too long"))).toEqual(no);
    expect(await a.add("items", item("1", "BIG"))).toEqual(no);
    expect(await a.add("items", item("1", "no"))).toEqual(no);
    expect(said.join()).toMatch(/"text" would not be kept as it is/);
    // (この表は来た順を知らないので、キーの順)
    expect(await a.add("items", item("b", "b"), item("😀", "e"), item("a", "a"), item("￿", "f"))).toMatchObject({ ok: true });
    expect((await seen(await start(one()))).map((r) => r.id)).toEqual(["a", "b", "￿", "😀"]);
    expect((await a.open()).items.map((r: any) => r.id)).toEqual(["a", "b", "￿", "😀"]);
    expect(await a.push(["=", ["items", ["id", "a"], "text"], "A"])).toEqual(no);
  });
  it("データベースの側がほかの行も変えたら、書いたサーバーにも見える。消させない表では、消えたことにならない", async () => {
    await begin();
    quiet("warn");
    await q("CREATE TABLE item (id text PRIMARY KEY, text text REFERENCES item ON DELETE CASCADE, done boolean)");
    const a = await enter(await start(one()));
    quiet();
    await q("INSERT INTO item VALUES ('top', NULL, false), ('leaf', 'top', false)");
    const b = await enter(await start(one({ "access.js": ALONE.replace("text: t.text(50)", "text: t.maybe(t.text(50))") })));
    expect(await b.remove("items", "top")).toMatchObject({ ok: true });
    expect(await until(async () => !(await b.open()).items.length)).toBe(true);
    await q("CREATE FUNCTION keep() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$; CREATE TRIGGER keep BEFORE DELETE ON item FOR EACH ROW EXECUTE FUNCTION keep()");
    await q("INSERT INTO item VALUES ('x', 'x', false)");
    await q("SELECT pg_notify('wcs_state', '- item')");
    expect(await until(async () => (await a.open()).items.length)).toBe(true);
    expect(await a.remove("items", "x")).toMatchObject({ ok: false });
    expect((await a.open()).items).toHaveLength(1);
  });
  it("待たされた保存は、いつまでも待たずに断る", async () => {
    await begin();
    const a = await enter(await start(one()));
    quiet();
    await a.add("items", item("1"));
    await q("BEGIN");
    await q("SELECT 1 FROM item FOR UPDATE");
    expect(await a.push(["=", ["items", ["id", "1"], "text"], "x"])).toEqual({ ok: false, reason: "not saved: unavailable" });
    await q("ROLLBACK");
  });
  it("サーバー自身のコードが書いた、PostgreSQL がそのまま持てない文字は断る", async () => {
    await begin();
    const access = ALONE.replace("write:", 'commands: { bad: { allow: true, run(s) { s.items = [{ id: "a\\0b", text: "", done: false }]; } } }, write:'),
      a = await enter(await start(one({ "access.js": access })));
    quiet();
    expect(await fails(() => a.call("call", "bad", []))).toMatch(/not saved/);
    expect(await rows()).toEqual([]);
  });
  it("数は、そのままの数で戻る。持てない数の行は、壊さずにログで知らせる", async () => {
    await begin();
    const more = {
      "access.js": ALONE.replace("text: t.text(50), done: t.flag()", "n: t.maybe(t.integer()), r: t.number(), f: t.maybe(t.flag())"),
      "server.html": ONE + PG.replace(/columns="[^"]*"/, 'columns="id text, n integer, r real, f boolean"'),
    };
    const dir = one(more),
      a = await enter(await start(dir));
    const all = [{ id: "a", n: null, r: 0.1, f: null }, { id: "b", n: 9007199254740991, r: -2.5e-300, f: true }];
    expect(await a.add("items", ...all)).toMatchObject({ ok: true });
    const said = quiet();
    await q("INSERT INTO item VALUES ('c', 9007199254740993, 1, false)");
    expect(await fails(() => start(dir))).toMatch(/"n" of the row "c"/);
    await q("SELECT pg_notify('wcs_state', '- item')");
    expect(await until(() => said.join().includes('"n" of the row "c" is a number the state cannot hold'))).toBe(true);
    await q("DELETE FROM item WHERE id = 'c'");
    expect(await seen(await start(dir))).toEqual(all);
  });
});

describe.skipIf(!URL_)("今ある PostgreSQL の表", () => {
  const over = async (made: string, tag = PG, more: Files = {}): Promise<string> => {
    await begin();
    await q(made);
    return fails(() => start(one({ "server.html": ONE + tag, ...more })));
  };
  it("start は何も作らず、足りないものの SQL を言って止まる。sql がそれを出す", async () => {
    await begin();
    const dir = one({ "server.html": ONE + PG.replace("columns=", 'index="done; done, text" columns=') });
    const why = await fails(() => start(dir, { develop: false }));
    expect(why).toMatch(/Nothing was changed/);
    expect(await q("SELECT 1 FROM pg_tables WHERE schemaname = $1", [schema])).toEqual([]);
    const said = quiet("info");
    await printSql(dir);
    expect(said[0]).toMatch(/^-- TEST_DB\nCREATE TABLE "item"/);
    expect(why).toContain('CREATE INDEX "item_done" ON "item" ("done" NULLS FIRST, "id" NULLS FIRST)');
    await q(said[0]!);
    await start(dir, { develop: false });
    const more = quiet("info");
    await printSql(dir);
    expect(more[0]).toMatch(/\(nothing\)/);
  });
  it("自分で作った表は、ふつうの名前のキーや索引のまま使える", async () => {
    const warned = quiet("warn");
    expect(await over("CREATE TABLE item (made timestamptz DEFAULT now(), done boolean, text varchar(50), id varchar(40) NOT NULL); CREATE UNIQUE INDEX any_name ON item (id); CREATE INDEX x ON item (done, text)", PG.replace("columns=", 'index="done" columns='))).toBe("");
    expect(warned.join()).toMatch(/in the order of "id"/);
    await q("ALTER TABLE item ADD COLUMN wcs_at bigint GENERATED ALWAYS AS IDENTITY");
    warned.length = 0;
    await start(one(), { develop: false });
    expect(warned).toEqual([]);
  });
  it("dev は、足りない列を足す。値の無い行ができるなら、止まる", async () => {
    quiet("warn");
    const some = "CREATE TABLE item (id text PRIMARY KEY, done boolean); INSERT INTO item VALUES ('1', true)";
    expect(await over(some)).toMatch(/"text" is new, and the rows there are have none/);
    expect(await fails(() => start(one({ "server.html": ONE + PG.replace("text text", "text text default 'x'") }), { develop: false }))).toMatch(/ALTER TABLE "item" ADD COLUMN "text" text COLLATE "C" default 'x'/);
    await start(one({ "server.html": ONE + PG.replace("text text", "text text default 'x'") }));
    expect(await q("SELECT id, text, done FROM item")).toEqual([item("1", "x", true)]);
  });
  it.each([
    ["CREATE TABLE item (id text, text text, done boolean)", /it needs the key \(id\)/],
    ["CREATE TABLE item (id text, text text, done boolean); CREATE UNIQUE INDEX u ON item (id) WHERE done", /it needs the key/],
    ["CREATE TABLE item (id text UNIQUE, text text, done boolean)", /None may be null/],
    ["CREATE COLLATION low (provider = icu, locale = 'und-u-ks-level2', deterministic = false); CREATE TABLE item (id text COLLATE low PRIMARY KEY, text text, done boolean)", /two texts are the same/],
    ["CREATE TABLE item (id text PRIMARY KEY, text text[], done boolean)", /"text" is text\[\]/],
    ["CREATE TABLE item (id uuid PRIMARY KEY, text text, done boolean)", /"id" is uuid, and columns= says text/],
    ["CREATE TABLE item (id text PRIMARY KEY, text text GENERATED ALWAYS AS ('x') STORED, done boolean)", /the database fills in/],
    ["CREATE TABLE item (id text PRIMARY KEY, text text, done boolean, other text NOT NULL)", /"other" is not in columns=/],
  ])("%s", async (made, why) => {
    expect(await over(made)).toMatch(why);
  });
  it("部屋の列が文字でなければ、止まる", async () => {
    expect(await over("CREATE TABLE item (id text, text text, done boolean, room bigint, PRIMARY KEY (id, room))", PG.replace("table=", 'room-column="room" table='), { "access.js": ACCESS })).toMatch(/the name of a room is a text/);
  });
  it("表に無い制約は、知らせる", async () => {
    const warned = quiet("warn");
    expect(await over("CREATE TABLE item (id text PRIMARY KEY, text text, done boolean, wcs_at bigint GENERATED ALWAYS AS IDENTITY)", PG.replace("text text", "text text not null").replace("done boolean", "done boolean check(done)"))).toBe("");
    expect(warned.join("\n")).toMatch(/"text" has no "not null"[^]*"done" has no "check"/);
    warned.length = 0;
    await start(one({ "server.html": ONE + PG.replace("columns=", 'index="done" columns=') }), { develop: false });
    expect(warned.join()).toMatch(/there is no such index: CREATE INDEX "item_done"/);
  });
  it("タグの間違い", async () => {
    await begin();
    const why = (tag: string, more: Files = {}): Promise<string> => fails(() => start(one({ "server.html": ONE + tag, ...more })));
    process.env.TEST_BAD = "postgres://u:p#ss@h:5432/x";
    expect(await why(PG.replace("TEST_DB", "TEST_BAD"))).toMatch(/TEST_BAD is not an address: (?!.*ss@h)/);
    process.env.TEST_BAD = "postgres://u:s3cret@127.0.0.1:1/x";
    expect(await why(PG.replace("TEST_DB", "TEST_BAD"))).toMatch(/^TEST_BAD: connect ECONNREFUSED/);
    delete process.env.TEST_BAD;
    expect(await why(PG.replace("TEST_DB", "TEST_BAD"))).toMatch(/the environment has no TEST_BAD/);
    expect(await why(PG.replace("TEST_DB", "postgres://"))).toMatch(/the name of a variable/);
    expect(await why(PG.replace('table="item"', 'table="item; DROP TABLE x"'))).toMatch(/is not a name/);
    expect(await why(PG.replace("text text", "text varchar(20)"))).toMatch(/a column is text, integer, real, boolean/);
    expect(await why(PG.replace("text text", "text text, wcs_at integer"))).toMatch(/this tag's own/);
    expect(await why(PG.replace('"item"', `"${"t".repeat(60)}" index="done"`))).toMatch(/longer than a name may be/);
    process.env.TEST_BAD = "postgres://u:s3cret@h/x?sslrootcert=/no/such.pem";
    expect(await why(PG.replace("TEST_DB", "TEST_BAD"))).toMatch(/TEST_BAD: \/no\/such\.pem cannot be read \(ENOENT\)/);
    expect(await why(PG.replace("text text", "text integer"), { "access.js": ALONE.replace("text: t.text(50)", "text: t.number()") })).toMatch(/access\.shape says number: real/);
  });
});

describe.skipIf(!URL_)("データベースのあるアプリは、何台でも動く", () => {
  it("1台だけが持つものがあれば、始まらない。1台だけだと言えば、始まる", async () => {
    await begin();
    const why = (more: Files): Promise<string> => fails(() => start(many(more)));
    expect(await why({ "server.html": MANY + PG, "state.js": STATE, "access.js": ALONE })).toMatch(/"title" is shared and nothing keeps it/);
    expect(await why({ "server.html": RULES + PG, "state.js": STATE, "access.js": ALONE })).toMatch(/unsaved="title": several servers/);
    const file = `${MANY + PG}<wcs-server-file path="./data/title.txt" type="text" data-wcs="value: title"></wcs-server-file>`,
      titled = { "state.js": STATE, "access.js": ALONE };
    expect(await why({ "server.html": file, ...titled })).toMatch(/<wcs-server-file path=".\/data\/title.txt">: several servers/);
    expect(await why({ "server.html": file.replace("./access.js\"", './access.js" instances="one"'), ...titled })).toBe("");
    expect(await why({ "server.html": file.replace('path="./data/title.txt"', 'path="./title.txt" readonly'), "title.txt": "same for all", ...titled })).toBe("");
    expect(await why({ "server.html": `${MANY + PG}<wcs-server-schedule every="60000" data-wcs="eventToken.fired: tick"></wcs-server-schedule>`, "state.js": STATE_MANY.replace("items: []", 'items: [], $eventTokens: ["tick"], $on: { tick() {} }') })).toMatch(/one clock outside/);
    expect(await why({ "server.html": MANY.replace("./access.js\"", './access.js" instances="two"') + PG })).toMatch(/only "one"/);
  });
  it("聞いている接続が切れても、その間の変更を取りこぼさない", async () => {
    await begin();
    const dir = many(),
      a = await enter(await start(dir)),
      b = await enter(await start(dir));
    quiet();
    await q("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = 'wcstack'");
    await q("INSERT INTO item (id, text, done) VALUES ('1', 'while deaf', false)");
    expect(await until(() => [a, b].every((p) => JSON.stringify(p.got).includes("while deaf")))).toBe(true);
    expect(await b.add("items", item("2"))).toMatchObject({ ok: true });
  });
  it("何も言わずに死んだ接続にも気づく", async () => {
    await begin();
    const to = new URL(process.env.TEST_DB!),
      ears = new Set<net.Socket>();
    let mute = false;
    const relay = net.createServer((c) => {
      const s = net.connect(+to.port || 5432, to.hostname);
      c.on("data", (d) => {
        if (d.includes("LISTEN")) ears.add(c);
        if (!(mute && ears.has(c))) s.write(d);
      });
      s.on("data", (d) => void ((mute && ears.has(c)) || c.write(d)));
      for (const [x, y] of [[c, s], [s, c]] as const) x.on("error", () => {}).on("close", () => y.destroy());
    });
    await new Promise<void>((ok) => relay.listen(0, "127.0.0.1", ok));
    const by = new URL(to.href);
    by.hostname = "127.0.0.1";
    by.port = String((relay.address() as net.AddressInfo).port);
    process.env.TEST_RELAY = by.href;
    const said = quiet(),
      links = new Links(50);
    try {
      const link = links.of("TEST_RELAY", (why) => expect.fail(why)),
        changed = vi.fn();
      await link.heard();
      link.join({ table: "item", room: "red", changed });
      await nap(120);
      expect(changed).not.toHaveBeenCalled();
      await q("SELECT pg_notify('wcs_state', '- item blue')");
      await q("SELECT pg_notify('wcs_state', '- item red')");
      expect(await until(() => changed.mock.calls.length === 1)).toBe(true);
      mute = true;
      await until(() => said.length);
      ears.clear();
      mute = false;
      expect(await until(() => changed.mock.calls.length === 2)).toBe(true);
      expect(said.join()).toMatch(/the connection that listens is gone: Query read timeout/);
    } finally {
      await links.end();
      relay.close();
    }
  });
  it("保存の途中で接続が切れたら、ページはそう言われ、サーバーは動き続ける", async () => {
    await begin();
    const a = await enter(await start(one()));
    quiet();
    await q("BEGIN");
    await q("LOCK TABLE item IN ACCESS EXCLUSIVE MODE");
    const saving = a.add("items", item("1"));
    const other = new pg.Client(URL_!);
    await other.connect();
    expect(await until(async () => (await other.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = 'wcstack' AND wait_event_type = 'Lock'")).rowCount)).toBe(true);
    await other.end();
    expect(await saving).toEqual({ ok: false, reason: "not saved: unavailable" });
    await q("ROLLBACK");
    expect(await a.add("items", item("2"))).toMatchObject({ ok: true });
    expect(await rows()).toEqual([item("2")]);
  });
});

describe.skipIf(!URL_)("<wcs-server-session url-env>", () => {
  const SESSION = `<wcs-server-session url-env="TEST_DB" table="kept" days="1" data-wcs="value: cart"></wcs-server-session>`,
    single: Files = {
      "server.html": MANY + SESSION,
      "state.js": `export default { $remote: { paths: ["cart"] }, title: "", cart: { n: 0, text: "" } };`,
      "access.js": `export default { mode: "single", shape: (t) => ({ cart: { n: t.integer(), text: t.text() } }), write: ["cart"] };`,
    };
  /** ブラウザーひとつ: クッキーを持って、どのサーバーにも行ける。 */
  const browser = async (app: App): Promise<{ to(a: App): Promise<Page>; key: string }> => {
    const key = (await app.serve(request("/"))).headers.get("set-cookie")!.split(";")[0]!;
    return {
      key,
      async to(a) {
        const p = await dial(a, null, "", { cookie: key });
        return p;
      },
    };
  };
  const kept = (): Promise<any[]> => q("SELECT value::json AS value FROM kept");
  it("どのサーバーに行っても、同じブラウザーには同じ値がある。見ただけでは残らない", async () => {
    await begin();
    const dir = files(single),
      apps = [await start(dir), await start(dir)],
      b = await browser(apps[0]!),
      [p, r] = [await b.to(apps[0]!), await b.to(apps[1]!)];
    await p.open();
    await r.open();
    expect(await kept()).toEqual([]);
    expect(await p.set("cart.n", 1)).toMatchObject({ ok: true });
    expect(await until(() => r.got.length)).toBe(true);
    // 同時に別のところを変えても、どちらも残る
    expect(await Promise.all([p.set("cart.n", 2), r.set("cart.text", "x\0".replace("\0", "é"))])).toMatchObject([{ ok: true }, { ok: true }]);
    expect(await kept()).toEqual([{ value: { n: 2, text: "xé" } }]);
    const other = await (await browser(apps[1]!)).to(apps[1]!);
    expect((await other.open()).cart).toEqual({ n: 0, text: "" });
  });
  it("初めての保存が2台で同時でも、どちらも残る", async () => {
    await begin();
    const dir = files(single),
      apps = [await start(dir), await start(dir)];
    for (let i = 0; i < 8; i++) {
      const b = await browser(apps[0]!),
        [p, r] = [await b.to(apps[0]!), await b.to(apps[1]!)];
      await Promise.all([p.open(), r.open()]);
      expect(await Promise.all([p.set("cart.n", i + 1), r.set("cart.text", `t${i}`)])).toMatchObject([{ ok: true }, { ok: true }]);
      expect(await kept()).toContainEqual({ value: { n: i + 1, text: `t${i}` } });
    }
  });
  it("ほかのサーバーが取り消した値、形の合わない値は、始めの値に戻る", async () => {
    await begin();
    const dir = files(single),
      app = await start(dir),
      p = await (await browser(app)).to(app);
    await p.open();
    await p.set("cart.n", 7);
    await q("DELETE FROM kept");
    await q("SELECT pg_notify('wcs_state', '- kept')");
    expect(await until(async () => (await p.open()).cart.n === 0)).toBe(true);
    expect(await p.set("cart.text", "x")).toMatchObject({ ok: true });
    expect(await kept()).toEqual([{ value: { n: 0, text: "x" } }]);
    const said = quiet();
    await q(`UPDATE kept SET value = '{"n":"a text"}'`);
    await q("SELECT pg_notify('wcs_state', '- kept')");
    expect(await until(() => said.length)).toBe(true);
    expect(await p.set("cart.n", 5)).toMatchObject({ ok: true });
    expect(await kept()).toEqual([{ value: { n: 5, text: "" } }]);
  });
  it("誰も来ないまま days が過ぎると忘れる。来ている間は忘れない", async () => {
    await begin();
    const dir = files(single),
      app = await start(dir),
      p = await (await browser(app)).to(app),
      gone = await (await browser(app)).to(app);
    await p.open();
    await gone.open();
    await p.set("cart.n", 1);
    await gone.set("cart.n", 2);
    await gone.end.close();
    await q(`UPDATE kept SET used = now() - interval '25 hours'`);
    // (別のサーバーが始まり、片付ける)
    await start(dir);
    expect(await kept()).toEqual([]);
    // (ここにはまだいる: 次の変更で、また残る)
    expect(await p.set("cart.text", "again")).toMatchObject({ ok: true });
    expect(await kept()).toEqual([{ value: { n: 1, text: "again" } }]);
  });
  it("大きすぎる値は断る。表の名前が要り、ほかの表は使わない。start は表を作らない", async () => {
    await begin();
    const dir = files({ ...single, "server.html": MANY + SESSION.replace("days=", 'max="40" days=') });
    expect(await fails(() => start(dir, { develop: false }))).toMatch(/there is no such table[^]*CREATE TABLE "kept"/);
    const app = await start(dir),
      p = await (await browser(app)).to(app);
    await p.open();
    quiet();
    expect(await p.set("cart.text", "x".repeat(50))).toEqual({ ok: false, reason: "not saved: too large" });
    await start(dir, { develop: false });
    expect(await fails(() => start(files({ ...single, "server.html": MANY + SESSION.replace('table="kept"', "") })))).toMatch(/is not a name/);
    await q("CREATE TABLE users (id text)");
    expect(await fails(() => start(files({ ...single, "server.html": MANY + SESSION.replace("kept", "users") })))).toMatch(/this table is something else \(id text\)/);
    await q("ALTER TABLE kept DROP CONSTRAINT kept_pkey");
    expect(await fails(() => start(dir))).toMatch(/no key \(id, name\)/);
    expect(await fails(() => start(files({ ...single, "access.js": `export default { authenticate: () => null, room: false, shape: (t) => ({ cart: { n: t.integer(), text: t.text() } }), write: ["cart"] };` })))).toMatch(/this app has no rooms/);
  });
  it("始まらなかったサーバーは、接続を残さない", async () => {
    await begin();
    await fails(() => start(many({ "server.html": MANY + PG.replace("text text", "text integer") })));
    expect(await until(async () => !(await q("SELECT 1 FROM pg_stat_activity WHERE application_name = 'wcstack' AND query NOT LIKE '%unused%'")).length)).toBe(true);
  });
});
