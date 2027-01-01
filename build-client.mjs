// What the server gives the pages as /wcs-client.js: one file, with everything in it. dist/client-dev.js is for `dev`; dist/client.js for
// the app's users, without what only helps to write it, and compressed beforehand.
import { readFileSync, writeFileSync } from "node:fs";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { build } from "esbuild";

for (const [outfile, develop] of [["dist/client-dev.js", true], ["dist/client.js", false]])
  await build({ entryPoints: ["src/client.ts"], outfile, define: { DEVELOP: String(develop) }, bundle: true, format: "esm", target: "es2022", minify: true, legalComments: "inline" });
const js = readFileSync("dist/client.js");
writeFileSync("dist/client.js.gz", gzipSync(js, { level: 9 }));
writeFileSync("dist/client.js.br", brotliCompressSync(js, { params: { [constants.BROTLI_PARAM_SIZE_HINT]: js.length } }));
