/** エージェントのための入口（/mcp）。 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createStateHub } from "@wcstack/state/hub";
import type { App } from "../src/app.js";
import { toolsOf } from "../src/mcp.js";
import { ACCESS, ALONE, copyOf, dial, endAll, type Files, fails, files, item, ORIGIN, quiet, request, RULES, SQLITE, start, STATE, until } from "./support.js";
import { APP, SITE } from "./site.js";
import { Cloud } from "./workers.js";

afterEach(async () => {
  await endAll();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
const NOW = "2026-07-28",
  VERSION = "io.modelcontextprotocol/protocolVersion";
type Serves = { serve(req: Request): Promise<Response> };
const send = (a: Serves, body: unknown, user: string | null = "ann", headers: Record<string, string> = {}, query = ""): Promise<Response> =>
  a.serve(request(`/mcp${query}`, user, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body), headers }));
/** 2025-11-25 の頼み方。 */
const ask = async (a: Serves, method: string, params: object = {}, user: string | null = "ann", query = ""): Promise<any> => (await send(a, { jsonrpc: "2.0", id: 1, method, params }, user, {}, query)).json();
/** 道具を呼ぶ。断られたら、その理由の前に "no: "。 */
const use = async (a: Serves, name: string, args: unknown = {}, user = "ann", query = ""): Promise<any> => {
  const { result, error } = await ask(a, "tools/call", { name, arguments: args }, user, query);
  if (error) return `${error.code}: ${error.message}`;
  return result.isError ? `no: ${result.content[0].text}` : JSON.parse(result.content[0].text);
};

const COMMANDS = `{
  add: { args: (t) => [t.text(20), t.maybe(t.flag())], returns: (t) => t.text(20), allow: true,
    run(state, { user, args: [text, done], refuse }) {
      if (text === "bad") refuse("not that one");
      if (text === "broken") throw new Error("s3cret");
      const id = user.id + state.items.length;
      state.items = state.items.concat({ id, text, done: done ?? false });
      return id;
    } },
  clear: { allow: ({ user }) => user.id === "ann" || "only ann", run(state) { state.items = []; } },
  count: { allow: true, returns: (t) => t.integer(), run: (state) => state.items.length },
  hidden: { allow: true, run() {} },
}`;
const MCP = `{ about: "a list", read: { items: "what is to do" }, commands: {
  add: { about: "adds one", args: ["text", "done"] }, clear: { about: "removes all", effect: "destroys" }, count: { about: "how many", effect: "reads" } } }`;
const with_ = (access: string, mcp = MCP, commands = COMMANDS): string => access.replace("write:", `commands: ${commands}, mcp: ${mcp}, write:`);
const app = (mcp?: string, more: Files = {}): Promise<App> => start(files({ "access.js": with_(ALONE, mcp), ...more }));

