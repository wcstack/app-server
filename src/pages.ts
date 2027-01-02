/** The pages: index.html, or those of pages/, where a directory is a part of the address and `[name]` is one that says which room. */
import { parse } from "parse5";
import { formsOf, type Ask } from "./forms.js";
import { ROOM } from "./place.js";

/** A `<wcs-state src>` of a page. */
export interface Put {
  /** The directory in rooms/ it is the state of; null: it is the page's alone, or the app is one page and one state. */
  kind: string | null;
  /** As it is written; null in an app of one page. */
  src: string | null;
  /** The page stays connected to it. Else it has what there was when it was drawn. */
  live: boolean;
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
  /** What a form of it may ask for, by the value of its `wcs-command`. */
  asks: Map<string, Ask>;
  /** The page as it is written. */
  html: string;
  /**
   * What is drawn: what has a binding in the head, and the body. `mark`: a text that is nowhere else: what is different each time the
   * page is drawn is found again by it.
   */
  drawn(mark: string): string;
  /** The page, with what became of that. */
  whole(drawn: string, mark: string): string;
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
  if (root.attrs.some((a: any) => a.name === "data-wcs")) no("<html data-wcs>: what has a binding is in <head> or in <body>");
  const head = root.childNodes.find((n: any) => n.tagName === "head"),
    bound: { startOffset: number; endOffset: number }[] = [];
  for (const [n, within] of elements(head)) {
    if (n.tagName === "title" && n.childNodes.some((c: any) => c.value.includes("{{"))) no('<title>: {{ }} is not read in <head>: <title data-wcs="textContent: …">');
    if (!n.attrs.some((a: any) => a.name === "data-wcs")) continue;
    if (within || n.tagName === "template") no("<template data-wcs> in <head>: there are no lists and no branches there. Give an element a value: <meta data-wcs=\"attr.content: …\">");
    bound.push(n.sourceCodeLocation);
  }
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
      asks: new Map(),
      html,
      drawn: (mark) => bound.map((b) => html.slice(b.startOffset, b.endOffset) + endOf(mark)).join("") + other.reduce((s, [from, to, text]) => s.slice(0, from) + text(mark) + s.slice(to), text),
      whole(drawn, mark) {
        const parts = drawn.split(endOf(mark));
        let out = "",
          at = 0;
        bound.forEach((b, i) => {
          out += html.slice(at, b.startOffset) + parts[i];
          at = b.endOffset;
        });
        return out + html.slice(at, from) + parts[bound.length] + html.slice(endTag.startOffset);
      },
    };
  if (!rooms) {
    if ([...elements(body)].some(([n]) => n.tagName === "wcs-state" && n.attrs.some((a: any) => a.name === "connect"))) no("connect= is for the rooms of an app with pages/ and rooms/");
    states.push({ kind: null, src: null, live: true, room: null, mount: null, file: null });
    page.asks = formsOf(body, states, no);
    return page;
  }
  const names = way.flatMap((w) => PARAM.exec(w)?.[1] ?? (/^[\w-]+$/.test(w) ? [] : no(`"${w}": a directory of pages/ is a part of an address (letters, digits, - and _), or [name]`)));
  if (way[0] === "rooms") no("/rooms/… is where the rooms are");
  let first: string | null = null,
    mounted = false;
  for (const [n, within] of elements(body)) {
    if (n.tagName !== "wcs-state") continue;
    const { src, room, mount, connect, "remote-url": url }: Record<string, string | undefined> = Object.fromEntries(n.attrs.map((a: any) => [a.name, a.value])),
      said = `<wcs-state${src === undefined ? "" : ` src="${src}"`}>`,
      at = n.sourceCodeLocation.attrs,
      write = (name: string, text: (mark: string) => string): void => void other.unshift([at[name].startOffset - from, at[name].endOffset - from, text]);
    if (mount !== undefined) mounted = true;
    else if (first !== null) no(`${first} and ${said}: a page has one state, and the others have a place in it: mount="…"`);
    else first = said;
    if (connect !== undefined && (connect !== "no" || !src?.startsWith("/rooms/"))) no(`<wcs-state connect="${connect}">: connect="no", for a room: what it has when the page is drawn, and no connection`);
    if (src?.startsWith("/rooms/")) {
      const live = connect === undefined;
      const kind = src.split("/")[2]!,
        i = states.length;
      if (within) no(`${said} is in a <template>: a page is in its rooms from the start`);
      if (url !== undefined) no(`${said}: remote-url is written by the server`);
      if (!rooms.has(kind)) no(`${said}: there is no rooms/${kind}/`);
      if (room !== undefined) {
        const name = /^\{([\w-]+)\}$/.exec(room)?.[1];
        if (name === undefined ? !ROOM.test(room) : !names.includes(name)) no(`<wcs-state room="${room}">: the name of a room, or {name} for what is at [name] in the address`);
      }
      states.push({ kind, src, live, room: room ?? null, mount: mount ?? null, file: null });
      const edits: [string, (mark: string) => string][] = [
        // (two rooms of one kind have one file, and each its own values)
        ["src", (mark) => live ? `src="${src}#${mark}${i}." remote-url="/wcs-state?kind=${kind}${room === undefined ? "" : `&amp;room=${mark}${i}.`}"` : `src="${stillOf(src)}#${mark}${i}."`],
        ...(room === undefined ? [] : [["room", (mark: string) => `room="${mark}${i}."`] as [string, (mark: string) => string]]),
      ];
      for (const [name, text] of edits.sort(([a], [b]) => at[a].startOffset - at[b].startOffset)) write(name, text);
    } else if (src !== undefined && /^\.\/[\w.-]+\.js$/.test(src)) {
      const own = ["pages", ...way, src.slice(2)].join("/");
      if (room !== undefined) no(`${said} has room="${room}", and is no room's: /rooms/…/state.js`);
      states.push({ kind: null, src, live: false, room: null, mount: mount ?? null, file: own });
      write("src", () => `src="${addressOfFile(own)}"`);
    }
  }
  if (mounted && first === null) no(`mount= is a place in the page's state, and there is none: <wcs-state src="./state.js">, or <wcs-state json="{}">`);
  for (const n of names) if (!states.some((s) => s.room === `{${n}}`)) no(`[${n}] is read by nobody: <wcs-state src="/rooms/…" room="{${n}}">`);
  page.asks = formsOf(body, states, no);
  return page;
}
const endOf = (mark: string): string => `<!--${mark}-->`;

