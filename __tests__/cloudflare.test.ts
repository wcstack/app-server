/** Cloudflare: 部屋ごとの Durable Object、眠りと目覚め。 */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workerOf } from "../src/worker.js";
import { ACCESS, fails, files, type Files, item, nap, type Page, quiet, RULES, SQLITE, STATE, until } from "./support.js";
import { rules, SITE, table } from "./site.js";
import { Cloud } from "./workers.js";

const TABLE = SQLITE.replace("columns=", 'room-column="room" columns='),
  ROOMS: Files = { "access.js": ACCESS, "server.html": RULES + TABLE },
  /** どの値にも、残す所がある。 */
  KEPT: Files = {
    "server.html": RULES.replace(' unsaved="title"', "") + TABLE,
    "access.js": ACCESS.replace("title: t.text(50), ", "").replace('"title", ', ""),
    "state.js": STATE.replace('"title", ', ""),
  },
  QUIET = 30_000;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-31T10:00:00Z") });
  vi.stubEnv("ORIGINS", "http://localhost:3000");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const page = async (c: Cloud, user = "ann", query = "?room=a"): Promise<Page> => {
  const p = await c.dial(user, query);
  if (typeof p === "number") throw new Error(`refused: ${p}`);
  return p;
};
const texts = (state: any): string[] => state.items.map((r: any) => r.text);

describe("部屋", () => {
  it("ページを描き、つなぎ、部屋のデータベースに書く", async () => {
    const c = await Cloud.of(files(ROOMS));
    expect((await c.get("/?room=a", "ann")).text).toContain("<b data-wcs");
    const a = await page(c),
      b = await page(c, "bob");
    await a.open();
    await b.open();
    expect(await a.add("items", item("1", "milk"))).toMatchObject({ ok: true });
    expect(await until(() => b.got.length)).toBe(true);
    expect(c.cell("a").rows("SELECT id, text FROM item")).toEqual([{ id: "1", text: "milk" }]);
    expect(texts(await (await page(c, "cy")).open())).toEqual(["milk"]);
  });
  it("別の部屋は、別のデータベースで、互いに届かない", async () => {
    const c = await Cloud.of(files(ROOMS)),
      a = await page(c),
      b = await page(c, "bob", "?room=b");
    await a.open();
    await b.open();
    await a.add("items", item("1"));
    await nap(20);
    expect(b.got).toEqual([]);
    expect(c.cell("b").rows("SELECT * FROM item")).toEqual([]);
  });
  it("一つの表を二つの一覧につなぐと、タグの書き方が違っても、もう片方に出る", async () => {
    const rows = "t.list({ id: t.text(20), text: t.text(50), done: t.flag() }, 50)",
      c = await Cloud.of(
        files({
          "index.html": `<html><head></head><body><wcs-state src="./state.js" enable-ssr></wcs-state></body></html>`,
          "state.js": `export default { $remote: { paths: ["a", "b"] }, $listKeys: { a: "id", b: "id" }, a: [], b: [] };`,
          "access.js": ACCESS.replace(/shape:.*\n/, `shape: (t) => ({ a: ${rows}, b: ${rows} }),\n`).replace('["title", "items"]', '{ "a.*": true, "b.*": true }'),
          "server.html": RULES.replace(' unsaved="title"', "") + TABLE.replace("rows: items", "rows: a") + TABLE.replace("rows: items", "rows: b").replace("room-column", 'poll="700" room-column'),
        }),
      ),
      p = await page(c);
    await p.open();
    expect(await p.add("a", item("1", "milk"))).toMatchObject({ ok: true });
    expect(await until(async () => (await (await page(c)).open()).b.length)).toBe(true);
  });
  it("部屋は、ほかの部屋あての頼みを受けない", async () => {
    const said = quiet(),
      c = await Cloud.of(files(ROOMS));
    await (await page(c)).open();
    const r = await c.cell("a").fetch(new Request("http://localhost:3000/?room=b", { headers: { host: "localhost:3000", cookie: "user=ann" } }));
    expect(r.status).toBe(500);
    expect(said.join()).toContain("another room's");
    expect(c.cell("a").tables()).toEqual(["item"]);
  });
  it("部屋は、入口を通らない頼みも、自分で確かめる", async () => {
    const c = await Cloud.of(files(ROOMS));
    await (await page(c)).open();
    const r = await c.cell("a").fetch(new Request("http://localhost:3000/?room=a", { headers: { host: "localhost:3000" } }));
    expect(r.status).toBe(401);
  });
  it("入口で断る: 利用者でない、よそのページ、ほかの名前", async () => {
    const c = await Cloud.of(files(ROOMS));
    expect(await c.dial(null, "?room=a")).toBe(4401);
    expect(await c.dial("ann", "?room=..")).toBe(4403);
    expect(await c.dial("ann", "?room=a", { origin: "http://evil.example" })).toBe(403);
    expect((await c.get("/", "ann", { headers: { host: "evil.example" } })).status).not.toBe(200);
    expect(c.cells.size).toBe(0);
  });
  it("ORIGINS が無ければ、動かず、書けば動く", async () => {
    vi.stubEnv("ORIGINS", "");
    const said = quiet(),
      c = await Cloud.of(files(ROOMS));
    expect((await c.get("/?room=a", "ann")).status).toBe(500);
    expect(said.join()).toContain("ORIGINS is needed");
    vi.stubEnv("ORIGINS", "http://localhost:3000");
    expect((await c.get("/?room=a", "ann")).status).toBe(200);
  });
  it("部屋の無いアプリは、一つだけの部屋で動く", async () => {
    const c = await Cloud.of(files()),
      a = await page(c, "ann", "");
    await a.open();
    await a.add("items", item("1"));
    expect([...c.cells.keys()]).toEqual(["no.rooms"]);
    expect((await c.get("/state.js", "ann")).text).toContain("$remote");
  });
  it("大きすぎるメッセージは、1009 で切る", async () => {
    const c = await Cloud.of(files(ROOMS)),
      a = await page(c);
    a.end.send("x".repeat(2 << 20));
    expect(await until(() => a.code)).toBe(true);
    expect(a.code).toBe(1009);
  });
});

