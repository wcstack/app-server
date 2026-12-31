/** 送られたファイルと、置かれたファイル。 */
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { App } from "../src/app.js";
import { filesIn, hold, pace } from "../src/components/intake.js";
import { asName, isWhat } from "../src/components/names.js";
import { ACCESS, ALONE, dial, endAll, fails, files, type Files, get, ORIGIN, quiet, RULES, SQLITE, start, STATE, until } from "./support.js";

const PACE = { ...pace };
afterEach(async () => {
  await endAll();
  vi.restoreAllMocks();
  Object.assign(pace, PACE);
});
const FILES = STATE.replace('"items"]', '"items", "files"]').replace('items: "id"', 'items: "id", files: "id"').replace("title:", "files: [], title:"),
  SHAPE = "files: t.list({ id: t.text(200), name: t.text(200), type: t.text(99), size: t.integer(0), at: t.integer(0), owner: t.maybe(t.text(50)) }, 100)",
  app = (tag: string, more: Files = {}, access = ALONE): Files => ({
    "state.js": FILES,
    "access.js": access.replace("title: t.text(50)", `title: t.text(50), ${SHAPE}`).replace('"items"],', '"items", "files"],'),
    "server.html": RULES + (access === ACCESS ? SQLITE.replace("table=", "shared table=") : SQLITE) + tag,
    ...more,
  }),
  UP = (more = "", path = "./data/files"): string => `<wcs-server-uploads path="${path}" url="/up" accept=".txt,.png,.html" ${more} data-wcs="files: files"></wcs-server-uploads>`,
  DIR = (more = "", path = "./manuals"): string => `<wcs-server-directory path="${path}" url="/manuals" accept=".txt,.png,.html" ${more} data-wcs="files: files"></wcs-server-directory>`;
const PNG = "\x89PNG\r\n\x1a\nrest";
type Sent = [name: string, content: string];
async function form(sent: Sent[]): Promise<{ body: Uint8Array; headers: Record<string, string> }> {
  const f = new FormData();
  for (const [name, text] of sent) f.append("file", new File([Buffer.from(text, "latin1")], name));
  const r = new Response(f),
    body = new Uint8Array(await r.arrayBuffer());
  return { body, headers: { "content-type": r.headers.get("content-type")!, "content-length": String(body.length), origin: ORIGIN } };
}
async function send(a: App, sent: Sent[], user: string | null = "ann", headers: Record<string, string> = {}, at = "/up"): Promise<[number, string]> {
  const f = await form(sent),
    r = await get(a, at, user, { method: "POST", body: f.body as BodyInit, headers: { ...f.headers, ...headers } });
  return [r.status, r.text];
}
/** もう一つのサーバーが、部屋を開けて、いなくなる。 */
const endLess = async (dir: string): Promise<void> => {
  const { createApp } = await import("../src/app.js"),
    { optionsOf } = await import("../src/open.js"),
    b = await createApp(optionsOf(dir, true));
  await get(b, "/", "ann");
  await b.end(0);
};
const kept = (dir: string): string[] => (existsSync(`${dir}/data/files`) ? readdirSync(`${dir}/data/files`) : []);

