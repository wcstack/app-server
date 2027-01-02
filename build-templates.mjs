// What `wcs-app-server new` copies: the examples as they are, without what they have written.
import { cpSync, readdirSync } from "node:fs";

for (const e of readdirSync("examples", { withFileTypes: true }))
  if (e.isDirectory()) cpSync(`examples/${e.name}`, `dist/templates/${e.name}`, { recursive: true, filter: (f) => !/[\\/](?:data|worker|node_modules)$/.test(f) });