describe("眠りと目覚め", () => {
  it("だれも何も言わなければ眠り、つながりはそのまま、最初の頼みから果たす", async () => {
    const c = await Cloud.of(files(KEPT)),
      a = await page(c),
      b = await page(c, "bob");
    await a.open();
    await b.open();
    await a.add("items", item("1"));
    await until(() => b.got.length);
    await c.cell("a").ring();
    // (メモリーを失う。眠らせていなければ、消えるものがある)
    c.cell("a").sleep();
    b.got.length = 0;
    expect(a.code).toBeNull();
    expect(await a.add("items", item("2"))).toMatchObject({ ok: true });
    // もう一人は、聞きなおすように言われる
    expect(await until(() => b.got.length)).toBe(true);
    expect(b.got[0]).toEqual({ rev: Number.MAX_SAFE_INTEGER, ops: [] });
    expect(texts(await b.open())).toEqual(["1", "2"]);
    expect([a.code, b.code]).toEqual([null, null]);
  });
  it("眠っているあいだに出ていった人は、目覚めたときに断る", async () => {
    const dir = files({ ...ROOMS, "access.js": ACCESS.replace("user(req) ?", "user(req) && user(req) !== globalThis.gone ?") }),
      c = await Cloud.of(dir),
      a = await page(c);
    await a.open();
    c.cell("a").sleep();
    vi.stubGlobal("gone", "ann");
    a.end.send("{}");
    expect(await until(() => a.code)).toBe(true);
    expect(a.code).toBe(4401);
  });
  it("覚えておけない長さの頼みでつないだページは、つなぎなおさせる", async () => {
    const c = await Cloud.of(files(ROOMS)),
      a = (await c.dial("ann", "?room=a", { "x-long": "x".repeat(17_000) })) as Page;
    await a.open();
    c.cell("a").sleep();
    a.end.send("{}");
    expect(await until(() => a.code)).toBe(true);
    expect(a.code).toBe(4503);
  });
  it("どこにも残らない値があれば、人がいるあいだは眠らない", async () => {
    const c = await Cloud.of(files(ROOMS)),
      a = await page(c);
    await a.open();
    await a.set("title", "kept");
    await c.cell("a").ring(Date.now() + 5 * QUIET);
    expect((await a.open()).title).toBe("kept");
    a.end.close();
    await c.cell("a").ring(Date.now() + 2 * QUIET);
    expect((await (await page(c)).open()).title).toBe("first");
  });
  it("何も残さなかった部屋は、消える。何かあれば残る", async () => {
    const c = await Cloud.of(files(ROOMS));
    await c.get("/?room=a", "ann");
    const cell = c.cell("a");
    expect(cell.tables()).toEqual(["item"]);
    await cell.ring(Date.now() + 2 * QUIET);
    expect([cell.tables(), cell.kept.size, cell.alarm]).toEqual([[], 0, null]);
    const b = await page(c, "bob", "?room=b");
    await b.open();
    await b.add("items", item("1"));
    b.end.close();
    await c.cell("b").ring(Date.now() + 2 * QUIET);
    expect(c.cell("b").rows("SELECT id FROM item")).toEqual([{ id: "1" }]);
    expect(c.cell("b").alarm).toBeNull();
  });
  it("時計は、眠っている部屋を起こして動く。なくなった時計は忘れる", async () => {
    const TAG = `<wcs-server-schedule every="60000" data-wcs="eventToken.fired: sweep"></wcs-server-schedule>`,
      dir = files({ ...ROOMS, "state.js": STATE.replace("sync: null", 'sync: null, $eventTokens: ["sweep"], $on: { sweep: (state) => void (state.items = state.items.filter((r) => !r.done)) }'), "server.html": RULES + TABLE + TAG }),
      c = await Cloud.of(dir),
      a = await page(c);
    await a.open();
    await a.add("items", item("1", "1", true), item("2"));
    a.end.close();
    const cell = c.cell("a");
    await cell.ring(Date.now() + QUIET + 1000);
    cell.sleep();
    expect(cell.rows("SELECT id FROM item")).toHaveLength(2);
    await cell.ring(Date.now() + 61_000);
    expect(cell.rows("SELECT id FROM item")).toEqual([{ id: "2" }]);
    expect([...cell.kept.keys()].filter((k) => k.startsWith("due clock"))).toHaveLength(1);
    cell.kept.set("due clock old", Date.now());
    cell.sleep();
    await cell.ring(Date.now() + 61_000);
    expect(cell.kept.has("due clock old")).toBe(false);
  });
  it("目覚めに失敗しても、また起きる", async () => {
    const said = quiet(),
      c = await Cloud.of(files(ROOMS));
    await c.get("/?room=a", "ann");
    const cell = c.cell("a");
    cell.kept.set("due stores", 0);
    cell.sleep();
    vi.stubEnv("ORIGINS", "");
    await cell.ring();
    expect(said.join()).toContain("ORIGINS");
    expect(cell.alarm).toBe(Date.now() + 60_000);
    vi.stubEnv("ORIGINS", "http://localhost:3000");
    await cell.ring(Date.now() + 3 * QUIET);
    expect(cell.tables()).toEqual([]);
  });
});