describe("<wcs-server-uploads>", () => {
  it("送ると一覧の行になり、読め、行を消すとファイルも消える", async () => {
    const dir = files(app(UP())),
      a = await start(dir),
      p = await dial(a, "ann");
    await p.open();
    expect(kept(dir)).toEqual([]);
    const [status, id] = await send(a, [["日本 (1).txt", "hello"]]);
    expect(status).toBe(201);
    expect((await (await dial(a, "bob")).open()).files).toEqual([{ id, name: "日本 (1).txt", type: "text/plain", size: 5, at: expect.any(Number), owner: "ann" }]);
    expect(kept(dir).sort()).toEqual([id, `${id}.json`]);
    const r = await get(a, `/up/${id}`, "bob");
    expect([r.status, r.text]).toEqual([200, "hello"]);
    expect(r.headers.get("content-disposition")).toBe("attachment; filename*=UTF-8''%E6%97%A5%E6%9C%AC%20%281%29.txt");
    expect(r.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
    expect((await get(a, `/up/${id}`, "bob", { headers: { "if-none-match": r.headers.get("etag")! } })).status).toBe(304);
    const head = await get(a, `/up/${id}`, "bob", { method: "HEAD" });
    expect([head.text, head.headers.get("content-length")]).toEqual(["", "5"]);
    expect((await get(a, `/up/${id}`, "bob", { method: "DELETE" })).status).toBe(405);
    expect((await get(a, `/up/${id}`)).status).toBe(401);
    expect((await get(a, "/up/%ZZ", "bob")).status).toBe(404);
    expect(await p.remove("files", id)).toMatchObject({ ok: true });
    expect((await get(a, `/up/${id}`, "bob")).status).toBe(404);
    await endAll();
    expect(kept(dir)).toEqual([]);
  });
  it("始まり直しても残り、途中で落ちた残りは片付ける", async () => {
    const dir = files(app(UP())),
      [, id] = await send(await start(dir), [["a.txt", "a"]]);
    await endAll();
    const half = crypto.randomUUID(),
      coming = crypto.randomUUID();
    for (const n of [half, coming]) writeFileSync(`${dir}/data/files/${n}`, "half");
    utimesSync(`${dir}/data/files/${half}`, 0, 0);
    writeFileSync(`${dir}/data/files/notes.txt`, "somebody's own");
    const a = await start(dir);
    expect((await (await dial(a, "ann")).open()).files.map((f: any) => f.id)).toEqual([id]);
    expect(kept(dir).sort()).toEqual([id, `${id}.json`, coming, "notes.txt"].sort());
    expect((await get(a, "/up/notes.txt", "ann")).status).toBe(404);
  });
  it("名前は変えられる。行だけを足したり、ほかの項目や種類を変えたりはできない", async () => {
    const dir = files(app(UP())),
      a = await start(dir),
      p = await dial(a, "ann");
    quiet();
    await p.open();
    const [, id] = await send(a, [["a.txt", "a"]]),
      set = (k: string, v: unknown) => p.push(["=", ["files", ["id", id], k], v]);
    expect(await set("name", "b.txt")).toMatchObject({ ok: true });
    expect(JSON.parse(readFileSync(`${dir}/data/files/${id}.json`, "utf8"))).toMatchObject({ name: "b.txt", owner: "ann" });
    expect(await set("name", "b.html")).toMatchObject({ ok: false, reason: "not saved: name" });
    expect(await set("name", "../b.txt")).toMatchObject({ ok: false, reason: "not saved: name" });
    expect(await set("owner", "bob")).toMatchObject({ ok: false, reason: "not saved: read-only" });
    const row = { id: crypto.randomUUID(), name: "c.txt", type: "text/plain", size: 1, at: 1, owner: "ann" };
    expect(await p.add("files", row)).toMatchObject({ ok: false, reason: "not saved: no file" });
  });
  it("ほかの保存先が断ったら、ファイルも戻す", async () => {
    // (送る前に行がある表が、同じ変更で断る)
    const access = ALONE.replace("write:", "commands: { both: { allow: true, run(s) { s.files = []; s.items = [{ id: '1', text: '', done: false }]; } } }, write:"),
      dir = files(app(UP(), {}, access));
    writeFileSync(`${dir}/server.html`, readFileSync(`${dir}/server.html`, "utf8").replace("text text", "text text check(text <> '')"));
    const a = await start(dir),
      p = await dial(a, "ann");
    quiet();
    await p.open();
    const [, id] = await send(a, [["a.txt", "a"]]);
    expect(await fails(() => p.call("call", "both", []))).toMatch(/not saved/);
    expect((await get(a, `/up/${id}`, "ann")).text).toBe("a");
  });
  it("受け取らないもの: 種類・大きさ・名前・ほかのサイト・知らない人・書けない人", async () => {
    const dir = files(app(UP('max="10"'))),
      a = await start(dir);
    quiet();
    expect(await send(a, [["a.exe", "x"]])).toEqual([415, "type"]);
    expect(await send(a, [["a.png", "not one"]])).toEqual([415, "type"]);
    expect(await send(a, [["a.txt", "x".repeat(11)]])).toEqual([413, "too large"]);
    expect(await send(a, [["a.txt", "x".repeat(70_000)]])).toEqual([413, "too large"]);
    expect(await send(a, [[".hidden.txt", "x"]])).toEqual([400, "name"]);
    expect(await send(a, [])).toEqual([400, "no file"]);
    expect(await send(a, [["ok.txt", "x"], ["a.exe", "x"]])).toEqual([415, "type"]);
    expect(await send(a, [["a.txt", "x"]], "ann", { origin: "https://evil.example" })).toEqual([403, "another site"]);
    expect((await send(a, [["a.txt", "x"]], null))[0]).toBe(401);
    expect((await get(a, "/up", "ann", { method: "POST", body: "x", headers: { origin: ORIGIN } })).status).toBe(411);
    expect((await get(a, "/up", "ann", { method: "POST", body: "x", headers: { origin: ORIGIN, "content-length": "1" } })).text).toBe("not a form");
    expect((await get(a, "/up", "ann")).status).toBe(405);
    expect(kept(dir)).toEqual([]);
    const no = files(app(UP(), {}, ALONE)),
      js = readFileSync(`${no}/access.js`, "utf8");
    writeFileSync(`${no}/access.js`, js.replace('"items", "files"],', '"items"],'));
    expect((await send(await start(no), [["a.txt", "x"]]))[0]).toBe(403);
    expect(kept(no)).toEqual([]);
  });
  it("数と合計。同時に送っても超えない", async () => {
    const dir = files(app(UP('max="10" max-files="3"'))),
      a = await start(dir),
      all = await Promise.all(["1", "2", "3", "4", "5"].map((n) => send(a, [[`${n}.txt`, n]])));
    expect(all.map(([s]) => s).sort()).toEqual([201, 201, 201, 507, 507]);
    expect(kept(dir).length).toBe(6);
    const small = await start(files(app(UP('max="10" max-total="12"'))));
    expect((await send(small, [["1.txt", "12345678"]]))[0]).toBe(201);
    expect((await send(small, [["1.txt", "12345678"]]))[0]).toBe(507);
  });
  it("部屋ごとの場所。ほかの部屋のファイルは読めない", async () => {
    const dir = files(app(UP("", "./data/{room}/files"), {}, ACCESS)),
      a = await start(dir),
      [status, id] = await send(a, [["a.txt", "red's"]], "ann", {}, "/up?room=red");
    expect(status).toBe(201);
    expect((await get(a, `/up/${id}?room=red`, "bob")).text).toBe("red's");
    expect((await get(a, `/up/${id}?room=blue`, "bob")).status).toBe(404);
    expect((await get(a, `/up/${id}`, "bob")).status).toBe(403);
  });
  it("同じ場所を見る二つのサーバー: 送られている途中のものを消さず、名前の変更も伝わる", async () => {
    const dir = files(app(UP('poll="20"'))),
      a = await start(dir),
      ids = await Promise.all([1, 2, 3].map(async (n) => {
        const sent = send(a, [[`${n}.txt`, "x"]]);
        await until(() => kept(dir).length >= n);
        await endLess(dir);
        return (await sent)[1];
      })),
      b = await start(dir),
      pa = await dial(a, "ann"),
      pb = await dial(b, "bob"),
      name = (v: string) => ["=", ["files", ["id", ids[0]], "name"], v];
    for (const id of ids) expect((await get(b, `/up/${id}`, "ann")).status).toBe(200);
    await pa.open();
    await pb.open();
    expect(await pa.push(name("renamed.txt"))).toMatchObject({ ok: true });
    expect(await until(() => JSON.stringify(pb.got).includes("renamed.txt"))).toBe(true);
    expect(await pb.push(name("again.txt"))).toMatchObject({ ok: true });
    expect(JSON.parse(readFileSync(`${dir}/data/files/${ids[0]}.json`, "utf8")).name).toBe("again.txt");
  });
  it("数字の id の人が送ったファイルも、その人のもの", async () => {
    const access = ALONE.replace("{ user: { id: user(req) } }", "{ user: { id: 7 } }"),
      dir = files(app(UP(), {}, access)),
      js = readFileSync(`${dir}/access.js`, "utf8");
    writeFileSync(`${dir}/access.js`, js.replace("owner: t.maybe(t.text(50))", "owner: t.maybe(t.integer())").replace('write: ["title", "items", "files"]', 'write: { "files.*": { add: ({ user, next }) => next.owner === user.id } }'));
    expect((await send(await start(dir), [["a.txt", "a"]]))[0]).toBe(201);
  });
  it("max は一つずつの大きさ。合わせて超えてもよい", async () => {
    const a = await start(files(app(UP('max="60000"'))));
    expect((await send(a, [["1.txt", "x".repeat(50_000)], ["2.txt", "x".repeat(50_000)], ["3.txt", "x".repeat(50_000)]]))[0]).toBe(201);
  });
  it("ほかの人が置き換えたリンクはたどらない", async () => {
    const dir = files(app(UP(), { "secret.txt": "SECRET" })),
      a = await start(dir),
      [, id] = await send(a, [["a.txt", "a"]]);
    rmSync(`${dir}/data/files/${id}`);
    symlinkSync(`${dir}/secret.txt`, `${dir}/data/files/${id}`);
    expect((await get(a, `/up/${id}`, "ann")).status).toBe(404);
  });
  it("始まらない", async () => {
    const why = (tag: string, access = ALONE): Promise<string> => fails(() => start(files(app(tag, {}, access))));
    expect(await why(UP().replace('url="/up"', ""))).toMatch(/an address of its own/);
    expect(await why(UP().replace(/accept="[^"]*"/, ""))).toMatch(/what may be in it/);
    expect(await why(UP().replace(/accept="[^"]*"/, 'accept="image/*"'))).toMatch(/is not like .png/);
    expect(await why(UP(`max="${hold.most}"`))).toMatch(/at most/);
    expect(await why(UP("", "./manuals"))).toMatch(/only what is in data\/ can be written/);
    expect(await why(UP(), ACCESS)).toMatch(/every room would/);
    expect(await why(UP() + DIR().replace("./manuals", "./public").replace("/manuals", "/up"))).toMatch(/<wcs-server-directory url="\/up">: an address of its own/);
  });
});

describe("送り手", () => {
  const slow = (chunks: (string | number)[], length = 1000): Request =>
    new Request(ORIGIN, {
      method: "POST",
      headers: { "content-length": String(length), "content-type": "multipart/form-data; boundary=x" },
      duplex: "half",
      body: new ReadableStream({
        async pull(c) {
          while (typeof chunks[0] === "number") await new Promise((ok) => setTimeout(ok, chunks.shift() as number));
          if (chunks.length) c.enqueue(new TextEncoder().encode(chunks.shift() as string));
          else c.close();
        },
      }),
    } as RequestInit);
  const ask = async (r: Request, who = "a", max = 1000): Promise<string> => {
    const a = await filesIn(r, who, max, async (f) => new Response(String(f.length)));
    return `${a.status} ${await a.text()}`;
  };
  it("黙っている人、遅すぎる人は待たない", async () => {
    Object.assign(pace, { still: 30 });
    expect(await ask(slow(["a", 200, "b"]))).toBe("408 too slow");
    Object.assign(pace, { still: 60, least: 1000 });
    expect(await ask(slow(Array.from({ length: 40 }, (_, i) => (i % 2 ? 20 : "a"))))).toBe("408 too slow");
  });
  it("言ったより長い、部品が多すぎる、途中で切れた", async () => {
    expect(await ask(slow(["abc"], 2))).toBe("400 not a form");
    expect(await ask(slow(["--x\r\n".repeat(300)], 5000), "a", 5000)).toBe("400 more than 200 parts");
    const cut = slow([]);
    Object.defineProperty(cut, "body", { value: new ReadableStream({ pull: (c) => c.error(new Error("left")) }) });
    expect(await ask(cut)).toBe("400 not a form");
  });
  it("一人が持てる量には限りがあり、終わればまた空く", async () => {
    const big = "x".repeat(10 << 20),
      many = await Promise.all([1, 2, 3].map(() => ask(slow([big, 50], 10 << 20), "one", 10 << 20)));
    expect(many.filter((x) => x === "503 busy").length).toBeGreaterThan(0);
    expect(await ask(slow([big], 10 << 20), "one", 10 << 20)).toBe("400 not a form");
  });
});

describe("<wcs-server-directory>", () => {
  const some = { "manuals/a.txt": "a", "manuals/b.exe": "b", "manuals/.c.txt": "c", "manuals/p.png": "", "manuals/page.html": "<script>1</script>", "manuals/fake.png": "<svg>" };
  it("置かれたファイルを、自分の名前で並べて渡す。足されれば届く", async () => {
    const dir = files(app(DIR('poll="20"'), some)),
      a = await start(dir),
      p = await dial(a, "ann");
    expect((await p.open()).files.map((f: any) => f.id).sort()).toEqual(["a.txt", "fake.png", "p.png", "page.html"]);
    writeFileSync(`${dir}/manuals/new one.txt`, "n");
    expect(await until(() => JSON.stringify(p.got).includes("new one.txt"))).toBe(true);
    expect((await get(a, "/manuals/new%20one.txt", "ann")).text).toBe("n");
    for (const id of ["b.exe", ".c.txt", "..%2fserver.html", "nothing.txt"]) expect((await get(a, `/manuals/${id}`, "ann")).status, id).toBe(404);
    rmSync(`${dir}/manuals/a.txt`);
    expect((await get(a, "/manuals/a.txt", "ann")).status).toBe(404);
  });
  it("このサイトのページとしては開かせない", async () => {
    const dir = files(app(DIR(), some));
    writeFileSync(`${dir}/manuals/p.png`, PNG, "latin1");
    const a = await start(dir),
      how = async (id: string): Promise<string[]> => {
        const { headers: h } = await get(a, `/manuals/${id}`, "ann");
        return [h.get("content-type")!, h.get("content-disposition")!.split(";")[0]!, h.get("x-content-type-options")!];
      };
    expect(await how("page.html")).toEqual(["application/octet-stream", "attachment", "nosniff"]);
    expect(await how("p.png")).toEqual(["image/png", "inline", "nosniff"]);
    expect(await how("fake.png")).toEqual(["image/png", "attachment", "nosniff"]);
  });
  it("読むだけ。送れず、行を変えても保存できない", async () => {
    const dir = files(app(DIR(), some)),
      a = await start(dir),
      p = await dial(a, "ann");
    quiet();
    await p.open();
    expect((await send(a, [["x.txt", "x"]], "ann", {}, "/manuals"))[0]).toBe(405);
    await p.remove("files", "a.txt");
    expect(existsSync(`${dir}/manuals/a.txt`)).toBe(true);
  });
  it("場所が無くなったら一度だけ知らせ、戻れば続ける", async () => {
    const dir = files(app(DIR('poll="10"'), some)),
      a = await start(dir),
      p = await dial(a, "ann"),
      said = quiet();
    await p.open();
    renameSync(`${dir}/manuals`, `${dir}/away`);
    expect(await until(() => said.length)).toBe(true);
    writeFileSync(`${dir}/away/z.txt`, "z");
    renameSync(`${dir}/away`, `${dir}/manuals`);
    expect(await until(() => JSON.stringify(p.got).includes("z.txt"))).toBe(true);
    expect(said.length).toBe(1);
  });
  it("始まらない", async () => {
    const why = (tag: string, more: Files = some): Promise<string> => fails(() => start(files(app(tag, more))));
    expect(await why(DIR(), {})).toMatch(/not a directory/);
    expect(await why(DIR("", "../x"))).toMatch(/outside the app/);
    expect(await why(DIR().replace('url="/manuals"', ""))).toMatch(/an address of its own/);
    const rooms = await start(files(app(DIR("", "./docs/{room}"), { "docs/red/a.txt": "a" }, ACCESS))),
      list = async (room: string) => (await (await dial(rooms, "ann", `?room=${room}`)).open()).files.length;
    expect([await list("red"), await list("blue")]).toEqual([1, 0]);
    const dir = files(app(DIR(), {}));
    symlinkSync(homedir(), `${dir}/manuals`, "junction");
    expect(await fails(() => start(dir))).toMatch(/outside the app/);
  });
});

it("名前: 見せるだけのもので、場所にはならない", () => {
  for (const bad of [1, "", " ", ".x", "a/b", "a\\b", "a\nb", "a\u202Eb", "\ud800", "x".repeat(201)]) expect(asName(bad), String(bad)).toBe(null);
  expect(asName(" か\u3099.txt ")).toBe("が.txt");
  expect(isWhat("a.txt", Buffer.from("anything"))).toBe(true);
});
