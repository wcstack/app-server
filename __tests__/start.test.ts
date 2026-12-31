import { afterEach, describe, expect, it, vi } from "vitest";
import { sqlOf } from "../src/app.js";
import { optionsOf, originsOf } from "../src/open.js";
import { ACCESS, ALONE, endAll, fails, files, type Files, get, quiet, RULES, SQLITE, start, STATE } from "./support.js";

afterEach(async () => {
  await endAll();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
const why = (more: Files): Promise<string> => fails(() => start(files(more)));
const html = (text: string): Promise<string> => why({ "server.html": text });

describe("始まらないとき", () => {
  it("server.html の間違いは、何が違うかを言って止まる", async () => {
    expect(await html(SQLITE)).toMatch(/one <wcs-state src/);
    expect(await html(RULES.replace('src="./state.js"', "") + SQLITE)).toMatch(/one <wcs-state src/);
    expect(await html(`${RULES}${RULES}${SQLITE}`)).toMatch(/one <wcs-state src/);
    expect(await html('<wcs-state src="./state.js"></wcs-state>')).toMatch(/one <wcs-server-access src/);
    expect(await html(`${RULES}<wcs-server-sqlit></wcs-server-sqlit>`)).toMatch(/<wcs-server-sqlit> is not a server component/);
    expect(await html(`${RULES}<constructor></constructor>`)).toMatch(/<constructor> is not a server component/);
    expect(await html(RULES + SQLITE.replace("table=", "tabel="))).toMatch(/has no "tabel"/);
    expect(await html(`${RULES}${SQLITE} forgotten`)).toMatch(/"forgotten" is no tag/);
    expect(await html(RULES + SQLITE.replace("</wcs-server-sqlite>", "") + '<wcs-server-env name="A"></wcs-server-env>')).toMatch(/has another tag in it/);
    expect(await html(RULES + SQLITE.replace("rows: items", "rows: items|not"))).toMatch(/filters and modifiers/);
    expect(await html(RULES + SQLITE.replace("rows: items", "row: items"))).toMatch(/data-wcs="row: items".*not declared/);
    expect(await html(`${RULES}<!-- a comment --> ${SQLITE}`)).toBe("");
  });
  it("だれも保存しない共有パスは、そう書いていなければ止まる", async () => {
    const rules = (unsaved: string): string => RULES.replace('unsaved="title"', unsaved);
    expect(await html(rules("") + SQLITE)).toMatch(/"title" is shared and nothing keeps it/);
    expect(await html(rules('unsaved="title, items"') + SQLITE)).toMatch(/"items" is not a shared path that nothing keeps/);
    expect(await html(RULES)).toMatch(/"items" is shared and nothing keeps it/);
  });
  it("access.js・state.js・index.html の間違い", async () => {
    expect(await why({ "access.js": ALONE.replace("shape:", "shap:") })).toMatch(/shape/);
    expect(await why({ "access.js": ALONE.replace("write:", "wirte:") })).toMatch(/"wirte" is not read here/);
    expect(await why({ "state.js": "export const a = 1;" })).toMatch(/no default export/);
    expect(await why({ "index.html": "<p>no body</p>" })).toMatch(/no <body>/);
    expect(await why({ "index.html": '<body><wcs-state src="./state.js" enable-ssr></wcs-state><b data-wcs="textContent title"></b></body>' })).toMatch(/index\.html: /);
  });
  it("自分の住所が、ほかと重なる", async () => {
    const door = (url: string): string => `${RULES}${SQLITE}<wcs-server-directory path="./manuals" url="${url}" accept=".txt" data-wcs="files: manuals"></wcs-server-directory>`,
      state = STATE.replace("title:", "manuals: [], title:"),
      dir = (url: string, access = ALONE): Promise<string> => why({ "server.html": door(url), "manuals/a.txt": "a", "state.js": state, "access.js": access });
    expect(await dir("/manuals")).toBe("");
    for (const url of ["/", "manuals", "/a/b", "/wcs-state", "/wcs-health"]) expect(await dir(url), url).toMatch(/an address of its own/);
    const routes = (path: string, fn = "() => new Response()"): string => ALONE.replace("write:", `routes: { "${path}": ${fn} }, write:`);
    expect(await dir("/manuals", routes("/sign-in"))).toBe("");
    for (const path of ["/manuals", "/manuals/x", "/", "/wcs-state", "sign-in", "/a b"]) expect(await dir("/manuals", routes(path)), path).toMatch(/access: routes/);
    expect(await dir("/manuals", routes("/sign-in", "1"))).toMatch(/with a function/);
  });
  it("外から届くサーバーには、自分の住所（ORIGINS）が要る", () => {
    expect(originsOf(undefined, "127.0.0.1", 3000)).toEqual(["http://localhost:3000", "http://127.0.0.1:3000"]);
    expect(originsOf("https://a.example, https://b.example", "0.0.0.0", 3000)).toEqual(["https://a.example", "https://b.example"]);
    expect(() => originsOf(undefined, "0.0.0.0", 3000)).toThrow(/ORIGINS is needed/);
  });
});

describe("表は、start では変えない", () => {
  it("無ければ、要る SQL を言って止まる。何も作らない", async () => {
    const dir = files(),
      made = "CREATE TABLE item (id text, text text, done boolean, PRIMARY KEY (id))";
    const say = await fails(() => start(dir, { develop: false }));
    expect(say).toContain("Nothing was changed");
    expect(say).toContain(made);
    expect(await sqlOf(optionsOf(dir, false))).toEqual([{ path: "./data/app.db", sql: ["PRAGMA journal_mode = WAL", made] }]);
    // dev が作れば、start でも動く
    await start(dir);
    await endAll();
    expect(await fails(() => start(dir, { develop: false }))).toBe("");
    expect(await sqlOf(optionsOf(dir, false))).toEqual([{ path: "./data/app.db", sql: [] }]);
  });
  it("足りない索引は、知らせるだけ", async () => {
    const dir = files();
    await start(dir);
    await endAll();
    const more = files({ "server.html": RULES + SQLITE.replace("columns=", 'index="text; done, text" columns=').replace("./data/app.db", "./data/app.db") });
    expect((await sqlOf(optionsOf(more, false)))[0]!.sql.slice(2)).toEqual(["CREATE INDEX item_text ON item (text, id)", "CREATE INDEX item_done_text ON item (done, text, id)"]);
    const said = quiet("warn"),
      { copyFileSync } = await import("node:fs");
    copyFileSync(`${dir}/data/app.db`, `${more}/data/app.db`);
    expect(await fails(() => start(more, { develop: false }))).toBe("");
    expect(said.join()).toMatch(/there is no such index: CREATE INDEX item_text/);
  });
});

describe("ページ", () => {
  it("サーバーが描き、server.html と access.js は渡さない", async () => {
    const app = await start(files({ "public/a b.css": "b{}", "public/.env": "SECRET", "public/sub/x.js": "1", "secret.txt": "SECRET" }));
    const page = await get(app, "/", "ann");
    expect(page.status).toBe(200);
    expect(page.text).toMatch(/<b [^>]*>first<\/b>/);
    expect(page.headers.get("cache-control")).toBe("no-store");
    for (const path of ["/server.html", "/access.js", "/index.html", "/data/app.db", "/secret.txt", "/.env", "/../secret.txt", "/%2e%2e/secret.txt", "/..%2fsecret.txt", "/nothing", "/sub"])
      expect((await get(app, path, "ann")).status, path).toBe(404);
    const js = await get(app, "/state.js");
    expect([js.status, js.headers.get("content-type"), js.text]).toEqual([200, "text/javascript; charset=utf-8", STATE]);
    expect((await get(app, "/state.js", null, { headers: { "if-none-match": js.headers.get("etag")! } })).status).toBe(304);
    expect((await get(app, "/a%20b.css")).text).toBe("b{}");
    expect((await get(app, "/sub/x.js", null, { method: "HEAD" })).text).toBe("");
    expect((await get(app, "/state.js", null, { method: "POST" })).status).toBe(405);
  });
  it("dev では後から置いたファイルも渡し、start では渡さない", async () => {
    const { writeFileSync, rmSync } = await import("node:fs"),
      dir = files({ "public/a.txt": "a" }),
      app = await start(dir);
    writeFileSync(`${dir}/public/b.bin`, "b");
    expect((await get(app, "/b.bin")).headers.get("content-type")).toBe("application/octet-stream");
    rmSync(`${dir}/public/b.bin`);
    expect((await get(app, "/b.bin")).status).toBe(404);
    const fixed = await start(dir, { develop: false, ...{ file: optionsOf(dir, false).file } });
    writeFileSync(`${dir}/public/c.txt`, "c");
    expect((await get(fixed, "/c.txt")).status).toBe(404);
  });
  it("サインインしていない人は sign-in へ。無ければ 401。入れない部屋は 403", async () => {
    const app = await start(files());
    expect((await get(app, "/")).status).toBe(401);
    const to = await start(files({ "server.html": RULES.replace("unsaved", 'sign-in="/sign-in.html" unsaved') + SQLITE, "public/sign-in.html": "" }));
    const r = await get(to, "/");
    expect([r.status, r.headers.get("location")]).toEqual([303, "/sign-in.html"]);
    const rooms = await start(files({ "access.js": ACCESS, "server.html": RULES + SQLITE.replace("table=", "shared table=") }));
    expect((await get(rooms, "/", "ann")).status).toBe(403);
    expect((await get(rooms, "/?room=home", "ann")).status).toBe(200);
  });
  it("このサイトの名前でない Host には答えない。動いているかには、だれにでも答える", async () => {
    const app = await start(files());
    const at = (path: string, host: string) => get(app, path, "ann", { headers: { host } });
    expect((await at("/", "evil.example")).status).toBe(421);
    expect((await at("/state.js", "evil.example")).status).toBe(421);
    expect((await at("/wcs-health", "10.0.0.1:3000")).text).toBe("ok");
    await app.end();
    expect((await at("/wcs-health", "x")).status).toBe(503);
    expect((await at("/", "localhost:3000")).status).toBe(503);
  });
  it("アプリの住所（routes）: 書き換えは、このサイトのページからだけ", async () => {
    const access = ALONE.replace("write:", `routes: { "/hello": async (req) => new Response(req.method + (await req.text())), "/boom": () => { throw new Error("secret"); } }, write:`),
      app = await start(files({ "access.js": access }));
    expect((await get(app, "/hello")).text).toBe("GET");
    expect((await get(app, "/hello", null, { method: "POST", body: "x" })).status).toBe(403);
    expect((await get(app, "/hello", null, { method: "POST", body: "x", headers: { origin: "https://evil.example" } })).status).toBe(403);
    expect((await get(app, "/hello", null, { method: "POST", body: "x", headers: { origin: "http://localhost:3000" } })).text).toBe("POSTx");
    const said = quiet(),
      r = await get(app, "/boom");
    expect([r.status, r.text]).toEqual([500, ""]);
    expect(said.join()).toMatch(/secret/);
  });
});
