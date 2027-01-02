/**
 * An app of server.html, index.html, state.js and access.js, as requests and sockets see it. Nothing here knows what it runs on:
 * hosts/ has one host for each runtime, which gives it `Request`s and sockets.
 */
import { randomBytes } from "node:crypto";
import { posix, resolve } from "node:path";
import { compile } from "@wcstack/server-lite";
import { createStateHub, type receiver, type StateHub } from "@wcstack/state/hub";
import { createSync, type Sync, type SyncAccess, type Visit } from "@wcstack/sync";
import { bodyOf } from "./components/webhook.js";
import { type Cloud, type Core, empty, type Here, type Kind, type Linked, say, sleep, type Where } from "./base.js";
import type { Databases } from "./components/database.js";
import { type Ask, type Asked, askedOf, checked, FIELD } from "./forms.js";
import { Addresses, type Markup, type Part, readMarkup, type Tags } from "./markup.js";
import { type McpAccess, mcpOf, toolsOf } from "./mcp.js";
import { keyOf, type PageHtml, pageOf, Pages, type Put, unmarked } from "./pages.js";
import { asking, type Parts } from "./parts.js";
import { Pace } from "./pace.js";
import { inside, meet, overlap, ROOM } from "./place.js";
import { fieldsOf } from "./shape.js";
import { same, type Who, whoOf } from "./who.js";

/** A path of the app's own: a sign-in, a download. A request that changes something reaches it from a page of this site only. */
export type Route = (req: Request, app: { recheck(): Promise<void> }) => Response | Promise<Response>;
/** The default export of access.js: what `createSync` asks for (`authenticate`, `room`, `shape`, `write`, …), and: */
export type AppAccess = SyncAccess & {
  /** The body of each webhook, by the name its tag gives: `(t) => ({ title: t.text(200) })`. */
  receive?: Record<string, Parameters<typeof receiver>[0]>;
  /** What of it an agent may use, at `/mcp`. */
  mcp?: McpAccess;
  /** Path → function. */
  routes?: Record<string, Route>;
};
type Kept<A> = A extends { authenticate?: infer F } ? Omit<A, "authenticate"> & { authenticate?: F | (A extends { mode: "single" } ? false : never) } : never;
/** The default export of access.js in rooms/…: the same without `routes`. Who a request is from is said by app.js; `authenticate: false` with `mode: "single"`: a state for each browser. */
export type RoomAccess = Kept<SyncAccess> & Pick<AppAccess, "receive" | "mcp">;
/** The default export of app.js, in an app with pages/ and rooms/: what holds for all of them. */
export interface SiteAccess {
  /** Who a request is from. An `authenticate` of a room's own access.js takes its place there. */
  authenticate?: Exclude<SyncAccess["authenticate"], undefined>;
  /** Where who is not signed in is sent to. */
  signIn?: string;
  routes?: Record<string, Route>;
}
/** An app with pages/ and rooms/. */
export interface Site {
  /** The module of app.js. */
  app: string;
  /** By the name of its directory: server.html. */
  rooms: ReadonlyMap<string, string>;
  /** By its directory in pages/ ("", "boards/[board]"): index.html. */
  pages: ReadonlyMap<string, string>;
  /** pages/404.html */
  missing?: string;
}
export interface AppOptions {
  /** The two pages of an app that is one page and one state. */
  server: string;
  index: string;
  /** ... or of one that has more: then the two are not read. */
  site?: Site;
  /** The default export of a module of the app. */
  load(path: string): Promise<any>;
  /** The app's directory, and where in it is written to. */
  dir: string;
  data: string;
  /** The site's own addresses, as a browser names them: `["https://shop.example"]`. */
  origins: readonly string[];
  /** What a browser may have: `null` when there is no such file. */
  file(pathname: string, req: Request): Response | Promise<Response> | null;
  /** Tables that are missing are made (`dev`). */
  develop: boolean;
  /** The parts of the page's script; undefined: it is one file, with all of them. */
  parts?: Parts | undefined;
  /** Every how many ms each connection is looked at again. */
  recheck: number;
  on: Platform;
}
/** What the app runs on. */
export interface Platform {
  components: Tags;
  sqlite: Databases;
  links(): Linked;
  cloud?: Cloud;
  /** The rooms are not here: a request for one is given to it. (null: the app's one state) */
  away?(room: string | null, req: Request): Promise<Response>;
  /** This is one room, and no other is ever opened here. */
  only?: { room: string | null };
  /** Calls `run` when `next()` ms are over, again and again. Gives what stops it. */
  /** Runs a command of access.js: it is not put to sleep before that is over. */
  command?<R>(run: () => R): R;
  clock?(key: string, next: () => number, run: () => Promise<void>): () => void;
}
export interface App {
  serve(req: Request): Promise<Response>;
  /** Whether a page of this site asks for the connection. */
  allowed(req: Request): boolean;
  connect: Sync["connect"];
  /** Where who asks may enter; or the status that tells why not. */
  enter(req: Request): Promise<{ room: string | null } | 401 | 403>;
  /** Some of what the pages share is gone with the process. */
  loose: boolean;
  end(within?: number): Promise<void>;
}
/** The components of a room, and its pages. */
interface Open {
  doors: Map<string, Core>;
  clocks: [key: string, fire: () => Promise<unknown>][];
  visited(): void;
  /** What `hub.draw` has ready for who is being drawn for. */
  state: any;
}