describe("眠りの境目", () => {
  it("眠っている部屋に言って、すぐ閉じたページの変更も、残る", async () => {
    const c = await Cloud.of(files(ROOMS)),
      a = await page(c);
    await a.open();
    const cell = c.cell("a");
    cell.sleep();
    void a.add("items", item("1")).catch(() => {});
    void a.add("items", item("2")).catch(() => {});
    await nap();
    a.end.close();
    expect(await until(() => cell.rows("SELECT id FROM item").length === 2)).toBe(true);
    expect(await until(() => cell.room.sockets.size === 0)).toBe(true);
  });
  it("長いコマンドの途中では、眠らない", async () => {
    let done = (): void => {};
    vi.stubGlobal("slow", () => new Promise<void>((ok) => (done = ok)));
    const dir = files({
        ...KEPT,
        "access.js": KEPT["access.js"]!.replace("write:", 'commands: { late: { allow: true, args: () => [], run: async (state, { write }) => { await globalThis.slow(); await write((s) => void (s.items = [{ id: "late", text: "late", done: false }])); } }, now: { allow: true, args: () => [], run: (_state, { refuse }) => refuse("not now") } }, write:'),
      }),
      c = await Cloud.of(dir),
      a = await page(c);
    await a.open();
    expect(await fails(() => a.call("call", "now", []))).toContain("not now");
    const r = a.call("call", "late", []);
    await nap(20);
    const cell = c.cell("a");
    await cell.ring(Date.now() + 5 * QUIET);
    done();
    await r;
    expect(cell.rows("SELECT id FROM item")).toEqual([{ id: "late" }]);
    // 終われば、眠る
    await cell.ring(Date.now() + 2 * QUIET);
    expect(cell.room.app).toBeNull();
  });
  it("ページがつながっているあいだ、セッションは忘れられない", async () => {
    const c = await Cloud.of(files({ ...ROOMS, "server.html": `${RULES.replace(' unsaved="title"', "")}${TABLE}<wcs-server-session path="./data/s.db" days="1" data-wcs="value: title"></wcs-server-session>` })),
      a = await page(c);
    await a.open();
    await a.set("title", "kept");
    const cell = c.cell("a");
    await cell.ring(Date.now() + 5 * 86_400_000);
    expect((await a.open()).title).toBe("kept");
    a.end.close();
    await cell.ring(Date.now() + 3 * 86_400_000);
    expect(cell.tables()).toEqual([]);
  });
  it("目覚めに失敗したら、つなぎなおさせる", async () => {
    const said = quiet(),
      c = await Cloud.of(files(ROOMS)),
      a = await page(c),
      b = await page(c, "bob");
    await a.open();
    await b.open();
    c.cell("a").sleep();
    vi.stubEnv("ORIGINS", "");
    void a.add("items", item("1")).catch(() => {});
    expect(await until(() => a.code && b.code)).toBe(true);
    expect([a.code, b.code]).toEqual([4503, 4503]);
    expect(said.join()).toContain("ORIGINS");
  });
  it("眠っているあいだに最後の人が去れば、空の部屋は消える", async () => {
    const c = await Cloud.of(files(KEPT)),
      a = await page(c),
      cell = c.cell("a");
    await a.open();
    await cell.ring(Date.now() + 2 * QUIET);
    expect([cell.tables(), cell.alarm]).toEqual([["item"], null]);
    a.end.close();
    expect(await until(() => cell.kept.size === 0)).toBe(true);
    expect(cell.tables()).toEqual([]);
  });
  it("一人ずつのアプリで、おかしなクッキーを持つブラウザーにも、新しいものを渡す", async () => {
    vi.stubEnv("ORIGINS", "http://localhost:3000");
    const access = ACCESS.replace(/authenticate[^]*?room:.*\n/, 'mode: "single",\n'),
      c = await Cloud.of(files({ ...ROOMS, "access.js": access })),
      r = await c.get("/", null, { headers: { cookie: "other=1; wcs_single=bad" } });
    expect(r.status).toBe(200);
    const cookie = r.headers.get("set-cookie")!.split(";")[0]!,
      p = await c.dial(null, "", { cookie });
    expect(typeof p).not.toBe("number");
    expect(c.cells.size).toBe(1);
  });
});
/** R2 の代役。 */
class Bucket {
  readonly all = new Map<string, Uint8Array>();
  down = false;
  async put(key: string, body: Uint8Array): Promise<void> {
    if (this.down) throw new Error("down");
    this.all.set(key, body);
  }
  async get(key: string): Promise<{ size: number; body: BodyInit } | null> {
    const b = this.all.get(key);
    return b ? { size: b.length, body: new Blob([b as Uint8Array<ArrayBuffer>]).stream() } : null;
  }
  async delete(keys: string[]): Promise<void> {
    if (this.down) throw new Error("down");
    for (const k of keys) this.all.delete(k);
  }
}
describe("<wcs-server-uploads bucket-env>（R2）", () => {
  const FILES = STATE.replace('"items"]', '"items", "files"]').replace('items: "id"', 'items: "id", files: "id"').replace("title:", "files: [], title:"),
    SHAPE = "files: t.list({ id: t.text(200), name: t.text(200), type: t.text(99), size: t.integer(0), at: t.integer(0), owner: t.maybe(t.text(50)) }, 100)",
    app = (more = ""): Files => ({
      "state.js": FILES,
      "access.js": ACCESS.replace("title: t.text(50)", `title: t.text(50), ${SHAPE}`).replace('"items"],', '"items", "files"],'),
      "server.html": `${RULES}${TABLE}<wcs-server-uploads bucket-env="FILES" url="/up" accept=".txt" ${more} data-wcs="files: files"></wcs-server-uploads>`,
    });
  const send = async (c: Cloud, name: string, text: string): Promise<{ status: number; text: string }> => {
    const form = new FormData();
    form.append("file", new File([text], name));
    const r = new Response(form),
      body = await r.arrayBuffer();
    return c.get("/up?room=a", "ann", { method: "POST", body, headers: { "content-type": r.headers.get("content-type")!, "content-length": String(body.byteLength), origin: "http://localhost:3000" } });
  };
  const start = async (more?: string): Promise<{ c: Cloud; a: Page; bucket: Bucket }> => {
    const bucket = new Bucket(),
      c = await Cloud.of(files(app(more)), { FILES: bucket }),
      a = await page(c);
    await a.open();
    return { c, a, bucket };
  };
  it("送り、一覧に載せ、渡し、消してから時をおいて片付ける", async () => {
    const { c, a, bucket } = await start();
    expect((await send(c, "a.txt", "hello")).status).toBe(201);
    const [f] = (await a.open()).files;
    expect(f).toMatchObject({ name: "a.txt", size: 5, owner: "ann" });
    expect([...bucket.all.keys()]).toEqual([`a/${f.id}`]);
    expect(await c.get(`/up/${f.id}?room=a`, "ann")).toMatchObject({ status: 200, text: "hello" });
    expect((await c.get(`/up/${f.id}?room=b`, "ann")).status).toBe(404);
    expect(await a.remove("files", f.id)).toMatchObject({ ok: true });
    expect((await c.get(`/up/${f.id}?room=a`, "ann")).status).toBe(404);
    expect(bucket.all.size).toBe(1);
    a.end.close();
    await c.cell("a").ring(Date.now() + 700_000);
    expect(bucket.all.size).toBe(0);
    expect(c.cell("a").tables()).toEqual([]);
  });
  it("名前を変えられる。行だけを足すことはできず、消えたものは直せない", async () => {
    const { c, a } = await start();
    await send(c, "a.txt", "hello");
    const [f] = (await a.open()).files;
    expect(await a.push(["=", ["files", ["id", f.id], "name"], "b.txt"])).toMatchObject({ ok: true });
    expect((await a.open()).files[0].name).toBe("b.txt");
    expect(await a.add("files", { ...f, id: "made-up" })).toEqual({ ok: false, reason: "not saved: no file" });
    expect(await a.push(["=", ["files", ["id", f.id], "size"], 1])).toMatchObject({ ok: false });
    await a.remove("files", f.id);
    expect(await a.add("files", f)).toEqual({ ok: false, reason: "not saved: no file" });
    expect((await a.open()).files).toEqual([]);
  });
  it("数と大きさの限り", async () => {
    const { c, a } = await start('max-files="2" max-total="8"');
    expect((await send(c, "a.txt", "12345")).status).toBe(201);
    expect((await send(c, "b.txt", "12345")).status).toBe(507);
    expect((await send(c, "b.txt", "1")).status).toBe(201);
    expect((await send(c, "c.txt", "1")).status).toBe(507);
    expect((await a.open()).files).toHaveLength(2);
  });
  it("バケットが止まっていれば、載せず、片付けはあとで行う", async () => {
    const said = quiet(),
      { c, a, bucket } = await start();
    await send(c, "a.txt", "hello");
    const [f] = (await a.open()).files;
    bucket.down = true;
    expect((await send(c, "b.txt", "hello")).status).toBeGreaterThanOrEqual(500);
    expect((await a.open()).files).toHaveLength(1);
    await a.remove("files", f.id);
    a.end.close();
    await c.cell("a").ring(Date.now() + 700_000);
    expect(said.join()).toContain("not cleared away yet: down");
    bucket.down = false;
    await c.cell("a").ring(Date.now() + 1_300_000);
    expect(bucket.all.size).toBe(0);
    expect(c.cell("a").tables()).toEqual([]);
  });
  it("眠っても、一覧は残る", async () => {
    const { c, a } = await start();
    await send(c, "a.txt", "hello");
    a.end.close();
    await c.cell("a").ring(Date.now() + 2 * QUIET);
    c.cell("a").sleep();
    expect((await (await page(c)).open()).files).toHaveLength(1);
  });
});
describe("<wcs-server-file> と <wcs-server-session>", () => {
  const FILE = (more: string): string => `<wcs-server-file ${more} data-wcs="value: title"></wcs-server-file>`,
    app = (tag: string, more: Files = {}): Files => ({ ...ROOMS, "server.html": RULES.replace(' unsaved="title"', "") + TABLE + tag, ...more });
  it("書くファイルは、部屋のデータベースの行になる", async () => {
    const c = await Cloud.of(files(app(FILE('path="./data/{room}/t.txt" max="8"')))),
      a = await page(c);
    expect((await a.open()).title).toBe("first");
    expect(await a.set("title", "one")).toMatchObject({ ok: true });
    expect(await a.set("title", "two")).toMatchObject({ ok: true });
    expect(await a.set("title", "123456789")).toEqual({ ok: false, reason: "not saved: too large" });
    c.cell("a").sleep();
    expect((await a.open()).title).toBe("two");
    expect(c.cell("a").rows("SELECT path, text FROM wcs_file")).toEqual([{ path: "./data/{room}/t.txt", text: "two" }]);
  });
  it("ほかへの保存が断られたら、書いたものも戻す", async () => {
    const c = await Cloud.of(files(app(FILE('path="./data/{room}/t.json"')))),
      a = await page(c);
    await a.open();
    const cell = c.cell("a");
    cell.db.exec("CREATE TRIGGER no BEFORE INSERT ON item BEGIN SELECT RAISE(ABORT, 'no'); END");
    quiet();
    expect(await a.push(["=", ["title"], "x"], ["~", ["items"], "id", [], [[null, item("1")]]])).toMatchObject({ ok: false });
    expect(cell.rows("SELECT * FROM wcs_file")).toEqual([]);
    expect((await a.open()).title).toBe("first");
  });
  it("読むだけのファイルは、プログラムと一緒に来る", async () => {
    const c = await Cloud.of(files(app(FILE('path="./title.txt" readonly'), { "title.txt": "fixed" }))),
      a = await page(c);
    expect((await a.open()).title).toBe("fixed");
    expect(await a.set("title", "x")).toEqual({ ok: false, reason: "not saved: read-only" });
  });
  it("使えない書きかたは、理由を言って断る", async () => {
    const no = async (tag: string, more?: Files): Promise<string> => {
      const said = quiet();
      return (
        (await fails(async () => {
          await (await Cloud.of(files(app(tag, more)))).get("/?room=a", "ann");
        })) + said.join()
      );
    };
    expect(await no(FILE('path="./data/t.txt"'))).toContain("every room would write this");
    expect(await no(FILE('path="./data/{room}.x" type="xml"'))).toContain("type is json or text");
    expect(await no(FILE('path="./none.txt" readonly'))).toContain("there is no such file");
    expect(await no(FILE('path="./data/{room}.txt" readonly'))).toContain("does not come with the program");
    expect(await no(FILE('path="./t.json" readonly'), { "t.json": "{" })).toContain("is not JSON");
  });
  it("一日で忘れるセッションは、時が来れば、眠っている部屋からも消える", async () => {
    const c = await Cloud.of(files(app('<wcs-server-session path="./data/s.db" days="1" data-wcs="value: title"></wcs-server-session>'))),
      a = await page(c);
    await a.open();
    await a.set("title", "kept");
    a.end.close();
    const cell = c.cell("a");
    await cell.ring(Date.now() + 2 * QUIET);
    cell.sleep();
    expect(cell.rows("SELECT * FROM wcs_session")).toHaveLength(1);
    await cell.ring(Date.now() + 3 * 86_400_000);
    expect(cell.tables()).toEqual([]);
  });
});
describe("wcs-app-server worker", () => {
  it("一度だけ書くファイルは、そのまま残し、足りないものを言う", async () => {
    const dir = files({ ...ROOMS, "public/a b.txt": "x" }),
      at = (name: string): string => join(dir, "worker", name);
    expect(workerOf(dir, join(dir, "state.js")).join()).toContain("ORIGINS is still to be written");
    expect(readFileSync(at("public/a b.txt"), "utf8")).toBe("x");
    expect(readFileSync(at("public/_headers"), "utf8")).toContain("nosniff");
    expect(readFileSync(at("index.js"), "utf8")).not.toContain("shop.example");
    writeFileSync(at("wrangler.jsonc"), "{ /* mine */ }");
    writeFileSync(join(dir, "server.html"), `${RULES}${TABLE}<wcs-server-uploads bucket-env="FILES" url="/up" accept=".txt" data-wcs="files: files"></wcs-server-uploads>`);
    rmSync(join(dir, "public"), { recursive: true });
    expect(workerOf(dir, join(dir, "state.js")).join()).toContain('no R2 binding "FILES"');
    expect(readFileSync(at("wrangler.jsonc"), "utf8")).toBe("{ /* mine */ }");
    expect(existsSync(at("public/a b.txt"))).toBe(false);
  });
  it("自分が作ったのでない worker/ には、書かない", async () => {
    const dir = files({ ...ROOMS, "worker/public/x.txt": "mine" });
    expect(await fails(() => workerOf(dir, join(dir, "state.js")))).toContain("was not made by this");
    expect(readFileSync(join(dir, "worker/public/x.txt"), "utf8")).toBe("mine");
    const other = files({ ...ROOMS, "worker/index.js": "mine" });
    expect(await fails(() => workerOf(other, join(other, "state.js")))).toContain("was not made by this");
    expect(readFileSync(join(other, "worker/index.js"), "utf8")).toBe("mine");
  });
  it("バケットは、wrangler.jsonc に名前を書く", () => {
    const dir = files({ ...ROOMS, "server.html": `${RULES}${TABLE}<wcs-server-uploads bucket-env="MY_FILES" url="/up" accept=".txt" data-wcs="files: files"></wcs-server-uploads>` });
    workerOf(dir, join(dir, "state.js"));
    expect(JSON.parse(readFileSync(join(dir, "worker/wrangler.jsonc"), "utf8")).r2_buckets).toEqual([{ binding: "MY_FILES", bucket_name: expect.stringMatching(/-my-files$/) }]);
  });
});
describe("使えない書きかた", () => {
  it("理由を言って断る", async () => {
    const no = async (tag: string, access = ACCESS): Promise<string> => {
      const said = quiet();
      const made = await fails(async () => {
        const c = await Cloud.of(files({ "access.js": access, "server.html": RULES + tag }), { DB: "text" });
        await c.get("/?room=a", "ann");
      });
      return made + said.join();
    };
    const table = (more: string, name = "item"): string => TABLE.replace('room-column="room"', "").replace('table="item"', `table="${name}" ${more}`);
    expect(await no(table("shared"))).toContain("each room has a database of its own");
    expect(await no(table('room-column="room"', "wcs_file"))).toContain("another name");
    expect(await no(TABLE.replace("./data/app.db", "../app.db"))).toContain("a path in ./data/");
    expect(await no(`<wcs-server-postgres database-env="DB" table="item" columns="id text" data-wcs="rows: items"></wcs-server-postgres>`)).toContain("not at Cloudflare");
    expect(await no(`<wcs-server-directory path="./m" url="/m" data-wcs="files: items"></wcs-server-directory>`)).toContain("no directory");
    expect(await no(`<wcs-server-uploads path="./data/m" url="/m" data-wcs="files: items"></wcs-server-uploads>`)).toContain("bucket-env");
    expect(await no(`<wcs-server-uploads bucket-env="DB" url="/m" accept=".txt" data-wcs="files: items"></wcs-server-uploads>`)).toContain("R2 binding");
  });
});