describe("道具", () => {
  it("名前を挙げたものだけが、access.js の型のとおりに出る", async () => {
    const a = await app(),
      { result } = await ask(a, "tools/list");
    expect(result.tools.map((t: any) => t.name)).toEqual(["read", "add", "clear", "count"]);
    expect(result.tools[1]).toEqual({
      name: "add",
      description: "adds one",
      inputSchema: { type: "object", properties: { text: { type: "string", maxLength: 20 }, done: { anyOf: [{ type: "boolean" }, { type: "null" }] } }, required: ["text"], additionalProperties: false },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    });
    expect(result.tools.map((t: any) => [t.annotations.readOnlyHint, t.annotations.destructiveHint])).toEqual([[true, false], [false, false], [false, true], [true, false]]);
    expect(await use(a, "hidden")).toBe("-32602: no such tool");
  });
  it("引数のどの型も、JSON Schema になる", async () => {
    const all = "t.number(0, 1), t.integer(), t.id(), t.oneOf('a', 1), t.list(t.text(3), 2), t.fields({ a: t.text(), b: t.maybe({ c: t.flag() }) })",
      a = await app(`{ about: "x", commands: { all: { about: "x", args: ["a", "b", "c", "d", "e", "f"] } } }`, {
        "access.js": with_(ALONE, `{ about: "x", commands: { all: { about: "x", args: ["a", "b", "c", "d", "e", "f"] } } }`, `{ all: { args: (t) => [${all}], allow: true, run() {} } }`),
      }),
      { result } = await ask(a, "tools/list");
    expect(result.tools).toHaveLength(1);
    expect(result.tools[0].inputSchema.properties).toEqual({
      a: { type: "number", minimum: 0, maximum: 1 },
      b: { type: "integer" },
      c: { type: ["string", "integer"], maxLength: 64 },
      d: { enum: ["a", 1] },
      e: { type: "array", items: { type: "string", maxLength: 3 }, maxItems: 2 },
      f: {
        type: "object",
        properties: { a: { type: "string", maxLength: 1000 }, b: { anyOf: [{ type: "object", properties: { c: { type: "boolean" } }, required: ["c"], additionalProperties: false }, { type: "null" }] } },
        required: ["a"],
        additionalProperties: false,
      },
    });
  });
  it("エージェントのしたことが、表に入り、開いているページに出る。読むのは、共有しているもののうち挙げたものだけ", async () => {
    const a = await app(),
      page = await dial(a, "bob");
    await page.open();
    expect(await use(a, "add", { text: "milk" })).toBe("ann0");
    expect(await until(() => page.got.length)).toBe(true);
    expect((await page.open()).items).toEqual([item("ann0", "milk")]);
    expect(await use(a, "read")).toEqual({ me: { id: "ann" }, items: [item("ann0", "milk")] });
    expect(await use(a, "read", { only: [] })).toEqual({ me: { id: "ann" } });
    expect(await use(a, "count")).toBe(1);
    expect(await use(a, "clear")).toEqual({ done: true });
    expect(await use(a, "count")).toBe(0);
  });
  it("断られたら、ページと同じ理由を、引数の名前で聞く。中で起きたことは言わない", async () => {
    const a = await app(),
      said = quiet();
    expect(await use(a, "clear", {}, "bob")).toBe("no: only ann");
    expect(await use(a, "add", { text: "bad" })).toBe("no: not that one");
    expect(await use(a, "add", { text: "x".repeat(21) })).toMatch(/^no: text: not a text of 20/);
    expect(await use(a, "add", { text: "x", done: "yes" })).toMatch(/^no: done: not true or false/);
    expect(await use(a, "add", { text: null })).toMatch(/^no: text:/);
    expect(await use(a, "add", {})).toBe("no: text: missing");
    expect(await use(a, "add", { text: "x", owner: "bob" })).toBe('no: there is no "owner", only: text, done');
    expect(await use(a, "count", { constructor: 1 })).toBe('no: there is no "constructor", only: nothing');
    expect(await use(a, "add", ["x"])).toBe("-32602: arguments is an object");
    for (const only of ["items", ["title"], [1], [["items"]]]) expect(await use(a, "read", { only })).toBe("no: only: a list of: items");
    expect(said).toEqual([]);
    expect(await use(a, "add", { text: "broken" })).toBe("no: failed");
    expect(said.join()).toContain("s3cret");
    expect(await use(a, "count")).toBe(0);
  });
  it("部屋は、ページと同じく住所の ? で選ぶ。入れない部屋のものは見えない", async () => {
    const access = with_(ACCESS).replace('params.get("room")', '(params.get("room") === "a" || _user.id === "bob") && params.get("room")'),
      a = await start(files({ "access.js": access, "server.html": RULES + SQLITE.replace("columns=", 'room-column="room" columns=') }));
    await use(a, "add", { text: "in a" }, "ann", "?room=a");
    expect(await use(a, "count", {}, "bob", "?room=a")).toBe(1);
    expect(await use(a, "count", {}, "bob", "?room=b")).toBe(0);
    expect((await send(a, { jsonrpc: "2.0", id: 1, method: "tools/list" }, "ann", {}, "?room=b")).status).toBe(403);
  });
  it("呼び終えたエージェントは、つながりとして残らない", async () => {
    const state = { $remote: { paths: ["n"] }, n: 1 },
      access: any = { authenticate: () => null, room: false, shape: (t: any) => ({ n: t.integer() }), commands: { one: { allow: true, returns: (t: any) => t.integer(), run: () => 1 } } },
      hub = createStateHub(state, { access }),
      [read, one] = toolsOf({ about: "x", read: { n: "x" }, commands: { one: "x" } }, access, state);
    expect([await read!.run({}, hub, { id: 1 }), await one!.run({}, hub, { id: 1 })]).toEqual([{ me: { id: 1 }, n: 1 }, 1]);
    expect(hub.sessions.size).toBe(0);
  });
});

