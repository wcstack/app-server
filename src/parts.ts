/** What of `/wcs-client.js` a page needs. Each part is a file of its own, and a page that has no use for one is not sent it. */
import { parse } from "parse5";
import { PARTS } from "./files.js";

/** Part → its files, and those they ask for. `base` is what every page has. */
export type Parts = Record<"base" | Part, string[]>;
/** `remote`: the connection. The rest as `@wcstack/state` calls them. */
export type Part = "remote" | "scopes" | "temporal" | "recursion";

/** Where a page asks for it: the script, and what a page may say of it beforehand (`<link rel="modulepreload">`), which has to have the same address. */
const ASKS = /(<(?:script|link)\b[^>]*\s(?:src|href)=(["']))\/wcs-client\.js(\?v=[\w-]+)?(?=\2)/gi;
/** A script of the page's own may do what the state files do not say. */
function hasOther(html: string): boolean {
  const isOne = (n: any): boolean => {
    const { type = "", src = "" } = Object.fromEntries((n.attrs ?? []).map((a: any) => [a.name, a.value]));
    return n.tagName === "script" && !src.startsWith("/wcs-client.js") && /^(?:|module|importmap|(?:text|application)\/(?:java|ecma)script)$/i.test(type.trim());
  };
  const any = (n: any): boolean => isOne(n) || [...(n.childNodes ?? []), ...(n.content ? [n.content] : [])].some(any);
  return any(parse(html));
}
/** `states`: all of the page. `live`: one of them has a connection. */
export function needed(html: string, states: any[], live: boolean): Part[] {
  const other = hasOther(html),
    has = (part: Part, ...keys: string[]): boolean => other || states.some((s) => keys.some((k) => k in s) || [s.$features].flat().includes(part));
  return [
    ...(live ? (["remote"] as const) : []),
    ...(has("scopes") || /\s(?:mount|bind-component|data-wc-definition)\b/i.test(html) ? (["scopes"] as const) : []),
    ...(has("temporal", "$watch", "$stream") ? (["temporal"] as const) : []),
    ...(has("recursion", "$recursion") ? (["recursion"] as const) : []),
  ];
}
/** The page, with what it needs in the address of the script. The files are named before it, so that a browser asks for all at once. */
export function asking(html: string, states: any[], parts: Parts | undefined, live: boolean): string {
  if (!parts) return html;
  const need = needed(html, states, live),
    files = [...new Set([...parts.base, ...need.flatMap((n) => parts[n])])];
  let first = true;
  return html.replace(ASKS, (_, before, _quote, mark = "") => {
    const more = first ? files.map((f) => `<link rel="modulepreload" href="${PARTS}${f}">`).join("") : "";
    first = false;
    return `${more}${before}/wcs-client.js${mark ? `${mark}&amp;` : "?"}with=${need.join(".")}`;
  });
}
