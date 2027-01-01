/** An app in a directory, with what the environment says of it. */
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { type AppOptions, sqlOf } from "./app.js";
import { disk } from "./components/disk.js";
import { components } from "./components/index.js";
import { Links } from "./components/links.js";
import { filesOf, markOf } from "./files.js";
import { readMarkup } from "./markup.js";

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
/** (nothing else of the app's directory is sent) */
export function sentOf(dir: string, state: string, client = clientOf(false)): Map<string, string> {
  const file = join(dir, state),
    more = /^\s*(?:import\b\s*["'{*\w]|export\b[^"'`;]*\bfrom\s*["'])[^\n]*/m.exec(readFileSync(file, "utf8"));
  if (more) throw new Error(`${state}: a page cannot have what it imports, it is one file: ${more[0].trim()}`);
  return new Map([
    ["/wcs-client.js", client],
    [decodeURIComponent(new URL(state, "http://localhost/").pathname), file],
  ]);
}
/** The page's script: for who writes the app there is more in it. */
const clientOf = (develop: boolean): string => fileURLToPath(new URL(develop ? "./client-dev.js" : "./client.js", import.meta.url));
/** `index`, which asks for this very script: a browser that has it does not ask again at each page. */
export function marked(index: string, client: string): string {
  return existsSync(client) ? index.replace(/(\s(?:src|href)=(["']))\/wcs-client\.js(?=\2)/g, `$1/wcs-client.js?v=${markOf(readFileSync(client))}`) : index;
}
export function optionsOf(dir: string, develop: boolean, client = clientOf(develop)): AppOptions {
  dir = realpathSync(resolve(dir));
  const text = (name: string): string => readFileSync(join(dir, name), "utf8"),
    server = text("server.html"),
    { state } = readMarkup(server, components),
    only = sentOf(dir, state, client);
  return {
    server,
    index: develop ? text("index.html") : marked(text("index.html"), client),
    load: async (path) => (await import(pathToFileURL(join(dir, path)).href)).default,
    dir,
    data: join(dir, "data"),
    origins: originsOf(process.env.ORIGINS, HOST, PORT),
    file: filesOf(join(dir, "public"), only, develop),
    develop,
    on: { components, sqlite: disk, links: () => new Links() },
    recheck: +(process.env.RECHECK ?? 5000),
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
