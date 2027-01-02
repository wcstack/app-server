/** What server.html says. A mistake in it is seen at the start: each thing nobody would read stops it. */
import { parseFragment } from "parse5";
import { parseBindTextsForElement } from "@wcstack/state/parser";
import { amount, type Attrs, type Kind } from "./base.js";
import { type Rates, USUAL } from "./pace.js";

/** The tags there are. (`tag[database-env]`: with this attribute, it is another one.) A text: why it is not one here. */
export type Tags = Readonly<Record<string, Kind | string>>;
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
  /** Only one server runs the app, though what it keeps is in a database that many could share. */
  alone: boolean;
  unsaved: string[];
  rates: Rates;
  parts: Part[];
  addresses: Addresses;
}
/** Addresses of this server's own. */
const TAKEN = ["/", "/wcs-state", "/wcs-health", "/wcs-client.js"];
/**
 * The addresses there are. `door`: what comes after it is its own, too. False: it is not one (`/hooks/orders`), or another has it.
 */
export class Addresses {
  private readonly all = new Map<string, boolean>([...TAKEN.map((p): [string, boolean] => [p, false]), ["/wcs-client", true]]);
  add(path: string, door: boolean): boolean {
    const first = `/${path.split("/")[1]}`;
    if (!(door ? /^\/[\w-]+$/ : /^\/[\w-]+(\/[\w-]+)*$/).test(path) || this.all.has(path) || this.all.get(first)) return false;
    if (door && [...this.all.keys()].some((p) => p.startsWith(`${path}/`))) return false;
    this.all.set(path, door);
    return true;
  }
}

type Wrong = (why: string) => never;
function boundOf(tag: string, text: string, wrong: Wrong): Record<string, string> {
  const all = parseBindTextsForElement(text).map((b): [string, string] => {
    if (b.inFilters.length || b.outFilters.length || b.propModifiers.length) wrong(`<${tag} data-wcs="${text}">: filters and modifiers are not read here`);
    return [b.propName, b.statePathName];
  });
  return Object.fromEntries(all);
}
/** `file`: what it is called in an error. `site`: the addresses of an app with more of them, where what belongs to a room has the room's own before it. */
export function readMarkup(html: string, components: Tags, file = "server.html", site?: Addresses): Markup {
  const here = new Addresses(),
    addresses = site ?? here;
  const wrong: Wrong = (why) => {
    throw new Error(`${file}: ${why}`);
  };
  const nodes = (parseFragment(html).childNodes as any[]).filter((n) => {
    if (n.nodeName === "#text" && n.value.trim()) wrong(`"${n.value.trim().slice(0, 40)}" is no tag`);
    return n.tagName;
  });
  const own = new Map([
    ["wcs-state", ["src"]],
    ["wcs-server-access", ["src", "sign-in", "unsaved", "instances", "rate", "user-rate"]],
  ]);
  const found: [tag: string, attrs: Attrs][] = [];
  const parts: Part[] = [];
  for (const n of nodes) {
    const tag: string = n.tagName;
    const { "data-wcs": text = "", ...attrs } = Object.fromEntries(n.attrs.map((a: any) => [a.name, a.value])) as Attrs;
    if (tag.startsWith("wcs-server-") && attrs["url-env"] !== undefined) wrong(`<${tag} url-env>: since 0.9 it is called database-env`);
    const as = Object.keys(attrs).map((a) => `${tag}[${a}]`).find((k) => Object.hasOwn(components, k)) ?? tag,
      its = Object.hasOwn(components, as) ? components[as] : undefined,
      Kind = typeof its === "string" ? wrong(`<${tag}>: ${its}`) : its,
      names = own.get(tag) ?? Kind?.attributes ?? wrong(`<${tag}> is not a server component`);
    // (a `readonly` misspelt would be a file anyone writes; and a tag that was not closed would be lost)
    for (const a of Object.keys(attrs)) if (!names.includes(a)) wrong(`<${tag}> has no "${a}"`);
    if (n.childNodes.some((c: any) => c.tagName)) wrong(`<${tag}> has another tag in it: </${tag}> is missing`);
    if (Kind && !text.trim()) wrong(`<${tag}> has no data-wcs: it is not bound to anything`);
    if (Kind) parts.push({ tag, attrs, Kind, text, bound: boundOf(tag, text, wrong) });
    else found.push([tag, attrs]);
  }
  const one = (tag: string, what: string): Attrs => {
    const [attrs, more] = found.filter(([t]) => t === tag).map(([, a]) => a);
    return attrs?.src && !more ? attrs : wrong(`one <${tag} src="…">: ${what}`);
  };
  const state = one("wcs-state", "the page's own state file"),
    access = one("wcs-server-access", "what can come in, and from whom");
  if (![undefined, "one"].includes(access.instances)) wrong(`<wcs-server-access instances="${access.instances}">: only "one"`);
  for (const { tag, attrs, Kind } of parts)
    if (Kind.attributes.includes("url") && !(Kind.door ? here : addresses).add(attrs.url ?? "", !!Kind.door))
      wrong(`<${tag} url="${attrs.url ?? ""}">: an address of its own, like ${Kind.door ? "/files" : "/hooks/orders"}`);
  const rate = (name: "rate" | "user-rate", usual: number): number => (access[name] === "none" ? 0 : amount(access[name], usual, (why) => wrong(`<wcs-server-access>: ${why} (messages a second), or "none"`), name));
  return {
    state: state.src!,
    access: access.src!,
    signIn: access["sign-in"],
    alone: access.instances === "one",
    unsaved: (access.unsaved ?? "").split(",").map((p) => p.trim()).filter(Boolean),
    rates: { connection: rate("rate", USUAL.connection), user: rate("user-rate", USUAL.user) },
    parts,
    addresses,
  };
}
