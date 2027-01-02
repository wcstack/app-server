/** ページを文書として: <head> の束縛、app.html、スクリプトの要らないフォーム、覚えておいてよいページ。 */
import { afterEach, expect, it, vi } from "vitest";
import { Pace } from "../src/pace.js";
import { framed } from "../src/pages.js";
import { APP, html, rules, SITE, table } from "./site.js";
import { dial, endAll, type Files, fails, files, get, ORIGIN, quiet, start } from "./support.js";
import { Cloud } from "./workers.js";

afterEach(async () => {
  await endAll();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
const SHAPE = `shape: (t) => ({ title: t.text(50), items: t.list({ id: t.text(20), text: t.text(50), done: t.flag() }, 50) }), write: ["title", "items"]`;
/** `put` は、受け取ったものをそのまま題に書く。 */
const COMMANDS = `commands: {
  put: { args: (t) => [t.text(20), t.maybe(t.integer(1, 9)), t.flag()], allow: true, run(state, { args }) { state.title = JSON.stringify(args); } },
  card: { args: (t) => [{ name: t.text(9), kind: t.oneOf("a", 2), tags: t.list(t.id(5), 3) }], allow: true, run(state, { args }) { state.title = JSON.stringify(args[0]); } },
  no: { args: (t) => [], allow: ({ user }) => user.id === "ann" || "only ann", run(state, { refuse }) { refuse("not today"); } },
  broken: { args: (t) => [t.number()], allow: true, run() {} },
}`;
const access = (more = ""): string => `export default { room: (user, p) => (p.get("room") === "closed" ? null : p.get("room")), ${SHAPE}, ${COMMANDS}${more} };`;
const PUT = `<form method="post"><input name="text" data-wcs="value: draft"><input name="n"><input type="checkbox" name="on"><button name="wcs-command" value="put(text, n, on)">put</button><button name="wcs-command" value="no">no</button></form>`;
const page = (body: string, head = ""): string => `<!DOCTYPE html><html><head>${head}</head><body><wcs-state src="/rooms/board/state.js" room="{board}" enable-ssr></wcs-state><p data-wcs="textContent: sync.error"></p><b data-wcs="textContent: title"></b>${body}</body></html>`;
const STATE = `export default { $remote: { paths: ["title", "items"], status: "sync" }, $listKeys: { items: "id" }, title: "first", items: [], sync: null, draft: "", get heading() { return "The " + this.title; } };`;
const AT = "pages/boards/[board]/index.html";
const site = (more: Files = {}): string => files({ ...SITE, "rooms/board/server.html": rules(table("card")), "rooms/board/state.js": STATE, "rooms/board/access.js": access(), [AT]: page(PUT), "pages/boards/first/index.html": null, "pages/boards/[board]/print/index.html": null, ...more });
const refused = async (more: Files): Promise<string> => fails(async () => void (await start(site(more))));
const form = (fields: Record<string, string | string[]>, headers: Record<string, string> = {}): RequestInit => ({
  method: "POST",
  body: new URLSearchParams(Object.entries(fields).flatMap(([k, v]) => [v].flat().map((x) => [k, x]))).toString(),
  headers: { origin: ORIGIN, "content-type": "application/x-www-form-urlencoded", ...headers },
});
const b = (text: string): string | undefined => /<b [^>]*>(.*?)<\/b>/.exec(text)?.[1]?.replaceAll("&quot;", '"');
const error = (text: string): string | undefined => /<p [^>]*>(.*?)<\/p>/.exec(text)?.[1];

it("<head> の束縛を、本文と同じ値で描く。ほかは書かれたまま", async () => {
  const head = `<meta charset="utf-8"><title data-wcs="textContent: heading">x</title><!-- as it is --><meta property="og:title" data-wcs="attr.content: heading"><script>if (1 < 2) {}</script>`,
    app = await start(site({ [AT]: page("", head) })),
    a = await dial(app, "ann", "?kind=board&room=home");
  await a.open();
  await a.set("title", `<"A" & B>`);
  const { text } = await get(app, "/boards/home", "ann");
  expect(text).toContain(`<head><meta charset="utf-8"><title data-wcs="textContent: heading">The &lt;"A" &amp; B&gt;</title><!-- as it is --><meta property="og:title" data-wcs="attr.content: heading" content="The <&quot;A&quot; &amp; B>"><script>if (1 < 2) {}</script></head><body>`);
  expect(text).not.toContain("<!--wcs-");
  expect((await get(app, "/boards/other", "ann")).text).toContain(">The first</title>");
});
it("一ページのアプリでも、<head> を描く", async () => {
  const app = await start(files({ "index.html": `<html><head><title data-wcs="textContent: title"></title></head><body><wcs-state src="./state.js" enable-ssr></wcs-state></body></html>` }));
  expect((await get(app, "/", "ann")).text).toContain(">first</title></head><body>");
});
it("<head> に書けないものは、始まるときに断る", async () => {
  for (const [head, why] of [
    ["<title>{{ title }}</title>", /\{\{ \}\} is not read in <head>/],
    [`<template data-wcs="for: items"><meta></template>`, /no lists and no branches/],
    [`<template><meta data-wcs="attr.content: title"></template>`, /no lists and no branches/],
    [`<meta data-wcs="attr.content: title|nothing">`, /pages\/boards\/\[board\]\/index\.html: /],
  ] as const)
    expect(await refused({ [AT]: page("", head) })).toMatch(why);
  expect(await refused({ [AT]: page("").replace("<html>", `<html data-wcs="attr.lang: title">`) })).toMatch(/<html data-wcs>/);
});

const OUTER = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Site</title><meta name="description" content="the site"><link rel="canonical" href="/"><style>a{}</style></head><body><nav>menu</nav><main><slot></slot></main></body></html>`;
it("<body> の無いページは app.html に入り、あるページはそのまま", async () => {
  const app = await start(
    site({
      "app.html": OUTER,
      [AT]: `<!-- a note -->\n<title data-wcs="textContent: heading"></title><meta NAME="Description" content="a board">\n<wcs-state src="/rooms/board/state.js" room="{board}" enable-ssr></wcs-state><b data-wcs="textContent: title"></b>\n`,
      "pages/sign-in/index.html": `<h1>Sign in</h1>`,
      "pages/404.html": `<title>Gone</title>\nnothing here`,
    }),
  );
  const { text } = await get(app, "/boards/home", "ann");
  expect(text).toMatch(/^<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><link rel="canonical" href="\/"><style>a\{\}<\/style><title [^>]*>The first<\/title>\n<meta NAME="Description" content="a board">\n<\/head><body><nav>menu<\/nav><main>/);
  expect(text).toMatch(/>first<\/b><\/main><\/body><\/html>$/);
  expect((await get(app, "/sign-in")).text).toContain("<title>Site</title><meta name=\"description\" content=\"the site\"><link rel=\"canonical\" href=\"/\"><style>a{}</style></head><body><nav>menu</nav><main><h1>Sign in</h1></main>");
  const gone = await get(app, "/nothing", "ann");
  expect([gone.status, gone.text]).toEqual([404, expect.stringContaining("<title>Gone</title>\n</head><body><nav>menu</nav><main>nothing here</main>")]);
  expect((await get(app, "/", "ann")).text).toMatch(/^<!DOCTYPE html><html><head><title>home<\/title><\/head><body><wcs-/);
  expect((await get(app, "/app.html", "ann")).status).toBe(404);
});
it("app.html の入れ方: 先に立つ一覧、同じものは一つ、頭だけのページ", () => {
  const into = (page: string, outer = OUTER): string => framed(outer, page, "p")!;
  expect(into(`<template data-wcs="for: items"><li></li></template><p>x</p>`)).toContain(`<main><template data-wcs="for: items"><li></li></template><p>x</p></main>`);
  expect(into(`<link rel="canonical" href="/b"><link rel="icon" href="/i"><base href="/x">`)).toMatch(/<title>Site<\/title><meta name="description" content="the site"><style>a\{\}<\/style><link rel="canonical" href="\/b">\n<link rel="icon" href="\/i">\n<base href="\/x">\n<\/head><body><nav>menu<\/nav><main><\/main>/);
  expect(into(`<meta charset="x"><meta itemprop="y">`)).toMatch(/<head><title>/);
  expect(into("")).toBe(OUTER.replace("<slot></slot>", ""));
  expect(framed(OUTER, html("x"), "p")).toBe(null);
  const no = (page: string, outer?: string): Promise<string> => fails(() => into(page, outer));
  return Promise.all([
    expect(no("<p>x</p><title>late</title>")).resolves.toMatch(/p: <title> comes before/),
    expect(no("x", OUTER.replace("<slot></slot>", ""))).resolves.toMatch(/app\.html: one <slot>/),
    expect(no("x", OUTER.replace("<nav>", "<slot></slot><nav>"))).resolves.toMatch(/app\.html: one <slot>/),
    expect(no("x", OUTER.replace("<slot></slot>", "<template><slot></slot></template>"))).resolves.toMatch(/app\.html: one <slot>/),
    expect(no("x", "<slot></slot>")).resolves.toMatch(/app\.html: no <head>/),
  ]);
});
it("だれも使わない app.html と、描くもののある 404.html は、始まるときに断る", async () => {
  expect(await refused({ "app.html": OUTER })).toMatch(/app\.html: no page goes into it/);
  expect(await refused({ "app.html": OUTER.replace("menu", `<i data-wcs="textContent: title"></i>`), "pages/404.html": "gone" })).toMatch(/404\.html: it is sent as it is/);
  expect(await refused({ [AT]: "<p>no body</p>" })).toMatch(/no <body>/);
});

it("スクリプトの要らないフォーム: shape の型で読み、コマンドをして、同じページへ戻す", async () => {
  const app = await start(site()),
    put = async (fields: Record<string, string>) => {
      const r = await get(app, "/boards/home?a=1", "ann", form({ "wcs-command": "put(text, n, on)", ...fields }));
      expect([r.status, r.headers.get("location")]).toEqual([303, "/boards/home?a=1"]);
      return b((await get(app, "/boards/home", "ann")).text);
    };
  expect(await put({ text: "a\r\nb", n: " 5 ", on: "on" })).toBe(String.raw`["a\nb",5,true]`);
  expect(await put({ text: "", n: "" })).toBe(`["",null,false]`);
  expect(await put({ text: "x", on: "false" })).toBe(`["x",null,false]`);
  expect(b((await get(app, "/boards/other", "ann")).text)).toBe("first");
});
it("一つの引数が、いくつもの欄からなる", async () => {
  const fields = `<form method="post"><input name="c.name"><select name="c.kind"></select><input name="c.tags"><input type="hidden" name="wcs-command" value="card(c)"></form>`,
    app = await start(site({ [AT]: page(fields) }));
  expect((await get(app, "/boards/home", "ann", form({ "wcs-command": "card(c)", "c.name": "n", "c.kind": "2", "c.tags": ["x", "y"] }))).status).toBe(303);
  expect(b((await get(app, "/boards/home", "ann")).text)).toBe(`{"name":"n","kind":2,"tags":["x","y"]}`);
  const no = await get(app, "/boards/home", "ann", form({ "wcs-command": "card(c)", "c.name": "n", "c.kind": "3" }));
  expect([no.status, error(no.text)]).toEqual([422, expect.stringMatching(/^c\.kind/)]);
});
it("断られたら、理由と、書いたものを残したページを返す", async () => {
  const app = await start(site()),
    ask = (fields: Record<string, string>, user = "ann") => get(app, "/boards/home", user, form(fields)),
    long = await ask({ "wcs-command": "put(text, n, on)", text: `"${"x".repeat(30)}`, n: "3" });
  expect([long.status, long.headers.get("cache-control"), error(long.text)]).toEqual([422, "no-store", expect.stringMatching(/^text: /)]);
  expect(long.text).toContain(`name="text" data-wcs="value: draft" value="&quot;${"x".repeat(30)}"`);
  expect(error((await ask({ "wcs-command": "put(text, n, on)", text: "", n: "many" })).text)).toMatch(/^n: /);
  expect(error((await ask({ "wcs-command": "put(text, n, on)", n: "1" })).text)).toMatch(/^text: /);
  expect(error((await ask({ "wcs-command": "no" })).text)).toBe("not today");
  expect(error((await ask({ "wcs-command": "no" }, "bob")).text)).toBe("only ann");
  // （計算する値は、読みも書きもしない。行の中の欄は、行のまま）
  const odd = await start(site({ "rooms/board/state.js": STATE.replace('draft: "",', 'draft: "", get worked() { return this.sync.user.id; }, set worked(v) {},'), [AT]: page(PUT.replace("value: draft", "value: worked").replace('name="n"', 'name="n" data-wcs="value: items.0.text"')) })),
    kept = await get(odd, "/boards/home", "ann", form({ "wcs-command": "put(text, n, on)", text: "t", n: "x" }));
  expect([kept.status, error(kept.text)]).toEqual([422, expect.stringMatching(/^n: /)]);
  expect(kept.text).toContain('data-wcs="value: worked" value="ann"');
  // （だれの状態にも残らない）
  expect(error((await get(app, "/boards/home", "ann")).text)).toBe("");
  const plain = await start(site({ "rooms/board/state.js": STATE.replace(', status: "sync"', ""), [AT]: page(PUT).replace("sync.error", "title") })),
    told = await get(plain, "/boards/home", "ann", form({ "wcs-command": "no" }));
  expect([told.status, told.text]).toEqual([422, "not today"]);
});
it("フォームにも、ページと同じ境界がある", async () => {
  const app = await start(site()),
    at = async (path: string, user: string | null, init: RequestInit) => (await get(app, path, user, init)).status,
    ask = form({ "wcs-command": "no" });
  expect(await at("/boards/home", "ann", form({ "wcs-command": "no" }, { origin: "https://other.example" }))).toBe(403);
  expect(await at("/boards/home", "ann", { ...ask, headers: { "content-type": "application/x-www-form-urlencoded" } })).toBe(403);
  expect(await at("/boards/closed", "ann", ask)).toBe(403);
  expect(await at("/boards/home", null, ask)).toBe(303);
  // （コマンドではあっても、このページのフォームには無い）
  expect(await at("/boards/home", "ann", form({ "wcs-command": "broken(n)", n: "1" }))).toBe(400);
  expect(await at("/boards/home", "ann", form({}))).toBe(400);
  expect(await at("/boards/home", "ann", { ...ask, headers: { origin: ORIGIN } })).toBe(400);
  expect(await at("/boards/home", "ann", form({ "wcs-command": "no", x: "x".repeat(2 << 20) }))).toBe(413);
  expect(await at("/news", "ann", ask)).toBe(405);
  expect(await at("/nothing", "ann", ask)).toBe(405);
  expect(await at("/boards/home", "ann", { ...ask, method: "PUT" })).toBe(405);
});
it("いくつもの部屋のページでは、場所の名前でどの部屋かが決まる", async () => {
  const two = `<!DOCTYPE html><html><head></head><body><wcs-state json="{}" enable-ssr></wcs-state><wcs-state mount="red" src="/rooms/board/state.js" room="red"></wcs-state><wcs-state mount="red.x" src="/rooms/board/state.js" room="blue"></wcs-state><i data-wcs="textContent: red.x.sync.error"></i>
      <form method="post"><input name="t" data-wcs="value: red.x.draft"><input name="n" data-wcs="value: red.draft"><input name="f" data-wcs="attr.title: red.draft"><button name="wcs-command" value="red.x.put(t, n, f)"></button><button name="wcs-command" value="red.put(t, n, f)"></button></form></body></html>`,
    app = await start(site({ "pages/two/index.html": two.replaceAll("red.x", "blue") })),
    ask = (command: string, t = "t") => get(app, "/two", "ann", form({ "wcs-command": command, t }));
  expect((await ask("red.put(t, n, f)", "for red")).status).toBe(303);
  expect((await ask("blue.put(t, n, f)", "for blue")).status).toBe(303);
  expect(b((await get(app, "/boards/red", "ann")).text)).toContain("for red");
  expect(b((await get(app, "/boards/blue", "ann")).text)).toContain("for blue");
  const no = await ask("blue.put(t, n, f)", "y".repeat(21));
  expect(no.status).toBe(422);
  expect(no.text).toMatch(/<i [^>]*>t: /);
  expect(no.text).toContain(`data-wcs="value: blue.draft" value="${"y".repeat(21)}"`);
});
it("ブラウザーごとの部屋では、初めてのフォームもそのブラウザーのものになる", async () => {
  const mine = `export default { mode: "single", authenticate: false, ${SHAPE}, ${COMMANDS} };`,
    app = await start(site({ "rooms/me/access.js": mine, "pages/index.html": page(PUT).replace("/rooms/board/", "/rooms/me/").replace(' room="{board}"', "").replace(' data-wcs="value: draft"', "") })),
    first = await get(app, "/", null, form({ "wcs-command": "put(text, n, on)", text: "mine" })),
    cookie = first.headers.get("set-cookie")!.split(";")[0]!;
  expect(first.status).toBe(303);
  expect(b((await get(app, "/", null, { headers: { cookie } })).text)).toContain("mine");
  expect(b((await get(app, "/")).text)).toBe("first");
  const no = await get(app, "/", null, form({ "wcs-command": "no" }));
  expect([no.status, no.headers.get("set-cookie") === null]).toEqual([422, false]);
});
it("書き間違えたフォームがあれば、始まらない", async () => {
  const f = (button: string, more = "", attrs = 'method="post"'): Files => ({ [AT]: page(`<form ${attrs}>${more}<button name="wcs-command" ${button}></button></form>`) });
  for (const [more, why] of [
    [f('value="nobody"'), /"nobody" is not in commands/],
    [f('value="toString"'), /"toString" is not in commands/],
    [f('value="put(a)"', '<input name="a">'), /"put" takes 3/],
    [f('value="put(a, b, c)"', '<input name="a">'), /no field name="b"/],
    [f('value="no("'), /a command and the fields it takes/],
    [f(""), /a command and the fields it takes/],
    [f('value="no" data-wcs="value: title"'), /cannot be a binding/],
    [f('value="no"', "", ""), /method="post"/],
    [f('value="no"', "", 'method="post" action="/x"'), /has no action=/],
    [{ [AT]: page(`<button name="wcs-command" value="no"></button>`) }, /in no <form>/],
    [{ "pages/sign-in/index.html": html(`<form method="post"><button name="wcs-command" value="no"></button></form>`) }, /the page's own state/],
    [{ "pages/desk/index.html": html(`<wcs-state json="{}"></wcs-state><form method="post"><button name="wcs-command" value="no"></button></form>`) }, /the page's own state/],
  ] as [Files, RegExp][])
    expect(await refused(more)).toMatch(why);
});
it("一覧の行の中のフォームも、一つの部屋のアプリのフォームも", async () => {
  const body = `<template data-wcs="for: items"><form method="post"><input name="text" type="hidden" data-wcs="value: .id"><input name="n" data-wcs="value: .text"><input name="on"><button name="wcs-command" value="put(text, n, on)"></button></form></template>`,
    app = await start(
      files({
        "index.html": page(body).replace("/rooms/board/state.js", "./state.js").replace(' room="{board}"', ""),
        "state.js": STATE,
        "access.js": `export default { authenticate: () => ({ user: { id: "x" } }), room: false, ${SHAPE}, ${COMMANDS} };`,
      }),
    );
  const a = await dial(app, null);
  await a.open();
  await a.add("items", { id: "i1", text: "t", done: false });
  expect((await get(app, "/")).text).toContain(`type="hidden" value="i1"`);
  expect((await get(app, "/", null, form({ "wcs-command": "put(text, n, on)", text: "i1", n: "1" }))).status).toBe(303);
  expect(b((await get(app, "/")).text)).toBe(`["i1",1,false]`);
});
it("Cloudflare では、フォームの頼みは部屋がする", async () => {
  vi.stubEnv("ORIGINS", ORIGIN);
  const c = await Cloud.of(site()),
    ask = (fields: Record<string, string>) => c.get("/boards/home", "ann", form(fields));
  expect((await ask({ "wcs-command": "put(text, n, on)", text: "there" })).status).toBe(303);
  expect(b((await c.get("/boards/home", "ann")).text)).toContain("there");
  const no = await ask({ "wcs-command": "put(text, n, on)", text: "z".repeat(21) });
  expect([no.status, error(no.text)]).toEqual([422, expect.stringMatching(/^text: /)]);
  expect(no.text).toContain("z".repeat(21));
  expect((await c.get("/wcs-command?kind=board&room=home", "ann", form({}))).status).toBe(405);
});
it("多すぎるものは、フォームでも待たされ、溜まりすぎれば断る", async () => {
  const pace = new Pace({ connection: 1, user: 10 }, (run) => run()),
    from = performance.now();
  for (let i = 0; i < 42; i++) expect(await pace.turn("ann", 1)).toBe(true);
  expect(performance.now() - from).toBeGreaterThan(150);
  expect(await pace.turn("ann", 9 << 20)).toBe(false);
  expect(await pace.turn("bob", 1)).toBe(true);
  vi.spyOn(Pace.prototype, "turn").mockResolvedValue(false);
  const r = await get(await start(site()), "/boards/home", "ann", form({ "wcs-command": "no" }));
  expect([r.status, error(r.text)]).toEqual([422, "too much at once: try again later"]);
});
it("だれのものでもないページと、ブラウザーごとのページだけが、戻ったときのために残る", async () => {
  quiet();
  const single = `export default { mode: "single", authenticate: false, ${SHAPE} };`,
    app = await start(site({ "app.js": APP })),
    kept = async (path: string, user?: string) => (await get(app, path, user)).headers.get("cache-control");
  expect(await kept("/sign-in")).toBe("private, no-cache");
  expect(await kept("/boards/home", "ann")).toBe("no-store");
  expect(await kept("/", "ann")).toBe("no-store");
  const open = await start(site({ "rooms/me/access.js": single }));
  expect((await get(open, "/")).headers.get("cache-control")).toBe("private, no-cache");
});
