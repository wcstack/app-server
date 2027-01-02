/** An app in a directory, with what the environment says of it. */
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { type AppOptions, sqlOf } from "./app.js";
import { disk } from "./components/disk.js";
import { components } from "./components/index.js";
import { Links } from "./components/links.js";
import { filesOf, markOf, PARTS, type Sent } from "./files.js";
import { readMarkup, type Tags } from "./markup.js";
import { addressOfFile, framed, isDrawn, pageOf, stillOf } from "./pages.js";
import type { Parts } from "./parts.js";
import { ROOM } from "./place.js";

/** Where it listens: this machine only, unless HOST says so (0.0.0.0 in a container). */
export const PORT = +(process.env.PORT ?? 3000);
export const HOST = process.env.HOST ?? "127.0.0.1";
/** A load balancer drops a connection nothing is said on (60 s at AWS, 240 s at Azure). */
export const BEAT = 25_000;

/** The site's addresses. Only a server that nobody else can reach may be left without them. */
export function originsOf(text: string | undefined, host: string, port: number): string[] {
  if (text) return text.split(",").map((o) => o.trim());
  if (host !== "127.0.0.1" && host !== "::1" && host !== "localhost")
    throw new Error("ORIGINS is needed: the site's own address, as a browser shows it (ORIGINS=https://shop.example)");
  return [`http://localhost:${port}`, `http://127.0.0.1:${port}`];
}
/** What there is to say of addresses that are neither https nor this machine; null: nothing. */
export function plainOf(origins: readonly string[]): string | null {
  const plain = origins.filter((o) => /^http:\/\/(?!(?:localhost|[\w.-]+\.localhost|127(?:\.\d+){3}|\[::1\])(?::|$))/.test(o));
  return plain.length
    ? `ORIGINS: ${plain.join(", ")}: over plain HTTP whoever is in between can read and change all that is sent, who is signed in too, and a browser keeps some of what it can do from the page (the clipboard, the camera, …). Use https outside a network you trust`
    : null;
}
/** (nothing else of the app's directory is sent) `states`: the state files, in `dir`, and the one address each has. */
export function sentOf(dir: string, states: readonly string[], client = clientOf(false)): Map<string, Sent> {
  const all = new Map<string, Sent>([["/wcs-client.js", client]]);
  for (const name of new Set(Object.values(partsOf(client) ?? {}).flat())) all.set(PARTS + name, join(dirname(client), "client", name));
  for (const state of states) {
    const file = join(dir, state),
      more = /^\s*(?:import\b\s*["'{*\w]|export\b[^"'`;]*\bfrom\s*["'])[^\n]*/m.exec(readFileSync(file, "utf8"));
    if (more) throw new Error(`${state}: a page cannot have what it imports, it is one file: ${more[0].trim()}`);
    const at = state.startsWith("pages/") ? addressOfFile(state) : decodeURIComponent(new URL(state, "http://localhost/").pathname);
    all.set(at, file);
    // (the same without its connection, for a page that says connect="no")
    if (state.startsWith("rooms/"))
      all.set(stillOf(at), { text: `import state from ${JSON.stringify(`./${at.split("/").pop()}`)};\nconst { $remote, ...rest } = Object.getOwnPropertyDescriptors(state);\nexport default Object.defineProperties({}, rest);\n` });
  }
  return all;
}
/** The page's script: for who writes the app there is more in it. */
export const clientOf = (develop: boolean): string => fileURLToPath(new URL(develop ? "./client-dev.js" : "./client.js", import.meta.url));
/** The parts of it, as build-client.mjs wrote them down; `dev` has one file with everything. */
export function partsOf(client: string): Parts | undefined {
  const list = client.replace(/\.js$/, ".json");
  return existsSync(list) ? JSON.parse(readFileSync(list, "utf8")) : undefined;
}
/** `index`, which asks for this very script: a browser that has it does not ask again at each page. */
export function marked(index: string, client: string): string {
  return existsSync(client) ? index.replace(/(\s(?:src|href)=(["']))\/wcs-client\.js(?=\2)/g, `$1/wcs-client.js?v=${markOf(readFileSync(client))}`) : index;
}
/** The files of an app that the server reads: its page and server.html, or pages/ and rooms/. Gives its state files, too. */
export function textsOf(dir: string, tags: Tags, html: (text: string) => string): Pick<AppOptions, "server" | "index" | "site"> & { states: string[] } {
  const text = (...name: string[]): string => readFileSync(join(dir, ...name), "utf8"),
    has = (...name: string[]): boolean => existsSync(join(dir, ...name));
  if (!has("pages")) {
    const server = text("server.html");
    return { server, index: html(text("index.html")), states: [readMarkup(server, tags).state] };
  }
  for (const name of ["server.html", "index.html"]) if (has(name)) throw new Error(`${name} and pages/: an app is one page and one state, or has both in pages/ and rooms/`);
  if (!has("app.js")) throw new Error("app.js is missing: an app with pages/ says there who a request is from");
  const inDir = (at: string): string[] => readdirSync(join(dir, at), { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".")).map((e) => e.name).sort(),
    rooms = new Map<string, string>(),
    pages = new Map<string, string>(),
    states: string[] = [];
  for (const kind of has("rooms") ? inDir("rooms") : []) {
    if (!ROOM.test(kind)) throw new Error(`rooms/${kind}/: a name of letters, digits, - and _`);
    if (!has("rooms", kind, "server.html")) throw new Error(`rooms/${kind}/: there is no server.html`);
    rooms.set(kind, text("rooms", kind, "server.html"));
    states.push(`rooms/${kind}/${readMarkup(rooms.get(kind)!, tags, `rooms/${kind}/server.html`).state.replace(/^\.\//, "")}`);
  }
  const outer = has("app.html") ? text("app.html") : null;
  let used = outer === null;
  /** The text of a page, in app.html if it is only what goes there. */
  const page = (...name: string[]): string => {
    const own = text("pages", ...name),
      file = ["pages", ...name].filter(Boolean).join("/"),
      all = outer === null ? null : framed(outer, own, file);
    used ||= all !== null;
    return html(all ?? own);
  };
  const walk = (at: string): void => {
    if (has("pages", at, "index.html")) pages.set(at, page(at, "index.html"));
    for (const d of inDir(join("pages", at))) walk(at ? `${at}/${d}` : d);
  };
  walk("");
  if (!pages.size) throw new Error("pages/: there is no index.html in it");
  const missing = has("pages", "404.html") ? page("404.html") : undefined;
  if (missing !== undefined && isDrawn(missing)) throw new Error("pages/404.html: it is sent as it is, and nothing is drawn in it: no data-wcs and no <wcs-state>. If they are those of app.html, write it as a whole page, with its own <body>");
  if (!used) throw new Error("app.html: no page goes into it: each has a <body> of its own");
  // (what is beside an index.html is sent when that asks for it)
  for (const [at, html] of pages)
    for (const { file } of pageOf(at, html, rooms, `pages/${at ? `${at}/` : ""}index.html`).states) {
      if (file === null || states.includes(file)) continue;
      if (!has(file)) throw new Error(`pages/${at ? `${at}/` : ""}index.html: there is no ${file}`);
      states.push(file);
    }
  return { server: "", index: "", states, site: { app: "app.js", rooms, pages, ...(missing === undefined ? {} : { missing }) } };
}
export function optionsOf(dir: string, develop: boolean, client = clientOf(develop)): AppOptions {
  dir = realpathSync(resolve(dir));
  const { states, ...texts } = textsOf(dir, components, (html) => (develop ? html : marked(html, client)));
  return {
    ...texts,
    load: async (path) => (await import(pathToFileURL(join(dir, path)).href)).default,
    dir,
    data: join(dir, "data"),
    origins: originsOf(process.env.ORIGINS, HOST, PORT),
    file: filesOf(join(dir, "public"), sentOf(dir, states, client), develop),
    develop,
    parts: partsOf(client),
    on: { components, sqlite: disk, links: () => new Links() },
    recheck: +(process.env.RECHECK ?? 30_000),
  };
}
/** The SQL that the app's tables still need. */
export async function printSql(dir: string): Promise<void> {
  for (const { at, sql } of await sqlOf(optionsOf(dir, false))) console.info(`-- ${at}\n${sql.map((q) => `${q};\n`).join("") || "-- (nothing)\n"}`);
}
/** SIGTERM: a cloud takes this server away in some seconds (10 at Cloud Run, 30 at ECS and Azure). */
export function untilEnd(end: () => Promise<unknown>): void {
  let ending = false;
  // (Ctrl+C comes twice, from the terminal and from cli.ts: with no listener left the second would cut the ending short)
  for (const s of ["SIGTERM", "SIGINT"] as const)
    process.on(s, () => {
      if (ending) return;
      ending = true;
      end()
        .catch((e) => console.error(e))
        .finally(() => process.exit(0));
    });
}