/** What one server.html, its access.js and its state file say. `kind`: the room's directory in rooms/; null: the app is this one. */
interface Said {
  kind: string | null;
  markup: Markup;
  state: any;
  access: SyncAccess;
  routes: Record<string, Route>;
  agents: { mcp: McpAccess; tools: ReturnType<typeof toolsOf> } | undefined;
  /** There is one state for all. */
  alone: boolean;
  /** Whoever asks says which room: it is in the addresses. */
  named: boolean;
  /** What a page has of it before anything is known of a room. */
  first: any;
  /** Each browser has its own, by a cookie. */
  browsers: boolean;
  where(part: Part): Where;
}
interface Read {
  kinds: Said[];
  pages: Pages;
  routes: Record<string, Route>;
  signIn: string | undefined;
  addresses: Addresses;
  /** The state files of the pages alone. */
  own: Map<string, object>;
  /** Somebody signed out: whoever was asked about is asked about again. */
  forget(): void;
}
/** What a user is in a room, with the address of it. */
const AT = Symbol("at");
const addressOf = (kind: string, room?: string): string => `/rooms/${kind}${room === undefined ? "" : `/${room}`}`;

/** access.js of a room in rooms/, as `createSync` asks for it. */
function ofKind(kind: string, { authenticate: own, ...access }: any, site: Pick<SiteAccess, "authenticate">, no: (why: string) => never): AppAccess {
  if (access.routes) no("routes are the app's: they are in app.js");
  const single = access.mode === "single",
    // (`authenticate: false`: for each browser, though the app knows its users)
    authenticate = own === false && single ? undefined : (own ?? site.authenticate),
    named = !single && access.room !== false;
  if (own === false && !single) no('authenticate: false is for mode: "single" only');
  const { room, profile } = access;
  return {
    ...access,
    ...(authenticate ? { authenticate } : {}),
    ...(named && typeof room === "function"
      ? {
          async room(user: any, params: URLSearchParams) {
            const to = await room.call(access, user, params);
            if (to === null || to === undefined || to === false) return null;
            const is = typeof to === "object" ? to : { name: to, user };
            // (the same user may be in another room at this moment)
            return { name: is.name, user: Object.assign(Object.create(Object.getPrototypeOf(is.user)), is.user, { [AT]: addressOf(kind, String(is.name)) }) };
          },
        }
      : {}),
    // (the state file finds here where its own addresses are: `${this.sync.user.at}/files`)
    profile: (user: any) => ({ ...(profile?.call(access, user) ?? { id: user.id, name: user.name }), at: user[AT] ?? addressOf(kind) }),
  };
}

async function read(options: AppOptions, links: Linked): Promise<Read> {
  const { site, server, index, on } = options,
    whos: Who[] = [],
    /** (a connection is looked at every `recheck` ms, and who was asked about in the last half of that is not asked about again) */
    asked = <F extends (req: Request) => any>(authenticate: F, all: boolean): F => {
      const who = whoOf(authenticate, options.recheck / 2, all);
      whos.push(who);
      return who.ask as F;
    },
    forget = (): void => whos.forEach((w) => w.forget());
  if (!site) {
    pageOf("", index, null, "index.html");
    const one = await said(null, readMarkup(server, on.components), options, links, {}, null, asked),
      { markup, routes } = one;
    several([one], options);
    // (read again with the address of its script: nothing else is another)
    const whole = pageOf("", asking(index, [one.state], options.parts, true), null, "index.html");
    whole.states[0]!.src = markup.state;
    const read = { kinds: [one], pages: new Pages([whole]), routes, signIn: markup.signIn, addresses: markup.addresses, own: new Map(), forget };
    drawable(read);
    return read;
  }
  const addresses = new Addresses();
  addresses.add("/rooms", true);
  const all = (await options.load(site.app)) as SiteAccess;
  if (!all || typeof all !== "object") throw new Error(`${site.app}: no default export`);
  for (const k of Object.keys(all)) if (!["authenticate", "signIn", "routes"].includes(k)) throw new Error(`${site.app}: "${k}" is not read here`);
  const pages = [...site.pages].map(([dir, html]) => pageOf(dir, html, site.rooms, `pages/${dir ? `${dir}/` : ""}index.html`)),
    kinds: Said[] = [],
    { authenticate } = all,
    who = { ...(typeof authenticate === "function" ? { authenticate: asked(authenticate.bind(all), true) } : authenticate === undefined ? {} : { authenticate }) },
    own = new Map<string, object>();
  for (const [kind, html] of site.rooms) {
    // (this is one room, and the other kinds were looked at where its requests come from)
    if (on.only && !on.only.room?.startsWith(objectOf(kind, null)!)) continue;
    const markup = readMarkup(html, on.components, `rooms/${kind}/server.html`, addresses);
    if (markup.signIn !== undefined) throw new Error(`rooms/${kind}/server.html: sign-in is the app's: signIn in app.js`);
    kinds.push(await said(kind, markup, options, links, who, `rooms/${kind}`, asked));
  }
  several(kinds, options);
  apart(kinds);
  const read = { kinds, pages: new Pages(pages), routes: all.routes ?? {}, signIn: all.signIn, addresses, own, forget };
  if (on.only) return read;
  for (const { file } of pages.flatMap((p) => p.states)) {
    if (file === null || own.has(file)) continue;
    const state = await options.load(file);
    if (!state || typeof state !== "object") throw new Error(`${file}: no default export`);
    if (state.$remote) throw new Error(`${file}: $remote: a page's own state is shared with nobody: that is a room in rooms/`);
    own.set(file, state);
  }
  read.pages = new Pages(
    [...site.pages].map(([dir, html], i) => {
      const { file, states } = pages[i]!,
        of = states.map((s) => (s.file === null ? kinds.find((k) => k.kind === s.kind)!.state : own.get(s.file)));
      return pageOf(dir, asking(html, of, options.parts, states.some((s) => s.live)), site.rooms, file);
    }),
  );
  drawable(read);
  return read;
}
/** A mistake in a page is seen at the start: each is read once for nobody. */
function drawable({ kinds, pages, own }: Read): void {
  for (const p of pages.all)
    try {
      for (const { kind, src, room } of p.states) {
        const k = kinds.find((k) => k.kind === kind);
        if (kind === null || !k) continue;
        if (k.named !== (room !== null))
          throw new Error(k.named ? `<wcs-state src="${src}"> needs room="…": which of them` : `<wcs-state src="${src}"> has a room, and there is only one for who asks`);
        if (src !== addressOfState(kind, k.markup)) throw new Error(`<wcs-state src="${src}">: the state of rooms/${kind}/ is ${addressOfState(kind, k.markup)}`);
      }
      if (p.states.length) sheetOf(p, kinds, own);
      for (const ask of p.asks.values()) checked(ask, kinds.find((k) => k.kind === p.states[ask.at]!.kind)!.access);
    } catch (e: any) {
      throw new Error(`${p.file}: ${e.message}`, { cause: e });
    }
}
/** A page that is read once, and drawn with what each of its rooms has (by their place in `states`) for who asks. */
type Sheet = (rooms: (string | null)[], values: (object | null)[]) => Promise<string>;
function sheetOf(page: PageHtml, kinds: Said[], own: Map<string, object>): Sheet {
  // (nobody can write it into a room: what is found by it is the page's own)
  const mark = `wcs-${randomBytes(12).toString("hex")}-`,
    keys = page.states.map((s, i) => keyOf(s, i, mark)),
    firsts = page.states.map(({ kind, file }) => (file !== null ? own.get(file)! : kinds.find((k) => k.kind === kind)!.first)),
    states: Record<string, object> = {},
    // (a getter is taken over as it is)
    put = (values: (object | null)[]): void =>
      keys.forEach((key, i) => void (states[key] = Object.defineProperties({}, { ...Object.getOwnPropertyDescriptors(firsts[i]), ...Object.getOwnPropertyDescriptors(values[i] ?? {}) })));
  put([]);
  const sheet = compile(page.drawn(mark), { states: states as any });
  return async (rooms, values) => {
    put(values);
    // (it takes what is in `states` before it waits for anything)
    return page.whole(unmarked(await sheet.render(), mark, rooms), mark);
  };
}
/** `state` with `value` at a path, which may be inside of something: only that is made anew. */
function planted(state: any, path: string, value: unknown): object {
  const [name, ...rest] = path.split(".");
  return { [name!]: rest.length ? { ...state?.[name!], ...planted(state?.[name!], rest.join("."), value) } : value };
}

