/** A list of files that those who may enter the room read at `url/<id>`, wherever they are kept. */
import type { User } from "@wcstack/sync";
import { Component, declare, empty, refused, say } from "../base.js";
import { asName, extension, headerType, percent } from "./names.js";

export interface Row {
  id: string;
  name: string;
  type: string;
  size: number;
  /** When it came (ms since 1970). */
  at: number;
  owner: string | number | null;
}
/** A file that is there. */
export interface Found {
  size: number;
  etag: string;
  /** It begins as its name says. */
  sound: boolean;
  /** null: it cannot be read now. */
  body(): BodyInit | null | Promise<BodyInit | null>;
  /** `body` was not asked for. */
  close?(): void;
}

/** A file whose content is in object storage, under a name that never means another content. */
export function fromStorage(r: Row, get: () => Promise<{ size: number; body: ReadableStream<Uint8Array> | null } | null>): Found {
  return {
    size: r.size,
    etag: `"${r.id}"`,
    sound: true,
    async body() {
      try {
        const got = await get();
        if (got?.size === r.size) return got.body;
        await got?.body?.cancel();
        console.error(`<wcs-server-uploads>: ${r.id}: ${got ? `${got.size} bytes, not ${r.size}` : "not in the bucket"}`);
      } catch (e: any) {
        console.error(e.message);
      }
      return null;
    },
  };
}
/** What a page may change of a file: its name, and not what that says it is. */
export function onlyNamed(row: any, from: any): void {
  if (Object.keys(row).some((k) => k !== "name" && row[k] !== from[k])) throw refused("read-only");
  if (asName(row.name) !== row.name || extension(row.name) !== extension(from.name)) throw refused("name");
}

export abstract class Shown extends Component {
  static readonly wcBindable = declare(["files"]);
  static readonly door = true;
  protected all = new Map<string, Row>();
  /** The newest first. */
  get files(): Row[] {
    return [...this.all.values()].sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1)).map((r) => ({ ...r }));
  }
  protected abstract take(req: Request, user: User): Promise<Response>;
  protected abstract find(row: Row): Found | null;
  async handle(req: Request, { user, id }: { user: User; id: string | null }): Promise<Response> {
    if (id === null) return this.take(req, user);
    return req.method === "GET" || req.method === "HEAD" ? this.send(req, id) : empty(405);
  }
  /** (a request names an id, which is looked up: no path is ever made of it) */
  private async send(req: Request, id: string): Promise<Response> {
    const r = this.all.get(id),
      f = r && this.find(r);
    if (!f) return empty(404);
    // what somebody sent is never a page of this site: no script runs in it, and only a picture is shown in place
    const type = headerType(r.name),
      headers = {
        "content-type": type,
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
        "cross-origin-resource-policy": "same-origin",
        "cache-control": "private, no-cache",
        etag: f.etag,
        "content-disposition": `${type.startsWith("image/") && f.sound ? "inline" : "attachment"}; filename*=UTF-8''${percent(r.name)}`,
      },
      known = req.headers.get("if-none-match") === f.etag,
      more = { headers: { ...headers, "content-length": String(f.size) } };
    if (known || req.method === "HEAD" || f.size === 0) {
      f.close?.();
      return new Response(null, known ? { status: 304, headers } : more);
    }
    const body = await f.body();
    return body === null ? say(503, "unavailable") : new Response(body, more);
  }
}
