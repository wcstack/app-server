/** Who a request is from, asked once for all that one person has open. */
import type { SignedIn } from "@wcstack/sync";

type Answer = SignedIn | null | undefined | false;
type Ask = (req: Request) => Answer | Promise<Answer>;
/** Headers that are another for each connection and say nothing of who it is. */
const EACH = new Set(["sec-websocket-key", "cf-ray", "x-request-id", "traceparent", "tracestate", "x-amzn-trace-id", "x-cloud-trace-context"]);
const origins = new WeakMap<Request, Request>();
/** `req` is the same visit as `of`, asked about for another room. */
export const same = (req: Request, of: Request): Request => (origins.set(req, origins.get(of) ?? of), req);

export interface Who {
  ask(req: Request): Promise<Answer>;
  /** What was answered holds no more: somebody signed out. */
  forget(): void;
}
/**
 * `authenticate`, for who comes now as ever, and for the connections that are looked at again (each with the request it came with): those of
 * one browser get one answer, as long as it is younger than `age` ms. `site`: it is the app's, for all rooms. It is not told which room, and
 * each has a user of its own to write on.
 */
export function whoOf(authenticate: Ask, age: number, site: boolean): Who {
  const kept = new Map<string, { at: number; answer: Promise<Answer> }>(),
    visits = new WeakMap<Request, Map<string, Promise<Answer>>>(),
    seen = new WeakSet<Request>();
  const own = (s: Answer): Answer => (site && s && s.user ? { ...s, user: Object.assign(Object.create(Object.getPrototypeOf(s.user)), s.user) } : s);
  return {
    async ask(req) {
      const url = site ? new URL("/", req.url).href : req.url,
        key = JSON.stringify([url, ...[...req.headers].filter(([name]) => !EACH.has(name))]),
        now = Date.now(),
        again = seen.has(req),
        visit = origins.get(req) ?? req,
        known = again ? kept.get(key) : undefined;
      seen.add(req);
      if (known && now - known.at < age) return own(await known.answer);
      const mine = visits.get(visit) ?? new Map<string, Promise<Answer>>(),
        had = again ? undefined : mine.get(key);
      if (had) return own(await had);
      const answer = (async () => authenticate(site ? new Request(url, { headers: req.headers }) : req))();
      visits.set(visit, mine.set(key, answer));
      for (const [k, { at }] of kept) {
        // (the oldest is first)
        if (now - at < age) break;
        kept.delete(k);
      }
      kept.delete(key);
      const entry = { at: now, answer };
      kept.set(key, entry);
      // (an error is nobody's answer)
      answer.catch(() => void (kept.get(key) === entry && kept.delete(key)));
      return own(await answer);
    },
    forget: () => kept.clear(),
  };
}
