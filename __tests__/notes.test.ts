/** 認証の手本（examples/notes）: パスワード、GitHub、サーバーの持つセッション。 */
import { createHash } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { App } from "../src/app.js";
import { copyOf, dial, endAll, ORIGIN, quiet, request, start } from "./support.js";

// (パスワードは、確かめるのにわざと時間がかかる)
vi.setConfig({ testTimeout: 60_000 });
beforeEach(() => {
  for (const [k, v] of Object.entries({ GITHUB_ID: "id", GITHUB_SECRET: "secret", ORIGINS: undefined })) vi.stubEnv(k, v);
});
afterEach(async () => {
  await endAll();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
const GOOD = "correct horse battery";
/** 一つのブラウザー。 */
class Browser {
  readonly jar = new Map<string, string>();
  set: string[] = [];
  constructor(private readonly app: App) {}
  get cookie(): string {
    return [...this.jar].map(([k, v]) => `${k}=${v}`).join("; ");
  }
  async go(path: string, init: RequestInit = {}): Promise<{ status: number; to: string | null; text: string }> {
    const r = await this.app.serve(request(path, null, { ...init, headers: { cookie: this.cookie, ...(init.headers as object) } }));
    this.set = r.headers.getSetCookie();
    for (const c of this.set) {
      const [, k, v] = /^([^=]+)=([^;]*)/.exec(c)!;
      if (/Max-Age=0/.test(c)) this.jar.delete(k!);
      else this.jar.set(k!, v!);
    }
    return { status: r.status, to: r.headers.get("location"), text: await r.text() };
  }
  async send(path: string, fields: Record<string, string> = {}, headers: Record<string, string> = {}): Promise<string | number> {
    const body = new URLSearchParams(fields).toString(),
      { to, status } = await this.go(path, { method: "POST", body, headers: { origin: ORIGIN, "content-type": "application/x-www-form-urlencoded", "content-length": String(body.length), ...headers } });
    return to ?? status;
  }
  up = (name: string, password = GOOD): Promise<string | number> => this.send("/do/sign-up", { name, password });
  in = (name: string, password = GOOD): Promise<string | number> => this.send("/do/sign-in", { name, password });
}
const open = async (): Promise<{ app: App; dir: string; b: () => Browser }> => {
  const dir = copyOf("notes"),
    app = await start(dir);
  return { app, dir, b: () => new Browser(app) };
};
/** GitHub の役。`who` がサインインする。 */
function github(who: { id?: unknown; login: string }, token: unknown = "T"): any[] {
  const asked: any[] = [];
  vi.stubGlobal("fetch", async (url: URL, init: RequestInit) => {
    asked.push([url.href, init]);
    return Response.json(url.pathname === "/user" ? who : token === null ? { error: "bad_verification_code" } : { access_token: token });
  });
  return asked;
}

it("作ったアカウントで入り、別のブラウザーからも入れる。違うパスワードでは入れない", async () => {
  const { b } = await open(),
    [one, two] = [b(), b()];
  expect((await one.go("/")).to).toBe("/sign-in");
  expect(await one.up("Ann")).toBe("/");
  expect((await one.go("/")).text).toContain(">Ann</span>");
  expect(await two.in("ann", "not this one at all")).toBe("/sign-in#wrong");
  expect(await two.in("nobody")).toBe("/sign-in#wrong");
  expect(two.jar.size).toBe(0);
  expect(await two.in(" ANN ")).toBe("/");
  expect((await two.go("/")).text).toContain(">Ann</span>");
});
it("名前とパスワードの決まりと、同時に同じ名前を取ろうとした二人", async () => {
  const { b } = await open();
  for (const name of ["a", "a b", "<b>", "x".repeat(31), ""]) expect(await b().up(name), name).toBe("/sign-up#name");
  for (const word of ["fourteen chars", "x".repeat(201)]) expect(await b().up("bob", word)).toBe("/sign-up#password");
  expect((await Promise.all([b().up("bob"), b().up("Bob")])).sort()).toEqual(["/", "/sign-up#taken"]);
  expect(await b().up("BOB")).toBe("/sign-up#taken");
});
it("フォームでないもの、長すぎるもの、よそのページからのものは受けない", async () => {
  const { b } = await open();
  for (const at of ["/do/sign-up", "/do/sign-in"]) {
    expect((await b().go(at)).status).toBe(400);
    expect(await b().send(at, { name: "x".repeat(10_000) })).toBe(400);
    expect(await b().send(at, {}, { "content-type": "text/plain" })).toBe(400);
    expect(await b().send(at, {}, { origin: "https://evil.example" })).toBe(403);
  }
  for (const at of ["/do/sign-out", "/do/sign-in-github"]) expect((await b().go(at)).status).toBe(405);
});
it("ファイルには、パスワードもセッションの言葉も、そのままでは無い", async () => {
  const { b, dir } = await open(),
    one = b();
  await one.up("Ann");
  const db = new DatabaseSync(join(dir, "data/accounts.db")),
    { salt, hash } = db.prepare("SELECT salt, hash FROM account").get() as any,
    { token } = db.prepare("SELECT token FROM session").get() as any;
  expect([salt.length, hash.length]).toEqual([16, 32]);
  expect(Buffer.from(token)).toEqual(createHash("sha256").update(one.jar.get("session")!).digest());
  expect(one.set.join()).toMatch(/^session=[\w-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000$/);
  // (期限を過ぎたものは、入れない)
  db.exec("UPDATE session SET until = 1");
  expect((await one.go("/")).to).toBe("/sign-in");
  db.close();
});
it("https のサイトでは、ほかのサイトが置けない名前の、暗号化された接続だけのクッキー", async () => {
  vi.stubEnv("ORIGINS", ORIGIN.replace("http:", "https:"));
  const { b } = await open(),
    one = b();
  await one.send("/do/sign-up", { name: "Ann", password: GOOD }, { origin: ORIGIN.replace("http:", "https:") });
  expect(one.set[0]).toMatch(/^__Host-session=[\w-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+; Secure$/);
  expect((await one.go("/")).status).toBe(200);
});
it("五回違えたら待たせ、待つ間は正しくても入れない。入れたら数え直す", async () => {
  const { b } = await open();
  await b().up("Ann");
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
  const wrong = await Promise.all([1, 2, 3, 4, 5, 6, 7].map(() => b().in("ann", "wrong")));
  expect(wrong.map((w) => String(w).split("#")[1])).toEqual(["wrong", "wrong", "wrong", "wrong", "wrong", "wait", "wait"]);
  expect(await b().in("ann")).toBe("/sign-in#wait");
  // (ほかの名前は待たない)
  expect(await b().in("bob")).toBe("/sign-in#wrong");
  vi.setSystemTime(Date.now() + 1001);
  expect(await b().in("ann", "wrong")).toBe("/sign-in#wrong");
  vi.setSystemTime(Date.now() + 1001);
  expect(await b().in("ann")).toBe("/sign-in#wait");
  vi.setSystemTime(Date.now() + 1001);
  expect(await b().in("ann")).toBe("/");
  expect(await b().in("ann", "wrong")).toBe("/sign-in#wrong");
  expect(await b().in("ann")).toBe("/");
});
it("一度に大勢が来たら、残りには断る", async () => {
  const { b } = await open(),
    all = await Promise.all(Array.from({ length: 60 }, (_, i) => b().in(`n${i}`)));
  expect(all.filter((a) => a === "/sign-in#busy").length).toBe(8);
  expect(await b().in("later")).toBe("/sign-in#wrong");
});
it("サインアウトは、盗まれたクッキーも、つながっているページも、その場で終わらせる", async () => {
  const { app, b } = await open(),
    [one, two] = [b(), b()];
  await one.up("Ann");
  await two.in("ann");
  const page = await dial(app, null, "?kind=notes", { cookie: two.cookie } as any);
  await page.open();
  const stolen = two.cookie;
  expect(await two.send("/do/sign-out")).toBe("/sign-in");
  expect(page.end.code).toBe(4401);
  expect(two.jar.size).toBe(0);
  expect((await b().go("/", { headers: { cookie: stolen } })).to).toBe("/sign-in");
  // (ほかの端末は、そのまま)
  expect((await one.go("/")).status).toBe(200);
  await two.in("ann");
  expect(await two.send("/do/sign-out?all")).toBe("/sign-in");
  expect((await one.go("/")).to).toBe("/sign-in");
});
it("入り直すと、前のセッションは終わる", async () => {
  const { b } = await open(),
    one = b();
  await one.up("Ann");
  const before = one.cookie;
  await one.in("ann");
  expect(one.cookie).not.toBe(before);
  expect((await b().go("/", { headers: { cookie: before } })).to).toBe("/sign-in");
});

/** 行って、戻る住所。 */
async function away(b: Browser): Promise<{ to: URL; back: string }> {
  const to = new URL(String(await b.send("/do/sign-in-github"))),
    q = to.searchParams;
  return { to, back: `/sign-in/github/back?code=C&state=${q.get("state")}` };
}
it("GitHub で入る: 行き先、確かめる言葉、同じ人は同じアカウント", async () => {
  const asked = github({ id: 7, login: "ann" }),
    { b, dir } = await open(),
    [pass, one, two] = [b(), b(), b()];
  // (同じ名前の人がこちらに居ても、その人にはならない)
  await pass.up("ann");
  const { to, back } = await away(one),
    q = Object.fromEntries(to.searchParams);
  expect(to.origin + to.pathname).toBe("https://github.com/login/oauth/authorize");
  expect(q).toEqual({ client_id: "id", redirect_uri: `${ORIGIN}/sign-in/github/back`, state: expect.stringMatching(/^[\w-]{43}$/), code_challenge: expect.any(String), code_challenge_method: "S256" });
  expect((await one.go(back)).to).toBe("/");
  expect([...one.jar.keys()]).toEqual(["session"]);
  const [[token, init], [user, as]] = asked as any,
    sent = Object.fromEntries(new URLSearchParams(init.body));
  expect([token, user]).toEqual(["https://github.com/login/oauth/access_token", "https://api.github.com/user"]);
  expect(sent).toMatchObject({ client_id: "id", client_secret: "secret", code: "C", redirect_uri: q.redirect_uri });
  expect(createHash("sha256").update(sent.code_verifier!).digest("base64url")).toBe(q.code_challenge);
  expect(as.headers.authorization).toBe("Bearer T");
  // (名前を変えて、もう一度)
  github({ id: 7, login: "renamed" });
  await two.go((await away(two)).back);
  const db = new DatabaseSync(join(dir, "data/accounts.db"));
  expect(db.prepare("SELECT count(*) AS n FROM account").get()!.n).toBe(2);
  expect(db.prepare("SELECT count(DISTINCT account) AS n FROM session").get()!.n).toBe(2);
  db.close();
});
it("GitHub から戻ったのが、このブラウザーの頼んだものでなければ入れない", async () => {
  const asked = github({ id: 7, login: "ann" }),
    said = quiet("warn"),
    { b } = await open(),
    [one, other] = [b(), b()],
    { back } = await away(one),
    { back: theirs } = await away(other);
  for (const at of [back, "/sign-in/github/back", "/sign-in/github/back?code=C&state="]) expect((await b().go(at)).to, at).toBe("/sign-in#github");
  expect((await one.go(theirs)).to).toBe("/sign-in#github");
  expect(asked).toEqual([]);
  // (一度違えば、覚えておいたものも無くなる)
  expect((await one.go(back)).to).toBe("/sign-in#github");
  const { back: no } = await away(one);
  expect((await one.go(no.replace("code=C", "error=access_denied"))).to).toBe("/sign-in#github");
  expect(said.at(-1)).toContain("access_denied");
  expect((await one.go(no, { method: "HEAD" })).status).toBe(405);
  expect(one.jar.has("session")).toBe(false);
});
it("GitHub の答えがおかしければ入れない。設定が無ければ、そう言う", async () => {
  quiet("warn");
  const { b } = await open(),
    one = b(),
    come = async (): Promise<string | null> => (await one.go((await away(one)).back)).to;
  github({ id: 7, login: "a" }, null);
  expect(await come()).toBe("/sign-in#github");
  github({ id: "7", login: "a" });
  expect(await come()).toBe("/sign-in#github");
  vi.stubGlobal("fetch", async () => new Response("", { status: 500 }));
  expect(await come()).toBe("/sign-in#github");
  vi.stubEnv("GITHUB_SECRET", "");
  const { b: off } = await open();
  expect(await off().send("/do/sign-in-github")).toBe("/sign-in#github-off");
});
