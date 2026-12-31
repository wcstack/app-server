/** An app in a directory, with what the environment says of it. */
import { readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { type AppOptions, sqlOf } from "./app.js";
import { components } from "./components/index.js";
import { filesOf } from "./files.js";
import { readMarkup } from "./markup.js";

/** Where it listens: this machine only, unless HOST says so (0.0.0.0 in a container). */
export const PORT = +(process.env.PORT ?? 3000);
export const HOST = process.env.HOST ?? "127.0.0.1";
/** A load balancer drops a connection nothing is said on (60 s at AWS, 240 s at Azure). */
export const BEAT = 25_000;
/** The most a page says at once. */
export const FRAME = 1 << 20;

/** The site's addresses. Only a server that nobody else can reach may be left without them. */
export function originsOf(text: string | undefined, host: string, port: number): string[] {
  if (text) return text.split(",").map((o) => o.trim());
  if (host !== "127.0.0.1" && host !== "::1" && host !== "localhost")
    throw new Error("ORIGINS is needed: the site's own address, as a browser shows it (ORIGINS=https://shop.example)");
  return [`http://localhost:${port}`, `http://127.0.0.1:${port}`];
}
export function optionsOf(dir: string, develop: boolean): AppOptions {
  dir = realpathSync(resolve(dir));
  const text = (name: string): string => readFileSync(join(dir, name), "utf8"),
    server = text("server.html"),
    { state } = readMarkup(server, components),
    only = new Map([
      ["/wcs-client.js", fileURLToPath(new URL("./client.js", import.meta.url))],
      [decodeURIComponent(new URL(state, "http://localhost/").pathname), join(dir, state)],
    ]);
  // (nothing else of the app's directory is sent)
  const more = /^\s*(?:import\b\s*["'{*\w]|export\b[^"'`;]*\bfrom\s*["'])[^\n]*/m.exec(text(state));
  if (more) throw new Error(`${state}: a page cannot have what it imports, it is one file: ${more[0].trim()}`);
  return {
    server,
    index: text("index.html"),
    load: async (path) => (await import(pathToFileURL(join(dir, path)).href)).default,
    dir,
    data: join(dir, "data"),
    origins: originsOf(process.env.ORIGINS, HOST, PORT),
    file: filesOf(join(dir, "public"), only, develop),
    develop,
    recheck: +(process.env.RECHECK ?? 5000),
  };
}
/** The SQL that the app's tables still need. */
export async function printSql(dir: string): Promise<void> {
  for (const { path, sql } of await sqlOf(optionsOf(dir, false))) console.info(`-- ${path}\n${sql.map((q) => `${q};\n`).join("") || "-- (nothing)\n"}`);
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
