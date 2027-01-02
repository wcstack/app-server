/** 1 ページに、いくつもの部屋と、ページだけの状態。 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { optionsOf } from "../src/open.js";
import { html, rules, SHAPE, SITE, table } from "./site.js";
import { dial, endAll, type Files, fails, files, get, item, ORIGIN, quiet, start } from "./support.js";
import { Cloud } from "./workers.js";

vi.mock("cloudflare:workers", () => import("./workers.js"));
beforeEach(() => void vi.stubEnv("ORIGINS", ORIGIN));
afterEach(async () => {
  await endAll();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const OWN = `<wcs-state src="./state.js" enable-ssr></wcs-state>`,
  board = (mount: string, room = "{board}"): string => `<wcs-state mount="${mount}" src="/rooms/board/state.js" room="${room}"></wcs-state>`,
  show = (...paths: string[]): string => paths.map((p) => `<i id="${p}" data-wcs="textContent: ${p}"></i>`).join(""),
  list = (m: string): string => `<ul><template data-wcs="for: ${m}.items"><li data-wcs="textContent: .text"></li></template></ul>`,
  MANY = html(`${OWN}${board("b")}<wcs-state room="other" src="/rooms/board/state.js" mount="o"></wcs-state><wcs-state mount="m" src="/rooms/me/state.js"></wcs-state><wcs-state mount="n" src="/rooms/all/state.js"></wcs-state>${show("tab", "both", "b.title", "o.title", "m.title", "n.title", "b.sync.state", "n.sync.state", "o.sync.user.at", "m.sync.user.id", "b.sync.search")}${list("b")}${list("o")}`);
const site = (more: Files = {}): string =>
  files({ ...SITE, "rooms/board/server.html": rules(table("card"), "title, files"), "pages/all/[board]/index.html": MANY, "pages/all/[board]/state.js": `export default { tab: "cards", get both() { return this["b.title"] + "+" + this["m.title"]; } };`, ...more });
/** ページに見えるもの。 */
const at = (text: string, path: string): string | undefined => new RegExp(`id="${path.replaceAll(".", "\\.")}"[^>]*>([^<]*)<`).exec(text)?.[1];
const fill = async (d: (user: string, query: string) => Promise<any>): Promise<void> => {
  for (const [query, title] of [["?kind=board&room=home", "HOME"], ["?kind=board&room=other", "OTHER"], ["?kind=me", "MINE"], ["?kind=all", "NEWS"]] as const) {
    const p = await d("ann", query);
    await p.open();
    await p.set("title", title);
    if (query.includes("board")) await p.add("items", item("1", `card of ${title}`));
  }
};
type Served = { get: (path: string, user?: string | null, init?: RequestInit) => ReturnType<typeof get>; dial: (user: string | null, query?: string) => Promise<any> };
const worlds: [string, (dir: string) => Promise<Served>][] = [
  ["Node", async (dir) => {
    const app = await start(dir);
    return { get: (...a) => get(app, ...a), dial: (u, q) => dial(app, u, q) };
  }],
  ["Cloudflare", async (dir) => {
    const c = await Cloud.of(dir);
    return { get: (...a) => c.get(...a), dial: (u, q) => c.dial(u, q) };
  }],
];
describe.each(worlds)("%s", (_name, serve) => {
  it("それぞれの部屋の値を集めて、1 度に描く。同じ種類の部屋も混ざらない", async () => {
    const app = await serve(site());
    await fill(app.dial);
    const { status, text } = await app.get("/all/home?q=a%20b", "ann");
    expect(status).toBe(200);
    expect(["tab", "both", "b.title", "o.title", "m.title", "n.title", "b.sync.state", "o.sync.user.at", "m.sync.user.id", "b.sync.search"].map((p) => at(text, p))).toEqual(["cards", "HOME+MINE", "HOME", "OTHER", "MINE", "NEWS", "connecting", "/rooms/board/other", "ann", "?q=a%20b"]);
    expect(text.indexOf("card of HOME</li>")).toBeLessThan(text.indexOf("card of OTHER</li>"));
    // （つなぐ先は、サーバーが書く。目印は残らない）
    expect([...text.matchAll(/<wcs-state[^>]*>/g)].map(([t]) => t)).toEqual([
      '<wcs-state src="/pages/all/~board/state.js" enable-ssr="">',
      '<wcs-state mount="b" src="/rooms/board/state.js" remote-url="/wcs-state?kind=board&amp;room=home" room="home">',
      '<wcs-state room="other" src="/rooms/board/state.js" remote-url="/wcs-state?kind=board&amp;room=other" mount="o">',
      '<wcs-state mount="m" src="/rooms/me/state.js" remote-url="/wcs-state?kind=me">',
      '<wcs-state mount="n" src="/rooms/all/state.js" remote-url="/wcs-state?kind=all">',
    ]);
    expect(text).not.toMatch(/wcs-[0-9a-f]{24}|#/);
    // （ブラウザーは、そのページだけの状態も読める）
    expect((await app.get("/pages/all/~board/state.js")).text).toContain('tab: "cards"');
  });
  it("同時に描いても、人の値は混ざらない", async () => {
    const app = await serve(site());
    for (const user of ["ann", "bob", "eve"]) {
      const p = await app.dial(user, "?kind=me");
      await p.open();
      await p.set("title", `of ${user}`);
    }
    const users = Array.from({ length: 12 }, (_, i) => ["ann", "bob", "eve"][i % 3]!),
      all = await Promise.all(users.map((u, i) => app.get(`/all/r${i % 4}`, u)));
    expect(all.map(({ text }) => [at(text, "m.title"), at(text, "both")])).toEqual(users.map((u) => [`of ${u}`, `first+of ${u}`]));
    expect(all.map(({ text }) => /kind=board&amp;room=(\w+)/.exec(text)![1])).toEqual(users.map((_, i) => `r${i % 4}`));
  });
  it("入れない部屋は、その部屋の status だけが言う", async () => {
    const app = await serve(site());
    await fill(app.dial);
    const { status, text } = await app.get("/all/closed", "ann");
    expect([status, at(text, "b.sync.state"), at(text, "b.title"), at(text, "o.title"), at(text, "m.title")]).toEqual([200, "refused", "first", "OTHER", "MINE"]);
    expect(text).not.toContain("card of HOME");
  });
  it("サインインしていない人には、入れる部屋だけ。どこにも入れなければ、サインインのページへ", async () => {
    const two = html(`${OWN}${board("b")}<wcs-state mount="m" src="/rooms/me/state.js"></wcs-state>${show("b.title")}`),
      app = await serve(site({ "pages/two/[board]/index.html": two, "pages/two/[board]/state.js": "export default {};" }));
    await fill(app.dial);
    const some = await app.get("/all/home");
    expect([some.status, at(some.text, "b.sync.state"), at(some.text, "b.title"), at(some.text, "n.title")]).toEqual([200, "signed-out", "first", "NEWS"]);
    const none = await app.get("/two/home");
    expect([none.status, none.headers.get("location")]).toEqual([303, "/sign-in"]);
    expect((await app.get("/two/closed", "ann")).status).toBe(200);
  });
  it("ページの状態そのものである部屋に入れなければ、ページごと断る", async () => {
    const main = html(`<wcs-state src="/rooms/board/state.js" room="{board}" enable-ssr></wcs-state><wcs-state mount="n" src="/rooms/all/state.js"></wcs-state>${show("title", "n.title")}`),
      app = await serve(site({ "pages/main/[board]/index.html": main }));
    await fill(app.dial);
    const { text } = await app.get("/main/home", "ann");
    expect([at(text, "title"), at(text, "n.title")]).toEqual(["HOME", "NEWS"]);
    expect((await app.get("/main/closed", "ann")).status).toBe(403);
    expect((await app.get("/main/home")).status).toBe(303);
    // （一つしか無い部屋も、断られたらページごと）
    const only = await serve(site({ "pages/only/[board]/index.html": html(`<wcs-state json="{}" enable-ssr></wcs-state>${board("b")}${show("b.title")}`) }));
    expect((await only.get("/only/closed", "ann")).status).toBe(403);
    expect(at((await only.get("/only/home", "ann")).text, "b.title")).toBe("first");
  });
  it("開けない部屋は offline になり、ほかは描かれる", async () => {
    const said = quiet(),
      late = await serve(site({ "rooms/all/access.js": `export default { authenticate: () => ({ user: { id: "a" } }), room: false, profile(u) { if (u?.id) throw new Error("no profile"); return {}; }, ${SHAPE} };` })),
      { status, text } = await late.get("/all/home", "ann");
    expect([status, at(text, "n.sync.state"), at(text, "b.sync.state")]).toEqual([200, "offline", "connecting"]);
    expect(said.join()).toContain("no profile");
  });
  it("初めて来たブラウザーは、ブラウザーごとの部屋がいくつあっても、クッキーは一つ", async () => {
    const own = (days: string): string => `export default { mode: "single", authenticate: false,${days} ${SHAPE} };`,
      app = await serve(
        site({
          "rooms/me/access.js": own(""),
          "rooms/too/access.js": own(" days: 30,"),
          "rooms/too/state.js": SITE["rooms/me/state.js"]!,
          "rooms/too/server.html": rules(table("too")),
          "pages/index.html": html(`${OWN}<wcs-state mount="t" src="/rooms/too/state.js"></wcs-state><wcs-state mount="m" src="/rooms/me/state.js"></wcs-state>${show("t.sync.user.id", "m.sync.user.id", "t.title")}`),
          "pages/state.js": "export default {};",
        }),
      ),
      first = await app.get("/", null, { headers: { cookie: "a=1; wcs_single=bad" } }),
      [cookie, ...rest] = first.headers.get("set-cookie")!.split("; "),
      again = await app.get("/", null, { headers: { cookie: cookie! } });
    expect(rest).toContain("Max-Age=2592000");
    expect(at(first.text, "t.sync.user.id")).toMatch(/\w/);
    expect(at(first.text, "m.sync.user.id")).toBe(at(first.text, "t.sync.user.id"));
    expect(["t.sync.user.id", "m.sync.user.id"].map((p) => at(again.text, p))).toEqual(["t.sync.user.id", "m.sync.user.id"].map((p) => at(first.text, p)));
  });
});
it("部屋の値は、手前の Worker からしか聞けない", async () => {
  const node = await start(site());
  expect((await get(node, "/wcs-values?kind=board&room=home", "ann")).status).toBe(404);
  const c = await Cloud.of(site());
  expect((await c.get("/wcs-values?kind=board&room=home", "ann")).status).toBe(404);
  await c.get("/all/home", "ann");
  const ask = (path: string, user?: string) => c.cell("board.home").fetch(new Request(`http://localhost:3000${path}`, { headers: { host: "localhost:3000", ...(user ? { cookie: `user=${user}` } : {}) } }));
  expect((await ask("/wcs-values?kind=board&room=home", "ann")).status).toBe(200);
  expect((await ask("/wcs-values?kind=board&room=home")).status).toBe(401);
  expect((await ask("/wcs-values?kind=board&room=closed", "ann")).status).toBe(403);
  expect((await ask("/wcs-values?kind=all", "ann")).status).toBe(403);
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect((await ask("/wcs-values?kind=board&room=other", "ann")).status).toBe(500);
});
it("始まるときに見る", async () => {
  const bad = (body: string, more: Files = {}): Promise<string> => fails(async () => void (await createApp(optionsOf(site({ "pages/x/index.html": html(body), ...more }), true))));
  const me = '<wcs-state mount="m" src="/rooms/me/state.js"></wcs-state>';
  for (const [body, why, more] of [
    [me, /pages\/x\/index\.html: mount= is a place in the page's state, and there is none/],
    [`<wcs-state json="{}"></wcs-state><wcs-state src="/rooms/me/state.js"></wcs-state>`, /a page has one state, and the others have a place in it: mount=/],
    [`<wcs-state json="{}"></wcs-state><template>${me}</template>`, /is in a <template>/],
    [`<wcs-state json="{}"></wcs-state>${me.replace("src", 'remote-url="/x" src')}`, /remote-url is written by the server/],
    [`<wcs-state json="{}"></wcs-state>${me.replace("src", 'room="a" src')}`, /there is only one for who asks/],
    [OWN, /there is no pages\/x\/state\.js/],
    [OWN.replace("src", 'room="a" src'), /is no room's/, { "pages/x/state.js": "export default {};" }],
    [OWN, /no default export/, { "pages/x/state.js": "export const a = 1;" }],
    [OWN, /a page's own state is shared with nobody/, { "pages/x/state.js": "export default { $remote: { paths: ['a'] }, a: 1 };" }],
    [OWN, /it is one file/, { "pages/x/state.js": 'import "./y.js";\nexport default {};' }],
  ] as [string, RegExp, Files?][])
    expect(await bad(body, more)).toMatch(why);
});
it("ページだけの状態は、部屋が無くても描かれる。そこへサインインしに行ける", async () => {
  const app = await start(site({ "pages/sign-in/index.html": html(`${OWN}${show("hint")}`), "pages/sign-in/state.js": `export default { hint: "who are you?" };` }));
  const { status, text, headers } = await get(app, "/sign-in");
  expect([status, at(text, "hint"), headers.get("set-cookie")]).toEqual([200, "who are you?", null]);
  expect((await get(app, "/boards/home")).headers.get("location")).toBe("/sign-in");
});
it("app.js の authenticate は、1 枚のページに 1 度だけ聞かれる。部屋ごとに、自分の user を持つ", async () => {
  let asked: string[] = [];
  const dir = site({ "rooms/board/access.js": SITE["rooms/board/access.js"]!.replace("(user, params) => (", "(user, params) => ((user.in = (user.in ?? '') + params.get('room')), ").replace("role: u.role", "role: u.in") , "pages/all/[board]/index.html": MANY.replace("</body>", `${show("b.sync.user.role", "o.sync.user.role")}</body>`) }),
    options = optionsOf(dir, true),
    app = await start(dir, {
      load: async (path) => {
        const m = await options.load(path);
        return path === "app.js" ? { ...m, authenticate: (req: Request) => (asked.push(req.url), m.authenticate(req)) } : m;
      },
    });
  asked = [];
  const { text } = await get(app, "/all/home?x=1", "ann");
  expect(asked).toEqual(["http://localhost:3000/"]);
  expect([at(text, "b.sync.user.role"), at(text, "o.sync.user.role")]).toEqual(["home", "other"]);
  asked = [];
  await get(app, "/all/home", "ann");
  expect(asked.length).toBe(1);
});
