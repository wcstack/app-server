/** The process that serves: started by cli.ts, which takes away what it has no use for. It looks whether that holds, and does not start otherwise. */
import { fileURLToPath } from "node:url";
import { harden, holes } from "./harden.js";

declare const Deno: any;
const G = globalThis as any,
  runtime = G.Bun ? "bun" : G.Deno ? "deno" : "node",
  me = fileURLToPath(import.meta.url),
  [, , command, dir] = process.argv;
// (Node.js has flags for it, which also hold for what is loaded before this line)
if (runtime !== "node") harden();
const open = holes();
if (runtime === "node") {
  const p = (process as any).permission;
  if (!p || p.has("child") || p.has("worker") || p.has("fs.write", me)) open.push("child processes, workers, or files outside data/");
}
if (runtime === "deno") for (const d of [{ name: "run" }, { name: "ffi" }, { name: "write", path: me }]) if (Deno.permissions.querySync(d).state === "granted") open.push(d.name);
// (Bun has no permissions: there the container is the cage, and whoever starts it has to say so)
if (runtime === "bun" && command !== "dev" && process.env.CAGE !== "outside")
  open.push("Bun has no permissions of its own: run it in a container that is read-only but for data/, not as root, and say CAGE=outside");
if (open.length) throw new Error(`start it with wcs-app-server: ${open.join("; ")}`);

const { optionsOf, plainOf, printSql, PORT } = await import("./open.js"),
  { createApp } = await import("./app.js");
if (command === "sql") await printSql(dir!);
else {
  const options = optionsOf(dir!, command === "dev"),
    plain = plainOf(options.origins);
  if (plain) console.warn(plain);
  const app = await createApp(options);
  const { run } = runtime === "bun" ? await import("./hosts/bun.js") : runtime === "deno" ? await import("./hosts/deno.js") : await import("./hosts/node.js");
  await run(app);
  console.info(`http://localhost:${PORT}/`);
}
