/** `wcs-app-server worker [dir]`: the app as a program for Cloudflare Workers, which `wrangler` runs (`dev`) and deploys. */
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { components } from "./components/cloudflare.js";
import { listOf } from "./files.js";
import { readMarkup } from "./markup.js";
import { onePiece } from "./open.js";
import { place } from "./place.js";

const FIRST = "// Made by `wcs-app-server worker`: do not edit.\n";
/** What is made anew each time, and what is made once and is then the app's own. Gives what there is to say. */
export function workerOf(at: string, client = fileURLToPath(new URL("./client.js", import.meta.url))): string[] {
  const dir = realpathSync(resolve(at)),
    out = join(dir, "worker"),
    text = (name: string): string => readFileSync(join(dir, name), "utf8"),
    server = text("server.html"),
    { state, access, parts } = readMarkup(server, components),
    q = JSON.stringify;
  onePiece(state, text(state));
  if (existsSync(join(out, "public")) && !(existsSync(join(out, "index.js")) && readFileSync(join(out, "index.js"), "utf8").startsWith(FIRST))) throw new Error(`${out} is there, and was not made by this: give it another name`);

  const texts: Record<string, string> = {};
  for (const { tag, attrs } of parts) {
    const { path, readonly } = attrs;
    if (tag !== "wcs-server-file" || readonly === undefined || !path || path.includes("{room}")) continue;
    const no = (why: string): never => {
      throw new Error(`<${tag} path="${path}">: ${why}`);
    };
    const file = place(path, { dir, data: join(dir, "data") }, null, true, no);
    texts[path] = existsSync(file) ? readFileSync(file, "utf8") : no("there is no such file");
  }
  // (Cloudflare gives them to who asks, before the program is asked)
  const files = listOf(
    join(dir, "public"),
    new Map([
      ["/wcs-client.js", client],
      [decodeURIComponent(new URL(state, "http://localhost/").pathname), join(dir, state)],
    ]),
  );
  rmSync(join(out, "public"), { recursive: true, force: true });
  for (const [url, file] of files) {
    const to = join(out, "public", url);
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(file, to);
  }
  if (!files.has("/_headers")) writeFileSync(join(out, "public", "_headers"), "/*\n  X-Content-Type-Options: nosniff\n");
  const from = (path: string): string => q(relative(out, resolve(dir, path)).replaceAll("\\", "/"));
  writeFileSync(
    join(out, "index.js"),
    `${FIRST}import "@wcstack/app-server/hardened";
import { onCloudflare } from "@wcstack/app-server/cloudflare";
import state from ${from(state)};
import access from ${from(access)};

const { worker, Room } = onCloudflare({
  server: ${q(server)},
  index: ${q(text("index.html"))},
  modules: { ${q(state)}: state, ${q(access)}: access },
  texts: ${q(texts)},
  files: ${q([...files.keys()])},
});
export { Room };
export default worker;
`,
  );

  const said = [`${out}: made. In it: npx wrangler dev, npx wrangler deploy`],
    name = basename(dir).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "app",
    buckets = [...new Set(parts.flatMap(({ attrs }) => attrs["bucket-env"] ?? []))];
  const once = (file: string, what: string): void => {
    if (!existsSync(join(out, file))) writeFileSync(join(out, file), what);
  };
  once(".gitignore", "index.js\npublic/\n.wrangler/\n.dev.vars\n");
  once(".dev.vars", "ORIGINS=http://localhost:8787,http://127.0.0.1:8787\n");
  once(
    "wrangler.jsonc",
    `${JSON.stringify(
      {
        name,
        main: "index.js",
        compatibility_date: "2026-12-01",
        compatibility_flags: ["nodejs_compat"],
        // (each file under its own name and no other)
        assets: { directory: "public", binding: "ASSETS", html_handling: "none" },
        durable_objects: { bindings: [{ name: "ROOM", class_name: "Room" }] },
        migrations: [{ tag: "v1", new_sqlite_classes: ["Room"] }],
        ...(buckets.length ? { r2_buckets: buckets.map((binding) => ({ binding, bucket_name: `${name}-${binding.toLowerCase().replaceAll("_", "-")}` })) } : {}),
        vars: { ORIGINS: "https://shop.example" },
      },
      null,
      2,
    )}\n`,
  );
  const wrangler = readFileSync(join(out, "wrangler.jsonc"), "utf8");
  if (wrangler.includes("https://shop.example")) said.push("wrangler.jsonc: ORIGINS is still to be written: the site's own address");
  for (const b of buckets) if (!wrangler.includes(`"${b}"`)) said.push(`wrangler.jsonc has no R2 binding "${b}"`);
  return said;
}
