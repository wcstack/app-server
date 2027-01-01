/** 「保存した」と言ったのに残らない、始まったのに使えない、をつくらない。 */
import { readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { meet } from "../src/place.js";
import { fieldsOf } from "../src/shape.js";
import { ACCESS, ALONE, dial, endAll, fails, files, type Files, get, item, quiet, RULES, SQLITE, start, STATE, until } from "./support.js";

afterEach(async () => {
  await endAll();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
const why = (more: Files): Promise<string> => fails(() => start(files(more))),
  shaped = (fields: string, columns: string): Files => ({
    "access.js": ALONE.replace("{ id: t.text(20), text: t.text(50), done: t.flag() }", fields),
    "server.html": RULES + SQLITE.replace(/columns="[^"]*"/, `columns="${columns}"`),
  });

describe("列と、形（access.shape）", () => {
  it("形にある項目に、持てる列が無ければ始まらない", async () => {
    expect(await why(shaped("{ id: t.text(20), done: t.flag() }", "id text, dnoe boolean"))).toMatch(/has "dnoe", which access.shape has not, and lacks "done"/);
    expect(await why(shaped("{ id: t.text(20), n: t.integer() }", "id text, n text"))).toMatch(/"n" is text, and access.shape says integer/);
    expect(await why(shaped("{ id: t.text(20), done: t.flag() }", "id text, done integer"))).toMatch(/says flag: boolean/);
    expect(await why(shaped("{ id: t.text(20), done: t.flag() }", "id text, done bit"))).toMatch(/says flag: boolean/);
    expect(await why(shaped("{ id: t.text(20), tags: t.list(t.text(5)) }", "id text, tags text"))).toMatch(/no column holds one/);
    expect(await why(shaped("{ id: t.text(20), at: { x: t.number() } }", "id text, at text"))).toMatch(/no column holds one/);
    expect(await why(shaped('{ id: t.id(), n: t.number(), k: t.oneOf("a", "b"), m: t.maybe(t.oneOf(1, 2)) }', "id integer, n real, k varchar(1), m int"))).toBe("");
  });
  it("書いたとおりに残らない値は、保存したと言わない", async () => {
    const dir = files(shaped("{ id: t.id(), text: t.text(9) }", "id text, text text")),
      p = await dial(await start(dir), "ann"),
      said = quiet();
    await p.open();
    expect(await p.add("items", { id: 5, text: "a" })).toEqual({ ok: false, reason: "not saved: constraint" });
    expect(said.join()).toMatch(/"id" would not be kept as it is/);
    expect(await p.add("items", { id: "5", text: "a" })).toMatchObject({ ok: true });
  });
  it("サーバーのコードが足した、列の無い項目も", async () => {
    const access = ALONE.replace("write:", 'commands: { more: { allow: true, run(s) { s.items = [{ id: "1", text: "", done: false, secret: 1 }]; } } }, write:'),
      p = await dial(await start(files({ "access.js": access })), "ann"),
      said = quiet();
    await p.open();
    expect(await fails(() => p.call("call", "more", []))).toMatch(/not saved/);
    expect(said.join()).toMatch(/a row has "secret"/);
  });
  it("はい・いいえ・空の三つがある項目は、空のまま残る", async () => {
    const more = shaped("{ id: t.text(20), done: t.maybe(t.flag()) }", "id text, done boolean"),
      dir = files(more),
      p = await dial(await start(dir), "ann");
    await p.open();
    await p.add("items", { id: "1", done: null }, { id: "2", done: true });
    await endAll();
    expect((await (await dial(await start(dir), "ann")).open()).items).toEqual([{ id: "1", done: null }, { id: "2", done: true }]);
  });
  it("形を読む", () => {
    const of = (shape: (t: any) => any, path: string) => Object.fromEntries([...fieldsOf(shape, path)].map(([k, f]) => [k, `${f.kinds}${f.maybe ? "?" : ""}`]));
    expect(of((t) => ({ "a.b": t.list({ x: t.id(), y: t.maybe({ z: t.flag() }) }) }), "a.b")).toEqual({ x: "text,integer", y: "other?" });
    expect(of((t) => ({ a: { b: t.table(t.fields({ x: t.oneOf(1.5, "a") })) } }), "a.b")).toEqual({ x: "number,text" });
    expect(of((t) => ({ a: t.fields({ b: t.maybe(t.list({ x: t.text() })) }) }), "a.b")).toEqual({ x: "text" });
    expect(of((t) => ({ a: t.text() }), "b")).toEqual({});
    expect(of((t) => ({ a: t.text() }), "a.b")).toEqual({});
  });
});

it("保存先は、共有しているパスにだけつなげる", async () => {
  const state = STATE.replace('"items"]', "]").replace('"title", ]', '"title"]');
  expect(await why({ "state.js": state, "access.js": ALONE.replace('"title", "items"]', '"title"]').replace(/, items: t\.list.*50\)/, "") })).toMatch(/"items" is not in \$remote.paths/);
  const file = (more: string): Files => ({
    "state.js": STATE.replace("title:", 'note: "", title:'),
    "note.txt": "n",
    "server.html": `${RULES}${SQLITE}<wcs-server-file ${more} data-wcs="value: note"></wcs-server-file>`,
  });
  expect(await why(file('path="./data/n.txt"'))).toMatch(/"note" is not in \$remote.paths/);
  expect(await why(file('path="./note.txt" readonly'))).toBe("");
});

describe("読めない行や表は、知らせて、また読む", () => {
  const db = (dir: string, sql: string): void => {
    const d = new DatabaseSync(`${dir}/data/app.db`);
    d.exec(sql);
    d.close();
  };
  it("表が少しの間なくても、サーバーは続く", async () => {
    const dir = files({ "server.html": RULES + SQLITE.replace("table=", 'poll="10" table=') }),
      p = await dial(await start(dir), "ann"),
      said = quiet();
    await p.open();
    db(dir, "ALTER TABLE item RENAME TO other");
    expect(await until(() => said.length)).toBe(true);
    db(dir, "INSERT INTO other VALUES ('1', 'back', 0); ALTER TABLE other RENAME TO item");
    expect(await until(() => JSON.stringify(p.got).includes("back"))).toBe(true);
    expect(said.length).toBeLessThan(3);
  });
  it("JavaScript が持てない数があっても、サーバーは続く。直せば届く", async () => {
    const more = shaped("{ id: t.text(20), n: t.integer() }", "id text, n integer"),
      dir = files({ ...more, "server.html": more["server.html"]!.replace("table=", 'poll="10" table=') }),
      app = await start(dir),
      p = await dial(app, "ann"),
      said = quiet();
    await p.open();
    db(dir, "INSERT INTO item VALUES ('1', 9007199254740993)");
    expect(await until(() => said.length)).toBe(true);
    expect((await get(app, "/state.js")).status).toBe(200);
    db(dir, "UPDATE item SET n = 5");
    expect(await until(() => JSON.stringify(p.got).includes('"n":5'))).toBe(true);
  });
});

describe("今ある表に、言うこと", () => {
  const over = async (made: string, more: Files): Promise<[string, string]> => {
    const dir = files(more),
      d = new DatabaseSync(`${dir}/data/app.db`),
      said = quiet("warn");
    d.exec(made);
    d.close();
    return [await fails(() => start(dir, { develop: false })), said.join()];
  };
  it("後から書いた制約は、表には無いと知らせる", async () => {
    const strict = { "server.html": RULES + SQLITE.replace("text text", "text text NOT NULL check(length(text) > 3)") };
    expect((await over("CREATE TABLE item (id text PRIMARY KEY, text text, done boolean)", strict))[1]).toMatch(/"text" was made without "NOT NULL check/);
    expect(await over("CREATE TABLE item (id text PRIMARY KEY, text text not null  check(length(text) > 3), done boolean)", strict)).toEqual(["", ""]);
  });
  it("部屋の列は文字だけ", async () => {
    const [say] = await over("CREATE TABLE item (id text, text text, done boolean, room integer not null, PRIMARY KEY (id, room))", { "access.js": ACCESS, "server.html": RULES + SQLITE.replace("table=", 'room-column="room" table=') });
    expect(say).toMatch(/"room" is integer: the name of a room is a text/i);
  });
  it("journal_mode は、あったファイルのまま", async () => {
    const dir = files(),
      mode = (): unknown => {
        const d = new DatabaseSync(`${dir}/data/app.db`);
        try {
          return d.prepare("PRAGMA journal_mode").get()!.journal_mode;
        } finally {
          d.close();
        }
      };
    const d = new DatabaseSync(`${dir}/data/app.db`);
    d.exec("CREATE TABLE item (id text PRIMARY KEY, text text, done boolean)");
    d.close();
    const p = await dial(await start(dir, { develop: false }), "ann");
    await p.open();
    expect(await p.add("items", item("1"))).toMatchObject({ ok: true });
    await endAll();
    expect(mode()).toBe("delete");
  });
});

describe("場所と住所", () => {
  it("ある部屋の場所が、ほかの部屋の場所になる書き方は断る", async () => {
    for (const [a, b, yes] of [
      ["./data/{room}/a.txt", "./data/{room}/b.txt", false],
      ["./data/{room}", "./data/{room}/b.txt", false],
      ["./data/{room}/a.txt", "data/app.db", false],
      ["./data/{room}/{x}.txt", "./data/files/x.txt", false],
      ["./data/{room}", "./data/files/{room}", true],
      ["./data/files/a", "./data/{room}/a", true],
    ] as const)
      expect(meet(a, b), `${a} ${b}`).toBe(yes);
    const tags = (a: string, b: string): Files => ({
      "access.js": ACCESS,
      "state.js": STATE.replace('"items"]', '"items", "more"]').replace("title:", 'more: "", title:'),
      "server.html": `${RULES.replace(' unsaved="title"', "")}${SQLITE.replace("table=", "shared table=")}<wcs-server-file path="${a}" data-wcs="value: title"></wcs-server-file><wcs-server-file path="${b}" data-wcs="value: more"></wcs-server-file>`,
    });
    const shape = (f: Files): Files => ({ ...f, "access.js": f["access.js"]!.replace("title: t.text(50)", "title: t.text(50), more: t.text(50)") });
    expect(await why(shape(tags("./data/{room}/x", "./data/all/{room}")))).toMatch(/the same place/);
    expect(await why(shape(tags("./data/{room}/x", "./data/{room}/y")))).toBe("");
    for (const bad of ["./data/{room}.txt", "./data/{room}/{room}", "./data/{room}/../x"]) expect(await why(shape(tags(bad, "./data/{room}/y"))), bad).toMatch(/\{room\} is a directory, once|the same place/);
  });
  it("webhook の住所も、ほかと重ならない", async () => {
    vi.stubEnv("HOOK", "t");
    const hook = (url: string, routes = ""): Files => ({
      "state.js": STATE.replace("title:", '$eventTokens: ["came"], $on: { came() {} }, title:'),
      "access.js": ALONE.replace("write:", `receive: { x: (t) => t.text(5) }, ${routes} write:`),
      "server.html": `${RULES}${SQLITE}<wcs-server-webhook url="${url}" token-env="HOOK" shape="x" data-wcs="eventToken.received: came"></wcs-server-webhook>`,
    });
    expect(await why(hook("/hooks/a"))).toBe("");
    for (const url of ["/wcs-health", "/", "hooks", "/a//b"]) expect(await why(hook(url)), url).toMatch(/an address of its own/);
    expect(await why(hook("/login", 'routes: { "/login": () => new Response() },'))).toMatch(/access: routes: "\/login"/);
  });
  it("始まる前に分かること", async () => {
    const page = (more: Files): Promise<string> => why(more),
      sign = (to: string): Files => ({ "server.html": RULES.replace("unsaved", `sign-in="${to}" unsaved`) + SQLITE });
    expect(await page({ "server.html": RULES + SQLITE.replace(/ data-wcs="[^"]*"/, "") })).toMatch(/has no data-wcs/);
    for (const to of ["/", "/nothing.html", "sign-in.html"]) expect(await page(sign(to)), to).toMatch(/sign-in=/);
    expect(await page(sign("https://accounts.example/"))).toBe("");
    expect(await page({ ...sign("/enter?x=1"), "access.js": ALONE.replace("write:", 'routes: { "/enter": () => new Response() }, write:') })).toBe("");
    for (const line of ['import { a } from "./lib.js";', 'import "./lib.js";', 'export * from "./lib.js";']) expect(await page({ "state.js": `${line}\n${STATE}`, "lib.js": "export const a = 1;" }), line).toMatch(/one file: /);
  });
  it("状態のファイルは、どう書いてあっても渡す", async () => {
    for (const src of ["src='./state.js'", "src=./state.js"]) {
      const app = await start(files({ "server.html": `<!-- was: <wcs-state src="./old.js"> -->${RULES.replace('src="./state.js"', src)}${SQLITE}`, "old.js": "" }));
      expect([(await get(app, "/state.js")).status, (await get(app, "/old.js")).status]).toEqual([200, 404]);
    }
  });
  it("public/ の、記号や日本語の名前", async () => {
    const app = await start(files({ "public/logo@2x+a,b&c.png": "1", "public/@scope/日 本.js": "2", "public/100%.txt": "3" }));
    const at = async (path: string): Promise<string> => (await get(app, path)).text;
    expect([await at("/logo@2x+a,b&c.png"), await at("/logo%402x%2Ba%2Cb%26c.png"), await at("/@scope/日 本.js"), await at("/100%25.txt")]).toEqual(["1", "1", "2", "3"]);
    expect((await get(app, "/100%.txt")).status).toBe(404);
  });
  it("コメントの中の <body> には惑わされない", async () => {
    const dir = files(),
      index = readFileSync(`${dir}/index.html`, "utf8");
    writeFileSync(`${dir}/index.html`, index.replace("<body>", '<!-- the <body> is below --><body class="a"><!-- the <body> begins -->'));
    const { text } = await get(await start(dir), "/", "ann");
    expect(text).toMatch(/<body class="a"><!-- the <body> begins -->/);
    expect(text).toMatch(/<b [^>]*>first<\/b><\/body><\/html>$/);
  });
});

describe("一つの表を、二つの一覧につなぐ", () => {
  const ROWS = "t.list({ id: t.text(20), text: t.text(50) }, 50)",
    tag = (list: string, how: string, more = ""): string => `<wcs-server-sqlite path="./data/app.db" table="both" ${how} ${more} data-wcs="rows: ${list}"></wcs-server-sqlite>`,
    both = (how: string, more = ""): string =>
      files({
        "index.html": `<html><head></head><body><wcs-state src="./state.js" enable-ssr></wcs-state></body></html>`,
        "state.js": `export default { $remote: { paths: ["a", "b"] }, $listKeys: { a: "id", b: "id" }, a: [], b: [] };`,
        "access.js": ACCESS.replace(/shape:.*\n/, `shape: (t) => ({ a: ${ROWS}, b: ${ROWS} }),\n`).replace('["title", "items"]', '{ "a.*": true, "b.*": true }'),
        "server.html": RULES.replace(' unsaved="title"', "") + tag("a", how) + tag("b", how, more),
      }),
    row = { id: "1", text: "x" };
  it.each([['room-column="room"', ""], ["shared", ""], ['room-column="room"', 'poll="20"']])("片方への保存が、もう片方にも出る: %s %s", async (how, more) => {
    const app = await start(both(how, more)),
      p = await dial(app, "ann", "?room=red"),
      other = await dial(app, "bob", "?room=blue");
    await p.open();
    await other.open();
    expect(await p.add("a", row)).toMatchObject({ ok: true });
    const now = async () => (await (await dial(app, "ann", "?room=red")).open()).b;
    expect(await until(async () => (await now()).length)).toBe(true);
    expect(await now()).toEqual([row]);
    // (ほかの部屋には、その部屋の行ではないものを知らせない)
    expect(other.got.length > 0).toBe(how === "shared");
  });
});