/** What server.html, access.js and the state file say, looked at together. */
async function said(kind: string | null, markup: Markup, options: AppOptions, links: Linked, site: Pick<SiteAccess, "authenticate">, at: string | null, once: <F extends (req: Request) => any>(authenticate: F, all: boolean) => F): Promise<Said> {
  const { load, dir, data, develop, on } = options,
    from = at === null ? "" : `${at}/`,
    file = `${from}server.html`,
    asked = (path: string): string => (at === null ? path : posix.join(at, path)),
    state = await load(asked(markup.state)),
    given = (await load(asked(markup.access))) as AppAccess,
    // (one of its own; app.js's is for all rooms)
    mine = typeof given?.authenticate === "function" ? ({ ...given, authenticate: once(given.authenticate.bind(given) as any, false) } as AppAccess) : given,
    { receive = {}, routes = {}, mcp, ...access } = kind === null ? mine : ofKind(kind, mine, site, (why) => {
      throw new Error(`${from}access.js: ${why}`);
    });
  if (!state || typeof state !== "object") throw new Error(`${asked(markup.state)}: no default export`);
  const hub = (): StateHub => createStateHub(state, { access }),
    trial = hub(),
    single = access.mode === "single",
    alone = !single && access.room === false,
    named = !single && !alone,
    first = trial.current();
  // a mistake in the markup is seen at the start, not when somebody enters the first room: each component is bound once for nobody
  const where = (part: Part): Where => {
    const list = Object.keys(part.Kind.tables ?? {}).map((p) => part.bound[p])[0] ?? "";
    return {
      dir,
      data,
      // (a room that is none, to see whether the tag is right for one)
      room: alone ? null : "room",
      develop,
      receive,
      fields: fieldsOf(access.shape, list),
      links,
      sqlite: on.sqlite,
      cloud: on.cloud,
    };
  };
  for (const p of markup.parts) {
    const { Kind } = p;
    class Trial extends EventTarget {
      static wcBindable = Kind.wcBindable;
      static tables = Kind.tables;
      static stores = Kind.stores;
    }
    try {
      trial.bind(new Trial(), p.bound);
    } catch (e: any) {
      throw new Error(`${file}: <${p.tag} data-wcs="${p.text}">: ${e.message}`, { cause: e });
    }
    // (what is written there would be told to nobody when it is not kept, and the sender of a webhook hears that it was)
    for (const [name, path] of Object.entries(p.bound))
      if ((Kind.tables?.[name] || Kind.stores?.[name]) && p.attrs.readonly === undefined && trial.loose([]).length === trial.loose([path]).length)
        throw new Error(`${file}: <${p.tag} data-wcs="${p.text}">: "${path}" is not in $remote.paths, and only what is shared is kept`);
    for (const { attrs } of markup.parts)
      if (p.attrs.path?.includes("{room}") && attrs.path && meet(p.attrs.path, attrs.path))
        throw new Error(`${file}: <${p.tag} path="${p.attrs.path}">: for some room it is the same place as "${attrs.path}" for another`);
    Kind.check(p.attrs, where(p), (core) => hub().bind(core, p.bound)());
  }
  const tools = mcp && toolsOf(mcp, access as SyncAccess, state, kind === null ? "access" : `${from}access.js`);
  return { kind, markup, state, access: access as SyncAccess, routes, agents: mcp && { mcp, tools: tools! }, alone, named, first, browsers: single && !access.authenticate, where };
}
const addressOfState = (kind: string, { state }: Markup): string => new URL(state, `http://localhost/rooms/${kind}/`).pathname;
const fileOf = ({ kind }: Said): string => `${kind === null ? "" : `rooms/${kind}/`}server.html`;
/** With what it keeps in a database several servers may run an app: what only one of them has would be another thing on each. */
function several(kinds: Said[], { dir, data }: AppOptions): void {
  if (kinds.some((k) => k.markup.alone) || !kinds.some((k) => k.markup.parts.some((p) => p.attrs["database-env"] !== undefined))) return;
  for (const k of kinds) {
    const other = (what: string, instead: string): never => {
      throw new Error(`${fileOf(k)}: ${what}: several servers may run an app with a database, and each would have its own. ${instead}, or say <wcs-server-access instances="one">`);
    };
    for (const { tag, attrs, Kind } of k.markup.parts) {
      if (attrs.path && inside(data, resolve(dir, attrs.path))) other(`<${tag} path="${attrs.path}">`, "Keep it in the database");
      if (Kind.clock) other(`<${tag}>`, "Let one clock outside call a <wcs-server-webhook>");
    }
    if (k.markup.unsaved.length) other(`unsaved="${k.markup.unsaved}"`, "Keep it in the database");
  }
}
/** Two kinds of room keep nothing in the same place: who may enter a room of the one would have what is the other's. */
function apart(kinds: Said[]): void {
  const all = kinds.flatMap((k) => k.markup.parts.map((p) => ({ k, p })));
  for (const [i, { k, p }] of all.entries())
    for (const { k: other, p: q } of all.slice(i + 1)) {
      if (k === other) continue;
      const a = p.attrs,
        b = q.attrs,
        // (rows of all rooms are asked for with a word of their own: `shared`, or there is one room only)
        whole = (s: Said, x: typeof a): boolean => x.shared !== undefined || (s.alone && x["room-column"] === undefined),
        file = a.path !== undefined && b.path !== undefined && overlap(a.path, b.path),
        base = file || (a["database-env"] !== undefined && a["database-env"] === b["database-env"]),
        same =
          a.table !== undefined && b.table !== undefined
            ? base && a.table.toLowerCase() === b.table.toLowerCase() && !whole(k, a) && !whole(other, b)
            : file && (a.readonly === undefined || b.readonly === undefined);
      if (same)
        throw new Error(`${fileOf(k)}: <${p.tag}> and ${fileOf(other)}: <${q.tag}> keep what they have in one place (${a.path ?? a["database-env"]}${a.table ? `, ${a.table}` : ""}): rooms of two kinds would have each other's`);
    }
}
/** The SQL that the tables of server.html still need, file by file (`wcs-app-server sql`). */
export async function sqlOf(options: AppOptions): Promise<{ at: string; sql: string[] }[]> {
  const links = options.on.links();
  try {
    const { kinds } = await read(options, links),
      all: { at: string; sql: string[] }[] = [];
    for (const { markup, where } of kinds) for (const p of markup.parts) if (p.Kind.sql) all.push({ at: p.attrs.path ?? p.attrs["database-env"]!, sql: await p.Kind.sql(p.attrs, where(p)) });
    return all;
  } finally {
    await links.end();
  }
}

