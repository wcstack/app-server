/** 書き込みの速さの限り。 */
import { Socket } from "@wcstack/sync";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type Rates, Pace } from "../src/pace.js";
import { ALONE, dial, endAll, fails, files, item, RULES, SQLITE, start } from "./support.js";

beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] }));
afterEach(async () => {
  vi.useRealTimers();
  await endAll();
});
/** 時刻と、届いたもの。 */
class One {
  readonly got: [at: number, data: unknown][] = [];
  readonly from: Socket;
  readonly to: Socket;
  code: number | null = null;
  over = false;
  constructor(pace: Pace, id: unknown = "ann", who: Promise<unknown> = Promise.resolve(id)) {
    this.from = new Socket({ send() {}, close: (code) => void (this.code = code) });
    this.to = pace.of(this.from, who);
    this.to.on("message", (d) => void this.got.push([Math.round(performance.now() - zero), d]));
    this.to.on("close", () => void (this.over = true));
  }
  say(...all: unknown[]): this {
    for (const d of all) this.from.received(d);
    return this;
  }
  get texts(): unknown[] {
    return this.got.map(([, d]) => d);
  }
}
let zero = 0,
  awake: Promise<unknown>[] = [];
const pace = (rates: Partial<Rates> = {}): Pace => {
  zero = performance.now();
  awake = [];
  return new Pace({ connection: 10, user: 0, ...rates }, (run) => void awake.push(run()));
};
const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);
const many = (n: number, name = "m"): string[] => Array.from({ length: n }, (_, i) => `${name}${i}`);

it("人の速さなら、その場で渡す", async () => {
  const a = new One(pace());
  a.say("early");
  expect(a.texts).toEqual([]);
  await pass(0);
  a.say("1", "2");
  expect(a.texts).toEqual(["early", "1", "2"]);
  expect(awake).toEqual([]);
});
it("速すぎるものは、断らずに待たせ、順は変えない", async () => {
  const a = new One(pace());
  await pass(0);
  a.say(...many(60));
  expect(a.got.length).toBe(40);
  await pass(1000);
  expect(a.got.length).toBe(50);
  a.say("late");
  await pass(1200);
  expect(a.texts).toEqual([...many(60), "late"]);
  await Promise.all(awake);
  // （休めば、また一度に言える）
  await pass(4000);
  a.say(...many(40));
  expect(a.got.length).toBe(101);
});
it("長いものは、その分だけ数える。一度に言える分より長くても、いつかは通る", async () => {
  const a = new One(pace());
  await pass(0);
  a.say("x".repeat(30 * 16384));
  expect(a.got.length).toBe(1);
  a.say(...many(10));
  expect(a.got.length).toBe(10);
  a.say(new Uint8Array(100 * 16384));
  await pass(5000);
  expect(a.got.length).toBe(12);
});
it("一人がいくつつないでも、合わせて限る。ほかの人は待たない", async () => {
  const p = pace({ connection: 0, user: 10 }),
    [a, b, c] = [new One(p), new One(p), new One(p, "bob")];
  await pass(0);
  a!.say(...many(60));
  b!.say(...many(10));
  c!.say("bob's");
  expect([a!.got.length, b!.got.length, c!.got.length]).toEqual([40, 0, 1]);
  // （同じ人のつながりは、代わる代わる）
  await pass(1000);
  expect([a!.got.length, b!.got.length]).toEqual([45, 5]);
  // （つなぎ直しても、初めからにはならない）
  a!.from.closed();
  const again = new One(p);
  await pass(0);
  again.say("again");
  expect(again.got.length).toBe(0);
});
it("数と文字列の id は、別の人", async () => {
  const p = pace({ connection: 0, user: 10 }),
    [a, b] = [new One(p, 1), new One(p, "1")];
  await pass(0);
  a!.say(...many(41));
  b!.say("x");
  expect([a!.got.length, b!.got.length]).toEqual([40, 1]);
});
it("言ってすぐ去った人のものも、届けてから閉じる", async () => {
  const a = new One(pace());
  await pass(0);
  a.say(...many(45));
  a.from.closed();
  expect([a.got.length, a.over]).toEqual([40, false]);
  await pass(600);
  expect([a.got.length, a.over]).toEqual([45, true]);
  const b = new One(pace());
  b.from.closed();
  expect(b.over).toBe(true);
});
it("利用者が分かる前に去っても、言ったことは届ける", async () => {
  let ok!: (id: unknown) => void;
  const a = new One(pace(), "", new Promise((r) => (ok = r)));
  a.say("1");
  a.from.closed();
  await pass(0);
  expect([a.texts, a.over]).toEqual([[], false]);
  ok("ann");
  await pass(0);
  expect([a.texts, a.over]).toEqual([["1"], true]);
});
it("アプリが閉じたら、待っているものは捨てる", async () => {
  const a = new One(pace());
  await pass(0);
  a.say(...many(50));
  a.to.close(4401);
  await pass(5000);
  expect([a.got.length, a.code]).toEqual([40, 4401]);
  a.say("more");
  expect(a.got.length).toBe(40);
});
it("待つものが多すぎるつながりは、後で来るように言って切る（数と、大きさ）", async () => {
  const p = pace(),
    a = new One(p),
    b = new One(p, "bob"),
    c = new One(p, null, Promise.reject(new Error("no")));
  await pass(0);
  a.say(...many(2042));
  expect(a.code).toBe(4503);
  b.say(...many(10).map(() => "x".repeat(1 << 20)));
  expect(b.code).toBe(4503);
  c.say("1");
  expect(c.texts).toEqual(["1"]);
});
it("いなくなった人のことは、いつまでも覚えていない", async () => {
  const p = pace({ user: 10 });
  for (let i = 0; i < 1001; i++) new One(p, i).from.closed();
  await pass(5000);
  new One(p, "a");
  await pass(0);
  // （もう一度 1,000 人になったら、掃除する）
  const { people } = p as any;
  expect(people.size).toBeLessThan(1002);
});
it("server.html に書ける。none なら限らない。数でなければ始まらない", async () => {
  vi.useRealTimers();
  const app = (attrs: string): string => files({ "access.js": ALONE, "server.html": RULES.replace(" unsaved", ` ${attrs} unsaved`) + SQLITE }),
    time = async (attrs: string): Promise<number> => {
      const p = await dial(await start(app(attrs)), "ann");
      await p.open();
      const from = performance.now();
      await Promise.all(Array.from({ length: 30 }, (_, i) => p.add("items", item(String(i)))));
      return performance.now() - from;
    };
  // （一度に言えるのは 20。open もそのうち）
  expect(await time('rate="5"')).toBeGreaterThan(1900);
  expect(await time('rate="none" user-rate="5"')).toBeGreaterThan(1900);
  expect(await time('rate="none" user-rate="none"')).toBeLessThan(1500);
  expect(await fails(() => start(app('rate="fast"')))).toBe('server.html: <wcs-server-access>: rate is a number (messages a second), or "none"');
  expect(await fails(() => start(app('user-rate="0"')))).toContain("user-rate is a number");
});
