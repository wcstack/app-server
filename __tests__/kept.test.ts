/** ファイル・セッション・環境変数・時計・webhook。 */
import { mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { filled, sleep } from "../src/base.js";
import { ACCESS, ALONE, copyOf, dial, endAll, fails, files, type Files, get, nap, ORIGIN, quiet, RULES, SQLITE, start, STATE, until } from "./support.js";

afterEach(async () => {
  await endAll();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});
const RULES_ALL = RULES.replace(' unsaved="title"', ""),
  TITLE = (attrs: string): string => `<wcs-server-file ${attrs} data-wcs="value: title"></wcs-server-file>`,
  why = (more: Files): Promise<string> => fails(() => start(files(more)));

describe("<wcs-server-file>", () => {
  const app = (attrs: string, more: Files = {}): Files => ({ "server.html": RULES_ALL + SQLITE + TITLE(attrs), ...more });
  it("文章を一つのファイルに持つ。無ければ state の初めの値で、書いたときに作る", async () => {
    const dir = files(app('path="./data/deep/title.txt"')),
      a = await dial(await start(dir), "ann");
    expect((await a.open()).title).toBe("first");
    expect(await a.set("title", "written")).toMatchObject({ ok: true });
    expect(readdirSync(`${dir}/data/deep`)).toEqual(["title.txt"]);
    expect(readFileSync(`${dir}/data/deep/title.txt`, "utf8")).toBe("written");
  });
  it("ほかのプログラムが書いたら届く。その間の変更は、今の値を知ってから決まる", async () => {
    const dir = files(app('path="./data/t.txt" poll="20"', { "data/t.txt": "a" })),
      a = await dial(await start(dir), "ann"),
      b = await dial(await start(dir), "bob");
    expect((await a.open()).title).toBe("a");
    await b.open();
    await b.set("title", "b's");
    expect(await until(() => JSON.stringify(a.got).includes("b's"))).toBe(true);
    writeFileSync(`${dir}/data/t.txt`, "by hand");
    expect(await a.set("title", "a's")).toMatchObject({ ok: true });
    expect(readFileSync(`${dir}/data/t.txt`, "utf8")).toBe("a's");
  });
  it("読めなくなったら知らせ、読めるようになったら続ける", async () => {
    const dir = files(app('path="./data/t.json" poll="10" max="40"', { "data/t.json": '"a"' })),
      a = await dial(await start(dir), "ann"),
      said = quiet();
    await a.open();
    writeFileSync(`${dir}/data/t.json`, '"half');
    expect(await until(() => said.length)).toBe(true);
    await nap(50);
    expect(said.length).toBe(1);
    expect(said[0]).not.toMatch(/half/);
    writeFileSync(`${dir}/data/t.json`, '"whole"');
    expect(await until(() => JSON.stringify(a.got).includes("whole"))).toBe(true);
    expect(await a.set("title", "x".repeat(45))).toEqual({ ok: false, reason: "not saved: too large" });
  });
  it("readonly は読むだけ。data/ の外でもよい", async () => {
    const dir = files(app('path="./title.txt" readonly', { "title.txt": "fixed" })),
      a = await dial(await start(dir), "ann");
    quiet();
    expect((await a.open()).title).toBe("fixed");
    expect(await a.set("title", "x")).toEqual({ ok: false, reason: "not saved: read-only" });
    expect(readFileSync(`${dir}/title.txt`, "utf8")).toBe("fixed");
  });
  it("部屋ごとに一つ", async () => {
    const dir = files({ "access.js": ACCESS, "server.html": RULES_ALL + SQLITE.replace("table=", "shared table=") + TITLE('path="./data/{room}/t.txt"') }),
      app = await start(dir),
      red = await dial(app, "ann", "?room=red");
    await red.open();
    await red.set("title", "red's");
    expect(readFileSync(`${dir}/data/red/t.txt`, "utf8")).toBe("red's");
    expect((await (await dial(app, "ann", "?room=blue")).open()).title).toBe("first");
  });
  it("アプリの外へは、書いても、リンクでも出られない", async () => {
    expect(await why(app(""))).toMatch(/path=/);
    expect(await why(app('path="../t.txt"'))).toMatch(/outside the app/);
    expect(await why(app('path="./t.txt"'))).toMatch(/only what is in data\/ can be written/);
    expect(await why(app('path="./data/{room}/t.txt"'))).toMatch(/no rooms/);
    expect(await why(app('path="./data/t.txt" type="yaml"'))).toMatch(/json or text/);
    expect(await why({ ...app('path="./data/t.txt"'), "server.html": RULES_ALL + SQLITE.replace("table=", "shared table=") + TITLE('path="./data/t.txt"'), "access.js": ACCESS })).toMatch(/every room would write this/);
    const out = files({ "secret.txt": "SECRET" }),
      dir = files(app('path="./data/link/secret.txt"'));
    symlinkSync(out, `${dir}/data/link`);
    expect(await fails(() => start(dir))).toMatch(/outside the app/);
    const file = files(app('path="./data/t.txt"'));
    symlinkSync(`${out}/secret.txt`, `${file}/data/t.txt`);
    expect(await fails(() => start(file))).toMatch(/link|ELOOP/);
    const folder = files(app('path="./data/t.txt"'));
    mkdirSync(`${folder}/data/t.txt`);
    expect(await fails(() => start(folder))).toMatch(/is not a file/);
    expect(await why(app('path="./data/t.txt" max="2"', { "data/t.txt": "long" }))).toMatch(/is larger than 2/);
  });
});

describe("mode: single と <wcs-server-session>", () => {
  const cookieOf = (headers: Headers): string => headers.get("set-cookie")!.split(";")[0]!;
  const cart = [null, { id: "pen", count: 2 }];
  const SECRET = "WCS-SECRET";
  const open = async (dir = copyOf("cart")) => {
    vi.stubEnv("COUPON", SECRET);
    const app = await start(dir),
      page = await get(app, "/"),
      cookie = cookieOf(page.headers);
    return { dir, app, page, cookie, dial: (c = cookie) => dial(app, null, "", { cookie: c }) };
  };
  it("ブラウザーごとの状態を持ち、始まり直しても残る。注文は表に残る", async () => {
    const s = await open(),
      a = await s.dial();
    expect(s.page.text).toContain("Notebook");
    await a.open();
    expect(await a.push(["~", ["cart", "items"], "id", [], [cart]])).toMatchObject({ ok: true });
    const other = await s.dial(cookieOf((await get(s.app, "/")).headers));
    expect((await other.open()).cart.items).toEqual([]);
    await endAll();
    const t = await open(s.dir),
      b = await t.dial(s.cookie);
    expect((await b.open()).cart.items).toEqual([cart[1]]);
    expect(await fails(() => b.call("call", "useCoupon", ["WRONG"]))).toMatch(/no such coupon/);
    await b.call("call", "useCoupon", [SECRET]);
    await b.call("call", "order", []);
    const after = await (await t.dial(s.cookie)).open();
    expect([after.cart, after.orders.map((o: any) => o.total)]).toEqual([{ items: [], discount: 0 }, [216]]);
  });
  it("サーバーだけの値は、ページにも接続にも出ない", async () => {
    const s = await open(),
      a = await s.dial();
    expect(s.page.text).not.toContain(SECRET);
    expect(JSON.stringify(await a.open())).not.toContain(SECRET);
  });
  it("使わないまま days がたつと忘れ、使っている間は忘れない", async () => {
    const s = await open(),
      a = await s.dial(),
      db = new DatabaseSync(`${s.dir}/data/session.db`),
      used = (): number => db.prepare("SELECT used FROM session").get()?.used as number,
      age = (days: number): void => void db.prepare("UPDATE session SET used = ?").run(Date.now() - days * 86_400_000);
    await a.open();
    await a.push(["~", ["cart", "items"], "id", [], [cart]]);
    age(20);
    await get(s.app, "/", null, { headers: { cookie: s.cookie } });
    expect(Date.now() - used()).toBeLessThan(5000);
    await endAll();
    age(20);
    // ページを描いたのが別のサーバーでも、つながっていれば使っている
    const t = await open(s.dir);
    await (await t.dial(s.cookie)).open();
    expect(await until(() => Date.now() - used() < 5000)).toBe(true);
    await endAll();
    age(31);
    const u = await open(s.dir),
      late = await u.dial(s.cookie);
    expect((await late.open()).cart.items).toEqual([]);
    db.close();
  });
  it("古い行は、時間がたつと消える", async () => {
    const s = await open();
    await endAll();
    const db = new DatabaseSync(`${s.dir}/data/session.db`);
    db.prepare("INSERT INTO session VALUES ('old', 'cart', '{}', 1)").run();
    const t = await open(s.dir);
    await (await t.dial()).open();
    expect(await until(() => !db.prepare("SELECT 1 FROM session").get(), 600)).toBe(true);
    db.close();
  });
  it("前の形で残っていた値: 足りない項目は初めの値になり、形に合わなければ始めから", async () => {
    const s = await open(),
      a = await s.dial();
    await a.open();
    await a.push(["~", ["cart", "items"], "id", [], [cart]]);
    await endAll();
    const db = new DatabaseSync(`${s.dir}/data/session.db`),
      put = (v: unknown): void => void db.prepare("UPDATE session SET value = ?").run(JSON.stringify(v));
    put({ items: [cart[1]] });
    expect((await (await (await open(s.dir)).dial(s.cookie)).open()).cart).toEqual({ items: [cart[1]], discount: 0 });
    await endAll();
    put({ items: "none", discount: 0 });
    const said = quiet();
    expect((await (await (await open(s.dir)).dial(s.cookie)).open()).cart).toEqual({ items: [], discount: 0 });
    expect(said.join()).toMatch(/starts anew/);
    db.close();
  });
  it("別のプロセスが書いた値は届き、大きすぎる値は断る", async () => {
    const dir = copyOf("cart"),
      { readFileSync: read } = await import("node:fs");
    writeFileSync(`${dir}/server.html`, read(`${dir}/server.html`, "utf8").replace('days="30"', 'days="30" poll="20" max="60"'));
    const s = await open(dir),
      a = await s.dial();
    await a.open();
    await a.push(["~", ["cart", "items"], "id", [], [cart]]);
    const db = new DatabaseSync(`${dir}/data/session.db`);
    db.prepare("UPDATE session SET value = ?").run('{"items":[],"discount":5}');
    expect(await until(() => JSON.stringify(a.got).includes('"discount"'))).toBe(true);
    db.prepare("UPDATE session SET value = ?").run('{"items":[],"discount":7}');
    expect(await a.push(["~", ["cart", "items"], "id", [], [cart]])).toMatchObject({ ok: true });
    expect(JSON.parse(db.prepare("SELECT value FROM session").get()!.value as string)).toEqual({ items: [cart[1]], discount: 7 });
    db.close();
    quiet();
    expect(await a.push(["~", ["cart", "items"], "id", [], [[null, { id: "note", count: 1 }], [null, { id: "bag", count: 1 }]]])).toEqual({ ok: false, reason: "not saved: too large" });
  });
  it("部屋の無いアプリや、部屋ごとのファイルには使えない", async () => {
    const tag = (path = "./data/s.db"): string => `<wcs-server-session path="${path}" data-wcs="value: title"></wcs-server-session>`;
    expect(await why({ "server.html": RULES_ALL + SQLITE + tag() })).toMatch(/no rooms/);
    const rooms = (t: string): Files => ({ "access.js": ACCESS, "server.html": RULES_ALL + SQLITE.replace("table=", "shared table=") + t });
    expect(await why(rooms(tag("./data/{room}.db")))).toMatch(/one file for all of them/);
    expect(await why(rooms(tag()))).toBe("");
  });
});

describe("<wcs-server-env>", () => {
  const app = (attrs: string, path = "limit"): Files => ({
    "state.js": STATE.replace("title:", "limit: null, title:"),
    "access.js": ALONE.replace("write:", "commands: { limit: { allow: true, returns: (t) => t.maybe(t.text(99)), run: (s) => JSON.stringify(s.limit) } }, write:"),
    "server.html": `${path === "title" ? RULES_ALL : RULES}${SQLITE}<wcs-server-env ${attrs} data-wcs="value: ${path}"></wcs-server-env>`,
  });
  const read = async (attrs: string): Promise<unknown> => JSON.parse(await (await dial(await start(files(app(attrs))), "ann")).call("call", "limit", []));
  it("文字・数・真偽で読む", async () => {
    vi.stubEnv("APP_N", "5");
    vi.stubEnv("APP_ON", "1");
    expect(await read('name="APP_N"')).toBe("5");
    expect(await read('name="APP_N" type="number"')).toBe(5);
    expect(await read('name="APP_ON" type="flag"')).toBe(true);
    expect(await read('name="APP_NONE" type="flag" default="false"')).toBe(false);
  });
  it("無いもの、型の違うものは、値を言わずに止まる", async () => {
    vi.stubEnv("APP_N", "SECRET");
    expect(await why(app(""))).toMatch(/name=/);
    expect(await why(app('name="APP_NONE"'))).toMatch(/the environment has none/);
    for (const type of ["number", "flag"]) {
      const say = await why(app(`name="APP_N" type="${type}"`));
      expect(say).toMatch(`is not a ${type}`);
      expect(say).not.toMatch(/SECRET/);
    }
    expect(await why(app('name="APP_N" type="json"'))).toMatch(/type is text, number or flag/);
  });
  it("共有パスにつなぐには、public と書く", async () => {
    vi.stubEnv("APP_N", "5");
    expect(await why(app('name="APP_N"', "title"))).toMatch(/server's own/);
    const a = await dial(await start(files(app('name="APP_N" public', "title"))), "ann");
    expect((await a.open()).title).toBe("5");
  });
});

describe("<wcs-server-schedule>", () => {
  const app = (attrs: string, more: Files = {}): Files => ({
    "state.js": STATE.replace("title:", '$eventTokens: ["due"], $on: { due(s) { s.items = s.items.concat({ id: String(s.items.length), text: "due", done: false }); } }, title:'),
    "server.html": `${RULES}${SQLITE}<wcs-server-schedule ${attrs} data-wcs="eventToken.fired: due"></wcs-server-schedule>`,
    ...more,
  });
  const count = (dir: string, by = "room"): Record<string, number> => {
    const db = new DatabaseSync(`${dir}/data/app.db`);
    try {
      return Object.fromEntries(db.prepare(`SELECT ${by} AS r, count(*) AS n FROM item GROUP BY 1`).all().map((r) => [r.r, r.n]));
    } finally {
      db.close();
    }
  };
  it("時が来るたびに、保存まで行う", async () => {
    const dir = files(app('every="20"'));
    await start(dir);
    expect(await until(() => count(dir, "text").due! >= 2)).toBe(true);
    await endAll();
    const n = count(dir, "text").due;
    await nap(60);
    expect(count(dir, "text").due).toBe(n);
  });
  it("部屋のあるアプリでは、だれもいない部屋にも順が来る", async () => {
    const ROOM = SQLITE.replace("table=", 'room-column="room" table='),
      dir = files(app('every="300"', { "access.js": ACCESS })),
      html = readFileSync(`${dir}/server.html`, "utf8").replace(SQLITE, ROOM);
    writeFileSync(`${dir}/server.html`, html);
    const made = await start(dir, { recheck: 5000 });
    const db = new DatabaseSync(`${dir}/data/app.db`);
    db.exec("INSERT INTO item (id, text, done, room) VALUES ('x', 'x', 0, 'empty'), ('y', 'y', 0, 'not a room')");
    db.close();
    await (await dial(made, "ann", "?room=here")).open();
    expect(await until(() => count(dir).here === 1 && count(dir).empty === 2)).toBe(true);
    expect(count(dir)["not a room"]).toBe(1);
  });
  it("失敗しても次がある。長くかかっても重ならない", async () => {
    const said = quiet(),
      state = STATE.replace("title:", '$eventTokens: ["due"], $on: { due(s) { throw new Error("broken"); } }, title:'),
      dir = files(app('every="20"', { "state.js": state }));
    await start(dir);
    expect(await until(() => said.filter((x) => /broken/.test(x)).length >= 2)).toBe(true);
  });
  it("at は次のその時刻。every と at は片方だけ", async () => {
    const { Schedule } = await import("../src/components/schedule.js"),
      next = (at: string, now: string): number => {
        vi.useFakeTimers({ now: new Date(now) });
        return Schedule.clock({ at }, {}).next() / 60_000;
      };
    expect(next("03:00", "2026-12-31T02:30:00")).toBe(30);
    expect(next("3:00", "2026-12-31T03:30:00")).toBe(23.5 * 60);
    expect(next("03:00", "2026-12-31T02:59:59.500")).toBeCloseTo(24 * 60, 0);
    vi.useRealTimers();
    for (const bad of ["", 'every="1" at="03:00"', 'at="25:00"', 'every="0"', 'every="soon"', 'every="Infinity"']) expect(await why(app(bad)), bad).toMatch(/every="60000" \(ms\) or at="03:00"/);
  });
  it("長い待ち時間も、すぐには来ない", async () => {
    vi.useFakeTimers();
    const fn = vi.fn(),
      long = 2 ** 31 + 1000;
    sleep(long, fn);
    await vi.advanceTimersByTimeAsync(long - 1);
    expect(fn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(fn).toHaveBeenCalledTimes(1);
    sleep(10, fn)();
    await vi.advanceTimersByTimeAsync(20);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe("<wcs-server-webhook>", () => {
  const post = (body: string, headers: Record<string, string> = { authorization: "Bearer T0KEN" }): RequestInit => ({ method: "POST", body, headers });
  it("鍵があり、形に合う本文だけを受け、保存できたかを答える", async () => {
    vi.stubEnv("TODO_HOOK_TOKEN", "T0KEN");
    const app = await start(copyOf("todo")),
      a = await dial(app, null),
      hook = async (init: RequestInit): Promise<number> => (await get(app, "/hooks/todo", null, init)).status;
    quiet();
    await a.open();
    expect(await hook(post('{"title":"from outside"}'))).toBe(204);
    expect(await until(() => JSON.stringify(a.got).includes("from outside"))).toBe(true);
    expect(await hook(post('{"title":"x"}', {}))).toBe(401);
    expect(await hook(post('{"title":"x"}', { authorization: "Bearer T0KEM" }))).toBe(401);
    expect(await hook(post('{"title":"x"}', { authorization: "Bearer T0KEN", origin: ORIGIN }))).toBe(204);
    expect(await hook({ method: "GET", headers: { authorization: "Bearer T0KEN" } })).toBe(405);
    for (const bad of ["{", "[]", '{"title":1}', '{"title":"x","id":"1"}']) expect(await hook(post(bad)), bad).toBe(400);
    expect(await hook(post(`{"title":"${"x".repeat(1 << 20)}"}`))).toBe(413);
    expect(await hook(post('{"title":""}'))).toBe(422);
  });
  it("鍵や形が無ければ、始まらない", async () => {
    const hook = (attrs: string): Files => ({
      "state.js": STATE.replace("title:", '$eventTokens: ["came"], $on: { came() { throw new Error("broken"); } }, title:'),
      "access.js": ALONE.replace("write:", "receive: { x: (t) => t.text(5) }, write:"),
      "server.html": `${RULES}${SQLITE}<wcs-server-webhook ${attrs} data-wcs="eventToken.received: came"></wcs-server-webhook>`,
    });
    vi.stubEnv("HOOK", "t");
    expect(await why(hook('url="/h" token-env="NONE" shape="x"'))).toMatch(/the environment has no "NONE"/);
    for (const how of ["", 'token-env="HOOK" secret-env="HOOK"', 'secret-env="HOOK"', 'signed="github"', 'token-env="HOOK" signed="github"']) expect(await why(hook(`url="/h" ${how} shape="x"`)), how).toMatch(/token-env="…" for a sender that says a token/);
    expect(await why(hook('url="/h" signed="toString" secret-env="HOOK" shape="x"'))).toMatch(/signed="toString" is not known here: github, stripe/);
    expect(await why(hook('url="/h" signed="github" secret-env="NONE" shape="x"'))).toMatch(/the environment has no "NONE"/);
    expect(await why(hook('url="/h" token-env="HOOK" shape="y"'))).toMatch(/no receive.y/);
    expect(await why(hook('url="/h" token-env="HOOK" shape="toString"'))).toMatch(/no receive.toString/);
    expect(await why(hook('url="h" token-env="HOOK" shape="x"'))).toMatch(/an address of its own/);
    expect(await why({ ...hook('url="/h" token-env="HOOK" shape="x"'), "access.js": ACCESS.replace("write:", "receive: { x: (t) => t.text(5) }, write:"), "server.html": hook('url="/h" token-env="HOOK" shape="x"')["server.html"]!.replace("table=", "shared table=") })).toMatch(/not with rooms yet/);
    const said = quiet(),
      app = await start(files(hook('url="/h" token-env="HOOK" shape="x"')));
    expect((await get(app, "/h", null, post('"a"', { authorization: "Bearer t" }))).status).toBe(503);
    expect(said.join()).toMatch(/broken/);
    const twice = hook('url="/h" token-env="HOOK" shape="x"');
    expect(await why({ ...twice, "server.html": twice["server.html"]! + twice["server.html"]!.slice(twice["server.html"]!.indexOf("<wcs-server-webhook")) })).toMatch(/<wcs-server-webhook url="\/h">: an address of its own/);
  });
});

it("filled: 後から足した項目は初めの値になり、一覧はそのまま", () => {
  expect(filled({ a: 1, b: { c: 2, d: [] } }, { b: { d: [1], e: 3 } })).toEqual({ a: 1, b: { c: 2, d: [1], e: 3 } });
  expect(filled({ a: 1 }, undefined)).toEqual({ a: 1 });
  expect(filled(1, null)).toBe(null);
});
