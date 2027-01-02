/** `wcs-app-server worker [dir]`: the app as a program for Cloudflare Workers, which `wrangler` runs (`dev`) and deploys. */
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, posix, relative, resolve } from "node:path";
import { components } from "./components/cloudflare.js";
import { listOf, PARTS } from "./files.js";
import { readMarkup } from "./markup.js";
import { clientOf, partsOf, sentOf, textsOf } from "./open.js";
import { place } from "./place.js";

const FIRST = "// Made by `wcs-app-server worker`: do not edit.\n";
/** What is made anew each time, and what is made once and is then the app's own. Gives what there is to say. */
export function workerOf(at: string, client = clientOf(false)): string[] {
  const dir = realpathSync(resolve(at)),
    out = join(dir, "worker"),
    { states, site, server, index: html } = textsOf(dir, components, (html) => html),
    all = site ? [...site.rooms].map(([kind, text]) => ({ at: `rooms/${kind}`, ...readMarkup(text, components, `rooms/${kind}/server.html`) })) : [{ at: "", ...readMarkup(server, components) }],
    parts = all.flatMap((m) => m.parts),
    // (as `load` is asked for them)
    modules = [...new Set([...all.flatMap((m) => [m.state, m.access].map((p) => (site ? posix.join(m.at, p) : p))), ...(site ? [site.app, ...states.filter((s) => s.startsWith("pages/"))] : [])])],
    q = JSON.stringify;
  // (Cloudflare gives them to who asks, before the program is asked)
  const files = listOf(join(dir, "public"), sentOf(dir, states, client)),
    index = join(out, "index.js");
  if (existsSync(index) ? !readFileSync(index, "utf8").startsWith(FIRST) : existsSync(join(out, "public"))) throw new Error(`${out} is there, and was not made by this: give it another name`);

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
  rmSync(join(out, "public"), { recursive: true, force: true });
  for (const [url, file] of files) {
    const to = join(out, "public", url);
    mkdirSync(dirname(to), { recursive: true });
    if (typeof file === "string") copyFileSync(file, to);
    else writeFileSync(to, file.text);
  }
  if (!files.has("/_headers")) writeFileSync(join(out, "public", "_headers"), `/*\n  X-Content-Type-Options: nosniff\n${PARTS}*\n  Cache-Control: public, max-age=31536000, immutable\n`);
  const from = (path: string): string => q(relative(out, resolve(dir, path)).replaceAll("\\", "/"));
  writeFileSync(
    index,
    `${FIRST}import "@wcstack/app-server/hardened";
import { onCloudflare } from "@wcstack/app-server/cloudflare";
${modules.map((m, i) => `import module${i} from ${from(m)};
`).join("")}
const { worker, Room } = onCloudflare({
  server: ${q(server)},
  index: ${q(html)},${site ? `
  site: ${q({ ...site, rooms: [...site.rooms], pages: [...site.pages] })},` : ""}
  modules: { ${modules.map((m, i) => `${q(m)}: module${i}`).join(", ")} },
  texts: ${q(texts)},
  files: ${q([...files.keys()])},
  parts: ${q(partsOf(client))},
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
