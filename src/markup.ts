/** What server.html says. A mistake in it is seen at the start: each thing nobody would read stops it. */
import { parseFragment } from "parse5";
import { parseBindTextsForElement } from "@wcstack/state/parser";
import type { Attrs, Kind } from "./base.js";

export interface Part {
  tag: string;
  attrs: Attrs;
  Kind: Kind;
  /** Its `data-wcs`, and what it says: property → path. */
  text: string;
  bound: Record<string, string>;
}
export interface Markup {
  /** The state file, and access.js. */
  state: string;
  access: string;
  /** Where who is not signed in is sent to. */
  signIn: string | undefined;
  unsaved: string[];
  parts: Part[];
}
/** Addresses of this server's own. */
const TAKEN = ["/", "/wcs-state", "/wcs-health", "/wcs-client.js"];

const wrong = (why: string): never => {
  throw new Error(`server.html: ${why}`);
};
function boundOf(tag: string, text: string): Record<string, string> {
  const all = parseBindTextsForElement(text).map((b): [string, string] => {
    if (b.inFilters.length || b.outFilters.length || b.propModifiers.length) wrong(`<${tag} data-wcs="${text}">: filters and modifiers are not read here`);
    return [b.propName, b.statePathName];
  });
  return Object.fromEntries(all);
}
export function readMarkup(html: string, components: Readonly<Record<string, Kind>>): Markup {
  const nodes = (parseFragment(html).childNodes as any[]).filter((n) => {
    if (n.nodeName === "#text" && n.value.trim()) wrong(`"${n.value.trim().slice(0, 40)}" is no tag`);
    return n.tagName;
  });
  const own = new Map([
    ["wcs-state", ["src"]],
    ["wcs-server-access", ["src", "sign-in", "unsaved"]],
  ]);
  const found: [tag: string, attrs: Attrs][] = [];
  const parts: Part[] = [];
  for (const n of nodes) {
    const tag: string = n.tagName;
    const { "data-wcs": text = "", ...attrs } = Object.fromEntries(n.attrs.map((a: any) => [a.name, a.value])) as Attrs;
    const Kind = Object.hasOwn(components, tag) ? components[tag] : undefined,
      names = own.get(tag) ?? Kind?.attributes ?? wrong(`<${tag}> is not a server component`);
    // (a `readonly` misspelt would be a file anyone writes; and a tag that was not closed would be lost)
    for (const a of Object.keys(attrs)) if (!names.includes(a)) wrong(`<${tag}> has no "${a}"`);
    if (n.childNodes.some((c: any) => c.tagName)) wrong(`<${tag}> has another tag in it: </${tag}> is missing`);
    if (Kind) parts.push({ tag, attrs, Kind, text, bound: boundOf(tag, text) });
    else found.push([tag, attrs]);
  }
  const one = (tag: string, what: string): Attrs => {
    const [attrs, more] = found.filter(([t]) => t === tag).map(([, a]) => a);
    return attrs?.src && !more ? attrs : wrong(`one <${tag} src="…">: ${what}`);
  };
  const state = one("wcs-state", "the page's own state file"),
    access = one("wcs-server-access", "what can come in, and from whom");
  const doors = new Set<string>();
  for (const { tag, attrs, Kind } of parts) {
    const at = Kind.door && attrs[Kind.door];
    if (at === undefined) continue;
    if (!/^\/[\w-]+$/.test(at) || TAKEN.includes(at) || doors.has(at)) wrong(`<${tag} ${Kind.door}="${at}">: an address of its own, like /files`);
    doors.add(at);
  }
  return {
    state: state.src!,
    access: access.src!,
    signIn: access["sign-in"],
    unsaved: (access.unsaved ?? "").split(",").map((p) => p.trim()).filter(Boolean),
    parts,
  };
}
export const isTaken = (path: string): boolean => TAKEN.includes(path);