export async function createApp(options: AppOptions): Promise<App> {
  const links = options.on.links();
  try {
    return await made(options, links);
  } catch (e) {
    await links.end();
    throw e;
  }
}
type Visited = Extract<Visit, { user: unknown }>;
/** All rooms of one kind, while the app runs. */
interface Rooms {
  said: Said;
  sync: Sync;
  /** `req` as the sync asks it: of an app with more kinds, only the room's name is in its address. */
  as(req: Request, room: string): Request;
  /** What a page is drawn with, as JSON: what is shared, as `v` has it, and the status. `search`: of the page's address. */
  values(v: Visited, search: string): Promise<string>;
  /** A command that a form asked for. Gives what there is to tell who asked: null, it is done. */
  command(v: Visited, asked: Asked): Promise<string | null>;
  door(req: Request, asked: Request, at: string, id: string | null): Promise<Response>;
  connect: Sync["connect"];
  /** What an agent asks for, where access.js has `mcp`. `asked` as for `door`. */
  mcp: ((req: Request, asked: Request) => Promise<Response>) | undefined;
  stop(): void;
}
/** A browser that has not brought the cookie of `mode: "single"` has no state yet, but for the page. */
const isNew = (req: Request, v: Visit): boolean => {
  const cookie = v.status === undefined && v.cookie?.split(";")[0];
  return !!cookie && !(req.headers.get("cookie") ?? "").split(/;\s*/).includes(cookie);
};
/** ... and has it from now on. (instead of one of that name that is no good) */
function having(req: Request, cookie: string): Request {
  const name = cookie.slice(0, cookie.indexOf("=") + 1),
    rest = (req.headers.get("cookie") ?? "").split(/;\s*/).filter((c) => c && !c.startsWith(name)),
    as = new Request(req);
  as.headers.set("cookie", [...rest, cookie].join("; "));
  return as;
}
/** One cookie for two kinds of room: it stays as long as the one that wants it longer says. */
function longer(a: string | undefined, b: string): string {
  const age = (c: string): number => +(/;\s*Max-Age=(\d+)/i.exec(c)?.[1] ?? 0);
  return a !== undefined && age(a) >= age(b) ? a : b;
}
/** Where a room that is elsewhere says what it has for a page, and what the address of that page ends with. */
const VALUES = "/wcs-values",
  /** ... and where it does what a form asks for. */
  COMMAND = "/wcs-command",
  SEARCH = "wcs-search";
