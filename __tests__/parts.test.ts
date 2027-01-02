/** 要るものだけを送る: ページが使う部品と、つながないページ。 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { Addresses } from "../src/markup.js";
import { optionsOf } from "../src/open.js";
import { asking, needed, type Parts } from "../src/parts.js";
import { workerOf } from "../src/worker.js";
import { html, rules, SITE, table } from "./site.js";
import { dial, endAll, type Files, fails, files, get, ORIGIN, type Page, start } from "./support.js";
import { Cloud } from "./workers.js";

afterEach(async () => {
  await endAll();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
const PARTS: Parts = { base: ["core-1.js", "start-1.js"], remote: ["remote-1.js"], scopes: ["scopes-1.js", "both-1.js"], temporal: ["temporal-1.js", "both-1.js"], recursion: ["recursion-1.js"] },
  SCRIPT = `<script type="module" src="/wcs-client.js"></script>`,
  STATE = `export default { $remote: { paths: ["title", "items"], status: "sync" }, $listKeys: { items: "id" }, title: "first", items: [], sync: null, get heading() { return "The " + this.title; } };`,
  ACCESS = `export default { room: (user, p) => p.get("room"), shape: (t) => ({ title: t.text(50), items: t.list({ id: t.text(20), text: t.text(50), done: t.flag() }, 50) }), write: ["title", "items"] };`,
  AT = "pages/boards/[board]/index.html",
  board = (more: string): string => html(`<wcs-state src="/rooms/board/state.js" room="{board}" ${more} enable-ssr></wcs-state><i data-wcs="textContent: sync.state"></i><b data-wcs="textContent: heading"></b>`).replace("</head>", `${SCRIPT}</head>`),
  site = (more: Files = {}): string => files({ ...SITE, "rooms/board/server.html": rules(table("card")), "rooms/board/state.js": STATE, "rooms/board/access.js": ACCESS, "pages/boards/first/index.html": null, "pages/boards/[board]/print/index.html": null, [AT]: board(`connect="no"`), ...more });
/** `start` のスクリプトに見立てたもの。 */
function client(dir: string): string {
  const at = join(dir, "data/client.js");
  mkdirSync(join(dir, "data/client"), { recursive: true });
  writeFileSync(at, "start");
  writeFileSync(at.replace(/js$/, "json"), JSON.stringify(PARTS));
  for (const name of new Set(Object.values(PARTS).flat())) writeFileSync(join(dir, "data/client", name), name);
  return at;
}
const wants = (text: string): { with: string | undefined; files: string[] } => ({
  with: /src="\/wcs-client\.js\?(?:v=[\w-]{22}&amp;)?with=([\w.]*)"/.exec(text)?.[1],
  files: [...text.matchAll(/<link rel="modulepreload" href="\/wcs-client\/([^"]+)">/g)].map((m) => m[1]!),
});

