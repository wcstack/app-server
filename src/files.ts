/** What a browser may have as it is: public/, the state file, and this package's script. */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import { empty } from "./base.js";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json",
};
/** Where the parts of this package's script are: each has the mark of its content in its name. */
export const PARTS = "/wcs-client/";
/** Another one for each content. */
export const markOf = (body: Uint8Array): string => createHash("sha256").update(body).digest("base64url").slice(0, 22);
/** Whether who asks can read `how`. */
const takes = (req: Request, how: string): boolean =>
  (req.headers.get("accept-encoding") ?? "").split(",").some((e) => {
    const [name, ...q] = e.split(";").map((p) => p.trim().toLowerCase());
    return name === how && !q.some((p) => /^q=0(?:\.0*)?$/.test(p));
  });
/** A file, or what is sent instead of one. */
export type Sent = string | { text: string };
/** Address → file. */
export function listOf(dir: string, only: Map<string, Sent>): Map<string, Sent> {
  const all = new Map<string, Sent>();
  const walk = (at: string, url: string): void => {
    for (const e of readdirSync(at, { withFileTypes: true })) {
      // (`.git`, `.env`; and a link leads elsewhere)
      if (e.name.startsWith(".")) continue;
      if (e.isDirectory()) walk(join(at, e.name), `${url}${e.name}/`);
      else if (e.isFile()) all.set(url + e.name, join(at, e.name));
    }
  };
  if (existsSync(dir)) walk(dir, "/");
  for (const [url, file] of only) all.set(url, file);
  return all;
}
/**
 * `only`: address → file, besides what is in `dir` (both as they are written, not as a browser sends them). A request is looked up among the addresses there are, and no path is ever made of
 * it. `develop`: a file that was put there since is found, too. A file of `only` may have itself beside it, compressed (`.br`, `.gz`).
 * Asked for with the mark of what it has (`?v=…`) it need not be asked for again.
 */
export function filesOf(dir: string, only: Map<string, Sent>, develop: boolean): (pathname: string, req: Request) => Response | null {
  const list = (): Map<string, Sent> => listOf(dir, only);
  let all = list();
  return (asked, req) => {
    let pathname: string;
    try {
      pathname = decodeURIComponent(asked);
    } catch {
      return null;
    }
    if (develop && !all.has(pathname)) all = list();
    const sent = all.get(pathname),
      file = typeof sent === "string" ? sent : "";
    if (sent === undefined || (file && !statSync(file, { throwIfNoEntry: false })?.isFile())) return null;
    const plain = typeof sent === "string" ? readFileSync(file) : Buffer.from(sent.text),
      mark = markOf(plain),
      how = file && only.has(pathname) ? ([["br", ".br"], ["gzip", ".gz"]] as const).filter(([, end]) => existsSync(file + end)) : [],
      [name, end] = how.find(([name]) => takes(req, name)) ?? [],
      body = end ? readFileSync(file + end) : plain,
      etag = `"${mark}${name ? `-${name}` : ""}"`,
      headers = {
        "content-type": TYPES[extname(file || pathname).toLowerCase()] ?? "application/octet-stream",
        "x-content-type-options": "nosniff",
        "cache-control": new URL(req.url).searchParams.get("v") === mark || (only.has(pathname) && pathname.startsWith(PARTS)) ? "public, max-age=31536000, immutable" : "no-cache",
        ...(how.length ? { vary: "accept-encoding" } : {}),
        ...(name ? { "content-encoding": name } : {}),
        etag,
      };
    if (req.headers.get("if-none-match") === etag) return empty(304, headers);
    return new Response(req.method === "HEAD" ? null : body, { headers: { ...headers, "content-length": String(body.length) } });
  };
}
