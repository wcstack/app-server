/** `/wcs-client.js`: the page's half: `<wcs-state>` with its add-ons, and the connection to this server. Those for who writes the app are in `dev` only. */
declare const DEVELOP: boolean;
import "./plain-http.js";
import { bootstrapState, installFeatures } from "@wcstack/state/core";
import afterRender from "@wcstack/state/features/after-render";
import delegation from "@wcstack/state/features/delegation";
import devtools from "@wcstack/state/features/devtools";
import diagnostics from "@wcstack/state/features/diagnostics";
import formats from "@wcstack/state/features/formats";
import forms from "@wcstack/state/features/forms";
import listKeys from "@wcstack/state/features/list-keys";
import nativeCommands from "@wcstack/state/features/native-commands";
import recursion from "@wcstack/state/features/recursion";
import release from "@wcstack/state/features/release";
import remote from "@wcstack/state/features/remote";
import scopes from "@wcstack/state/features/scopes";
import scriptGuard from "@wcstack/state/features/script-guard";
import ssr from "@wcstack/state/features/ssr";
import temporal from "@wcstack/state/features/temporal";
import { installSync } from "@wcstack/sync/client";

// (a page of an app with more of them says in its markup which room it is in; else the address of the page does)
installSync({
  params() {
    const state = document.querySelector('wcs-state[src^="/rooms/"]');
    if (!state) return location.search;
    const room = state.getAttribute("room");
    return { kind: state.getAttribute("src")!.split("/")[2]!, ...(room === null ? {} : { room }) };
  },
});
installFeatures([formats, ...(DEVELOP ? [diagnostics, devtools] : []), temporal, listKeys, scopes, recursion, ssr, nativeCommands, release, forms, delegation, scriptGuard, afterRender, remote]);
bootstrapState();
