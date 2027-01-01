/** 名前、アドレス、場所、署名、形: 並べ切れない入力を、無作為に試す。違反があれば、fast-check がいちばん短い入力まで縮める。 */
import { createHmac } from "node:crypto";
import { closeSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import * as fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asName, percent } from "../src/components/names.js";
import { signedBy } from "../src/components/signed.js";
import { filesOf } from "../src/files.js";
import { inside, meet, place, replaceFile } from "../src/place.js";
import { named } from "../src/shape.js";
import { chance } from "./chance.js";

const no = (why: string): never => {
  throw new Error(`no: ${why}`);
};
let root: string;
beforeAll(() => void (root = realpathSync(mkdtempSync(join(tmpdir(), "names-")))));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let made = 0;
/** 何かの入った、新しいディレクトリー。 */
const fresh = (): string => {
  const dir = join(root, String(++made));
  mkdirSync(dir);
  return dir;
};
const put = (file: string, text: string): void => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};
/** 中のものすべて。リンクはたどらない（Node の `recursive` は、たどる）。 */
const tree = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const at = join(dir, e.name);
    return e.isDirectory() ? tree(at) : e.isFile() ? [`${at} = ${readFileSync(at, "utf8")}`] : [];
  });

/** 次に開くものの番号: 閉じ忘れがあれば、増える。 */
const number = (dir: string): number => {
  const fd = openSync(join(dir, "server.html"), "r");
  closeSync(fd);
  return fd;
};