/** What one page has once: what it says itself takes the place of what app.html says. */
function onceOf(n: any): string | null {
  const a: Record<string, string> = Object.fromEntries((n.attrs ?? []).map((a: any) => [a.name, a.value]));
  if (n.tagName === "title" || n.tagName === "base") return n.tagName;
  if (n.tagName === "link" && a.rel?.toLowerCase() === "canonical") return "canonical";
  if (n.tagName !== "meta") return null;
  const name = a.name ?? a.property ?? a["http-equiv"];
  return "charset" in a ? "charset" : name === undefined ? null : `meta ${name.toLowerCase()}`;
}
/**
 * A page without a `<body>` is put into app.html, where that has its `<slot>`: what it begins with and belongs in a head (title, meta, link,
 * style, script) goes there. One that has a `<body>` is whole, and stays as it is (null).
 */
export function framed(outer: string, html: string, file: string): string | null {
  const no = (file: string, why: string): never => {
      throw new Error(`${file}: ${why}`);
    },
    read = (html: string): { head: any; body: any } => {
      const root = (parse(html, { sourceCodeLocationInfo: true }).childNodes as any[]).find((n) => n.tagName === "html"),
        of = (name: string): any => root.childNodes.find((n: any) => n.tagName === name);
      return { head: of("head"), body: of("body") };
    },
    page = read(html);
  if (page.body?.sourceCodeLocation?.startTag) return null;
  const all = [...page.head.childNodes, ...(page.body?.childNodes ?? [])].filter((n) => n.sourceCodeLocation),
    // (a list may be the first thing of a page, and a parser takes a <template> for a part of the head)
    first = all.findIndex((n) => n.parentNode !== page.head || n.tagName === "template"),
    heads = (first < 0 ? all : all.slice(0, first)).filter((n) => n.tagName),
    from = first < 0 ? html.length : all[first].sourceCodeLocation.startOffset,
    cut = (n: any): string => html.slice(n.sourceCodeLocation.startOffset, n.sourceCodeLocation.endOffset);
  if (first >= 0 && all.slice(first).some((n) => n.tagName === "title")) no(file, "<title> comes before what the page shows");
  const { head, body } = read(outer),
    end = head.sourceCodeLocation?.endTag ?? no("app.html", "no <head> … </head>"),
    slots = [...elements(body)].filter(([n]) => n.tagName === "slot");
  if (slots.length !== 1 || slots[0]![1]) no("app.html", "one <slot></slot> in its <body>, where the page goes");
  const own = new Set(heads.map(onceOf)),
    at = slots[0]![0].sourceCodeLocation,
    edits: [from: number, to: number, text: string][] = [
      ...head.childNodes.flatMap((n: any) => (onceOf(n) !== null && own.has(onceOf(n)) ? [[n.sourceCodeLocation.startOffset, n.sourceCodeLocation.endOffset, ""]] : [])),
      [end.startOffset, end.startOffset, heads.map((n) => `${cut(n)}\n`).join("")],
      [at.startOffset, at.endOffset, html.slice(from).trimEnd()],
    ];
  return edits.reduceRight((s, [from, to, text]) => s.slice(0, from) + text + s.slice(to), outer);
}
/** Whether a page that is sent as it is has something that would have to be drawn. */
export const isDrawn = (html: string): boolean => [...elements(parse(html))].some(([n]) => n.tagName === "wcs-state" || n.attrs.some((a: any) => a.name === "data-wcs"));
/** The address of a room's state.js without its connection. */
export const stillOf = (src: string): string => src.replace(/(?=\.\w+$)/, ".still");
/** What was drawn, with the name of each room at its place. */
export const unmarked = (html: string, mark: string, rooms: (string | null)[]): string =>
  html.replace(new RegExp(`(#?)${mark}(\\d+)\\.`, "g"), (_, src, i) => (src ? "" : rooms[i]!));
/** By what the state of `page.states[i]` is known when the page with `mark` is drawn. */
export const keyOf = ({ kind, src, live, file }: Put, i: number, mark: string): string => (file ? addressOfFile(file) : kind === null ? src! : `${live ? src : stillOf(src!)}#${mark}${i}.`);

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