describe("pages/ と rooms/ のあるアプリ", () => {
  const list = { jsonrpc: "2.0", id: 1, method: "tools/list" };
  const agents = (mcp = MCP): Files => ({ ...SITE, "rooms/board/access.js": with_(SITE["rooms/board/access.js"]!, mcp) });
  it("住所が、部屋の種類と名前を言う。書いていない種類には、入口が無い", async () => {
    const a = await start(files(agents()));
    await use(a, "add", { text: "milk" }, "ann", "?kind=board&room=red");
    expect(await use(a, "count", {}, "bob", "?kind=board&room=red")).toBe(1);
    expect(await use(a, "count", {}, "bob", "?kind=board&room=blue")).toBe(0);
    expect((await use(a, "read", {}, "bob", "?kind=board&room=red")).me).toEqual({ id: "bob", role: "guest", at: "/rooms/board/red" });
    for (const [query, status] of Object.entries({ "": 404, "?room=red": 404, "?kind=nope&room=red": 404, "?kind=me": 404, "?kind=board&room=closed": 403, "?kind=board": 403 })) expect((await send(a, list, "ann", {}, query)).status, query).toBe(status);
    expect((await send(a, list, null, {}, "?kind=board&room=red")).status).toBe(401);
  });
  it("書き間違いは、どのファイルかを言う。住所は、ページとも分け合わない", async () => {
    expect(await fails(() => start(files(agents("{}"))))).toMatch(/^rooms\/board\/access\.js: mcp: about says/);
    expect(await fails(() => start(files({ ...agents(), "pages/mcp/index.html": "<html><body></body></html>" })))).toMatch(/pages\/mcp\/index\.html: something else is at \/mcp/);
    expect(await fails(() => start(files({ ...agents(), "app.js": APP.replace("routes: {", 'routes: { "/mcp": () => new Response(),') })))).toMatch(/app\.js: "\/mcp" is the address of mcp/);
    const a = await start(files({ ...SITE, "pages/mcp/index.html": "<html><body>mine</body></html>" }));
    expect(await (await a.serve(request("/mcp", "ann"))).text()).toContain("mine");
  });
  it("Cloudflare では、その種類のその部屋が答える", async () => {
    vi.stubEnv("ORIGINS", ORIGIN);
    const more = agents(),
      c = await Cloud.of(files({ ...more, "rooms/board/server.html": more["rooms/board/server.html"]!.replace('path="./data/{room}/files"', 'bucket-env="FILES"') }), { FILES: { get() {}, put() {} } }),
      at: Serves = { serve: (req) => c.worker.fetch(req) };
    expect(await use(at, "add", { text: "milk" }, "ann", "?kind=board&room=red")).toBe("ann0");
    expect(c.cell("board.red").rows("SELECT id, text FROM card")).toEqual([{ id: "ann0", text: "milk" }]);
    expect((await send(at, list, "ann", {}, "?kind=board&room=closed")).status).toBe(403);
    expect(c.cells.size).toBe(1);
  });
});

describe("だれが頼んでいるか", () => {
  const list = { jsonrpc: "2.0", id: 1, method: "tools/list" };
  it("知らない人は 401 で、鍵の送り方を聞く。ほかのサイトのページは、クッキーがあっても入れない", async () => {
    const a = await app(),
      r = await send(a, list, null);
    expect([r.status, r.headers.get("www-authenticate"), await r.text()]).toEqual([401, "Bearer", ""]);
    expect((await send(a, list, "ann", { origin: "https://evil.example" })).status).toBe(403);
    expect((await send(a, list, "ann", { origin: "null" })).status).toBe(403);
    expect((await send(a, list, "ann", { origin: ORIGIN })).status).toBe(200);
    for (const method of ["GET", "DELETE"]) expect((await a.serve(request("/mcp", "ann", { method }))).status).toBe(405);
  });
  it("書いていないアプリには、入口が無い", async () => {
    const a = await start(files());
    expect((await send(a, list)).status).toBe(405);
    expect((await a.serve(request("/mcp", "ann"))).status).toBe(404);
  });
  it("掲示板: 鍵はその人の代わりになり、エージェントだけを断る規則も書ける", async () => {
    vi.stubEnv("AGENT_TOKENS", '{"k-ann":"ann","k-bob":"bob"}');
    vi.stubEnv("SESSION_SECRET", "x".repeat(32));
    const a = await start(copyOf("board")),
      as = async (key: string, name: string, args = {}): Promise<any> => {
        const r = await send(a, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, null, { authorization: `Bearer ${key}` }, "?kind=board&room=red");
        return r.status === 200 ? (await r.json()).result.content[0].text : r.status;
      };
    expect(await as("k-bob", "addCard", { title: " " })).toBe("A card needs a title");
    const id = JSON.parse(await as("k-bob", "addCard", { title: "from an agent" }));
    expect(JSON.parse(await as("k-ann", "read", { only: ["cards"] }))).toEqual({ me: { id: "ann", role: "admin", board: "red", at: "/rooms/board/red" }, cards: [{ id, title: "from an agent", owner: "bob", done: false }] });
    expect(await as("k-ann", "clearDone")).toBe("An agent may not do this: ask a person");
    expect(await as("k-eve", "read")).toBe(401);
    expect(await as("constructor", "read")).toBe(401);
  });
});