describe("pages/ と rooms/", () => {
  const UPLOADS = `<wcs-server-uploads bucket-env="FILES" url="/files" accept=".txt" data-wcs="files: files"></wcs-server-uploads>`,
    site = (more: Files = {}): string => files({ ...SITE, "rooms/board/server.html": rules(table("card") + UPLOADS), ...more }),
    begin = async (more?: Files): Promise<{ c: Cloud; bucket: Bucket }> => {
      const bucket = new Bucket();
      return { c: await Cloud.of(site(more), { FILES: bucket }), bucket };
    };
  it("部屋ごとに一つの Durable Object。違うページから入っても同じ部屋で、種類が違えば別", async () => {
    const { c } = await begin(),
      a = await page(c, "ann", "?kind=board&room=home"),
      b = await page(c, "bob", "?kind=board&room=home"),
      d = await page(c, "bob", "?kind=me");
    for (const p of [a, b, d]) await p.open();
    await a.add("items", item("1", "for home"));
    expect(await until(() => JSON.stringify(b.got).includes("for home"))).toBe(true);
    expect(d.got).toEqual([]);
    for (const path of ["/boards/home", "/boards/home/print"]) expect((await c.get(path, "ann")).text).toMatch(/room="home"[^]*\/rooms\/board\/home<[^]*for home/);
    expect((await c.get("/news", "ann")).status).toBe(200);
    expect((await c.get("/", "ann")).status).toBe(200);
    expect([...c.cells.keys()].map((k) => k.replace(/^me\..{43}$/, "me.…"))).toEqual(["board.home", "me.…", "all.", "me.…"]);
    expect(c.cell("board.home").rows("SELECT id, room FROM card")).toEqual([{ id: "1", room: "home" }]);
    expect(c.cell("board.home").tables()).not.toContain("mine");
  });
  it("入口で断る。部屋の無いページと、無いページは、部屋を起こさない", async () => {
    const { c } = await begin();
    expect((await c.get("/boards/closed", "ann")).status).toBe(403);
    expect((await c.get("/boards/home")).status).toBe(303);
    expect((await c.get("/sign-in")).text).toBe(SITE["pages/sign-in/index.html"]);
    expect(await c.get("/nothing", "ann")).toMatchObject({ status: 404, text: SITE["pages/404.html"] });
    expect(await c.dial("ann", "?kind=board&room=closed")).toBe(4403);
    expect(await c.dial("ann", "?kind=x")).toBe(4403);
    expect(await c.dial(null, "?kind=board&room=home")).toBe(4401);
    expect((await c.get("/rooms/board/state.js")).text).toContain("$remote");
    expect(c.cells.size).toBe(0);
  });
  it("部屋は、ほかの種類の部屋あての頼みを受けない", async () => {
    quiet();
    const { c } = await begin();
    await (await page(c, "ann", "?kind=board&room=home")).open();
    for (const path of ["/", "/boards/other", "/news"]) {
      const r = await c.cell("board.home").fetch(new Request(`http://localhost:3000${path}`, { headers: { host: "localhost:3000", cookie: "user=ann" } }));
      expect([path, r.status]).toEqual([path, 500]);
    }
  });
  it("部屋のファイルは、バケツの中でも種類ごと。眠って目覚めても続く", async () => {
    const { c, bucket } = await begin(),
      form = new FormData();
    form.append("file", new File(["hello"], "a.txt"));
    const r = new Response(form),
      body = await r.arrayBuffer(),
      sent = await c.get("/rooms/board/home/files", "ann", { method: "POST", body, headers: { "content-type": r.headers.get("content-type")!, "content-length": String(body.byteLength), origin: "http://localhost:3000" } });
    expect(sent.status).toBe(201);
    const a = await page(c, "ann", "?kind=board&room=home"),
      [f] = (await a.open()).files;
    expect([...bucket.all.keys()]).toEqual([`board.home/${f.id}`]);
    expect((await c.get(`/rooms/board/home/files/${f.id}`, "ann")).text).toBe("hello");
    expect((await c.get(`/rooms/board/other/files/${f.id}`, "ann")).status).toBe(404);
    c.cell("board.home").sleep();
    expect(await a.add("items", item("2"))).toMatchObject({ ok: true });
    expect(c.cell("board.home").rows("SELECT id FROM card")).toEqual([{ id: "2" }]);
  });
  it("時計は、その種類の部屋でだけ鳴る", async () => {
    const clock = `<wcs-server-schedule every="60000" data-wcs="eventToken.fired: rang"></wcs-server-schedule>`,
      { c } = await begin({
        "rooms/me/server.html": rules(table("mine") + clock, ""),
        "rooms/me/state.js": STATE.replace("$remote: {", '$eventTokens: ["rang"], $on: { rang: (state) => { state.items = state.items.concat({ id: "c" + state.items.length, text: "tick", done: false }); } }, $remote: {').replace('"title", ', ""),
        "rooms/me/access.js": SITE["rooms/me/access.js"]!.replace("title: t.text(50), ", "").replace('"title", ', ""),
      });
    for (const q of ["?kind=me", "?kind=board&room=home"]) {
      const p = await page(c, "ann", q);
      await p.open();
      await p.add("items", item("1"));
      p.end.close();
    }
    const [me, board] = [...c.cells.values()];
    await me!.ring(Date.now() + 61_000);
    await board!.ring(Date.now() + 61_000);
    expect(me!.rows("SELECT id FROM mine ORDER BY id")).toEqual([{ id: "1" }, { id: "c1" }]);
    expect(board!.rows("SELECT id FROM card")).toEqual([{ id: "1" }]);
  });
});
