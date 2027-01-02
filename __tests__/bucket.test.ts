import { createHmac, randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { App } from "../src/app.js";
import { bucketOf, patience } from "../src/components/buckets.js";
import { begin, q, URL_ } from "./database.js";
import { dial, endAll, fails, files, type Files, get, ORIGIN, type Page, quiet, request, start, until } from "./support.js";

/** 記憶の中のバケットと、クラウドがサーバーに渡す身分証。`trouble` は、次からの答えを変える。 */
class Cloud {
  readonly objects = new Map<string, Buffer>();
  readonly asked: { method: string; url: string; headers: http.IncomingHttpHeaders }[] = [];
  trouble: ((method: string, url: string) => number | "cut" | "silent" | "short" | "late" | "stuck" | undefined) | null = null;
  tokens = 0;
  /** 身分証の代わりに返すもの。"{" は、そこで止まる。 */
  strange = "";
  expires = 3600;
  private readonly server = http.createServer(async (req, res) => {
    const all: Buffer[] = [],
      { method = "", url = "", headers } = req;
    for await (const c of req) all.push(c as Buffer);
    if (this.strange && (headers["metadata-flavor"] || headers["x-identity-header"] || url === "/role")) return void (this.strange === "{" ? res.write("{") : res.end(this.strange));
    if (headers["metadata-flavor"]) return void res.end(JSON.stringify({ access_token: `g${++this.tokens}`, expires_in: this.expires }));
    if (headers["x-identity-header"]) return void res.end(JSON.stringify({ access_token: `a${++this.tokens}`, expires_on: String(Math.floor(Date.now() / 1000) + this.expires) }));
    if (url === "/role") return void res.end(JSON.stringify({ AccessKeyId: `role${++this.tokens}`, SecretAccessKey: "s", Token: "t", Expiration: new Date(Date.now() + this.expires * 1000) }));
    this.asked.push({ method, url, headers });
    const t = this.trouble?.(method, url);
    if (t === "cut") return void req.socket.destroy();
    if (t === "silent") return;
    if (t === "stuck") return void res.writeHead(400).write("<Error>");
    if (t === "late") await new Promise((ok) => setTimeout(ok, 300));
    if (typeof t === "number") return void res.writeHead(t).end("<Error><Code>SlowDown</Code></Error>");
    const at = new URL(url, "http://x"),
      key = decodeURIComponent(at.searchParams.get("name") ?? at.pathname.replace(/^\/(storage\/v1\/b\/bucket\/o|account\/bucket|bucket)\//, ""));
    if (method === "PUT" || method === "POST") this.objects.set(key, Buffer.concat(all));
    else if (!this.objects.has(key)) return void res.writeHead(404).end("<Error><Code>NoSuchKey</Code></Error>");
    if (method === "DELETE") this.objects.delete(key);
    res.end(method === "GET" ? this.objects.get(key)!.subarray(t === "short" ? 1 : 0) : "");
  });
  get at(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }
  open(): Promise<void> {
    return new Promise((ok) => this.server.listen(0, "127.0.0.1", ok));
  }
  close(): void {
    this.server.closeAllConnections();
    this.server.close();
  }
  clear(): void {
    this.objects.clear();
    this.asked.length = this.tokens = 0;
    this.trouble = null;
    this.strange = "";
    this.expires = 3600;
  }
}
const cloud = new Cloud();
beforeAll(() => cloud.open());
afterAll(() => cloud.close());
afterEach(async () => {
  await endAll();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  cloud.clear();
});
const no = (why: string): never => {
  throw new Error(why);
};
const bucket = (address: string): ReturnType<typeof bucketOf> => {
  vi.stubEnv("B", address);
  return bucketOf("B", no);
};
const keys = (): void => {
  vi.stubEnv("AWS_ACCESS_KEY_ID", "id");
  vi.stubEnv("AWS_SECRET_ACCESS_KEY", "secret");
};
const text = async (b: ReturnType<typeof bucketOf>, key: string): Promise<string | null> => {
  const got = await b.get(key);
  return got && (await new Response(got.body).text());
};
const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);
const s3 = (): string => `s3://bucket/app?region=r&endpoint=${cloud.at}`;

describe("バケット", () => {
  const near = (): [string, string, () => void][] => [
    ["S3", s3(), keys],
    [
      "Cloud Storage",
      "gs://bucket/app",
      () => {
        vi.stubEnv("STORAGE_EMULATOR_HOST", cloud.at.slice(7));
        vi.stubEnv("GCE_METADATA_HOST", cloud.at.slice(7));
      },
    ],
    [
      "Blob Storage",
      `${cloud.at}/account/bucket/app`,
      () => {
        vi.stubEnv("IDENTITY_ENDPOINT", `${cloud.at}/msi`);
        vi.stubEnv("IDENTITY_HEADER", "h");
      },
    ],
  ];
  it("置き、読み、消す。無いものは null で、消しても困らない。身分証は使い回す", async () => {
    for (const [kind, address, as] of near()) {
      cloud.clear();
      as();
      const b = bucket(address),
        key = `${b.prefix}t/room/日本 (1)'.txt`;
      expect(b.prefix).toBe("app/");
      await b.put(key, bytes("hello"));
      expect([kind, [...cloud.objects.keys()]]).toEqual([kind, [key]]);
      expect(await b.get(key)).toMatchObject({ size: 5 });
      expect(await text(b, key)).toBe("hello");
      await b.del(key);
      await b.del(key);
      expect(await b.get(key)).toBe(null);
      expect(cloud.tokens).toBeLessThanOrEqual(1);
      expect(cloud.asked.every((a) => a.headers.authorization)).toBe(true);
      expect(cloud.asked[0]!.headers["content-type"]).toBe("application/octet-stream");
    }
  });
  it("混んでいれば、もう一度頼む。だめだと言われたら、頼み直さない", async () => {
    keys();
    const b = bucket(s3());
    let n = 0;
    cloud.trouble = () => (n++ < 2 ? 503 : undefined);
    await b.put("a", bytes("x"));
    expect(cloud.asked).toHaveLength(3);
    cloud.trouble = () => 403;
    cloud.asked.length = 0;
    expect(await fails(() => b.put("a", bytes("x")))).toBe("S3: PUT 403 SlowDown");
    expect(cloud.asked).toHaveLength(1);
    cloud.trouble = () => "cut";
    expect(await fails(() => b.get("a"))).toMatch(/^S3: (UND_ERR_SOCKET|ECONNRESET)$/);
    vi.spyOn(patience, "bucket", "get").mockReturnValue(30);
    cloud.trouble = () => "silent";
    expect(await fails(() => b.get("a"))).toBe("S3: no answer");
    // (始まって、終わらない答え)
    cloud.trouble = () => "stuck";
    expect(await fails(() => b.put("a", bytes("x")))).toBe("S3: no answer");
    // (よその場所へ行けと言われても行かない。何と言われたかは分かる)
    cloud.trouble = () => 301;
    cloud.asked.length = 0;
    expect(await fails(() => b.get("a"))).toBe("S3: GET 301 SlowDown");
    expect(cloud.asked).toHaveLength(1);
  });
  it("身分証の答えが途中で止まっても、JSON でなくても、待ち続けず、中身を言葉に出さない", async () => {
    vi.stubEnv("GCE_METADATA_HOST", cloud.at.slice(7));
    vi.stubEnv("STORAGE_EMULATOR_HOST", cloud.at.slice(7));
    vi.spyOn(patience, "identity", "get").mockReturnValue(50);
    const b = bucket("gs://bucket");
    cloud.strange = "{";
    expect(await fails(() => b.get("a"))).toBe("the service account: no answer");
    cloud.strange = "SECRET";
    expect(await fails(() => b.get("a"))).toBe("the service account: not JSON");
    cloud.strange = "";
    expect(await b.get("a")).toBe(null);
  });
  it("ECS の役割の鍵は、終わる前に新しくする。身分証が無ければ、そう言う", async () => {
    vi.stubEnv("AWS_ACCESS_KEY_ID", "");
    vi.stubEnv("AWS_CONTAINER_CREDENTIALS_FULL_URI", `${cloud.at}/role`);
    vi.stubEnv("AWS_CONTAINER_AUTHORIZATION_TOKEN", "pass");
    const b = bucket(s3());
    cloud.expires = 60;
    await b.put("a", bytes("x"));
    await b.get("a");
    expect(cloud.asked.map((a) => /Credential=(\w+)\//.exec(a.headers.authorization!)![1])).toEqual(["role1", "role2"]);
    expect(cloud.asked[0]!.headers["x-amz-security-token"]).toBe("t");
    // (答えなくなっても、前の鍵が使えるうちは困らない)
    vi.stubEnv("AWS_CONTAINER_CREDENTIALS_FULL_URI", "http://127.0.0.1:2/role");
    expect(await text(b, "a")).toBe("x");
    expect(await fails(() => bucket(s3()).get("a"))).toBe("the task's role: ECONNREFUSED");
    vi.stubEnv("AWS_CONTAINER_CREDENTIALS_FULL_URI", "");
    expect(await fails(() => bucket(s3()).get("a"))).toMatch(/no AWS_ACCESS_KEY_ID/);
    vi.stubEnv("IDENTITY_ENDPOINT", "");
    expect(await fails(() => bucket(`${cloud.at}/account/bucket`).get("a"))).toMatch(/no managed identity/);
  }, 20_000);
  it("住所の間違い。住所は、言葉に出さない", async () => {
    for (const [address, why] of [
      ["", "B: the environment has none"],
      ["bucket", /^B: s3:\/\/bucket, gs:/],
      ["s3://", /^B: s3:\/\/bucket, gs:/],
      ["s3://bucket", /^B: region=/],
      ["s3://bucket?region=r&endpoint=http://s3.example", "B: https:// only"],
      ["s3://bucket?region=r&endpoint=x", "B: the address in it is none"],
      ["s3://bucket/a/%2e%2e?region=r", /^B: a prefix of|^s$/],
      ["gs://bucket/a%20b", /^B: a prefix of/],
      ["https://example.com/bucket?sig=SECRET", /^B: s3:\/\/bucket, gs:/],
      ["https://account.blob.core.windows.net/?sig=SECRET", /^B: s3:\/\/bucket, gs:/],
      ["http://example.com/a/b", "B: https:// only"],
    ] as const) {
      vi.stubEnv("AWS_REGION", "");
      vi.stubEnv("AWS_DEFAULT_REGION", "");
      const said = await fails(() => bucket(address));
      if (address !== "s3://bucket/a/%2e%2e?region=r") expect(said).toMatch(why);
      expect(said).not.toContain("SECRET");
    }
    expect(await fails(() => bucketOf("s3://b", no))).toMatch(/name of a variable/);
    // (本物の住所)
    keys();
    const to = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(""));
    for (const address of ["s3://b/p?region=eu-west-1", "s3://b.c?region=eu-west-1", "https://account.blob.core.windows.net/c/p?sig=S", "s3://b?region=r&endpoint=https://s3.example/sub/"]) await bucket(address).get("k");
    expect(to.mock.calls.map(([u]) => u)).toEqual(["https://b.s3.eu-west-1.amazonaws.com/k", "https://s3.eu-west-1.amazonaws.com/b.c/k", "https://account.blob.core.windows.net/c/k?sig=S", "https://s3.example/sub/b/k"]);
  });
});
/** 本物と同じに話すプログラムと: `S3_AT` `GCS_AT` `AZURE_AT`(その場所。README の「開発」)。 */
describe("バケットの互換サーバー", () => {
  const both = async (address: string, wrong: string, why: RegExp): Promise<void> => {
    const b = bucket(address),
      key = `${b.prefix}${randomUUID()}/a+b ~é.txt`,
      big = new Uint8Array(300_000).fill(7);
    expect(await b.get(key)).toBe(null);
    await b.put(key, big);
    const got = await b.get(key);
    expect(got!.size).toBe(big.length);
    expect(Buffer.from(await new Response(got!.body).arrayBuffer()).equals(Buffer.from(big))).toBe(true);
    await b.del(key);
    await b.del(key);
    expect(await b.get(key)).toBe(null);
    expect(await fails(() => bucket(wrong).put("a", big))).toMatch(why);
  };
  const { S3_AT, GCS_AT, AZURE_AT } = process.env;
  it.skipIf(!S3_AT)("S3", async () => {
    const at = `?region=us-east-1&endpoint=${S3_AT}`;
    await both(`s3://bucket/app${at}`, `s3://nobucket${at}`, /^S3: PUT 404 NoSuchBucket/);
    vi.stubEnv("AWS_SECRET_ACCESS_KEY", "another");
    expect(await fails(() => bucket(`s3://bucket${at}`).put("a", bytes("x")))).toMatch(/^S3: PUT 403 SignatureDoesNotMatch/);
  });
  it.skipIf(!GCS_AT)("Cloud Storage", async () => {
    vi.stubEnv("STORAGE_EMULATOR_HOST", GCS_AT!);
    vi.stubEnv("GCE_METADATA_HOST", cloud.at.slice(7));
    await both("gs://bucket/app", "gs://nobucket", /^Cloud Storage: PUT 404/);
  });
  it.skipIf(!AZURE_AT)("Blob Storage", async () => {
    // (このプログラムの、だれもが知っている鍵)
    const key = Buffer.from("Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==", "base64"),
      v = "2023-11-03",
      e = "2099-01-01T00:00:00Z",
      sig = createHmac("sha256", key).update(["devstoreaccount1", "racwdl", "b", "sco", "", e, "", "http,https", v, "", ""].join("\n")).digest("base64"),
      sas = new URLSearchParams({ sv: v, ss: "b", srt: "sco", sp: "racwdl", se: e, spr: "http,https", sig }),
      at = `${AZURE_AT}/devstoreaccount1`;
    await fetch(`${at}/bucket?restype=container&${sas}`, { method: "PUT", headers: { "x-ms-version": v } });
    await both(`${at}/bucket/app?${sas}`, `${at}/bucket?sv=${v}&sig=SECRET`, /^Blob Storage: PUT 403(?!.*SECRET)/);
  });
});

const TAG = `<wcs-server-uploads bucket-env="BUCKET" database-env="TEST_DB" table="file" url="/files" accept=".png,.txt" max="1000" max-files="3" max-total="2500" data-wcs="files: files"></wcs-server-uploads>`,
  ACCESS = `const user = (req) => /user=(\\w+)/.exec(req.headers.get("cookie") ?? "")?.[1];
export default {
  authenticate: (req) => (user(req) ? { user: { id: user(req) } } : null),
  room: (_user, params) => params.get("room"),
  shape: (t) => ({ files: t.list({ id: t.text(64), name: t.text(200), type: t.text(100), size: t.integer(0), at: t.integer(0), owner: t.maybe(t.text(64)) }, 20) }),
  write: { "files.*": { add: ({ user }) => user.id !== "eve", remove: true }, "files.*.name": true },
};`;
const app = (more: Files = {}): string =>
  files({
    "server.html": `<wcs-state src="./state.js"></wcs-state><wcs-server-access src="./access.js"></wcs-server-access>${TAG}`,
    "state.js": `export default { $remote: { paths: ["files"] }, $listKeys: { files: "id" }, title: "", files: [] };`,
    "access.js": ACCESS,
    ...more,
  });
const ready = async (): Promise<void> => {
  await begin();
  keys();
  vi.stubEnv("BUCKET", s3());
};
const send = (to: App, user: string, all: Record<string, string>, room = "red"): Promise<{ status: number; text: string }> => {
  const form = new FormData();
  for (const [name, body] of Object.entries(all)) form.append("file", new Blob([body]), name);
  const r = new Response(form);
  return r.arrayBuffer().then((b) => get(to, `/files?room=${room}`, user, { method: "POST", body: b, headers: { origin: ORIGIN, "content-type": r.headers.get("content-type")!, "content-length": String(b.byteLength) } }));
};
const enter = async (to: App, user = "ann", room = "red"): Promise<{ page: Page; list(): Promise<any[]> }> => {
  const page = await dial(to, user, `?room=${room}`);
  await page.open();
  return { page, list: async () => (await page.open()).files };
};
/** 片付けの時刻を過ぎたことにして、別のサーバーが始まる。 */
const later = async (dir: string): Promise<void> => {
  await q("UPDATE file_content SET due = now() - interval '1 second' WHERE due IS NOT NULL");
  await start(dir);
};
const ledger = (): Promise<any[]> => q("SELECT gone, due IS NULL AS settled FROM file_content ORDER BY id");

describe.skipIf(!URL_)("<wcs-server-uploads bucket-env>", () => {
  it("一台に送ったファイルを、もう一台で読む。消すと、後で中身も消える", async () => {
    await ready();
    const dir = app(),
      [one, two] = [await start(dir), await start(dir)],
      [a, b] = [await enter(one), await enter(two, "bob")];
    expect(cloud.objects.size).toBe(0);
    const r = await send(one, "ann", { "日本.txt": "hello", "x.png": "\x89PNG\r\n\x1a\n" }),
      [id, png] = r.text.split("\n") as [string, string];
    expect(r.status).toBe(415);
    const ok = await send(one, "ann", { "日本.txt": "hello", "empty.txt": "" }),
      [first, empty] = ok.text.split("\n") as [string, string];
    expect(ok.status).toBe(201);
    expect([id, png]).toEqual(["type", undefined]);
    expect(await until(async () => (await b.list()).length === 2)).toBe(true);
    expect((await b.list()).find((f) => f.id === first)).toMatchObject({ name: "日本.txt", type: "text/plain", size: 5, owner: "ann" });
    const got = await get(two, `/files/${first}?room=red`, "bob");
    expect([got.status, got.text, got.headers.get("content-disposition")!.split(";")[0]]).toEqual([200, "hello", "attachment"]);
    expect((await get(two, `/files/${empty}?room=red`, "bob")).status).toBe(200);
    // 知っているものは、バケットに尋ねない
    cloud.asked.length = 0;
    expect((await get(two, `/files/${first}?room=red`, "bob", { headers: { "if-none-match": got.headers.get("etag")! } })).status).toBe(304);
    expect(cloud.asked).toEqual([]);
    expect((await get(two, `/files/${first}?room=blue`, "bob")).status).toBe(404);
    expect((await get(two, `/files/${first}?room=red`)).status).toBe(401);
    expect(await b.page.push(["=", ["files", ["id", first], "name"], "new.txt"])).toMatchObject({ ok: true });
    expect(await until(async () => (await a.list()).some((f) => f.name === "new.txt"))).toBe(true);
    expect(await b.page.push(["=", ["files", ["id", first], "name"], "new.html"])).toMatchObject({ ok: false });
    expect(await a.page.remove("files", first)).toMatchObject({ ok: true });
    expect((await get(one, `/files/${first}?room=red`, "ann")).status).toBe(404);
    expect(cloud.objects.size).toBe(2);
    await later(dir);
    expect([...cloud.objects.keys()]).toEqual([`app/file/red/${empty}`]);
    expect(await ledger()).toEqual([{ gone: false, settled: true }]);
  });
  it("断られたもの、置けなかったものは、残らない", async () => {
    await ready();
    const dir = app(),
      one = await start(dir);
    quiet();
    expect((await send(one, "eve", { "a.txt": "a" })).status).toBe(403);
    cloud.trouble = (method) => (method === "PUT" ? 403 : undefined);
    expect((await send(one, "ann", { "a.txt": "a" })).status).toBe(503);
    cloud.trouble = null;
    expect(await q("SELECT 1 FROM file")).toEqual([]);
    // (書き終えて、一覧に載せる前にサーバーが落ちた)
    await q("INSERT INTO file_content VALUES ('crashed', 'red', 1, false, now())");
    cloud.objects.set("app/file/red/crashed", Buffer.from("x"));
    // 消せないうちは、覚えておく
    cloud.trouble = (method, url) => (method === "DELETE" && url.includes("crashed") ? 403 : undefined);
    await later(dir);
    expect(await q("SELECT id FROM file_content")).toEqual([{ id: "x crashed" }]);
    cloud.trouble = null;
    await later(dir);
    expect([await ledger(), cloud.objects.size]).toEqual([[], 0]);
  });
  it("バケットが消させないものがあっても、ほかは消える", async () => {
    await ready();
    const dir = app();
    await start(dir);
    quiet();
    for (let i = 10; i < 30; i++) {
      await q(`INSERT INTO file_content VALUES ('${i}', 'red', 1, true, now() - interval '${60 - i} seconds')`);
      cloud.objects.set(`app/file/red/${i}`, Buffer.from("x"));
    }
    cloud.trouble = (method, url) => (method === "DELETE" && /\/1[0-7]$/.test(url) ? 403 : undefined);
    await start(dir);
    await start(dir);
    expect([...cloud.objects.keys()].map((k) => k.slice(-2)).sort()).toEqual(["10", "11", "12", "13", "14", "15", "16", "17"]);
    expect(await ledger()).toHaveLength(8);
  });
  it("ほかの道具が一覧から消した行の中身も消え、数に入らなくなる", async () => {
    await ready();
    const dir = app(),
      one = await start(dir);
    expect((await send(one, "ann", { "a.txt": "a", "b.txt": "b", "c.txt": "c" })).status).toBe(201);
    await q("DELETE FROM file");
    await later(dir);
    expect(await ledger()).toEqual(Array.from({ length: 3 }, () => ({ gone: true, settled: false })));
    expect((await send(one, "ann", { "d.txt": "d" })).status).toBe(201);
    await later(dir);
    expect(cloud.objects.size).toBe(1);
  });
  it("待つのをやめた後でバケットに届いたものも、消える", async () => {
    await ready();
    const dir = app(),
      one = await start(dir);
    quiet();
    vi.spyOn(patience, "bucket", "get").mockReturnValue(50);
    cloud.trouble = (method) => (method === "PUT" ? "late" : undefined);
    expect((await send(one, "ann", { "a.txt": "a" })).status).toBe(503);
    cloud.trouble = null;
    vi.spyOn(patience, "bucket", "get").mockReturnValue(5000);
    // (まだ届いていないうちに別のサーバーが始まっても、忘れない)
    await start(dir);
    // (頼み直した分も、すべて届くまで)
    await new Promise((ok) => setTimeout(ok, 400));
    expect(cloud.objects.size).toBe(1);
    await later(dir);
    expect([await ledger(), cloud.objects.size]).toEqual([[], 0]);
  });
  it("二台で同時に消しても、数に残らない。どの部屋も、一つの身分証を使う", async () => {
    await ready();
    vi.stubEnv("BUCKET", "gs://bucket/app");
    vi.stubEnv("STORAGE_EMULATOR_HOST", cloud.at.slice(7));
    vi.stubEnv("GCE_METADATA_HOST", cloud.at.slice(7));
    const dir = app(),
      [one, two] = [await start(dir), await start(dir)],
      [a, b] = [await enter(one), await enter(two, "bob")];
    quiet();
    const { text: id } = await send(one, "ann", { "a.txt": "a" });
    expect(await until(async () => (await b.list()).length === 1)).toBe(true);
    await Promise.all([a.page.remove("files", id), b.page.remove("files", id)]);
    expect(await ledger()).toEqual([{ gone: true, settled: false }]);
    for (const room of ["r1", "r2", "r3"]) expect((await send(one, "ann", { "a.txt": "a" }, room)).status).toBe(201);
    expect(cloud.tokens).toBe(2);
  });
  it("数と合計は、何台で同時に受け取っても超えない。一覧にあるものは、片付けない", async () => {
    await ready();
    const dir = app(),
      apps = [await start(dir), await start(dir)];
    quiet();
    const all = await Promise.all(Array.from({ length: 8 }, (_, i) => send(apps[i % 2]!, "ann", { [`${i}.txt`]: "x".repeat(900) })));
    expect(all.map((r) => r.status).sort()).toEqual([201, 201, 507, 507, 507, 507, 507, 507]);
    expect((await send(apps[0]!, "ann", { "blue.txt": "x" }, "blue")).status).toBe(201);
    await q("UPDATE file_content SET due = now(), gone = true");
    await later(dir);
    expect(await ledger()).toEqual(Array.from({ length: 3 }, () => ({ gone: false, settled: true })));
    expect(cloud.objects.size).toBe(3);
  });
  it("ほかの保存先が断ったら、消したファイルも戻る", async () => {
    await ready();
    const dir = app({
        "server.html": `<wcs-state src="./state.js"></wcs-state><wcs-server-access src="./access.js"></wcs-server-access>${TAG}<wcs-server-postgres database-env="TEST_DB" table="log" room-column="room" columns="id text, text text check(text <> 'no')" data-wcs="rows: log"></wcs-server-postgres>`,
        "state.js": `export default { $remote: { paths: ["files", "log"] }, $listKeys: { files: "id", log: "id" }, title: "", files: [], log: [] };`,
        "access.js": ACCESS.replace("shape: (t) => ({", "shape: (t) => ({ log: t.list({ id: t.text(), text: t.text() }),").replace("write: {", 'write: { log: true, '),
      }),
      one = await start(dir),
      a = await enter(one);
    const { text: id } = await send(one, "ann", { "a.txt": "a" });
    quiet();
    expect(await a.page.push(["~", ["files"], "id", [id], []], ["~", ["log"], "id", [], [[null, { id: "1", text: "no" }]]])).toEqual({ ok: false, reason: "not saved: constraint" });
    expect(await a.list()).toHaveLength(1);
    await later(dir);
    expect((await get(one, `/files/${id}?room=red`, "ann")).text).toBe("a");
    expect(await ledger()).toEqual([{ gone: false, settled: true }]);
  });
  it("中身が無い、長さが違う、バケットが答えない: 503 で、ページには何も出さない", async () => {
    await ready();
    const one = await start(app()),
      { text: id } = await send(one, "ann", { "a.txt": "abc" }),
      said = quiet(),
      status = async (): Promise<number> => (await get(one, `/files/${id}?room=red`, "ann")).status;
    cloud.trouble = () => "short";
    expect(await status()).toBe(503);
    cloud.trouble = () => 403;
    expect(await status()).toBe(503);
    cloud.trouble = null;
    cloud.objects.clear();
    expect(await status()).toBe(503);
    expect(said.map((s) => s.replace(id, "…"))).toEqual(["<wcs-server-uploads>: …: 2 bytes, not 3", "S3: GET 403 SlowDown", "<wcs-server-uploads>: …: not in the bucket"]);
    const r = await one.serve(request(`/files/${id}?room=red`, "ann", { method: "HEAD" }));
    expect([r.status, r.headers.get("content-length")]).toEqual([200, "3"]);
  });
  it("始まらない", async () => {
    await ready();
    const why = (from: string, to: string, more: Files = {}): Promise<string> => fails(() => start(app({ "server.html": `<wcs-state src="./state.js"></wcs-state><wcs-server-access src="./access.js"></wcs-server-access>${TAG.replace(from, to)}`, ...more })));
    expect(await why('table="file"', "")).toMatch(/table= is a name/);
    expect(await why(' database-env="TEST_DB"', "")).toMatch(/database-env= is the name of a variable/);
    expect(await why('"BUCKET"', '"NO_BUCKET"')).toMatch(/NO_BUCKET: the environment has none/);
    expect(await why('"1000"', '"99999999"')).toMatch(/max is \d+ at most/);
    for (const [from, to] of [["t.maybe(t.text(64))", "t.maybe(t.id())"], [", owner: t.maybe(t.text(64))", ""]] as const) expect(await why("", "", { "access.js": ACCESS.replace(from, to) })).toMatch(/a column holds one of them/);
    const dir = app();
    const said = await fails(() => start(dir, { develop: false }));
    expect(said).toMatch(/Nothing was changed[^]*CREATE TABLE "file_content"[^]*CREATE TABLE "file" /);
    expect(await q("SELECT to_regclass('file') AS t")).toEqual([{ t: null }]);
    cloud.trouble = () => 403;
    expect(await fails(() => start(dir))).toMatch(/table="file">: S3: PUT 403/);
    // (読めないバケットに、試したものを残さない)
    await q("DELETE FROM file_content");
    cloud.trouble = (method) => (method === "GET" ? 403 : undefined);
    expect(await fails(() => start(dir))).toMatch(/table="file">: S3: GET 403/);
    expect([cloud.objects.size, await ledger()]).toEqual([0, []]);
    cloud.trouble = (method) => (method === "GET" ? "short" : undefined);
    expect(await fails(() => start(dir))).toMatch(/does not give back what it was given/);
    cloud.trouble = null;
    await start(dir, { develop: false });
    await q("ALTER TABLE file DROP CONSTRAINT file_id_fkey");
    await q("CREATE TABLE other (id text primary key)");
    for (const key of ["", "REFERENCES other (id)", "REFERENCES file_content (id) ON UPDATE CASCADE"]) {
      if (key) await q(`ALTER TABLE file ADD CONSTRAINT k FOREIGN KEY (id) ${key}`);
      expect(await fails(() => start(dir))).toMatch(/ADD FOREIGN KEY \(id\) REFERENCES "file_content"/);
      if (key) await q("ALTER TABLE file DROP CONSTRAINT k");
    }
    await q("ALTER TABLE file ADD FOREIGN KEY (id) REFERENCES file_content (id)");
    await start(dir, { develop: false });
  });
  it("数字の id の人が送ったファイルも、その人のもの", async () => {
    await ready();
    const one = await start(app({ "access.js": ACCESS.replace("{ user: { id: user(req) } }", "{ user: { id: +user(req) } }").replace("t.maybe(t.text(64))", "t.maybe(t.integer())") })),
      a = await enter(one, "7");
    expect((await send(one, "7", { "a.txt": "a" })).status).toBe(201);
    expect((await a.list())[0].owner).toBe(7);
  });
});
