/** The pages: index.html, or those of pages/, where a directory is a part of the address and `[name]` is one that says which room. */
import { parse } from "parse5";
import { ROOM } from "./place.js";

/** A `<wcs-state src>` of a page. */
export interface Put {
  /** The directory in rooms/ it is the state of; null: it is the page's alone, or the app is one page and one state. */
  kind: string | null;
  /** As it is written; null in an app of one page. */
  src: string | null;
  /** The name of the room, or `{name}`; null: there is one only for who asks. */
  room: string | null;
  /** Where in the page's state it is; null: it is the page's state. */
  mount: string | null;
  /** The file, when it is the page's alone. */
  file: string | null;
}
export interface PageHtml {
  /** What it is called in an error. */
  file: string;
  /** The parts of its address; `[name]` for any. */
  way: string[];
  /** ... and the address itself, where there is but one. */
  path: string | null;
  states: Put[];
  head: string;
  tail: string;
  /** The body. `mark`: a text that is nowhere else: what is different each time the page is drawn is found again by it. */
  body(mark: string): string;
}
const PARAM = /^\[([\w-]+)\]$/;

/** All elements, and whether they are in a <template>. */
function* elements(n: any, within = false): Generator<[any, boolean]> {
  for (const c of n.childNodes ?? []) {
    if (c.tagName) yield [c, within];
    yield* elements(c, within);
  }
  if (n.content) yield* elements(n.content, true);
}
/** The address of a file in pages/ that a browser needs. (`[` and `]` are written in an address in more than one way.) */
export const addressOfFile = (file: string): string => `/${file.replace(/\[([\w-]+)\]/g, "~$1")}`;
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
    states: Put[] = [],
    /** What is written in the body instead, from its end to its start. */
    other: [from: number, to: number, text: (mark: string) => string][] = [],
    text = html.slice(from, endTag.startOffset),
    page: PageHtml = {
      file,
      way,
      path: way.some((w) => PARAM.test(w)) ? null : `/${way.join("/")}`,
      states,
      head: html.slice(0, from),
      tail: html.slice(endTag.startOffset),
      body: (mark) => other.reduce((s, [from, to, text]) => s.slice(0, from) + text(mark) + s.slice(to), text),
    };
  if (!rooms) {
    states.push({ kind: null, src: null, room: null, mount: null, file: null });
    return page;
  }
  const names = way.flatMap((w) => PARAM.exec(w)?.[1] ?? (/^[\w-]+$/.test(w) ? [] : no(`"${w}": a directory of pages/ is a part of an address (letters, digits, - and _), or [name]`)));
  if (way[0] === "rooms") no("/rooms/… is where the rooms are");
  let first: string | null = null,
    mounted = false;
  for (const [n, within] of elements(body)) {
    if (n.tagName !== "wcs-state") continue;
    const { src, room, mount, "remote-url": url }: Record<string, string | undefined> = Object.fromEntries(n.attrs.map((a: any) => [a.name, a.value])),
      said = `<wcs-state${src === undefined ? "" : ` src="${src}"`}>`,
      at = n.sourceCodeLocation.attrs,
      write = (name: string, text: (mark: string) => string): void => void other.unshift([at[name].startOffset - from, at[name].endOffset - from, text]);
    if (mount !== undefined) mounted = true;
    else if (first !== null) no(`${first} and ${said}: a page has one state, and the others have a place in it: mount="…"`);
    else first = said;
    if (src?.startsWith("/rooms/")) {
      const kind = src.split("/")[2]!,
        i = states.length;
      if (within) no(`${said} is in a <template>: a page is in its rooms from the start`);
      if (url !== undefined) no(`${said}: remote-url is written by the server`);
      if (!rooms.has(kind)) no(`${said}: there is no rooms/${kind}/`);
      if (room !== undefined) {
        const name = /^\{([\w-]+)\}$/.exec(room)?.[1];
        if (name === undefined ? !ROOM.test(room) : !names.includes(name)) no(`<wcs-state room="${room}">: the name of a room, or {name} for what is at [name] in the address`);
      }
      states.push({ kind, src, room: room ?? null, mount: mount ?? null, file: null });
      const edits: [string, (mark: string) => string][] = [
        // (two rooms of one kind have one file, and each its own values)
        ["src", (mark) => `src="${src}#${mark}${i}." remote-url="/wcs-state?kind=${kind}${room === undefined ? "" : `&amp;room=${mark}${i}.`}"`],
        ...(room === undefined ? [] : [["room", (mark: string) => `room="${mark}${i}."`] as [string, (mark: string) => string]]),
      ];
      for (const [name, text] of edits.sort(([a], [b]) => at[a].startOffset - at[b].startOffset)) write(name, text);
    } else if (src !== undefined && /^\.\/[\w.-]+\.js$/.test(src)) {
      const own = ["pages", ...way, src.slice(2)].join("/");
      if (room !== undefined) no(`${said} has room="${room}", and is no room's: /rooms/…/state.js`);
      states.push({ kind: null, src, room: null, mount: mount ?? null, file: own });
      write("src", () => `src="${addressOfFile(own)}"`);
    }
  }
  if (mounted && first === null) no(`mount= is a place in the page's state, and there is none: <wcs-state src="./state.js">, or <wcs-state json="{}">`);
  for (const n of names) if (!states.some((s) => s.room === `{${n}}`)) no(`[${n}] is read by nobody: <wcs-state src="/rooms/…" room="{${n}}">`);
  return page;
}
/** What was drawn, with the name of each room at its place. */
export const unmarked = (html: string, mark: string, rooms: (string | null)[]): string =>
  html.replace(new RegExp(`(#?)${mark}(\\d+)\\.`, "g"), (_, src, i) => (src ? "" : rooms[i]!));
/** By what the state of `page.states[i]` is known when the page with `mark` is drawn. */
export const keyOf = ({ kind, src, file }: Put, i: number, mark: string): string => (file ? addressOfFile(file) : kind === null ? src! : `${src}#${mark}${i}.`);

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
  /** The page at an address, and what is at each `[name]` of it; null when there is none, or what is there is not a room's name. */
  find(pathname: string): { page: PageHtml; names: Record<string, string> } | null {
    const way = pathname === "/" ? [] : pathname.slice(1).split("/"),
      page = this.all.find((p) => p.way.length === way.length && p.way.every((w, i) => (PARAM.test(w) ? ROOM.test(way[i]!) : w === way[i])));
    return page ? { page, names: Object.fromEntries(page.way.flatMap((w, i) => (PARAM.test(w) ? [[w.slice(1, -1), way[i]!]] : []))) } : null;
  }
}
