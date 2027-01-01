/** 署名した送り手（GitHub、Stripe）の webhook。 */
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { App } from "../src/app.js";
import { hold } from "../src/components/intake.js";
import { signedBy } from "../src/components/signed.js";
import { named } from "../src/shape.js";
import { ALONE, dial, endAll, files, get, RULES, SQLITE, start, STATE } from "./support.js";

const SECRET = "whsec_s3cret";
const hmac = (text: string, secret = SECRET): string => createHmac("sha256", secret).update(text).digest("hex");
const most = hold.most;
beforeEach(() => void vi.stubEnv("SECRET", SECRET));
afterEach(async () => {
  hold.most = most;
  await endAll();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
const app = (signed: string, shape: string, text: string): Promise<App> =>
  start(
    files({
      "state.js": STATE.replace("title:", `$eventTokens: ["came"], $on: { came(state, e) { const b = e.detail.body; state.items = state.items.concat({ id: String(state.items.length), text: ${text}, done: false }); } }, title:`),
      "access.js": ALONE.replace("write:", `receive: { it: (t) => (${shape}) }, write:`),
      "server.html": `${RULES}${SQLITE}<wcs-server-webhook url="/hook" signed="${signed}" secret-env="SECRET" shape="it" data-wcs="eventToken.received: came"></wcs-server-webhook>`,
    }),
  );
const post = async (a: App, body: string, headers: Record<string, string>) => get(a, "/hook", null, { method: "POST", body, headers });
const rows = async (a: App): Promise<string[]> => (await (await dial(a, "ann")).open()).items.map((r: any) => r.text);

describe("GitHub", () => {
  const shape = "{ action: t.text(20), issue: { title: t.text(50), labels: t.list({ name: t.text(20) }, 5), body: t.maybe(t.text(50)) } }",
    // （形に無いものが、どの深さにもある）
    body = JSON.stringify({ action: "opened", issue: { url: "u", title: "日本", labels: [{ id: 1, name: "bug" }], user: { login: "x" } }, sender: {}, repository: { a: [1] } }),
    by = (text: string, more = {}): Record<string, string> => ({ "x-hub-signature-256": `sha256=${hmac(text)}`, ...more });
  it("文書にある例のとおりに確かめる", () => {
    const of = signedBy("github", "It's a Secret to Everybody"),
      h = new Headers({ "x-hub-signature-256": "sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17" });
    expect(of(h)!(Buffer.from("Hello, World!"))).toBe(true);
    expect(of(h)!(Buffer.from("Hello, World"))).toBe(false);
  });
  it("署名の合うものだけを受け、形に無いものは除いて渡す。Origin は要らない", async () => {
    const a = await app("github", shape, 'b.issue.title + "/" + b.issue.labels[0].name + "/" + Object.keys(b) + "/" + Object.keys(b.issue)');
    expect((await post(a, body, by(body))).status).toBe(204);
    expect(await rows(a)).toEqual(["日本/bug/action,issue/title,labels"]);
    for (const [what, headers] of Object.entries({ none: {}, other: by(`${body} `), key: { "x-hub-signature-256": `sha256=${hmac(body, "x")}` }, old: { "x-hub-signature": `sha1=${hmac(body)}` }, how: { "x-hub-signature-256": hmac(body) }, short: { "x-hub-signature-256": "sha256=00" }, token: { authorization: `Bearer ${SECRET}` } }))
      expect((await post(a, body, headers as any)).status, what).toBe(401);
    expect(await rows(a)).toHaveLength(1);
    expect((await get(a, "/hook")).status).toBe(405);
  });
  it("足りないものは 400 で、何かを送り手に言う。ping には応えるだけ", async () => {
    const a = await app("github", shape, "b.action"),
      less = '{"action":"opened","zen":"z"}';
    const r = await post(a, less, by(less));
    expect([r.status, r.text]).toEqual([400, "body.issue: missing"]);
    expect((await post(a, "payload=%7B%7D", by("payload=%7B%7D"))).status).toBe(400);
    expect((await post(a, less, by(less, { "x-github-event": "ping" }))).status).toBe(204);
    expect((await post(a, less, { "x-github-event": "ping" })).status).toBe(401);
    expect(await rows(a)).toEqual([]);
  });
  it("だれのものか分からない本文は、量に限りがある", async () => {
    const a = await app("github", shape, "b.action"),
      big = "x".repeat((1 << 20) + 1);
    expect((await post(a, big, by(big))).status).toBe(413);
    hold.most = 10;
    expect((await post(a, body, by(body))).status).toBe(503);
    // （読み終えた分は、数から引かれる）
    hold.most = body.length * 2;
    for (let i = 0; i < 5; i++) expect((await post(a, body, by(i % 2 ? body : "x"))).status).toBe(i % 2 ? 204 : 401);
  });
});

describe("Stripe", () => {
  const body = '{"id":"evt_1","type":"checkout.session.completed","data":{"object":{"id":"cs_1","amount_total":500}},"livemode":false}',
    now = (): number => Math.floor(Date.now() / 1000),
    by = (at: number | string = now(), secret = SECRET, rest = ""): Record<string, string> => ({ "stripe-signature": `t=${at},v1=${hmac(`${at}.${body}`, secret)}${rest}` });
  it("署名の合う、5 分以内のものだけを受ける", async () => {
    const a = await app("stripe", "{ id: t.text(40), data: { object: { amount_total: t.integer() } } }", 'b.id + "/" + b.data.object.amount_total'),
      good = "0".repeat(64),
      status = async (h: Record<string, string>): Promise<number> => (await post(a, body, h)).status;
    expect(await status(by())).toBe(204);
    expect(await rows(a)).toEqual(["evt_1/500"]);
    // （鍵を替えている間は v1 が 2 つある。ほかの項目は読まない）
    const at = now();
    expect(await status(by(at, "old", `,v1=${hmac(`${at}.${body}`)},v0=${good},secret=whsec_*,payload=a`))).toBe(204);
    // （GitHub の ping の見出しは、ここでは何でもない）
    expect(await status({ ...by(now() - 200), "x-github-event": "ping" })).toBe(204);
    expect(await rows(a)).toHaveLength(3);
    for (const bad of [{}, by(now() - 400), by(now() + 400), by(now(), "x"), by("1e9"), by(""), { "stripe-signature": `t=${now()},v0=${hmac(`${now()}.${body}`)}` }, { "stripe-signature": `t=1,${by()["stripe-signature"]}` }]) expect(await status(bad as any), JSON.stringify(bad)).toBe(401);
  });
});

it("named: 形が名を挙げたものだけを残し、値は見ない", () => {
  const pick = named((t) => ({ a: t.maybe({ b: t.text() }), l: t.list(t.list({ x: t.id() })), f: t.fields({ y: t.flag() }), n: t.integer() }));
  expect(pick(JSON.parse('{"a":{"b":1,"c":2},"l":[[{"x":1,"z":2}],3],"f":[],"n":{"kept":1},"__proto__":{"b":1}}'))).toEqual({ a: { b: 1 }, l: [[{ x: 1 }], 3], f: [], n: { kept: 1 } });
  expect(pick(JSON.parse('{"a":null}'))).toEqual({ a: null });
  expect(Object.keys(pick({}) as object)).toEqual([]);
  expect([null, "x", 1].map(pick)).toEqual([null, "x", 1]);
  expect(named((t) => t.text(5))("ab")).toBe("ab");
});
