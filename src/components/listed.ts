/** Files in one directory, listed, and read at `url/<id>` by those who may enter the room. */
import { closeSync, constants, createReadStream, existsSync, fstatSync, readdirSync, readSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import type { User } from "@wcstack/sync";
import { type Attrs, amount, Component, empty } from "../base.js";
import { openHere } from "../place.js";
import { accepted, headerType, isWhat } from "./names.js";

export interface Row {
  id: string;
  name: string;
  type: string;
  size: number;
  /** When it came (ms since 1970). */
  at: number;
  owner: string | null;
}
export interface Listing {
  tag: string;
  dir: string;
  accept: Set<string>;
  count: number;
  poll: number;
}
export function listing(tag: string, dir: string, { accept, "max-files": count, poll }: Attrs, no: (why: string) => never): Listing {
  if (existsSync(dir) && realpathSync(dir) !== dir) no("outside the app (a link)");
  return { tag, dir, accept: accepted(accept, no), count: amount(count, 1000, no, "max-files"), poll: amount(poll, 1000, no, "poll") };
}

export abstract class Listed extends Component {
  static readonly wcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [{ name: "files", event: "wcs-server:files", getter: (e: any) => e.target.files }],
  };
  static readonly door = "url";
  protected all = new Map<string, Row>();
  private seen = "";
  private said = "";
  private timer: ReturnType<typeof setInterval> | undefined;
  constructor(protected readonly o: Listing) {
    super();
  }
  /** The newest first. */
  get files(): Row[] {
    return [...this.all.values()].sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1)).map((r) => ({ ...r }));
  }
  protected abstract scan(names: string[]): Map<string, Row>;
  protected abstract take(req: Request, user: User): Promise<Response>;
  protected tick(): void {}
  protected names(): string[] {
    return readdirSync(this.o.dir);
  }
  protected watch(): void {
    this.look(false);
    if (this.said) throw new Error(`<${this.o.tag}>: ${this.said}`);
    this.timer = setInterval(() => {
      this.look(true);
      this.tick();
    }, this.o.poll);
  }
  /** What is there now: another program, or a person, may have put it there or taken it away. */
  private look(tell: boolean): void {
    try {
      const now = this.scan(this.names().filter((n) => !n.startsWith(".")).sort()),
        before = this.seen;
      this.said = "";
      this.mark(now);
      if (this.seen === before) return;
      this.all = now;
      if (tell) this.tell("files");
    } catch (e: any) {
      if (e.message !== this.said) console.error(`<${this.o.tag}>: ${(this.said = e.message)}`);
    }
  }
  protected mark(files = this.all): void {
    this.seen = [...files.values()]
      .map((r) => `${r.id}/${r.size}/${r.at}`)
      .sort()
      .join("\n");
  }
  async handle(req: Request, { user, id }: { user: User; id: string | null }): Promise<Response> {
    if (id === null) return this.take(req, user);
    return req.method === "GET" || req.method === "HEAD" ? this.send(req, id) : empty(405);
  }
  /** (a request names an id, which is looked up: no path is ever made of it) */
  private send(req: Request, id: string): Response {
    const r = this.all.get(id);
    if (!r) return empty(404);
    let fd: number;
    try {
      fd = openHere(join(this.o.dir, r.id), constants.O_RDONLY | constants.O_NONBLOCK);
    } catch {
      return empty(404);
    }
    let sent = false;
    try {
      const s = fstatSync(fd),
        start = Buffer.alloc(16),
        etag = `"${s.ino}-${s.size}-${Math.round(s.mtimeMs)}"`;
      if (!s.isFile()) return empty(404);
      readSync(fd, start, 0, 16, 0);
      // what somebody sent is never a page of this site: no script runs in it, and only a picture is shown in place
      const type = headerType(r.name),
        shown = type.startsWith("image/") && isWhat(r.name, start),
        name = encodeURIComponent(r.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`),
        headers = {
          "content-type": type,
          "x-content-type-options": "nosniff",
          "content-security-policy": "default-src 'none'; sandbox",
          "cross-origin-resource-policy": "same-origin",
          "cache-control": "private, no-cache",
          etag,
          "content-disposition": `${shown ? "inline" : "attachment"}; filename*=UTF-8''${name}`,
        };
      if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
      const more = { headers: { ...headers, "content-length": String(s.size) } };
      if (req.method === "HEAD" || s.size === 0) return new Response(null, more);
      sent = true;
      // (as long as it said, whatever is added to the file meanwhile)
      return new Response(Readable.toWeb(createReadStream("", { fd, start: 0, end: s.size - 1 })) as unknown as BodyInit, more);
    } finally {
      if (!sent) closeSync(fd);
    }
  }
  close(): void {
    clearInterval(this.timer);
  }
}
