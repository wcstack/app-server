/** `/wcs-client.js` of `dev`: one file, with what helps to write the app. */
import devtools from "@wcstack/state/features/devtools";
import diagnostics from "@wcstack/state/features/diagnostics";
import recursion from "@wcstack/state/features/recursion";
import scopes from "@wcstack/state/features/scopes";
import temporal from "@wcstack/state/features/temporal";
import remote from "./remote.js";
import { start } from "./start.js";

await start([diagnostics, devtools, temporal, scopes, recursion, remote]);
