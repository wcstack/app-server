/** 部屋をめぐる時計、サインインのある掲示板、終わり方。 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { printSql } from "../src/open.js";
import { roomsAt } from "../src/place.js";
import { ACCESS, copyOf, dial, endAll, fails, files, get, item, nap, ORIGIN, Page, quiet, request, RULES, SQLITE, start, STATE, until } from "./support.js";

afterEach(async () => {
  await endAll();
  vi.restoreAllMocks();
});
const DUE = '<wcs-server-schedule every="200" data-wcs="eventToken.fired: due"></wcs-server-schedule>',
  LOG = STATE.replace("title:", '$eventTokens: ["due"], $on: { due(s) { s.title = `${s.title}!`; } }, title:'),
  rooms = (tag: string, more = {}) => ({
    "access.js": ACCESS,
    "state.js": LOG,
    "server.html": RULES.replace(' unsaved="title"', "") + SQLITE.replace("table=", "shared table=") + tag + DUE,
    ...more,
  });

describe("時計が来たとき、だれもいない部屋は、保存先が知っている", () => {
  it("部屋ごとのファイル", async () => {
    const dir = files(rooms('<wcs-server-file path="./data/{room}/t.txt" data-wcs="value: title"></wcs-server-file>', { "data/red/t.txt": "red", "data/other/x.txt": "", "data/not a room/t.txt": "other" }));
    expect(roomsAt("./data/{room}/t.txt", dir)).toEqual(["red"]);
    expect(roomsAt("./nowhere/{room}/x", dir)).toEqual([]);
    expect(roomsAt("./data/x", dir)).toEqual([]);
    await start(dir, { recheck: 5000 });
    expect(await until(() => readFileSync(`${dir}/data/red/t.txt`, "utf8") === "red!")).toBe(true);
    expect(readFileSync(`${dir}/data/not a room/t.txt`, "utf8")).toBe("other");
  });
  it("セッション", async () => {
    const dir = files(rooms('<wcs-server-session path="./data/s.db" data-wcs="value: title"></wcs-server-session>')),
      app = await start(dir),
      p = await dial(app, "ann", "?room=red");
    await p.open();
    await p.set("title", "red");
    await endAll();
    await start(dir, { recheck: 5000 });
    const db = new DatabaseSync(`${dir}/data/s.db`);
    expect(await until(() => /!/.test(String(db.prepare("SELECT value FROM session").get()?.value)))).toBe(true);
    db.close();
  });
  it("送られたファイルの場所", async () => {
    const UP = '<wcs-server-uploads path="./data/{room}/files" url="/up" accept=".txt" data-wcs="files: files"></wcs-server-uploads>',
      dir = files({
        "access.js": ACCESS.replace("title: t.text(50)", "title: t.text(50), files: t.list({ id: t.text(64), name: t.text(200), type: t.text(99), size: t.integer(0), at: t.integer(0), owner: t.maybe(t.text(50)) }, 9)"),
        "state.js": STATE.replace('"items"]', '"items", "files"]').replace('items: "id"', 'items: "id", files: "id"').replace("title:", '$eventTokens: ["due"], $on: { due(s) { s.items = s.items.concat({ id: crypto.randomUUID(), text: "", done: false }); } }, files: [], title:'),
        "server.html": RULES + SQLITE.replace("table=", 'room-column="room" table=') + UP + DUE,
      });
    mkdirSync(`${dir}/data/red/files`, { recursive: true });
    await start(dir, { recheck: 5000 });
    const db = new DatabaseSync(`${dir}/data/app.db`);
    expect(await until(() => db.prepare("SELECT count(*) AS n FROM item WHERE room = 'red'").get()?.n)).toBe(true);
    db.close();
  });
  it("一つの部屋が開けなくても、ほかの部屋に順が来る", async () => {
    const dir = files(rooms('<wcs-server-file path="./data/{room}/t.txt" max="50" data-wcs="value: title"></wcs-server-file>', { "data/a/t.txt": "x".repeat(60), "data/b/t.txt": "b" })),
      said = quiet();
    await start(dir, { recheck: 5000 });
    expect(await until(() => readFileSync(`${dir}/data/b/t.txt`, "utf8") === "b!")).toBe(true);
    expect(said.join()).toMatch(/room a/);
  });
});

describe("掲示板（サインイン・役割・部屋）", () => {
  const signIn = async (app: Awaited<ReturnType<typeof start>>, name: string): Promise<string> => {
    const r = await get(app, "/sign-in", null, { method: "POST", body: new URLSearchParams({ name }), headers: { origin: ORIGIN } });
    expect(r.status).toBe(303);
    return r.headers.get("set-cookie")!.split(";")[0]!;
  };
  it("サインインして、描かれたページと接続が同じ人のものになる。サインアウトで、つながりも切れる", async () => {
    vi.stubEnv("SESSION_SECRET", "x".repeat(32));
    const dir = copyOf("board"),
      app = await start(dir),
      who = JSON.parse(readFileSync(`${dir}/members.json`, "utf8")),
      [board, people] = Object.entries<any>(who)[0]!,
      admin = Object.keys(people).find((p) => people[p] === "admin")!,
      other = Object.keys(people).find((p) => people[p] !== "admin")!;
    expect((await get(app, "/")).headers.get("location")).toBe("/sign-in.html");
    expect((await get(app, "/sign-in.html")).status).toBe(200);
    expect((await get(app, "/sign-in", null, { method: "POST", body: new URLSearchParams({ name: "nobody" }), headers: { origin: ORIGIN } })).status).toBe(403);
    const a = await signIn(app, admin),
      b = await signIn(app, other),
      drawn = await get(app, `/boards/${board}`, null, { headers: { cookie: a } });
    expect(drawn.text).toContain(admin);
    const pa = await dial(app, null, `?kind=board&room=${board}`, { cookie: a }),
      pb = await dial(app, null, `?kind=board&room=${board}`, { cookie: b });
    await pa.open();
    await pb.open();
    quiet();
    expect(await pb.set("notice", "mine")).toMatchObject({ ok: false });
    expect(await pa.set("notice", "for all")).toMatchObject({ ok: true });
    expect(readFileSync(`${dir}/data/${board}/notice.txt`, "utf8")).toBe("for all");
    expect(await pb.add("cards", { id: "1", title: "t", owner: admin, done: false })).toMatchObject({ ok: false });
    expect(await pa.add("cards", { id: "1", title: "t", owner: admin, done: false })).toMatchObject({ ok: true });
    expect(await pb.push(["=", ["cards", ["id", "1"], "title"], "changed"])).toMatchObject({ ok: false });
    expect(await fails(() => pb.call("call", "clearDone", []))).toMatch(/admin/);
    expect((await get(app, "/sign-out", null, { method: "POST", headers: { cookie: a, origin: ORIGIN } })).status).toBe(303);
    expect(await until(() => pa.code !== null)).toBe(true);
    expect(pb.code).toBe(null);
    expect((await get(app, "/", null, { headers: { cookie: a } })).status).toBe(303);
  });
  it("最初のページには自分の掲示板だけが並び、覚え書きは本人だけのもの", async () => {
    vi.stubEnv("SESSION_SECRET", "x".repeat(32));
    const app = await start(copyOf("board")),
      [ann, cho] = [await signIn(app, "ann"), await signIn(app, "cho")],
      home = async (cookie: string): Promise<string> => (await get(app, "/", null, { headers: { cookie } })).text;
    expect(await home(ann)).toContain('href="/boards/red"');
    expect(await home(cho)).toContain('href="/boards/blue"');
    expect(await home(cho)).not.toContain("red");
    expect((await get(app, "/boards/red", null, { headers: { cookie: cho } })).status).toBe(403);
    const p = await dial(app, null, "?kind=me", { cookie: ann });
    await p.open();
    await p.set("memo", "buy milk");
    expect(await home(ann)).toContain("buy milk");
    expect(await home(cho)).not.toContain("buy milk");
  });
  it("署名の違う Cookie と、時の過ぎた Cookie は、だれでもない。秘密が無ければ始まらない", async () => {
    vi.stubEnv("SESSION_SECRET", "short");
    expect(await fails(async () => start(copyOf("board")))).toContain("SESSION_SECRET is needed");
    vi.stubEnv("SESSION_SECRET", "x".repeat(32));
    const app = await start(copyOf("board")),
      ann = await signIn(app, "ann"),
      status = async (cookie: string): Promise<number> => (await get(app, "/", null, { headers: { cookie } })).status;
    expect(await status(ann)).toBe(200);
    expect(await status(ann.replace("ann", "cho"))).toBe(303);
    expect(await status(ann.slice(0, -1))).toBe(303);
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + 13 * 3_600_000);
    expect(await status(ann)).toBe(303);
  });
});

describe("つながりと終わり", () => {
  it("ほかのサイトのページや、知らない人の接続は受けない", async () => {
    const app = await start(files());
    expect(app.allowed(request("/wcs-state", "ann", { headers: { origin: "https://evil.example" } }))).toBe(false);
    expect(app.allowed(request("/wcs-state", "ann"))).toBe(false);
    expect((await dial(app, "ann", "", { origin: "https://evil.example" })).code).not.toBe(null);
    const nobody = await dial(app, null);
    expect(await until(() => nobody.code !== null)).toBe(true);
  });
  it("部屋を開けなければ、何も残さずに断る", async () => {
    const dir = files({ "access.js": ACCESS, "server.html": RULES.replace(' unsaved="title"', "") + SQLITE.replace("table=", "shared table=") + '<wcs-server-file path="./data/{room}/t.txt" max="50" data-wcs="value: title"></wcs-server-file>', "data/bad/t.txt": "x".repeat(60) }),
      app = await start(dir);
    const said = quiet();
    expect((await get(app, "/?room=bad", "ann")).status).toBe(500);
    expect(said.join()).not.toBe("");
    expect((await get(app, "/?room=good", "ann")).status).toBe(200);
    writeFileSync(`${dir}/data/bad/t.txt`, "short");
    expect((await get(app, "/?room=bad", "ann")).status).toBe(200);
  });
  it("終わるとき: 始まっている変更は保存してから、つながりを切る", async () => {
    const dir = files(),
      app = await start(dir),
      p: Page = await dial(app, "ann");
    await p.open();
    const saved = p.add("items", item("last"));
    await nap();
    await app.end();
    expect(await saved.catch(() => null)).not.toMatchObject({ ok: false });
    expect(await until(() => p.code !== null)).toBe(true);
    const db = new DatabaseSync(`${dir}/data/app.db`);
    expect(db.prepare("SELECT id FROM item").all().length).toBe(1);
    db.close();
  });
  it("sql: 要る SQL を、ファイルごとに書く", async () => {
    const said = quiet("info"),
      dir = files();
    await printSql(dir);
    expect(said.join("\n")).toBe("-- ./data/app.db\nPRAGMA journal_mode = WAL;\nCREATE TABLE item (id text, text text, done boolean, PRIMARY KEY (id));\n");
    await start(dir);
    const now = quiet("info");
    await printSql(dir);
    expect(now.join()).toContain("(nothing)");
  });
});
