// What the server gives the pages as /wcs-client.js. dist/client-dev.js is for `dev`: one file, with everything in it. dist/client.js is for
// the app's users: it asks for its parts in dist/client/, which dist/client.json lists, and a page names those it needs (src/parts.ts).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { build } from "esbuild";

const usual = { bundle: true, format: "esm", target: "es2022", minify: true, legalComments: "inline" };
await build({ ...usual, entryPoints: ["src/client/all.ts"], outfile: "dist/client-dev.js" });
const { outputFiles, metafile } = await build({
  ...usual,
  entryPoints: { client: "src/client/index.ts", start: "src/client/start.ts" },
  outdir: "dist",
  entryNames: "[name]",
  chunkNames: "client/[name]-[hash]",
  splitting: true,
  write: false,
  metafile: true,
  // (the page's own address is at the root, and dist/ is not in it)
  publicPath: "/",
});
mkdirSync("dist/client", { recursive: true });
const outputs = metafile.outputs,
  /** A file and what it asks for at once. */
  withAll = (out, seen = new Set()) => {
    if (seen.has(out)) return seen;
    seen.add(out);
    for (const i of outputs[out].imports) if (i.kind === "import-statement") withAll(i.path, seen);
    return seen;
  },
  names = (set) => [...set].filter((o) => o.startsWith("dist/client/")).map((o) => basename(o)),
  parts = { base: names(withAll("dist/client.js")) };
for (const i of outputs["dist/client.js"].imports.filter((i) => i.kind === "dynamic-import")) {
  const name = /(remote|scopes|temporal|recursion)/.exec(outputs[i.path].entryPoint)[1];
  parts[name] = names(withAll(i.path)).filter((n) => !parts.base.includes(n));
}
for (const f of outputFiles) {
  const out = Object.keys(outputs).find((o) => f.path.endsWith(join("/", o)));
  // (only there so that what every page has is a file of its own)
  if (out === "dist/start.js") continue;
  const js = Buffer.from(f.text.replaceAll('"/client/', '"/wcs-client/'));
  writeFileSync(out, js);
  writeFileSync(`${out}.gz`, gzipSync(js, { level: 9 }));
  writeFileSync(`${out}.br`, brotliCompressSync(js, { params: { [constants.BROTLI_PARAM_SIZE_HINT]: js.length } }));
}
writeFileSync("dist/client.json", JSON.stringify(parts));
