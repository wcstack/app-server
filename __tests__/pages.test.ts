/** pages/ と rooms/: ページと部屋を分けたアプリ。 */
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { optionsOf, textsOf } from "../src/open.js";
import { components } from "../src/components/index.js";
import { pageOf, Pages } from "../src/pages.js";
import { APP, BOARD, html, ofBoard, rules, SHAPE, SITE, table } from "./site.js";
import { dial, endAll, type Files, fails, files, get, item, quiet, start, until } from "./support.js";

afterEach(async () => {
  await endAll();
  vi.restoreAllMocks();
});
const site = (more: Files = {}): string => files({ ...SITE, ...more });
const refused = async (more: Files): Promise<string> => fails(async () => void (await start(site(more))));

it("ページごとに、住所が言う部屋の状態で描く", async () => {
  const app = await start(site());
  const a = await dial(app, "ann", "?kind=board&room=home");
  await a.open();
  await a.set("title", "the board");
  await a.add("items", item("1", "card one"));
  for (const path of ["/boards/home", "/boards/home/print", "/boards/home?room=other&kind=me"]) {
    const { status, text, headers } = await get(app, path, "ann");
    expect([path, status]).toEqual([path, 200]);
    expect(text).toContain("the board");
    expect(text).toContain("card one");
    expect(text).toContain('room="home"');
    expect(text).toContain("/rooms/board/home</i>");
    expect(headers.get("cache-control")).toBe("no-store");
  }
  const other = (await get(app, "/boards/other", "ann")).text;
  expect(other).toContain('room="other"');
  expect(other).not.toContain("the board");
  expect((await get(app, "/boards/first", "ann")).text).toContain('room="first"');
});
it("違うページから同じ部屋に入った人は同期し、違う部屋や違う種類の部屋には届かない", async () => {
  const app = await start(site()),
    [a, b, c, d] = await Promise.all([dial(app, "ann", "?kind=board&room=home"), dial(app, "bob", "?kind=board&room=home"), dial(app, "bob", "?kind=board&room=other"), dial(app, "bob", "?kind=me")]);
  for (const p of [a, b, c, d]) await p.open();
  await a.add("items", item("1", "for home"));
  expect(await until(() => JSON.stringify(b.got).includes("for home"))).toBe(true);
  expect(JSON.stringify([c.got, d.got])).not.toContain("for home");
  // （自分の部屋は、人ごと）
  await d.set("title", "bob's own");
  expect((await get(app, "/", "bob")).text).toContain("bob&#39;s own".replace("&#39;", "'"));
  expect((await get(app, "/", "ann")).text).not.toContain("own");
});
it("入れない部屋は 403、サインインしていなければサインインのページへ、無いページは 404", async () => {
  const app = await start(site());
  expect((await get(app, "/boards/closed", "ann")).status).toBe(403);
  const out = await get(app, "/boards/home");
  expect([out.status, out.headers.get("location")]).toEqual([303, "/sign-in"]);
  const plain = await get(app, "/sign-in");
  expect([plain.status, plain.text]).toEqual([200, SITE["pages/sign-in/index.html"]]);
  for (const path of ["/nothing", "/boards", "/boards/a%2Fb", "/boards/no.room", "/boards/home/x", "//boards/home/", "/rooms/board/home", "/rooms/board/server.html", "/rooms/board/access.js", "/app.js"]) {
    const { status, text } = await get(app, path, "ann");
    expect([path, status, text.includes("nothing here")]).toEqual([path, 404, true]);
  }
  expect((await get(app, "/nothing", "ann", { method: "POST" })).status).toBe(405);
  const slash = await get(app, "/boards/home/?a=1", "ann");
  expect([slash.status, slash.headers.get("location")]).toEqual([308, "/boards/home?a=1"]);
});
it("404.html が無ければ、空の 404", async () => {
  const { status, text } = await get(await start(site({ "pages/404.html": null })), "/nothing", "ann");
  expect([status, text]).toEqual([404, ""]);
});
it("つながるときも、部屋ごとの access.js だけが決める", async () => {
  quiet();
  const app = await start(site()),
    code = async (user: string | null, query: string): Promise<number | null> => {
      const p = await dial(app, user, query);
      await until(() => p.code !== null, 20);
      return p.code;
    };
  expect(await code("ann", "?kind=board&room=closed")).toBe(4403);
  expect(await code("ann", "?kind=nobody&room=home")).toBe(4403);
  expect(await code("ann", "?room=home")).toBe(4403);
  expect(await code("ann", "?kind=board")).toBe(4403);
  expect(await code(null, "?kind=board&room=home")).toBe(4401);
  expect(await code("ann", "?kind=board&room=home")).toBe(null);
  const { enter } = app,
    at = (user: string | null, q: string) => enter(new Request(`http://localhost:3000/wcs-state${q}`, { headers: user ? { cookie: `user=${user}` } : {} }));
  expect(await at("ann", "?kind=board&room=home")).toEqual({ room: "board.home" });
  expect(await at("ann", "?kind=all")).toEqual({ room: "all." });
  expect(await at("ann", "?kind=x")).toBe(403);
  expect(await at(null, "?kind=board&room=home")).toBe(401);
});
it("サインアウトの recheck は、どの種類の部屋のつながりも見る", async () => {
  let gone = false;
  const dir = site(),
    options = optionsOf(dir, true),
    app = await start(dir, {
      recheck: 60_000,
      load: async (path) => {
        const m = await options.load(path);
        return path === "app.js" ? { ...m, authenticate: (req: Request) => (gone ? null : m.authenticate(req)) } : m;
      },
    });
  const [a, b] = [await dial(app, "ann", "?kind=board&room=home"), await dial(app, "ann", "?kind=me")];
  await Promise.all([a.open(), b.open()]);
  gone = true;
  expect((await get(app, "/sign-out", "ann", { method: "POST", headers: { origin: "http://localhost:3000" } })).text).toBe("out");
  expect(await until(() => a.code === 4401 && b.code === 4401)).toBe(true);
});
it("部屋のファイルは、部屋の住所の下にある", async () => {
  const app = await start(site()),
    form = new FormData();
  form.append("file", new File(["hello"], "a.txt", { type: "text/plain" }));
  const r = new Response(form),
    body = new Uint8Array(await r.arrayBuffer()),
    headers = { "content-type": r.headers.get("content-type")!, "content-length": String(body.length), origin: "http://localhost:3000" };
  const sent = await get(app, "/rooms/board/home/files", "ann", { method: "POST", body, headers });
  expect(sent.status).toBe(201);
  const a = await dial(app, "ann", "?kind=board&room=home"),
    [row] = (await a.open()).files,
    path = `/rooms/board/home/files/${row.id}`;
  expect((await get(app, path, "ann")).text).toBe("hello");
  expect((await get(app, path)).status).toBe(401);
  for (const no of [path.replace("home", "other"), path.replace("/board/", "/me/"), `/files/${row.id}`, `${path}/x`, "/rooms/board/home/files/%ff"]) expect([no, (await get(app, no, "ann")).status]).toEqual([no, 404]);
  expect((await get(app, path.replace("home", "closed"), "ann")).status).toBe(403);
});
it("authenticate: false の single の部屋は、ブラウザーごと", async () => {
  const app = await start(site({ "rooms/me/access.js": `export default { mode: "single", authenticate: false, ${SHAPE} };` })),
    first = await get(app, "/");
  expect(first.status).toBe(200);
  expect(first.headers.get("set-cookie")).toMatch(/^wcs_single=/);
  expect(first.text).toContain("first");
});
it("sync.user.at は部屋の住所。一つしかない部屋では、種類だけ", async () => {
  const app = await start(site({ "pages/index.html": SITE["pages/index.html"]!.replace("textContent: title", "textContent: sync.user.at"), "pages/news/index.html": SITE["pages/news/index.html"]!.replace("textContent: title", "textContent: sync.user.at") }));
  expect((await get(app, "/", "ann")).text).toContain(">/rooms/me</b>");
  expect((await get(app, "/news", "ann")).text).toContain(">/rooms/all</b>");
  expect((await get(app, "/boards/home", "ann")).text).toContain(">/rooms/board/home</i>");
});
it("状態のファイルとスクリプトは、ブラウザーが持てる", async () => {
  const app = await start(site());
  expect((await get(app, "/rooms/board/state.js")).text).toContain("$remote");
  expect((await get(app, "/rooms/me/state.js")).status).toBe(200);
});
it("始まるときに、全部のページと部屋を見る", async () => {
  const at = { file: "pages/boards/[board]/index.html", app: "app.js" };
  const all: [Files, RegExp][] = [
    [{ [at.file]: ofBoard("{name}") }, /\[board\]\/index\.html: <wcs-state room="\{name\}">: the name of a room/],
    [{ [at.file]: ofBoard("no room") }, /the name of a room, or \{name\}/],
    [{ [at.file]: ofBoard("first") }, /\[board\] is read by nobody/],
    [{ [at.file]: ofBoard().replace("board/state.js", "nobody/state.js") }, /there is no rooms\/nobody\//],
    [{ [at.file]: ofBoard().replace("board/state.js", "board/stat.js") }, /src="\/rooms\/board\/stat\.js">: the state of rooms\/board\/ is \/rooms\/board\/state\.js/],
    [{ [at.file]: ofBoard().replace("for: items", "for: items|nothing") }, /pages\/boards\/\[board\]\/index\.html: /],
    [{ [at.file]: ofBoard().replace("</b>", '</b><div><wcs-state src="/rooms/me/state.js"></wcs-state></div>') }, /a page has one state, and the others have a place in it: mount=/],
    [{ "pages/boards/[other]/index.html": ofBoard("{other}") }, /are at one address/],
    [{ "pages/boards/first/index.html": ofBoard().replace(' room="{board}"', "") }, /needs room=/],
    [{ "pages/index.html": ofBoard("x").replace("rooms/board", "rooms/me") }, /there is only one for who asks/],
    [{ "pages/a b/index.html": html("") }, /"a b": a directory of pages\//],
    [{ "pages/rooms/x/index.html": html("") }, /is where the rooms are/],
    [{ "pages/sign-out/index.html": html("") }, /something else is at \/sign-out/],
    [{ "public/news": "x" }, /something else is at \/news/],
    [{ "server.html": "x" }, /server\.html and pages\//],
    [{ "index.html": "x" }, /index\.html and pages\//],
    [{ "app.js": null }, /app\.js is missing/],
    [{ "app.js": "export const a = 1;" }, /app\.js: no default export/],
    [{ "app.js": APP.replace("signIn", "signin") }, /app\.js: "signin" is not read here/],
    [{ "app.js": APP.replace('"/sign-in"', '"/news"') }, /signIn: "\/news": there is no such page/],
    [{ "app.js": APP.replace('"/sign-in"', '"sign-in"') }, /signIn: "sign-in" is an address/],
    [{ "app.js": APP.replace("authenticate:", "routes2:").replace("routes2", "authenticate").replace("authenticate: (req)", "signIn: (req)") }, /authenticate is needed|signIn/],
    [{ "rooms/me/access.js": `export default { mode: "single", routes: {}, ${SHAPE} };` }, /rooms\/me\/access\.js: routes are the app's/],
    [{ "rooms/board/access.js": BOARD.replace("{ room", "{ authenticate: false, room") }, /authenticate: false is for mode: "single" only/],
    [{ "rooms/me/server.html": rules(table("mine")).replace("unsaved", 'sign-in="/x" unsaved') }, /rooms\/me\/server\.html: sign-in is the app's/],
    [{ "rooms/me/server.html": rules(table("mine"), "nobody") }, /unsaved/],
    [{ "rooms/me/server.html": "text" }, /rooms\/me\/server\.html: "text" is no tag/],
    [{ "rooms/me/server.html": null }, /rooms\/me\/: there is no server\.html/],
    [{ "rooms/me.x/server.html": "" }, /rooms\/me\.x\/: a name of/],
  ];
  for (const [more, why] of all) expect(await refused(more)).toMatch(why);
});
it("二つの種類の部屋が一つの所に置くと、始まらない。shared と読むだけのものは良い", async () => {
  const me = (more: string): Files => ({ "rooms/me/server.html": rules(more) });
  expect(await refused(me(table("CARD")))).toMatch(/rooms\/board\/server\.html: <wcs-server-sqlite> and rooms\/me\/server\.html: <wcs-server-sqlite> keep what they have in one place \(\.\/data\/app\.db, card\)/);
  // （表の鍵は違うので、ここでは作れない。同じ所に置くことは、断らない）
  expect(await refused(me(table("card", "shared")))).toMatch(/its key is/);
  expect(await refused({ ...me(table("one", "shared")), "rooms/all/server.html": rules(table("one", "")) })).toBe("");
  expect(await refused(me(table("card", undefined, "other.db")))).toBe("");
  const file = (path: string, more = ""): string => `${table("mine")}<wcs-server-file path="${path}" ${more} data-wcs="value: title"></wcs-server-file>`;
  const both = (a: string, b: string): Promise<string> => refused({ "rooms/me/server.html": rules(a, ""), "rooms/all/server.html": rules(b.replace("mine", "news").replace('room-column="room"', ""), "") });
  expect(await both(file("./data/{room}/a.txt"), file("./data/home/a.txt"))).toMatch(/keep what they have in one place/);
  expect(await both(file("./data/{room}/a.txt"), file("data/x/../home/a.txt"))).toMatch(/keep what they have in one place/);
  expect(await both(file("./data/{room}/a.txt"), file("./data/{room}-x/b.txt"))).not.toBe("");
  expect(await both(file("./data/{room}/a.txt"), file("./data/b/b.txt"))).toBe("");
});
it("SQL は、全部の部屋のもの", async () => {
  const { sqlOf } = await import("../src/app.js"),
    all = await sqlOf(optionsOf(site(), false));
  expect(all.map((a) => /(card|mine|news)/.exec(a.sql.join())?.[0]).sort()).toEqual(["card", "mine", "news"]);
});
it("住所の並び: 書かれた名前が先。一つの部分は一つの部分", () => {
  const rooms = new Map([["a", ""]]),
    p = (dir: string, room?: string) => pageOf(dir, html(room ? `<wcs-state src="/rooms/a/state.js" room="${room}"></wcs-state>` : ""), rooms, dir),
    all = new Pages([p("[x]/b", "{x}"), p("a/[y]", "{y}"), p("a/b"), p(""), p("z_/[y]", "{y}")]),
    at = (path: string): [string, string] | null => {
      const f = all.find(path);
      return f && [f.page.file, Object.values(f.names).join()];
    };
  expect(at("/")).toEqual(["", ""]);
  expect(at("/a/b")).toEqual(["a/b", ""]);
  expect(at("/a/c")).toEqual(["a/[y]", "c"]);
  expect(at("/c/b")).toEqual(["[x]/b", "c"]);
  expect(at("/z_/b")).toEqual(["z_/[y]", "b"]);
  expect([at("/c/c"), at("/a"), at("/a/b/c"), at("")]).toEqual([null, null, null, null]);
});
it("始まらなかったアプリも、ファイルは読めるまま（一ページの形はそのまま）", async () => {
  const dir = files();
  expect(textsOf(dir, components, (h) => h)).toMatchObject({ states: ["./state.js"] });
  rmSync(join(dir, "index.html"));
  await expect(async () => createApp(optionsOf(dir, true))).rejects.toThrow(/index\.html/);
  writeFileSync(join(dir, "index.html"), "<p>");
  await expect(async () => createApp(optionsOf(dir, true))).rejects.toThrow(/index\.html: no <body>/);
});