describe("書く場所", () => {
  it("どう書かれたパスでも、`..` やリンクがあっても、書かれるのは data/ の中だけ", () => {
    const step = fc.constantFrom("..", ".", "", "a", "b", "up", "out", "data", "{room}");
    fc.assert(
      fc.property(fc.array(step, { minLength: 1, maxLength: 7 }), fc.constantFrom("", "./", "./data/", "data/", "/"), fc.constantFrom("a", "up", "room1", null), (steps, start, room) => {
        const all = fresh(),
          dir = join(all, "app"),
          data = join(dir, "data");
        put(join(all, "out", "secret"), "s");
        put(join(dir, "server.html"), "h");
        put(join(data, "a", "b"), "1");
        // app/data/up → アプリの上、app/data/out → アプリの外、app/a → data/a（中へのリンク）、app/data/a/up → アプリそのもの
        for (const [to, at] of [[all, join(data, "up")], [join(all, "out"), join(data, "out")], [join(data, "a"), join(dir, "a")], [dir, join(data, "a", "up")]] as const) symlinkSync(to, at);
        const others = (): string[] => tree(all).filter((f) => !f.startsWith(data + sep)),
          before = others();
        let to: string | null = null;
        try {
          to = place(start + steps.join("/"), { dir, data }, room, false, no);
        } catch (e) {
          expect((e as Error).message).toMatch(/^no: /);
        }
        if (to !== null) {
          expect(inside(data, to)).toBe(true);
          try {
            mkdirSync(dirname(to), { recursive: true });
            const free = number(dir);
            replaceFile(to, "written");
            // （開いたままのものは無い）
            expect(number(dir)).toBe(free);
          } catch (e) {
            // （ディレクトリーのある所、ファイルの下。途中のファイルも残らない）
            expect((e as NodeJS.ErrnoException).code).toMatch(/^(EISDIR|EEXIST|ENOTDIR|ENOTEMPTY|EBUSY|EPERM)$/);
          }
          expect(tree(all).filter((f) => f.includes(".part ="))).toEqual([]);
        }
        expect(others()).toEqual(before);
        rmSync(all, { recursive: true });
      }),
      chance(300),
    );
  });
  it("二つの部屋の場所が重なるときは、必ず重なると言う。言うのは、部屋の名前しだいで重なるときだけ", () => {
    const names = ["r1", "r2", "files", "a.txt"],
      path = fc.tuple(fc.array(fc.constantFrom(...names), { maxLength: 2 }), fc.array(fc.constantFrom(...names), { maxLength: 2 })).map(([a, b]) => ["data", ...a, "{room}", ...b]),
      // （同じ場所の、ほかの書き方）
      way = fc.tuple(path, fc.constantFrom("/", "//", "/./"), fc.constantFrom("", "./")).map(([p, by, start]) => start + p.join(by)),
      rooms = ["r1", "r2", "files", "other", "more"];
    fc.assert(
      fc.property(way, way, (a, b) => {
        const at = (p: string, r: string): string => `/${p.replace("{room}", r)}`,
          over = rooms.flatMap((r) => rooms.map((s) => [r, s] as const)).filter(([r, s]) => inside(at(a, r), at(b, s)) || inside(at(b, s), at(a, r)));
        if (over.some(([r, s]) => r !== s)) expect(meet(a, b)).toBe(true);
        if (meet(a, b)) expect(over).not.toEqual([]);
      }),
      chance(2000),
    );
  });
});
describe("ファイルのアドレス", () => {
  it("出すのは、一覧にあるアドレスの、そのファイルだけ。一覧にあるものは、すべて出る", () => {
    const dir = fresh(),
      pub = join(dir, "public");
    put(join(dir, "server.html"), "SECRET");
    put(join(dir, "data", "x"), "SECRET");
    put(join(pub, ".env"), "SECRET");
    put(join(pub, ".git", "x"), "SECRET");
    symlinkSync(join(dir, "server.html"), join(pub, "link"));
    symlinkSync(dir, join(pub, "up"));
    const there: Record<string, string> = { "/index.html": "i", "/a/b.js": "b", "/a/日 本.txt": "n", "/100%.txt": "p", "/a/%2e%2e": "e" };
    for (const [url, text] of Object.entries(there)) put(join(pub, url), text);
    const get = filesOf(pub, new Map(), true),
      ask = new Request("http://localhost/"),
      piece = fc.constantFrom("/", "//", "\\", "..", ".", "%2e%2e", "%2E", "%2f", "%5c", "%00", "%", "%25", "%252e", "up", "link", ".env", ".git", "x", "a", "b.js", "index.html", "server.html", "data", "日 本.txt", "?", "#");
    for (const [url, text] of Object.entries(there)) expect(readFileSync(join(pub, url), "utf8")).toBe(text);
    return fc.assert(
      fc.asyncProperty(fc.oneof(fc.constantFrom(...Object.keys(there)).map(encodeURI), fc.array(piece, { maxLength: 8 }).map((p) => `/${p.join("")}`)), async (asked) => {
        let name: string | null = null;
        try {
          name = decodeURIComponent(asked);
        } catch {
          // 読めないアドレス
        }
        const want = name !== null && Object.hasOwn(there, name) ? there[name] : undefined;
        const r = get(asked, ask);
        expect(await r?.text()).toBe(want);
        if (r) expect([r.headers.get("x-content-type-options"), r.headers.get("cache-control")]).toEqual(["nosniff", "no-cache"]);
      }),
      chance(2000),
    );
  });
});
describe("人の付けた名前", () => {
  it("通った名前は、もう一度通しても同じで、パスにも見えない文字にもならず、アドレスから元に戻る", () => {
    const c = fc.oneof(fc.string({ unit: "binary" }), fc.array(fc.constantFrom("/", "\\", "..", ".", " ", "\u202e", "\0", "\n", "é", "e\u0301", "a", ".txt", "\ud800", "\u3000", "'"), { maxLength: 8 }).map((x) => x.join("")));
    fc.assert(
      fc.property(c, (v) => {
        const n = asName(v);
        if (n === null) return;
        expect(asName(n)).toBe(n);
        expect(n).not.toMatch(/^\.|[/\\\p{Cc}\p{Cf}]/u);
        expect(percent(n)).toMatch(/^[\w.~%-]+$/);
        expect(decodeURIComponent(percent(n))).toBe(n);
      }),
      chance(2000),
    );
  });
});
describe("署名", () => {
  const SECRET = "s",
    of = (way: string, body: Uint8Array, secret = SECRET): Headers => {
      const at = Math.floor(Date.now() / 1000),
        h = createHmac("sha256", secret);
      return way === "github" ? new Headers({ "x-hub-signature-256": `sha256=${h.update(body).digest("hex")}` }) : new Headers({ "stripe-signature": `t=${at},v1=${h.update(`${at}.`).update(body).digest("hex")}` });
    };
  it("正しいものは通り、中身・署名・秘密のどれを一か所変えても、通らない", () => {
    fc.assert(
      fc.property(fc.constantFrom("github", "stripe"), fc.uint8Array({ maxLength: 40 }), fc.nat(), fc.integer({ min: 1, max: 255 }), fc.constantFrom("flip", "add", "cut", "secret", "signature"), (way, body, where, by, what) => {
        const read = signedBy(way, SECRET),
          headers = of(way, body, what === "secret" ? `${SECRET}${by}` : SECRET);
        expect(read(of(way, body))!(body)).toBe(true);
        let sent: Uint8Array = Uint8Array.from(body);
        if (what === "flip" && body.length) sent[where % body.length]! ^= by;
        else if (what === "cut" && body.length) sent = sent.subarray(0, where % body.length);
        else if (what === "add" || !["secret", "signature"].includes(what)) sent = Uint8Array.of(...body, by);
        if (what === "signature") {
          const [name, value] = [...headers][0]!,
            i = value.length - 1 - (where % 64);
          headers.set(name, value.slice(0, i) + ((parseInt(value[i]!, 16) + 1 + (by % 15)) % 16).toString(16) + value.slice(i + 1));
        }
        expect(read(headers)!(sent)).toBe(false);
      }),
      chance(1000),
    );
  });
  it("見出しに何が書かれていても、投げずに断る", () => {
    const now = String(Math.floor(Date.now() / 1000)),
      value = fc.constantFrom("", "1", now, `x${now}`, `${now}x`, "0".repeat(64), "f".repeat(63), "é", "-1", "NaN", "Infinity", "1e9"),
      pair = fc.tuple(fc.constantFrom("t", "v1", "v0", "sha256", "", "constructor"), fc.constantFrom("=", "", "=="), value).map((p) => p.join(""));
    fc.assert(
      fc.property(fc.array(pair, { maxLength: 4 }), fc.constantFrom(",", ", ", ";"), (pairs, between) => {
        for (const [way, name] of [["github", "x-hub-signature-256"], ["stripe", "stripe-signature"]] as const) {
          const said = signedBy(way, SECRET)(new Headers({ [name]: pairs.join(between) }));
          expect(said?.(Buffer.from("x")) ?? false).toBe(false);
        }
      }),
      chance(3000),
    );
  });
});
describe("形にあるものだけを渡す", () => {
  it("形のとおりの本文に、どこへ何を足しても、足す前の本文に戻る", () => {
    // 形と、それに合う本文と、余計なものを足した本文を、いっしょに作る
    type Three = { shape: (t: any) => any; body: unknown; more: unknown };
    const key = fc.constantFrom("a", "b", "id", "constructor", "toString", "__proto__", "日"),
      own = (e: [string, unknown][]): object => Object.fromEntries(e),
      one = fc.letrec<{ any: Three; fields: Three }>((tie) => ({
        any: fc.oneof(
          { depthSize: "small", withCrossShrink: true },
          fc.string().map((v): Three => ({ shape: (t) => t.text(9), body: v, more: v })),
          fc.integer().map((v): Three => ({ shape: (t) => t.integer(), body: v, more: v })),
          fc.constant<Three>({ shape: (t) => t.maybe(t.text(9)), body: null, more: null }),
          tie("fields"),
          tie("fields").map((f): Three => ({ shape: (t) => t.maybe(f.shape(t)), body: f.body, more: f.more })),
          fc.tuple(tie("fields"), fc.nat(3)).map(([f, n]): Three => ({ shape: (t) => t.list(f.shape(t), 9), body: Array(n).fill(f.body), more: Array(n).fill(f.more) })),
        ),
        fields: fc.tuple(fc.uniqueArray(fc.tuple(key, tie("any")), { selector: ([k]) => k, maxLength: 4 }), fc.array(fc.tuple(key, fc.jsonValue()), { maxLength: 3 })).map(([all, junk]): Three => ({
          shape: (t) => own(all.map(([k, v]) => [k, v.shape(t)])),
          body: own(all.map(([k, v]) => [k, v.body])),
          more: own([...junk.filter(([k]) => !all.some(([n]) => n === k)), ...all.map(([k, v]): [string, unknown] => [k, v.more])]),
        })),
      })).fields;
    fc.assert(
      fc.property(one, ({ shape, body, more }) => {
        // （`toEqual` は `__proto__` を見ない）
        expect(JSON.stringify(named(shape)(more))).toBe(JSON.stringify(body));
      }),
      chance(1000),
    );
  });
});