it("要る部品は、状態の宣言と、ページのマークアップで決まる", () => {
  const page = (body: string): string => `<html><head>${SCRIPT}</head><body>${body}</body></html>`,
    of = (body: string, ...states: any[]): string => needed(page(body), states, false).join();
  expect(of("")).toBe("");
  expect(needed(page(""), [{}], true)).toEqual(["remote"]);
  expect(of("", { $watch: {} })).toBe("temporal");
  expect(of("", {}, { $stream: {} })).toBe("temporal");
  expect(of("", { $recursion: {} })).toBe("recursion");
  expect(of("", { $features: ["scopes"] }, { $features: ["temporal", "ssr"] })).toBe("scopes,temporal");
  expect(of(`<wcs-state mount="a"></wcs-state>`)).toBe("scopes");
  expect(of(`<wcs-state bind-component="x"></wcs-state>`)).toBe("scopes");
  expect(of(`<x-a data-wc-definition></x-a>`)).toBe("scopes");
  // (自分のスクリプトが何をするかは分からない。データの <script> は何もしない)
  for (const own of ["<script>1</script>", `<script type="module" src="/x.js"></script>`, `<template><script type="Text/JavaScript">1</script></template>`]) expect(of(own), own).toBe("scopes,temporal,recursion");
  for (const data of [`<script type="application/json">{}</script>`, `<script type="speculationrules">{}</script>`]) expect(of(data), data).toBe("");
});
it("ファイルの名前を一度ずつ先に挙げ、どの頼みも同じ住所にする", () => {
  const page = `<link rel="modulepreload" href="/wcs-client.js?v=abc"><script type="module" src='/wcs-client.js?v=abc'></script><p>/wcs-client.js</p>`,
    text = asking(page, [{ $watch: {} }], PARTS, true).replace("<p>", `<wcs-state mount="x"></wcs-state><p>`),
    both = asking(`${page}<wcs-state mount="x"></wcs-state>`, [{ $watch: {} }], PARTS, false);
  expect(wants(text).files).toEqual(["core-1.js", "start-1.js", "remote-1.js", "temporal-1.js", "both-1.js"]);
  expect(wants(both).files).toEqual(["core-1.js", "start-1.js", "scopes-1.js", "both-1.js", "temporal-1.js"]);
  expect(text).toContain(`href="/wcs-client.js?v=abc&amp;with=remote.temporal"><script type="module" src='/wcs-client.js?v=abc&amp;with=remote.temporal'></script>`);
  expect(text).toContain("<p>/wcs-client.js</p>");
  expect(asking(page, [], undefined, true)).toBe(page);
});
it("つながないページは、同期の部品を頼まず、接続の無い状態を読む", async () => {
  const dir = site({ "pages/live/[board]/index.html": board(""), "pages/404.html": `<html><head>${SCRIPT}</head><body>none</body></html>` }),
    own = await start(dir, { parts: PARTS }),
    a = await dial(own, "ann", "?kind=board&room=home");
  await a.open();
  await a.set("title", "now");
  const still = (await get(own, "/boards/home", "ann")).text,
    live = (await get(own, "/live/home", "ann")).text;
  expect(wants(still)).toEqual({ with: "", files: PARTS.base });
  expect(wants(live)).toEqual({ with: "remote", files: [...PARTS.base, ...PARTS.remote] });
  expect(still).toContain(`<wcs-state src="/rooms/board/state.still.js" room="home" connect="no" enable-ssr`);
  expect(still).not.toContain("remote-url");
  expect(live).toMatch(/<wcs-state src="\/rooms\/board\/state\.js" remote-url=/);
  for (const text of [still, live]) expect(text).toMatch(/<b [^>]*>The now<\/b>/);
  expect(still).toMatch(/<i [^>]*>drawn<\/i>/);
  expect(live).not.toMatch(/<i [^>]*>drawn<\/i>/);
  expect(wants((await get(own, "/nothing", "ann")).text)).toEqual({ with: "", files: PARTS.base });
  // (入れない部屋は、つながなくても見えない)
  expect((await get(own, "/boards/home")).status).not.toBe(200);
});
it("接続の無い状態は、同じファイルから $remote だけを除いたもの", async () => {
  const dir = site(),
    file = optionsOf(dir, true).file,
    r = (await file("/rooms/board/state.still.js", new Request("http://x/")))!,
    text = await r.text();
  expect(r.headers.get("content-type")).toMatch(/^text\/javascript/);
  writeFileSync(join(dir, "rooms/board/state.still.js"), text);
  const state = (await import(join(dir, "rooms/board/state.still.js"))).default;
  expect(Object.keys(state)).toEqual(["$listKeys", "title", "items", "sync", "heading"]);
  state.title = "x";
  expect(state.heading).toBe("The x");
});
it("一つのページに、つながる部屋とつながない部屋を置ける", async () => {
  const two = html(`<wcs-state mount="a" src="/rooms/board/state.js" room="red" enable-ssr></wcs-state><wcs-state mount="b" src="/rooms/board/state.js" room="blue" connect="no" enable-ssr></wcs-state><wcs-state src="./x.js" enable-ssr></wcs-state><i data-wcs="textContent: b.sync.state"></i><b data-wcs="textContent: b.heading"></b>`).replace("</head>", `${SCRIPT}</head>`),
    app = await start(site({ "pages/two/index.html": two, "pages/two/x.js": "export default {};" }), { parts: PARTS }),
    { text } = await get(app, "/two", "ann");
  expect(wants(text).with).toBe("remote.scopes");
  expect(text).toMatch(/src="\/rooms\/board\/state\.js" remote-url="[^"]*room=red" room="red"/);
  expect(text).toContain(`src="/rooms/board/state.still.js" room="blue" connect="no"`);
  expect(text).toMatch(/<i [^>]*>drawn<\/i><b [^>]*>The first<\/b>/);
});
it("status の無い部屋も、つながずに描ける", async () => {
  const app = await start(site({ "rooms/board/state.js": STATE.replace(`, status: "sync"`, "") }));
  expect((await get(app, "/boards/home", "ann")).text).toMatch(/<i [^>]*><\/i><b [^>]*>The first<\/b>/);
});
it("connect= の書き間違いは、始まるときに断る", async () => {
  const no = (more: Files): Promise<string> => fails(async () => void (await start(site(more))));
  expect(await no({ [AT]: board(`connect="yes"`) })).toMatch(/connect="no", for a room/);
  expect(await no({ [AT]: board("").replace("<i", `<wcs-state mount="x" src="./x.js" connect="no"></wcs-state><i`), "pages/boards/[board]/x.js": "export default {};" })).toMatch(/connect="no", for a room/);
  expect(await fails(async () => void (await start(files({ "index.html": `<html><body><wcs-state src="./state.js" connect="no"></wcs-state></body></html>` }))))).toMatch(/connect= is for the rooms/);
});
it("部品の住所は、ほかのものには使えない", () => {
  const all = new Addresses();
  expect([all.add("/wcs-client", true), all.add("/wcs-client/x", false), all.add("/wcs-clients", true)]).toEqual([false, false, true]);
});
it("部品は長く残り、利用者が置いたものはそうならない", async () => {
  const dir = site({ "public/wcs-client/own.js": "own" }),
    { file } = optionsOf(dir, false, client(dir)),
    kept = async (path: string): Promise<[string, string | null]> => {
      const r = (await file(path, new Request(`http://x${path}`)))!;
      return [await r.text(), r.headers.get("cache-control")];
    };
  expect(await kept("/wcs-client/remote-1.js")).toEqual(["remote-1.js", "public, max-age=31536000, immutable"]);
  expect(await kept("/wcs-client/own.js")).toEqual(["own", "no-cache"]);
});
it("Cloudflare でも、部品と接続の無い状態を渡す", async () => {
  vi.stubEnv("ORIGINS", "");
  const dir = site(),
    at = (name: string): string => join(dir, "worker", name);
  workerOf(dir, client(dir));
  expect(existsSync(at("public/wcs-client/remote-1.js"))).toBe(true);
  expect(readFileSync(at("public/rooms/board/state.still.js"), "utf8")).toContain(`from "./state.js"`);
  expect(readFileSync(at("public/_headers"), "utf8")).toMatch(/\/wcs-client\/\*\n {2}Cache-Control: public, max-age=31536000, immutable/);
  expect(readFileSync(at("index.js"), "utf8")).toContain(`parts: ${JSON.stringify(PARTS)}`);
});
it("Cloudflare でも、つながないページを今の値で描く", async () => {
  vi.stubEnv("ORIGINS", ORIGIN);
  const cloud = await Cloud.of(site()),
    a = (await cloud.dial("ann", "?kind=board&room=home")) as Page;
  await a.open();
  await a.set("title", "now");
  const { text } = await cloud.get("/boards/home", "ann");
  expect(text).toMatch(/<i [^>]*>drawn<\/i><b [^>]*>The now<\/b>/);
  expect(text).not.toContain("remote-url");
});