describe("話し方", () => {
  const call = (params: object = {}, method = "tools/list"): object => ({ jsonrpc: "2.0", id: 7, method, params: { ...params, _meta: { [VERSION]: NOW } } }),
    heads = (method = "tools/list", more = {}): Record<string, string> => ({ "mcp-protocol-version": NOW, "mcp-method": method, ...more });
  it("2025 年の版: 握手をして、それからの頼みに答える", async () => {
    const a = await app();
    expect((await ask(a, "initialize", { protocolVersion: "2025-06-18" })).result).toEqual({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "wcs-app", version: "1" }, instructions: "a list" });
    expect((await ask(a, "initialize", { protocolVersion: "1999-01-01" })).result.protocolVersion).toBe("2025-11-25");
    expect((await send(a, { jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);
    expect(await ask(a, "ping")).toEqual({ jsonrpc: "2.0", id: 1, result: {} });
    expect((await ask(a, "resources/list")).error.code).toBe(-32601);
    expect((await send(a, { jsonrpc: "2.0", id: 1, method: "ping" }, "ann", { "mcp-protocol-version": "2020-01-01" })).status).toBe(400);
  });
  it("2026-07-28: 握手はなく、答えに版の決まりのものが付く", async () => {
    const a = await app(),
      get = async (body: object, headers: Record<string, string>): Promise<[number, any]> => {
        const r = await send(a, body, "ann", headers);
        return [r.status, await r.json()];
      };
    const [, { id, result }] = await get(call({}, "server/discover"), heads("server/discover"));
    expect([id, result.resultType, result.supportedVersions, result.cacheScope, result.instructions]).toEqual([7, "complete", [NOW], "private", "a list"]);
    expect((await get(call(), heads()))[1].result).toMatchObject({ resultType: "complete", cacheScope: "private", tools: [{ name: "read" }, {}, {}, {}] });
    const count = (await get(call({ name: "count" }, "tools/call"), heads("tools/call", { "mcp-name": `=?base64?${btoa("count")}?=` })))[1].result;
    expect(count).toMatchObject({ resultType: "complete", content: [{ type: "text", text: "0" }] });
    expect(count).not.toHaveProperty("ttlMs");
    expect((await get(call({}, "nope"), heads("nope")))[0]).toBe(404);
    expect((await get(call({ name: "nope" }, "tools/call"), heads("tools/call", { "mcp-name": "nope" })))[0]).toBe(400);
  });
  it("見出しと本文が違えば断る。間にいるものが、見出しで決めているかもしれないから", async () => {
    const a = await app();
    for (const headers of [{}, heads("ping"), heads("tools/list", { "mcp-protocol-version": "2025-11-25" })] as Record<string, string>[]) {
      const r = await send(a, call(), "ann", headers);
      expect([r.status, (await r.json()).error.code]).toEqual([400, -32020]);
    }
    expect((await send(a, call({ name: "clear" }, "tools/call"), "ann", heads("tools/call", { "mcp-name": "count" }))).status).toBe(400);
    const later = await send(a, { jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: { [VERSION]: "2030-01-01" } } });
    expect([later.status, (await later.json()).error]).toMatchObject([400, { code: -32022, data: { requested: "2030-01-01" } }]);
  });
  it("頼みでないものと、大きすぎるものは断る", async () => {
    const a = await app();
    for (const body of ["", "{", "null", "[]", "1", '{"id":1}', '{"jsonrpc":"2.0","id":1}', `[${JSON.stringify(call())}]`]) expect((await send(a, body)).status, body).toBe(400);
    expect((await send(a, " ".repeat((1 << 20) + 1))).status).toBe(413);
    expect((await ask(a, "tools/call", [] as any)).error.code).toBe(-32602);
  });
  it("部屋が開けないときは、中のことを言わずに失敗と答える", async () => {
    const a = await app(),
      said = quiet();
    await a.end(0);
    expect((await send(a, { jsonrpc: "2.0", id: 1, method: "ping" })).status).toBe(503);
    expect(said).toEqual([]);
  });
});

describe("書き間違い", () => {
  const no = (mcp: string, more: Files = {}): Promise<string> => fails(() => app(mcp, more));
  it("どれも、始まらずに言う", async () => {
    for (const [mcp, why] of Object.entries({
      "{}": /about says in words/,
      '{ about: "x" }': /read or commands/,
      '{ about: "x", raed: {} }': /"raed" is not read here/,
      '{ about: "x", read: { itmes: "x" } }': /"itmes" is not a shared path/,
      '{ about: "x", read: { left: "x" } }': /"left" is not a shared path/,
      '{ about: "x", read: { "items.text": "x" } }': /"items.text" is not a shared path/,
      '{ about: "x", read: { items: " " } }': /"items" says in words/,
      '{ about: "x", commands: { nope: "x" } }': /"nope" is not in commands/,
      '{ about: "x", commands: { toString: "x" } }': /"toString" is not in commands/,
      '{ about: "x", commands: { clear: true } }': /"clear" says in words/,
      '{ about: "x", commands: { clear: null } }': /"clear" says in words/,
      '{ about: "x", commands: { add: "x" } }': /"add" takes 2/,
      '{ about: "x", commands: { add: { about: "x", args: ["a", "a"] } } }': /"add" takes 2/,
      '{ about: "x", commands: { clear: { about: "x", efect: "reads" } } }': /"efect" is not read here/,
      '{ about: "x", commands: { clear: { about: "x", effect: "destroy" } } }': /effect is "reads" or "destroys"/,
    }))
      expect(await no(mcp), mcp).toMatch(why);
  });
  it("住所がふさがっている。クッキーで人を分けるアプリである。表である", async () => {
    expect(await no(MCP, { "access.js": with_(ALONE).replace("write:", 'routes: { "/mcp": () => new Response() }, write:') })).toMatch(/something else has it/);
    const single = (who: string): string => with_(ALONE).replace("room: false", 'mode: "single"').replace(/authenticate:[^\n]*/, who);
    const shared = RULES + SQLITE.replace("columns=", "shared columns=");
    expect(await no(MCP, { "access.js": single(""), "server.html": shared })).toMatch(/needs authenticate/);
    expect(await no(MCP, { "access.js": single('authenticate: () => ({ user: { id: "x" } }),'), "server.html": shared })).toBe("");
    const table = ALONE.replace("t.list({ id: t.text(20), text: t.text(50), done: t.flag() }, 50)", "t.table({ id: t.text(20), text: t.text(50), done: t.flag() })");
    expect(await no(MCP, { "access.js": with_(table), "state.js": STATE.replace('"items"], ', '], windows: { items: { query: "q" } }, ').replace("title:", "q: {}, title:") })).toMatch(/is a table/);
  });
  it("値の中の一か所だけも、読ませられる", async () => {
    const a = await app('{ about: "x", read: { "cart.items": "x", "cart.note": "y" } }', {
      "state.js": STATE.replace('"title", "items"', '"title", "items", "cart"').replace("title:", "cart: { items: [1, 2], off: 3, note: undefined }, title:"),
      "access.js": with_(ALONE, '{ about: "x", read: { "cart.items": "x", "cart.note": "y" } }').replace("title: t.text(50)", "title: t.text(50), cart: { items: t.list(t.integer(), 9), off: t.integer(), note: t.maybe(t.text(9)) }"),
      "server.html": RULES.replace('unsaved="title"', 'unsaved="title,cart"') + SQLITE,
    });
    expect(await use(a, "read")).toEqual({ me: { id: "ann" }, "cart.items": [1, 2], "cart.note": null });
  });
});

describe("Cloudflare", () => {
  it("手前の Worker が確かめ、部屋がもう一度確かめて答える", async () => {
    vi.stubEnv("ORIGINS", ORIGIN);
    const access = with_(ACCESS),
      c = await Cloud.of(files({ "access.js": access, "server.html": RULES + SQLITE.replace("columns=", 'room-column="room" columns=') })),
      at: Serves = { serve: (req) => c.worker.fetch(req) };
    expect(await use(at, "add", { text: "milk" }, "ann", "?room=a")).toBe("ann0");
    expect(c.cell("a").rows("SELECT id, text FROM item")).toEqual([{ id: "ann0", text: "milk" }]);
    expect(await use(at, "count", {}, "ann", "?room=b")).toBe(0);
    c.cell("a").sleep();
    expect(await use(at, "read", {}, "bob", "?room=a")).toEqual({ me: { id: "bob" }, items: [item("ann0", "milk")] });
    expect((await send(at, "", null)).status).toBe(401);
    expect((await send(at, "", "ann", { origin: "https://evil.example" })).status).toBe(403);
    expect(c.cells.size).toBe(2);
  });
});
