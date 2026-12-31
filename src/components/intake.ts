/** What somebody sends, read with limits: how much at once, from one person, and how slowly. */
import type { StateHub } from "@wcstack/state/hub";
import type { User } from "@wcstack/sync";
import { type Attrs, amount, empty, say } from "../base.js";
import { asName, extension, isWhat, typeOf } from "./names.js";
import type { Row } from "./shown.js";

/** How many parts a form may have: one of a hundred thousand empty ones is read for a second, and nobody else is served meanwhile. */
const PARTS = 200;
/** Bytes in memory, of all and of each person: what is announced and does not come costs nobody anything. */
export const HOLD = 64 << 20;
let held = 0;
const by = new Map<string, number>();
/** A sender that says nothing for this long (ms) is not waited for, nor one that is slower than this (bytes a second) after that. */
export const pace = { still: 10_000, least: 4096 };

/** Reads what is sent and throws it away: a sender that is cut off is not told why. */
async function drain(req: Request): Promise<void> {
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

/** Of one file, and of all of them. */
export interface Limits {
  accept: Set<string>;
  count: number;
  max: number;
  total: number;
}
export function sizes(attrs: Attrs, no: (why: string) => never): { max: number; total: number } {
  const max = amount(attrs.max, 10 << 20, no, "max");
  if (max > HOLD / 2) no(`max is ${HOLD / 2} at most: a file is held in memory while it comes in`);
  return { max, total: amount(attrs["max-total"], 100 * max, no, "max-total") };
}
/** Who keeps the files. */
export interface Keeper {
  hub: StateHub;
  /** The path of the list. */
  list: string;
  allowed(req: Request): boolean;
  /** Counts it from this moment on: others ask in the same one. False: it is full. */
  begin(row: Row): boolean | Promise<boolean>;
  put(row: Row, body: Uint8Array): Promise<void>;
  /** All are in the list, or were refused. */
  end(rows: Row[]): void | Promise<void>;
}
/** The files of a form: looked at, kept, and then added to the list as `user`. */
export async function takeIn(req: Request, user: User, o: Limits, k: Keeper): Promise<Response> {
  if (req.method !== "POST") return empty(405);
  // (another site's page sends this person's cookie too)
  if (!k.allowed(req)) {
    if (+(req.headers.get("content-length") ?? 0) <= HOLD) await drain(req);
    return say(403, "another site");
  }
  return filesIn(req, JSON.stringify(user.id), o.max, async (files) => {
    const rows: Row[] = [],
      at = Date.now();
    try {
      // (all of them are looked at before the first is kept)
      const sound: [name: string, file: globalThis.File][] = [];
      for (const f of files) {
        const name = asName(f.name);
        if (!name) return say(400, "name");
        // (nor what is not what it says it is)
        if (!o.accept.has(extension(name)) || !isWhat(name, new Uint8Array(await f.slice(0, 16).arrayBuffer()))) return say(415, "type");
        if (f.size > o.max) return say(413, "too large");
        sound.push([name, f]);
      }
      for (const [name, f] of sound) {
        const row = { id: crypto.randomUUID(), name, type: typeOf(name), size: f.size, at, owner: user.id };
        if (!(await k.begin(row))) return say(507, "full");
        rows.push(row);
        await k.put(row, new Uint8Array(await f.arrayBuffer()));
      }
      const r = (await k.hub.add(user, k.list, rows)) as { ok: boolean; reason: string };
      if (!r.ok) return say(r.reason.startsWith("not saved") ? 503 : 403, r.reason);
      return say(201, rows.map((x) => x.id).join("\n"));
    } catch (e: any) {
      console.error(e.message);
      return say(503, "unavailable");
    } finally {
      // what to answer is known once nothing of what was refused is left
      await k.end(rows);
    }
  });
}
