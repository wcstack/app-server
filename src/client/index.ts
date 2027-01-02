/** `/wcs-client.js`: the page's half. Its address says which parts the page needs (`?with=remote.scopes`, src/parts.ts); without that it has all. */
import { start } from "./start.js";

const PARTS = {
    remote: () => import("./remote.js"),
    scopes: () => import("@wcstack/state/features/scopes"),
    temporal: () => import("@wcstack/state/features/temporal"),
    recursion: () => import("@wcstack/state/features/recursion"),
  },
  said = new URL(import.meta.url).searchParams.get("with"),
  all = Object.keys(PARTS) as (keyof typeof PARTS)[];
await start(all.filter((name) => said === null || said.split(".").includes(name)).map((name) => PARTS[name]()));
