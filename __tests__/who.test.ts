/** だれかを、一人に一度だけ聞く。 */
import { afterEach, expect, it, vi } from "vitest";
import { optionsOf } from "../src/open.js";
import { same, whoOf } from "../src/who.js";
import { SITE } from "./site.js";
import { dial, endAll, files, nap, quiet, start, until } from "./support.js";

afterEach(async () => {
  await endAll();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const of = (user: string, n = 0, path = "/?room=a"): Request => new Request(`http://localhost${path}`, { headers: { cookie: `user=${user}`, "sec-websocket-key": String(n) } });
it("見直すときだけ、同じ人の答えを使い回す。来た人には、いつも聞く", async () => {
  vi.useFakeTimers();
  const ask = vi.fn(async (req: Request) => ({ user: { id: req.headers.get("cookie")! } })),
    who = whoOf(ask, 100, true),
    ann = [of("ann", 1), of("ann", 2, "/?room=b"), of("ann", 3)],
    bob = of("bob");
  for (const r of [...ann, bob]) await who.ask(r);
  expect(ask).toHaveBeenCalledTimes(4);
  for (const r of [...ann, bob]) expect(await who.ask(r)).toEqual({ user: { id: r.headers.get("cookie") } });
  expect(ask).toHaveBeenCalledTimes(4);
  // （古くなった答えは、使わない。聞き直すのは、一人に 1 度）
  vi.advanceTimersByTime(100);
  await Promise.all([...ann, bob].map((r) => who.ask(r)));
  expect(ask).toHaveBeenCalledTimes(6);
  // サインアウトした
  who.forget();
  await Promise.all(ann.map((r) => who.ask(r)));
  expect(ask).toHaveBeenCalledTimes(7);
  // （どの部屋かは、知らされない）
  expect(ask.mock.calls.every(([r]) => r.url === "http://localhost/")).toBe(true);
});
it("一つの訪問は、部屋がいくつでも 1 度。user は、別々の物", async () => {
  const ask = vi.fn(async () => ({ user: { id: "ann" } as any })),
    who = whoOf(ask, 100, true),
    req = of("ann"),
    got = (await Promise.all([1, 2].map((n) => who.ask(same(of("ann", 0, `/?room=${n}`), req))))) as any[];
  expect(ask).toHaveBeenCalledTimes(1);
  got[0].user.role = "admin";
  expect(got[1].user).toEqual({ id: "ann" });
  await who.ask(of("ann"));
  expect(ask).toHaveBeenCalledTimes(2);
});
it("部屋自身の authenticate には、どの部屋かも知らされ、答えは部屋ごと", async () => {
  const ask = vi.fn((req: Request) => ({ user: { id: req.url } })),
    who = whoOf(ask, 1000, false),
    [a, b] = [of("ann"), of("ann", 0, "/?room=b")] as const;
  for (const r of [a, b, a, b]) expect(await who.ask(r)).toEqual({ user: { id: r.url } });
  expect(ask).toHaveBeenCalledTimes(2);
});
it("誤りも、だれでもないという答えも、そのまま。誤りは残らない", async () => {
  let n = 0;
  const who = whoOf(async () => {
      if (++n === 2) throw new Error("no database");
      return null;
    }, 1000, true),
    r = of("ann");
  expect(await who.ask(r)).toBe(null);
  who.forget();
  await expect(who.ask(r)).rejects.toThrow("no database");
  expect(await who.ask(r)).toBe(null);
  expect(n).toBe(3);
});
it("一人がいくつもつないでいても、間隔ごとに聞くのは数回。サインアウトは、どれにもすぐ届く", async () => {
  quiet();
  let asked = 0,
    gone = false;
  const dir = files(SITE),
    options = optionsOf(dir, true),
    app = await start(dir, {
      recheck: 400,
      load: async (path) => {
        const m = await options.load(path);
        return path === "app.js" ? { ...m, authenticate: (req: Request) => (asked++, gone ? null : m.authenticate(req)) } : m;
      },
    }),
    all = await Promise.all(Array.from({ length: 30 }, (_, i) => dial(app, "ann", `?kind=board&room=r${i % 3}`)));
  await Promise.all(all.map((p) => p.open()));
  asked = 0;
  await nap(820);
  // （2 周で、つながりは 60 回見直される）
  expect(asked).toBeGreaterThan(1);
  expect(asked).toBeLessThan(10);
  gone = true;
  await app.serve(new Request("http://localhost:3000/sign-out", { method: "POST", headers: { host: "localhost:3000", origin: "http://localhost:3000" } }));
  expect(await until(() => all.every((p) => p.code === 4401), 20)).toBe(true);
});
