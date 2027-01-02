/** What every page has: `<wcs-state>`, and the add-ons that are small, or that do their work without a word about it in the state file. */
import "../plain-http.js";
import { bootstrapState, installFeatures, type IStateFeature } from "@wcstack/state/core";
import afterRender from "@wcstack/state/features/after-render";
import delegation from "@wcstack/state/features/delegation";
import formats from "@wcstack/state/features/formats";
import forms from "@wcstack/state/features/forms";
import listKeys from "@wcstack/state/features/list-keys";
import nativeCommands from "@wcstack/state/features/native-commands";
import release from "@wcstack/state/features/release";
import scriptGuard from "@wcstack/state/features/script-guard";
import ssr from "@wcstack/state/features/ssr";

/** `more`: the rest of what this page needs. */
export async function start(more: Promise<{ default: IStateFeature }>[] | IStateFeature[]): Promise<void> {
  const parts = await Promise.all(more);
  installFeatures([formats, listKeys, ssr, nativeCommands, release, forms, delegation, scriptGuard, afterRender, ...parts.map((p) => ("default" in p ? p.default : p))]);
  // (a page that is drawn ahead, and perhaps never looked at, is nobody's who is there)
  if ((document as any).prerendering) await new Promise((ok) => document.addEventListener("prerenderingchange", ok, { once: true }));
  // (`<wcs-state>` binds the body. What has a binding in the head is handed to it, as the router does: docs/binder-protocol-design.md of wcstack)
  (((globalThis as any)[Symbol.for("wcstack.binder.pending")] ??= []) as Node[]).push(...document.head.querySelectorAll("[data-wcs]"));
  bootstrapState();
}
