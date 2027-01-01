import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ACCESS, ALONE, dial, endAll, fails, files, type Files, get, item, nap, quiet, RULES, SQLITE, start, until } from "./support.js";

afterEach(async () => {
  await endAll();
  vi.restoreAllMocks();
});
const db = <R>(dir: string, fn: (d: DatabaseSync) => R): R => {
  const d = new DatabaseSync(`${dir}/data/app.db`);
  try {
    return fn(d);
  } finally {
    d.close();
  }
};
const rowsIn = (dir: string, sql = "SELECT * FROM item ORDER BY rowid"): any[] => db(dir, (d) => d.prepare(sql).all().map((r) => ({ ...r })));
const ROOMS = SQLITE.replace("table=", 'room-column="room" table='),
  rooms = (more: Files = {}): Files => ({ "access.js": ACCESS, "server.html": RULES + ROOMS, ...more });

describe("<wcs-server-sqlite>", () => {
  it("行は、ほかの人に見える前に保存される。サーバーが始まり直しても残る", async () => {
    const dir = files(),
      app = await start(dir),
      a = await dial(app, "ann"),
      b = await dial(app, "bob");
    await a.open();
    await b.open();
    expect(await a.add("items", item("1"), item("2", "two", true))).toMatchObject({ ok: true });
    expect(rowsIn(dir)).toEqual([{ id: "1", text: "1", done: 0 }, { id: "2", text: "two", done: 1 }]);
    expect(await until(() => b.got.length)).toBe(true);
    await a.push(["=", ["items", ["id", "1"], "text"], "one"]);
    await a.remove("items", "2");
    await endAll();
    expect((await (await dial(await start(dir), "ann")).open()).items).toEqual([item("1", "one")]);
  });
  it("表が断った変更は、無かったことになる", async () => {
    const dir = files({ "server.html": RULES + SQLITE.replace("text text", "text text check(length(text) > 0)") }),
      a = await dial(await start(dir), "ann");
    await a.open();
    quiet();
    expect(await a.add("items", item("1", "ok"), item("2", ""))).toEqual({ ok: false, reason: "not saved: constraint" });
    expect(rowsIn(dir)).toEqual([]);
    expect(await a.add("items", item("1", "ok"))).toMatchObject({ ok: true });
  });
  it("ほかのプログラムが書いた行は、ページに届く。その間の変更は、今ある行の上でやり直す", async () => {
    const dir = files({ "server.html": RULES + SQLITE.replace("table=", 'poll="20" table=') }),
      a = await dial(await start(dir), "ann");
    await a.open();
    await a.add("items", item("1"));
    db(dir, (d) => d.exec("INSERT INTO item VALUES ('2', 'by hand', 1)"));
    expect(await until(() => JSON.stringify(a.got).includes("by hand"))).toBe(true);
    db(dir, (d) => d.exec("UPDATE item SET text = 'theirs' WHERE id = '1'"));
    expect(await a.push(["=", ["items", ["id", "1"], "done"], true])).toMatchObject({ ok: true });
    expect(rowsIn(dir)[0]).toEqual({ id: "1", text: "theirs", done: 1 });
  });
  it("room-column: 部屋は自分の行だけを読み書きし、同じ id があってもぶつからない", async () => {
    const dir = files(rooms()),
      app = await start(dir),
      red = await dial(app, "ann", "?room=red"),
      blue = await dial(app, "bob", "?room=blue");
    await red.open();
    expect((await blue.open()).items).toEqual([]);
    await red.add("items", item("k", "red's"));
    await blue.add("items", item("k", "blue's"));
    await red.remove("items", "k");
    expect(rowsIn(dir)).toEqual([{ id: "k", text: "blue's", done: 0, room: "blue" }]);
  });
  it("shared: どの部屋も同じ行を持ち、互いの変更がすぐ届く", async () => {
    const app = await start(files(rooms({ "server.html": RULES + SQLITE.replace("table=", "shared table=") }))),
      red = await dial(app, "ann", "?room=red"),
      blue = await dial(app, "bob", "?room=blue");
    await red.open();
    await blue.open();
    await red.add("items", item("1", "for all"));
    expect(await until(() => JSON.stringify(blue.got).includes("for all"))).toBe(true);
  });
  it("サーバー自身のコードが書いた、SQLite がそのまま持てない文字は断る", async () => {
    const access = ALONE.replace("write:", 'commands: { bad: { allow: true, run(s) { s.items = [{ id: "a\\0b", text: "", done: false }]; } } }, write:'),
      dir = files({ "access.js": access }),
      a = await dial(await start(dir), "ann");
    quiet();
    await a.open();
    expect(await fails(() => a.call("call", "bad", []))).toMatch(/not saved/);
    expect(rowsIn(dir)).toEqual([]);
  });
  it("$remote.windows の一覧は、尋ねられた行だけを読む", async () => {
    const state = `export default { $remote: { paths: ["title"], windows: { items: { query: "ask", total: "n" } } }, $listKeys: { items: "id" }, title: "", items: [], n: 0, ask: { where: {}, order: ["text"], limit: 2 } };`,
      access = ALONE.replace(/items: t\.list\((\{.*?\}), 50\)/, 'items: t.table($1, { where: { text: ["contains", "from", "to"], done: "is" }, order: ["text"], limit: 10 })').replace('"items"]', '"items.*"]'),
      dir = files({ "state.js": state, "access.js": access, "server.html": RULES + SQLITE.replace("table=", 'poll="20" table=') });
    const app = await start(dir);
    db(dir, (d) => ["d", "a", "c", "b"].forEach((t) => d.prepare("INSERT INTO item VALUES (?, ?, ?)").run(t, `${t}%x`, t < "c" ? 1 : 0)));
    const a = await dial(app, "ann"),
      ask = async (q: object): Promise<string> => {
        a.got.length = 0;
        await a.call("window", "items", { where: {}, order: [], limit: 10, ...q });
        // (行は、変更として届く)
        await until(() => a.got.length);
        const [[, , rows], [, , n]] = a.got.at(-1).win;
        return `${rows.map((x: any) => x.id).join("")} ${n}`;
      };
    await a.open();
    expect(await ask({ order: ["text"], limit: 2 })).toBe("ab 4");
    expect(await ask({ order: ["-text"], limit: 2, offset: 1 })).toBe("cb 4");
    expect(await ask({})).toBe("dacb 4");
    expect(await ask({ where: { done: true }, order: ["text"] })).toBe("ab 2");
    expect(await ask({ where: { text: { contains: "%X" } }, order: ["text"] })).toBe("abcd 4");
    expect(await ask({ where: { text: { from: "b", to: "d" } }, order: ["text"] })).toBe("bc 2");
    expect((await get(app, "/", "ann")).status).toBe(200);
    expect(await a.push(["=", ["items", ["id", "b"], "text"], "zz"])).toMatchObject({ ok: true });
    expect(rowsIn(dir, "SELECT text FROM item WHERE id = 'b'")).toEqual([{ text: "zz" }]);
    db(dir, (d) => d.exec("DELETE FROM item WHERE id = 'c'"));
    a.got.length = 0;
    expect(await until(() => a.got.length)).toBe(true);
  });
  it("タグの間違い", async () => {
    const why = (tag: string, more: Files = {}): Promise<string> => fails(() => start(files({ "server.html": RULES + tag, ...more })));
    expect(await why(SQLITE.replace('table="item"', 'table="item; DROP TABLE x"'))).toMatch(/is not a name/);
    expect(await why(SQLITE.replace('table="item"', ""))).toMatch(/"" is not a name/);
    expect(await why(SQLITE.replace("columns=", 'index="text) --" columns='))).toMatch(/is not a name/);
    expect(await why(SQLITE.replace("columns=", 'key="nr" columns='))).toMatch(/columns= has no "nr"/);
    expect(await why(SQLITE.replace("columns=", 'poll="soon" columns='))).toMatch(/poll is a number/);
    expect(await why(SQLITE.replace("./data/app.db", "./app.db"))).toMatch(/only what is in data\/ can be written/);
    expect(await why(SQLITE.replace("./data/app.db", "../app.db"))).toMatch(/outside the app/);
    expect(await why(ROOMS)).toMatch(/this app has no rooms/);
    expect(await why(SQLITE, rooms({ "server.html": RULES + SQLITE }))).toMatch(/every room would have every row/);
    expect(await why("", rooms({ "server.html": RULES + ROOMS.replace("table=", "shared table=") }))).toMatch(/not both/);
    expect(await why("", rooms({ "server.html": RULES + ROOMS.replace('room-column="room"', 'room-column="text"') }))).toMatch(/not in columns=/);
  });
});