/** The name of a room among those of all kinds. (Neither has a dot in it.) */
const objectOf = (kind: string | null, room: string | null): string | null => (kind === null ? room : `${kind}.${room ?? ""}`);

async function roomsOf(one: Said, options: AppOptions, own: Map<string, (req: Request) => Promise<Response>>): Promise<Rooms> {
  const { kind, markup, state, access, alone, where } = one,
    { parts } = markup,
    { origins, recheck } = options,
    { away, only, clock = byTimer } = options.on;
  if (!away) for (const p of parts) await p.Kind.start?.(p.attrs, where(p));

  const first = (path: string): unknown => path.split(".").reduce((v: any, k) => v?.[k], state),
    opened = new Map<string | null, Open>();
  async function open(hub: StateHub, room: string | null): Promise<() => void> {
    // (what it keeps would be put into another's place)
    if (only && only.room !== objectOf(kind, room)) throw new Error("another room's");
    const all: { core: Core; part: Part; off?: () => void }[] = [],
      clocks: Open["clocks"] = [];
    const close = (): void => {
      opened.delete(room);
      for (const { core, off } of all) {
        off?.();
        core.close?.();
      }
    };
    try {
      for (const part of parts) {
        const here: Here = { ...where(part), room, routes: own, allowed: fromHere, hub, bound: part.bound, first, timer: (key, fire) => void clocks.push([key, fire]) };
        all.push({ part, core: new part.Kind(part.attrs, here) });
      }
      await Promise.all(all.map(({ core }) => core.ready));
      for (const one of all) one.off = hub.bind(one.core, one.part.bound);
      opened.set(room, {
        state: await hub.current(),
        doors: new Map(all.flatMap(({ core, part: { Kind, attrs } }) => (Kind.door ? [[attrs.url!, core]] : []))),
        clocks,
        visited: () => {
          for (const { core } of all) core.visited?.();
        },
      });
      return close;
    } catch (e) {
      close();
      throw e;
    }
  }
  const fromHere = (req: Request): boolean => origins.includes(req.headers.get("origin") ?? "");
  // (a property a component gives, or saves: the paths that are not gone with the process)
  const kept = parts.flatMap(({ bound, Kind }) => Object.entries(bound).flatMap(([p, path]) => (gives(Kind, p) ? [path] : [])));
  const { command } = options.on,
    commands = access.commands as Record<string, any> | undefined;
  if (command && commands)
    access.commands = Object.fromEntries(Object.entries(commands).map(([name, c]) => [name, { ...c, run: (...args: any[]) => command(() => c.run(...args)) }])) as SyncAccess["commands"];
  const sync = await createSync({ state, access, origins, recheck, unsaved: markup.unsaved, kept, ...(away ? {} : { open }) });

  /** One clock for all rooms. When it is due every room has its turn, those too that nobody is in and only the stores know of. */
  const clocks = new Map<string, () => void>();
  const pace = new Pace(markup.rates, command ?? ((run) => run()));
  /** Whoever has a page open is there, though it was not drawn by this very server. */
  const stays = parts.some((p) => "visited" in p.Kind.prototype);
  const { paths, status, windows = {} } = state.$remote,
    /** The names in the state where something of the room is. */
    shared = [...new Set([...paths.filter((p: string) => !p.startsWith("!")), ...Object.values<any>(windows).flatMap((w) => w.total ?? []), ...(status ? [status] : [])].map((p: string) => p.split(".")[0]!))];
  let ended = false;
  async function round(key: string): Promise<void> {
    const rooms = new Set(opened.keys());
    if (!alone) for (const p of parts) for (const n of (await p.Kind.rooms?.(p.attrs, where(p))) ?? []) if (ROOM.test(n)) rooms.add(n);
    for (const room of rooms) {
      if (ended) return;
      try {
        await sync.use(room, async () => {
          for (const [k, fire] of opened.get(room)!.clocks) if (k === key) await fire();
        });
      } catch (e: any) {
        console.error(`${key}, room ${room}: ${e.message}`);
      }
    }
  }
  for (const p of parts) {
    if (away || !p.Kind.clock) continue;
    const { key, next } = p.Kind.clock(p.attrs, p.bound);
    if (!clocks.has(key)) clocks.set(key, clock(key, next, () => round(key).catch((e) => console.error(e))));
  }
  return {
    mcp: one.agents && mcpOf(one.agents.mcp, one.agents.tools, { own: fromHere, visit: sync.visit, use: sync.use, away: away && ((room, req) => away(objectOf(kind, room), req)) }),
    said: one,
    sync,
    as(req, room) {
      if (kind === null) return req;
      const url = new URL("/", req.url);
      if (room) url.searchParams.set("room", room);
      return same(new Request(url, { headers: req.headers }), req);
    },
    values: (v, search) =>
      sync.use(v.room, (hub) => {
        const o = opened.get(v.room)!;
        o.visited();
        // (the rest whoever draws has from the state file)
        return hub.draw(v.user, { search }, () => JSON.stringify(Object.fromEntries(shared.map((name) => [name, o.state[name]]))));
      }),
    async command(v, { name, args }) {
      if (!(await pace.turn(v.user.id, JSON.stringify(args).length))) return "too much at once: try again later";
      return sync.use(v.room, async (hub) => {
        opened.get(v.room)!.visited();
        try {
          await hub.session(v.user).call(name, args);
          return null;
        } catch (e: any) {
          // (what a page with a connection is told, too)
          return String(e.message);
        }
      });
    },
    async door(req, asked, at, id) {
      const v = await sync.visit(asked);
      if (v.status !== undefined || isNew(req, v)) return empty(v.status ?? 401);
      if (away) return away(objectOf(kind, v.room), req);
      return sync.use(v.room, () => {
        const o = opened.get(v.room)!;
        o.visited();
        return o.doors.get(at)!.handle!(req, { user: v.user, id });
      });
    },
    async connect(req, socket) {
      const visit = sync.visit(req).catch(() => null),
        ok = (v: Visit | null) => (v && v.status === undefined ? v : null);
      await sync.connect(req, pace.of(socket, visit.then((v) => ok(v)?.user.id)));
      const v = ok(await visit);
      if (stays && v) opened.get(v.room)?.visited();
    },
    stop() {
      ended = true;
      for (const stop of clocks.values()) stop();
    },
  };
}

