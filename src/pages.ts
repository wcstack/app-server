/** The pages: index.html, or those of pages/, where a directory is a part of the address and `[name]` is one that says which room. */
import { parse } from "parse5";
import { ROOM } from "./place.js";

export interface PageHtml {
  /** What it is called in an error. */
  file: string;
  /** The parts of its address; `[name]` for any. */
  way: string[];
  /** ... and the address itself, where there is but one. */
  path: string | null;
  /** The room it has the state of: the directory in rooms/, and the `src` and `room` of its `<wcs-state>`. null: it has none. */
  kind: string | null;
  src: string | null;
  room: string | null;
  head: string;
  body: string;
  tail: string;
  /** Where in the body the room's name is written. */
  at: [from: number, to: number] | null;
}
const PARAM = /^\[([\w-]+)\]$/;

/** All elements, those in a <template> too. */
function* elements(n: any): Generator<any> {
  for (const c of [...(n.childNodes ?? []), ...(n.content ? [n.content] : [])]) {
    if (c.tagName) yield c;
    yield* elements(c);
  }
}
/** `dir`: where it is in pages/ ("", "boards/[board]"). `rooms`: the kinds there are; null: an app that is one page and one state. */
export function pageOf(dir: string, html: string, rooms: { has(kind: string): boolean } | null, file: string): PageHtml {
  const no = (why: string): never => {
    throw new Error(`${file}: ${why}`);
  };
  // (by a parser: a comment may have a `<body>` in it)
  const root = (parse(html, { sourceCodeLocationInfo: true }).childNodes as any[]).find((n) => n.tagName === "html"),
    body = root.childNodes.find((n: any) => n.tagName === "body"),
    { startTag, endTag } = body?.sourceCodeLocation ?? {};
  if (!startTag || !endTag) return no("no <body> … </body>");
  const from: number = startTag.endOffset,
    way = dir.split("/").filter(Boolean),
    page: PageHtml = {
      file,
      way,
      path: way.some((w) => PARAM.test(w)) ? null : `/${way.join("/")}`,
      kind: null,
      src: null,
      room: null,
      head: html.slice(0, from),
      body: html.slice(from, endTag.startOffset),
      tail: html.slice(endTag.startOffset),
      at: null,
    };
  if (!rooms) return page;
  const names = way.flatMap((w) => PARAM.exec(w)?.[1] ?? (/^[\w-]+$/.test(w) ? [] : no(`"${w}": a directory of pages/ is a part of an address (letters, digits, - and _), or [name]`)));
  if (way[0] === "rooms") no("/rooms/… is where the rooms are");
  const found = [...elements(body)].filter((n) => n.tagName === "wcs-state" && n.attrs.some((a: any) => a.name === "src" && a.value.startsWith("/rooms/")));
  if (found.length > 1) no("more than one room: a page has the state of one");
  const [state] = found;
  if (state) {
    const { src, room }: Record<string, string> = Object.fromEntries(state.attrs.map((a: any) => [a.name, a.value]));
    page.src = src!;
    const kind = (page.kind = src!.split("/")[2]!);
    if (!rooms.has(kind)) no(`<wcs-state src="${src}">: there is no rooms/${kind}/`);
    if (room !== undefined) {
      const name = /^\{([\w-]+)\}$/.exec(room)?.[1];
      if (name === undefined ? !ROOM.test(room) : !names.includes(name)) no(`<wcs-state room="${room}">: the name of a room, or {name} for what is at [name] in the address`);
      page.room = room;
      const { startOffset, endOffset } = state.sourceCodeLocation.attrs.room;
      page.at = [startOffset - from, endOffset - from];
    }
  }
  for (const n of names) if (page.room !== `{${n}}`) no(`[${n}] is read by nobody: <wcs-state src="/rooms/…" room="{${n}}">`);
  return page;
}
/** The body, for a room: its name is where the page asks for it. */
export const bodyOf = ({ body, at }: PageHtml, room: string | null): string => (at && room !== null ? `${body.slice(0, at[0])}room="${room}"${body.slice(at[1])}` : body);

export class Pages {
  /** A name that is written out comes before any. */
  readonly all: PageHtml[];
  constructor(pages: PageHtml[]) {
    const shape = (p: PageHtml): string => p.way.map((w) => (PARAM.test(w) ? "~" : w)).join("/"),
      seen = new Map<string, PageHtml>();
    for (const p of pages) {
      const other = seen.get(shape(p));
      if (other) throw new Error(`${p.file} and ${other.file} are at one address`);
      seen.set(shape(p), p);
    }
    // ("~" comes after every letter that a name can have)
    this.all = [...pages].sort((a, b) => (shape(a) < shape(b) ? -1 : 1));
  }
  /** The page at an address, and the room it says; null when there is none, or what it says is not a room's name. */
  find(pathname: string): { page: PageHtml; room: string } | null {
    const way = pathname === "/" ? [] : pathname.slice(1).split("/"),
      page = this.all.find((p) => p.way.length === way.length && p.way.every((w, i) => (PARAM.test(w) ? ROOM.test(way[i]!) : w === way[i])));
    if (!page) return null;
    const i = page.way.indexOf(`[${page.room?.slice(1, -1)}]`);
    return { page, room: i < 0 ? (page.room ?? "") : way[i]! };
  }
}