describe("今ある表", () => {
  const over = async (made: string, tag = SQLITE, more: Files = {}): Promise<{ why: string; dir: string }> => {
    const dir = files({ "server.html": RULES + tag, ...more });
    db(dir, (d) => d.exec(made));
    return { dir, why: await fails(() => start(dir)) };
  };
  it("dev は、足りない列を足す。値の無い行ができるなら、止まる", async () => {
    const some = "CREATE TABLE item (id text PRIMARY KEY, text text); INSERT INTO item VALUES ('1', 'a')";
    const { why, dir } = await over(some);
    expect(why).toBe("");
    expect(rowsIn(dir)).toEqual([{ id: "1", text: "a", done: null }]);
    const wide = (rest: string) => SQLITE.replace("done boolean", `done boolean, note text${rest}`),
      note = (type: string): Files => ({ "access.js": ALONE.replace("done: t.flag()", `done: t.flag(), note: ${type}`) });
    expect((await over(some, wide(""), note("t.text(9)"))).why).toMatch(/"note" is new, and the rows there are have none/);
    expect((await over(some, wide(" default ''"), note("t.text(9)"))).why).toBe("");
    expect((await over(some, wide(""), note("t.maybe(t.text(9))"))).why).toBe("");
    expect((await over("CREATE TABLE item (id text PRIMARY KEY, text text)", wide(""), note("t.text(9)"))).why).toBe("");
  });
  it("型や鍵が違う表、書けない列のある表は、変えずに止まる", async () => {
    expect((await over("CREATE TABLE item (id text PRIMARY KEY, text integer, done boolean)")).why).toMatch(/"text" is INTEGER, and columns= says text/);
    expect((await over("CREATE TABLE item (id text, text text PRIMARY KEY, done boolean)")).why).toMatch(/its key is \(text\), and it needs \(id\)/);
    expect((await over("CREATE TABLE item (id text PRIMARY KEY, text text, done boolean, who text not null)")).why).toMatch(/"who" is not in columns=/);
    expect((await over("CREATE TABLE item (id text PRIMARY KEY, text text, done boolean, who text not null default '')")).why).toBe("");
    expect((await over("CREATE TABLE item (id varchar(9) PRIMARY KEY, text text, done boolean, n real)")).why).toBe("");
    expect((await over("CREATE TABLE item (id text PRIMARY KEY, text text, done boolean, room text not null)", ROOMS, { "access.js": ACCESS })).why).toMatch(/needs \(id,room\)/);
  });
  it("壊れたファイルは、始めに分かる", async () => {
    const dir = files({ "data/app.db": "not a database, but long enough to be looked at as one, is it not?".repeat(20) });
    expect(await fails(() => start(dir))).toMatch(/not a database/);
    await nap();
  });
});