async function made(options: AppOptions, links: Linked): Promise<App> {
  const { kinds, pages, routes, signIn, addresses, own: states, forget } = await read(options, links),
    { origins, file, site } = options,
    { away } = options.on,
    names = new Set(origins.map((o) => new URL(o).host)),
    own = new Map<string, (req: Request) => Promise<Response>>(),
    parts = kinds.flatMap((k) => k.markup.parts),
    hooks = new Set(parts.flatMap((p) => (p.attrs.url && !p.Kind.door ? [p.attrs.url] : []))),
    at = site ? site.app : "access";
  for (const [path, fn] of Object.entries(routes))
    if (typeof fn !== "function" || !addresses.add(path, false))
      throw new Error(`${at}: routes: "${path}" is an address of its own, like "/sign-in", with a function`);
  const agents = kinds.some((k) => k.agents);
  if (agents && !addresses.add("/mcp", false)) throw new Error(`${at}: "/mcp" is the address of mcp, and something else has it`);
  // (a page that another address hides would never be seen)
  for (const p of pages.all) if (p.path !== "/" && p.path !== null && (!addresses.add(p.path, false) || file(p.path, new Request("http://localhost")))) throw new Error(`${p.file}: something else is at ${p.path}`);
  if (signIn?.startsWith("/")) {
    const to = new URL(signIn, "http://localhost").pathname,
      page = pages.find(to)?.page;
    if (to === "/" || (!Object.hasOwn(routes, to) && !(page && page.states.every((s) => s.kind === null)) && !file(to, new Request("http://localhost"))))
      throw new Error(site ? `${at}: signIn: "${signIn}": there is no such page without a room, nor in public/ or routes` : `server.html: sign-in="${signIn}": there is no such page in public/, nor in routes of access.js`);
  } else if (signIn !== undefined && !/^https?:/.test(signIn)) throw new Error(site ? `${at}: signIn: "${signIn}" is an address, like /sign-in.html` : `server.html: sign-in="${signIn}" is an address, like /sign-in.html`);

  const all = new Map<string | null, Rooms>();
  for (const k of kinds) all.set(k.kind, await roomsOf(k, options, own));
  const ends = (within?: number) => Promise.all([...all.values()].map((r) => r.sync.end(within)));
  const recheck = async (): Promise<void> => {
    forget();
    await Promise.all([...all.values()].map((r) => r.sync.recheck()));
  };
  const from = [...all.values()][0],
    allowed = (req: Request): boolean => origins.includes(req.headers.get("origin") ?? "");
  let ended = false;
  /** The room that a connection or an agent is for, and the request its sync asks. */
  function called(req: Request): [Rooms, Request] | null {
    if (!site) return [from!, req];
    const { searchParams } = new URL(req.url),
      r = all.get(searchParams.get("kind") ?? "");
    return r ? [r, r.as(req, searchParams.get("room") ?? "")] : null;
  }

  const roomOf = ({ room }: Put, names: Record<string, string>): string | null => (room?.startsWith("{") ? names[room.slice(1, -1)]! : room);
  /** Something only the app itself asks of a room that is elsewhere. */
  const elsewhere = (r: Rooms, v: Visited, as: Request, room: string | null, pathname: string, more: Record<string, string>, body?: string): Promise<Response> => {
    const url = new URL(as.url),
      headers = new Headers(as.headers);
    url.pathname = pathname;
    if (site) url.search = `?${new URLSearchParams({ kind: r.said.kind!, room: room ?? "" })}`;
    // (those of the form's own body)
    for (const h of ["content-length", "content-type", "content-encoding", "transfer-encoding"]) headers.delete(h);
    for (const [k, is] of Object.entries(more)) headers.set(k, is);
    return away!(objectOf(r.said.kind, v.room), new Request(url, { headers, ...(body === undefined ? {} : { method: "POST", body }) }));
  };
  const sheets = new Map<PageHtml, Sheet>();
  /**
   * What each room of a page has for who asks; `null` for a state that is the page's alone. A room that may not be entered, or that cannot
   * be read now, leaves the others as they are: its own status says so. But the page is refused when that is the page's own state, or when
   * there is no other room.
   */
  async function gather(req: Request, page: PageHtml, names: Record<string, string>): Promise<{ rooms: (string | null)[]; values: (object | null)[]; cookie: string | undefined } | 401 | 403> {
    const rooms = page.states.map((s) => roomOf(s, names)),
      { search } = new URL(req.url),
      asks = page.states.map(({ kind, file }) => (file === null ? all.get(kind)! : null));
    let as = req,
      cookie: string | undefined;
    const visits: (Promise<Visit> | undefined)[] = [];
    // (a browser that comes for the first time gets one cookie for all of them)
    for (const [i, r] of asks.entries()) {
      if (!r?.said.browsers) continue;
      const v = await r.sync.visit(r.as(as, ""));
      visits[i] = Promise.resolve(v);
      if (v.status !== undefined || !v.cookie) continue;
      cookie = longer(cookie, v.cookie);
      if (isNew(as, v)) as = having(as, v.cookie.split(";")[0]!);
    }
    const got = await Promise.all(
      asks.map(async (r, i): Promise<{ values: object } | { why: 401 | 403 | Error } | null> => {
        if (!r) return null;
        try {
          const v = await (visits[i] ?? r.sync.visit(r.as(as, rooms[i] ?? "")));
          if (v.status !== undefined) return { why: v.status };
          if (!away) return { values: JSON.parse(await r.values(v, search)) };
          const answer = await elsewhere(r, v, as, rooms[i]!, VALUES, { [SEARCH]: search });
          if (answer.ok) return { values: (await answer.json()) as object };
          return { why: answer.status === 401 || answer.status === 403 ? answer.status : new Error(`a room answered ${answer.status}`) };
        } catch (e: any) {
          return { why: e };
        }
      }),
    );
    const out = got.flatMap((g, i) => (g && "why" in g ? [{ ...g, main: page.states[i]!.mount === null }] : [])),
      whole = out.find((o) => o.main) ?? (out.length && out.length === got.filter(Boolean).length ? (out.find((o) => o.why === 401) ?? out.find((o) => o.why === 403) ?? out[0]!) : null);
    if (whole) {
      if (typeof whole.why === "number") return whole.why;
      throw whole.why;
    }
    return {
      rooms,
      cookie,
      values: got.map((g, i) => {
        if (!g) return g;
        if ("values" in g) {
          const { status } = asks[i]!.said.state.$remote;
          // (nothing of it changes before the page is loaded anew)
          return page.states[i]!.live || !status ? g.values : { ...g.values, ...planted(g.values, `${status}.state`, "drawn") };
        }
        if (typeof g.why !== "number") console.error(g.why);
        const { state, first } = asks[i]!.said,
          { status } = state.$remote;
        // (as the page's own half says it)
        return status ? planted(first, status, { state: g.why === 401 ? "signed-out" : g.why === 403 ? "refused" : "offline", pending: 0, error: null, user: null, loading: false }) : {};
      }),
    };
  }
  /** `told`: what a form asked for was not done, and why. */
  async function page(req: Request, page: PageHtml, names: Record<string, string>, told?: { ask: Ask; why: string; typed: [path: string, text: string][] }): Promise<Response> {
    // (one that is somebody's who signed in is not kept: after they signed out, Back would show it)
    const kept = page.states.every((s) => s.file !== null || all.get(s.kind)!.said.browsers),
      html = (text: string, more: object = {}): Response =>
        new Response(text, { status: told ? 422 : 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": kept && !told ? "private, no-cache" : "no-store", ...more } });
    if (!page.states.length) return html(page.html);
    const got = await gather(req, page, names);
    if (typeof got === "number") return refusal(got);
    if (told) {
      const { at } = told.ask,
        { first, state } = all.get(page.states[at]!.kind)!.said,
        { status } = state.$remote;
      if (!status) return say(422, told.why);
      for (const [path, value] of [[`${status}.error`, told.why], ...told.typed] as const) {
        const root = path.split(".")[0]!,
          own = Object.getOwnPropertyDescriptor(first, root);
        // (what the state works out is not written)
        if (!own?.get) got.values[at] = { ...got.values[at], ...planted({ [root]: (got.values[at] as any)?.[root] ?? own?.value }, path, value) };
      }
    }
    let sheet = sheets.get(page);
    if (!sheet) sheets.set(page, (sheet = sheetOf(page, kinds, states)));
    return html(await sheet(got.rooms, got.values), got.cookie ? { "set-cookie": got.cookie } : {});
  }
  const refusal = (status: 401 | 403): Response => (status === 403 ? say(403, "You may not enter here") : signIn ? empty(303, { location: signIn }) : say(401, "Sign in first"));
  /** A form of the page, sent by the browser itself: no script is needed. */
  async function posted(req: Request, at: PageHtml, names: Record<string, string>): Promise<Response> {
    if (!allowed(req)) return say(403, "another site");
    const bytes = await bodyOf(req);
    if (bytes instanceof Response) return bytes;
    let form: FormData;
    try {
      form = await new Response(new Uint8Array(bytes), { headers: { "content-type": req.headers.get("content-type") ?? "" } }).formData();
    } catch {
      return say(400, "not a form");
    }
    // (a browser can ask for no other than the page has)
    const ask = at.asks.get(String(form.get(FIELD)));
    if (!ask) return say(400, "no such command on this page");
    const r = all.get(at.states[ask.at]!.kind)!,
      room = roomOf(at.states[ask.at]!, names),
      // (without the body, which is read)
      asks = same(new Request(req.url, { headers: req.headers }), req),
      v = await r.sync.visit(r.as(asks, room ?? ""));
    if (v.status !== undefined) return refusal(v.status);
    const asked = askedOf(ask, form, r.said.access),
      as = isNew(asks, v) ? having(asks, v.cookie!.split(";")[0]!) : asks;
    let why: string | null;
    if (away) {
      const answer = await elsewhere(r, v, as, room, COMMAND, { "content-type": "application/json" }, JSON.stringify(asked));
      if (!answer.ok) throw new Error(`a room answered ${answer.status}`);
      why = ((await answer.json()) as { why: string | null }).why;
    } else why = await r.command(v, asked);
    const { pathname, search } = new URL(req.url);
    // (so that to load it again is not to send it again)
    if (why === null) return empty(303, { location: pathname + search, ...(v.cookie ? { "set-cookie": v.cookie } : {}) });
    return page(as, at, names, {
      ask,
      // (the hub counts them, and the form has names)
      why: why.replace(/^args\.(\d+)/, (_, i) => ask.args[i]!),
      typed: ask.typed.flatMap(([name, path]) => {
        const is = form.get(name);
        return typeof is === "string" ? [[path, is]] : [];
      }),
    });
  }
  const DOOR = site ? null : /^(\/[\w-]+)(?:\/([^/]+))?$/;
  /** A tag's address for who may enter the room, and what comes after it. */
  function doorAt(pathname: string): { r: Rooms; name: string; at: string; id: string | undefined } | null {
    if (DOOR) {
      const [, at = "", id] = DOOR.exec(pathname) ?? [];
      return from!.said.markup.parts.some((p) => p.Kind.door && p.attrs.url === at) ? { r: from!, name: "", at, id } : null;
    }
    const [, top, kind = "", ...rest] = pathname.split("/"),
      r = top === "rooms" ? all.get(kind) : undefined;
    if (!r) return null;
    const name = r.said.named ? (rest.shift() ?? "") : "",
      [at = "", id, more] = rest;
    return more === undefined && r.said.markup.parts.some((p) => p.Kind.door && p.attrs.url === `/${at}`) ? { r, name, at: `/${at}`, id } : null;
  }
  async function answer(req: Request): Promise<Response> {
    const { pathname, host, search } = new URL(req.url);
    if (pathname === "/wcs-health") return say(ended ? 503 : 200, ended ? "ending" : "ok");
    // (any name can be made to lead here: a page of that name would then be this very site to the browser)
    if (!names.has(req.headers.get("host") ?? host)) return say(421, "not a name of this site (ORIGINS)");
    if (ended) return empty(503, { "retry-after": "1" });
    if (options.on.only && (pathname === VALUES || pathname === COMMAND)) {
      const to = called(req),
        v = to && (await to[0].sync.visit(to[1]));
      if (!v || v.status !== undefined) return empty(v?.status ?? 403);
      if (pathname === COMMAND) return Response.json({ why: await to![0].command(v, (await req.json()) as Asked) });
      return new Response(await to![0].values(v, req.headers.get(SEARCH) ?? ""), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
    }
    if (away && hooks.has(pathname)) return away(objectOf(kinds.find((k) => k.markup.parts.some((p) => p.attrs.url === pathname))!.kind, null), req);
    const hook = own.get(pathname);
    if (hook) return hook(req);
    if (agents && pathname === "/mcp") {
      const to = called(req);
      return to?.[0].mcp?.(req, to[1]) ?? empty(404);
    }
    const reads = req.method === "GET" || req.method === "HEAD";
    if (Object.hasOwn(routes, pathname)) return reads || allowed(req) ? routes[pathname]!(req, { recheck }) : say(403, "another site");
    const door = doorAt(pathname);
    if (door) {
      let id: string | null;
      try {
        id = door.id === undefined ? null : decodeURIComponent(door.id);
      } catch {
        return empty(404);
      }
      return door.r.door(req, door.r.as(req, door.name), door.at, id);
    }
    if (!reads) {
      const to = req.method === "POST" && pages.find(pathname);
      return to && to.page.asks.size ? posted(req, to.page, to.names) : empty(405);
    }
    if (pathname === "/" && !site) return page(req, pages.all[0]!, {});
    const sent = pathname === "/" ? null : file(pathname, req);
    if (sent || !site) return sent ?? empty(404);
    const found = pages.find(pathname);
    if (found) return page(req, found.page, found.names);
    // (one address for one page)
    if (pathname !== "/" && pathname.endsWith("/") && !pathname.startsWith("//") && pages.find(pathname.slice(0, -1))) return empty(308, { location: pathname.slice(0, -1) + search });
    return site.missing === undefined ? empty(404) : new Response(asking(site.missing, [], options.parts, false), { status: 404, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
  }
  return {
    allowed,
    loose: kinds.some((k) => k.markup.unsaved.length > 0),
    async enter(req) {
      const to = called(req);
      if (!to) return 403;
      const v = await to[0].sync.visit(to[1]);
      return v.status ?? (isNew(req, v) ? 401 : { room: objectOf(to[0].said.kind, v.room) });
    },
    async connect(req, socket) {
      const to = called(req);
      // (as one who may not enter it)
      if (!to) return socket.close(4403);
      await to[0].connect(to[1], socket);
    },
    async serve(req) {
      try {
        return await answer(req);
      } catch (e) {
        console.error(e);
        return empty(500);
      }
    },
    async end(within) {
      ended = true;
      for (const r of all.values()) r.stop();
      await ends(within);
      await links.end();
    },
  };
}
/** ... where there is a process that stays. */
function byTimer(_key: string, next: () => number, run: () => Promise<void>): () => void {
  let stop: () => void,
    busy = false;
  const wait = (): void => {
    stop = sleep(next(), () => {
      wait();
      // (one that takes longer than the time between two is not done twice at once)
      if (busy) return;
      busy = true;
      void run().finally(() => (busy = false));
    });
  };
  wait();
  return () => stop();
}
const gives = (Kind: Kind, name: string): boolean => Kind.wcBindable.properties.some((p) => p.name === name);
