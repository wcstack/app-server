/** What somebody sends, read with limits: how much at once, from one person, and how slowly. */
import { empty, say } from "../base.js";

/** How many parts a form may have: one of a hundred thousand empty ones is read for a second, and nobody else is served meanwhile. */
const PARTS = 200;
/** Bytes in memory, of all and of each person: what is announced and does not come costs nobody anything. */
export const HOLD = 64 << 20;
let held = 0;
const by = new Map<string, number>();
/** A sender that says nothing for this long (ms) is not waited for, nor one that is slower than this (bytes a second) after that. */
export const pace = { still: 10_000, least: 4096 };

/** Reads what is sent and throws it away: a sender that is cut off is not told why. */
export async function drain(req: Request): Promise<void> {
  try {
    for await (const _ of (req.body ?? []) as AsyncIterable<unknown>);
  } catch {
    // it left
  }
}
/** The files of a form, given to `use` while they are in memory; or what to answer instead. */
export async function filesIn(req: Request, who: string, max: number, use: (files: globalThis.File[]) => Promise<Response>): Promise<Response> {
  const length = +(req.headers.get("content-length") ?? Number.NaN);
  if (!Number.isSafeInteger(length)) return empty(411);
  // (one person has a quarter of it at most, and always enough for one file; `use` looks at each file)
  const mine = Math.max(HOLD / 4, max + 65_536);
  if (length > mine) {
    // (it is told once it has sent what it wanted to: before that it does not listen)
    if (length <= HOLD) await drain(req);
    return say(413, "too large");
  }
  let here = 0;
  const hold = (n: number): boolean => {
    const now = (by.get(who) ?? 0) + n;
    if (n > 0 && (held + n > HOLD || now > mine)) return false;
    held += n;
    here += n;
    if (now > 0) by.set(who, now);
    else by.delete(who);
    return true;
  };
  try {
    const body = await read(req, length, hold);
    if (body instanceof Response) return body;
    let files: globalThis.File[];
    try {
      const form = await new Response(body as BodyInit, { headers: { "content-type": req.headers.get("content-type") ?? "" } }).formData();
      files = [...form.values()].filter((v): v is globalThis.File => typeof v !== "string");
    } catch {
      return say(400, "not a form");
    }
    return files.length ? await use(files) : say(400, "no file");
  } finally {
    hold(-here);
  }
}
/** All of it, or what to answer instead. */
async function read(req: Request, length: number, hold: (n: number) => boolean): Promise<Uint8Array | Response> {
  const from = req.body?.getReader(),
    all: Uint8Array[] = [],
    start = Date.now();
  let busy = false,
    got = 0,
    timer: ReturnType<typeof setTimeout> | undefined;
  try {
    while (from) {
      const late = new Promise<null>((ok) => (timer = setTimeout(ok, pace.still, null))),
        r = await Promise.race([from.read(), late]);
      clearTimeout(timer);
      if (r?.done) break;
      const slow = Date.now() - start > pace.still + (got / pace.least) * 1000;
      if (r === null || slow) {
        from.cancel().catch(() => {});
        return say(408, "too slow");
      }
      got += r.value.byteLength;
      // (no server lets more through than it said, and this is not to depend on it)
      if (got > length) {
        from.cancel().catch(() => {});
        return say(400, "not a form");
      }
      // (too much at once: the rest is read, and thrown away)
      if (!busy && !hold(r.value.byteLength)) {
        busy = true;
        hold(-all.splice(0).reduce((n, c) => n + c.byteLength, 0));
      }
      if (!busy) all.push(r.value);
    }
  } catch {
    return say(400, "not a form");
  } finally {
    clearTimeout(timer);
  }
  if (busy) return say(503, "busy");
  const body = Buffer.concat(all),
    mark = /;\s*boundary="?([^";]+)"?/i.exec(req.headers.get("content-type") ?? "")?.[1];
  let parts = 0;
  if (mark)
    for (let i = body.indexOf(`--${mark}`); i >= 0; i = body.indexOf(`--${mark}`, i + mark.length))
      if (++parts > PARTS + 1) return say(400, `more than ${PARTS} parts`);
  return body;
}
