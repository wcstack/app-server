// dist/client.js, which the server gives the pages as /wcs-client.js: one file, with everything in it.
import { build } from "esbuild";

await build({ entryPoints: ["src/client.ts"], outfile: "dist/client.js", bundle: true, format: "esm", target: "es2022", minify: true, legalComments: "inline" });