describe("columns= の無い表", () => {
  const bare = SQLITE.replace(/\s*columns="[^"]*"/, ""),
    some = (c: string): Files => ({ "server.html": RULES + bare.replace("table=", `columns="${c}" table=`) }),
    made = (dir: string): any => rowsIn(dir, "SELECT name, type, \"notnull\" AS must FROM pragma_table_info('item')").map((r) => Object.values(r).join(" "));
  it("列は access.shape から作られ、行が保存される", async () => {
    expect(bare).not.toContain("columns");
    const dir = files({ "server.html": RULES + bare }),
      a = await dial(await start(dir), "ann");
    await a.open();
    expect(made(dir)).toEqual(["id TEXT 1", "text TEXT 1", "done boolean 1"]);
    expect(await a.add("items", item("1", "one", true))).toMatchObject({ ok: true });
    expect(rowsIn(dir)).toEqual([{ id: "1", text: "one", done: 1 }]);
  });
  it("一部だけ書けば、残りが作られる。shape に無い名前と混ぜると始まらない", async () => {
    const dir = files(some("text text check(length(text) > 0)"));
    await start(dir);
    expect(made(dir)).toEqual(["text TEXT 0", "id TEXT 1", "done boolean 1"]);
    await expect(start(files(some("txet text")))).rejects.toThrow(/has "txet", which access.shape has not, and lacks "id"/);
  });
});
