#!/usr/bin/env node
/**
 * `wcs-app-server new <dir>`: a new app. `wcs-app-server dev|start|sql|worker [dir]`: the app in a process that cannot make code from a string, reach a prototype by name, change a
 * built-in, start another process or a worker, read outside the app and the packages, or write outside `<dir>/data`.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [, , command = "", at = ".", ...rest] = process.argv;
if (command === "new") {
  const { made } = await import("./new.js");
  try {
    for (const said of made(process.argv[3], rest)) console.info(said);
    process.exit(0);
  } catch (e: any) {
    console.error(e.message);
    process.exit(1);
  }
}
if (!["dev", "start", "sql", "worker"].includes(command) || !["server.html", "pages"].some((n) => existsSync(join(at, n)))) {
  console.error(`wcs-app-server new <dir>     makes <dir>, a small app to begin with (--like notes: another one)
wcs-app-server dev [dir]     for writing the app: a table that is missing is made
wcs-app-server start [dir]   for its users: a table is never changed
wcs-app-server sql [dir]     prints what the tables still need
wcs-app-server worker [dir]  writes [dir]/worker, the app as a program for Cloudflare Workers

[dir] has server.html, index.html, and the files they name; or app.js, pages/ and rooms/.${command ? `\n\n"${command}" "${at}": ${["dev", "start", "sql", "worker"].includes(command) ? "there is no server.html, nor pages/. `wcs-app-server new <dir>` makes an app" : "no such command"}` : ""}`);
  process.exit(2);
}
if (command === "worker") {
  const { workerOf } = await import("./worker.js");
  try {
    for (const said of workerOf(at)) console.info(said);
    process.exit(0);
  } catch (e: any) {
    console.error(e.message);
    process.exit(1);
  }
}
const G = globalThis as any,
  runtime = G.Bun ? "bun" : G.Deno ? "deno" : "node",
  here = realpathSync(dirname(fileURLToPath(import.meta.url))),
  dir = realpathSync(resolve(at)),
  data = join(dir, "data"),
  serve = join(here, "serve.js");
try {
  mkdirSync(data, { recursive: true });
} catch (e: any) {
  if (e.code !== "EROFS" && e.code !== "EACCES") throw e;
}

/** What it reads: the app, this package, and the packages either of them finds; those that are links, where they lead to. */
function readable(): string[] {
  const all = new Set([dir, dirname(here)]);
  const packages = (from: string): void => {
    for (let up = from; ; up = dirname(up)) {
      const modules = join(up, "node_modules");
      if (existsSync(modules) && !all.has(modules)) {
        all.add(modules);
        for (const name of readdirSync(modules)) for (const p of name.startsWith("@") ? readdirSync(join(modules, name)).map((n) => join(modules, name, n)) : [join(modules, name)]) {
          const real = existsSync(p) ? realpathSync(p) : p;
          if (real === p || all.has(real) || name === ".bin") continue;
          all.add(real);
          packages(real);
        }
      }
      if (up === dirname(up)) return;
    }
  };
  packages(dir);
  packages(here);
  return [...all];
}
const reads = readable(),
  // (since Node.js 25 the permission model keeps a process from the network, too, and since 27 from the environment; before that there is no such flag, and Node.js would not start)
  more = [["--allow-net", "--allow-net"], ["--allow-env", "--allow-env=*"]].flatMap(([name, flag]) => (process.allowedNodeEnvironmentFlags?.has(name!) ? [flag!] : []));
const flags = {
  node: ["--no-warnings", "--disallow-code-generation-from-strings", "--disable-proto=delete", "--frozen-intrinsics", "--permission", ...more, ...reads.map((p) => `--allow-fs-read=${p}/*`), `--allow-fs-write=${data}/*`],
  deno: ["run", "--quiet", "--no-prompt", "--no-remote", "--node-modules-dir=manual", "--v8-flags=--disallow-code-generation-from-strings", "--allow-net", "--allow-env", "--allow-sys", `--allow-read=${reads}`, `--allow-write=${data}`],
  bun: ["--no-install"],
}[runtime];
const child = spawn(process.execPath, [...flags, serve, command, dir], { stdio: "inherit" });
for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => child.kill(s));
child.on("exit", (code) => process.exit(code ?? 1));
