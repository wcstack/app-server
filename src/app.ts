/**
 * An app of server.html, index.html, state.js and access.js, as requests and sockets see it. Nothing here knows what it runs on:
 * hosts/ has one host for each runtime, which gives it `Request`s and sockets.
 */
import { posix, resolve } from "node:path";
import { compile } from "@wcstack/server-lite";
import { createStateHub, type receiver, type StateHub } from "@wcstack/state/hub";
import { createSync, type Sync, type SyncAccess, type Visit } from "@wcstack/sync";
import { type Cloud, type Core, empty, type Here, type Kind, type Linked, say, sleep, type Where } from "./base.js";
import type { Databases } from "./components/database.js";
import { Addresses, type Markup, type Part, readMarkup, type Tags } from "./markup.js";
import { type McpAccess, mcpOf, toolsOf } from "./mcp.js";
import { bodyOf, type PageHtml, pageOf, Pages } from "./pages.js";
import { Pace } from "./pace.js";
import { inside, meet, overlap, ROOM } from "./place.js";
import { fieldsOf } from "./shape.js";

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
  /** Drawn for the first time when somebody asks for it. */
  pages: Map<PageHtml, { render(): string | Promise<string> }>;
  doors: Map<string, Core>;
  clocks: [key: string, fire: () => Promise<unknown>][];
  visited(): void;
  state: unknown;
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
  /** The pages that are drawn with it. */
  pages: PageHtml[];
  where(part: Part): Where;
}
interface Read {
  kinds: Said[];
  pages: Pages;
  routes: Record<string, Route>;
  signIn: string | undefined;
  addresses: Addresses;
}
/** What a user is in a room, with the address of it. */
const AT = Symbol("at");
const addressOf = (kind: string, room?: string): string => `/rooms/${kind}${room === undefined ? "" : `/${room}`}`;

/** access.js of a room in rooms/, as `createSync` asks for it. */
function ofKind(kind: string, { authenticate: own, ...access }: any, site: SiteAccess, no: (why: string) => never): AppAccess {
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
  const { site, server, index, on } = options;
  if (!site) {
    const page = pageOf("", index, null, "index.html"),
      one = await said(null, readMarkup(server, on.components), [page], options, links, {}, null),
      { markup, routes } = one;
    several([one], options);
    return { kinds: [one], pages: new Pages([page]), routes, signIn: markup.signIn, addresses: markup.addresses };
  }
  const addresses = new Addresses();
  addresses.add("/rooms", true);
  const all = (await options.load(site.app)) as SiteAccess;
  if (!all || typeof all !== "object") throw new Error(`${site.app}: no default export`);
  for (const k of Object.keys(all)) if (!["authenticate", "signIn", "routes"].includes(k)) throw new Error(`${site.app}: "${k}" is not read here`);
  const pages = [...site.pages].map(([dir, html]) => pageOf(dir, html, site.rooms, `pages/${dir ? `${dir}/` : ""}index.html`)),
    kinds: Said[] = [];
  for (const [kind, html] of site.rooms) {
    // (this is one room, and the other kinds were looked at where its requests come from)
    if (on.only && !on.only.room?.startsWith(objectOf(kind, null)!)) continue;
    const markup = readMarkup(html, on.components, `rooms/${kind}/server.html`, addresses);
    if (markup.signIn !== undefined) throw new Error(`rooms/${kind}/server.html: sign-in is the app's: signIn in app.js`);
    kinds.push(await said(kind, markup, pages.filter((p) => p.kind === kind), options, links, all, `rooms/${kind}`));
  }
  several(kinds, options);
  apart(kinds);
  return { kinds, pages: new Pages(pages), routes: all.routes ?? {}, signIn: all.signIn, addresses };
}

/** What server.html, access.js and the state file say, looked at together. */
async function said(kind: string | null, markup: Markup, pages: PageHtml[], options: AppOptions, links: Linked, site: SiteAccess, at: string | null): Promise<Said> {
  const { load, dir, data, develop, on } = options,
    from = at === null ? "" : `${at}/`,
    file = `${from}server.html`,
    asked = (path: string): string => (at === null ? path : posix.join(at, path)),
    state = await load(asked(markup.state)),
    given = (await load(asked(markup.access))) as AppAccess,
    { receive = {}, routes = {}, mcp, ...access } = kind === null ? given : ofKind(kind, given, site, (why) => {
      throw new Error(`${from}access.js: ${why}`);
    });
  if (!state || typeof state !== "object") throw new Error(`${asked(markup.state)}: no default export`);
  const hub = (): StateHub => createStateHub(state, { access }),
    trial = hub(),
    single = access.mode === "single",
    alone = !single && access.room === false,
    named = !single && !alone;
  // a mistake in the markup is seen at the start, not when somebody enters the first room: the page is compiled, and each component bound, once for nobody
  for (const p of pages)
    try {
      if (kind !== null && named !== (p.room !== null))
        throw new Error(named ? `<wcs-state src="${p.src}"> needs room="…": which of them` : `<wcs-state src="${p.src}"> has a room, and there is only one for who asks`);
      if (kind !== null && p.src !== addressOfState(kind, markup)) throw new Error(`<wcs-state src="${p.src}">: the state of rooms/${kind}/ is ${addressOfState(kind, markup)}`);
      compile(bodyOf(p, "room"), { states: { [p.src ?? markup.state]: trial.current() } });
    } catch (e: any) {
      throw new Error(`${p.file}: ${e.message}`, { cause: e });
    }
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
  return { kind, markup, state, access: access as SyncAccess, routes, agents: mcp && { mcp, tools: tools! }, alone, named, pages, where };
}
const addressOfState = (kind: string, { state }: Markup): string => new URL(state, `http://localhost/rooms/${kind}/`).pathname;
const fileOf = ({ kind }: Said): string => `${kind === null ? "" : `rooms/${kind}/`}server.html`;
/** With what it keeps in a database several servers may run an app: what only one of them has would be another thing on each. */
function several(kinds: Said[], { dir, data }: AppOptions): void {
  if (kinds.some((k) => k.markup.alone) || !kinds.some((k) => k.markup.parts.some((p) => p.attrs["url-env"] !== undefined))) return;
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
        base = file || (a["url-env"] !== undefined && a["url-env"] === b["url-env"]),
        same =
          a.table !== undefined && b.table !== undefined
            ? base && a.table.toLowerCase() === b.table.toLowerCase() && !whole(k, a) && !whole(other, b)
            : file && (a.readonly === undefined || b.readonly === undefined);
      if (same)
        throw new Error(`${fileOf(k)}: <${p.tag}> and ${fileOf(other)}: <${q.tag}> keep what they have in one place (${a.path ?? a["url-env"]}${a.table ? `, ${a.table}` : ""}): rooms of two kinds would have each other's`);
    }
}
/** The SQL that the tables of server.html still need, file by file (`wcs-app-server sql`). */
export async function sqlOf(options: AppOptions): Promise<{ at: string; sql: string[] }[]> {
  const links = options.on.links();
  try {
    const { kinds } = await read(options, links),
      all: { at: string; sql: string[] }[] = [];
    for (const { markup, where } of kinds) for (const p of markup.parts) if (p.Kind.sql) all.push({ at: p.attrs.path ?? p.attrs["url-env"]!, sql: await p.Kind.sql(p.attrs, where(p)) });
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
/** All rooms of one kind, while the app runs. */
interface Rooms {
  said: Said;
  sync: Sync;
  /** `req` as the sync asks it: of an app with more kinds, only the room's name is in its address. */
  as(req: Request, room: string): Request;
  draw(req: Request, v: Extract<Visit, { user: unknown }>, page: PageHtml): Promise<string>;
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
        pages: new Map(),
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
      return new Request(url, { headers: req.headers });
    },
    draw: (req, v, page) =>
      sync.use(v.room, (hub) => {
        const o = opened.get(v.room)!;
        o.visited();
        let p = o.pages.get(page);
        if (!p) o.pages.set(page, (p = compile(bodyOf(page, v.room), { states: { [page.src ?? markup.state]: o.state as any } }) as { render(): string | Promise<string> }));
        return hub.draw(v.user, { search: new URL(req.url).search }, () => p.render());
      }),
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
  const { kinds, pages, routes, signIn, addresses } = await read(options, links),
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
    if (to === "/" || (!Object.hasOwn(routes, to) && !(page && page.src === null) && !file(to, new Request("http://localhost"))))
      throw new Error(site ? `${at}: signIn: "${signIn}": there is no such page without a room, nor in public/ or routes` : `server.html: sign-in="${signIn}": there is no such page in public/, nor in routes of access.js`);
  } else if (signIn !== undefined && !/^https?:/.test(signIn)) throw new Error(site ? `${at}: signIn: "${signIn}" is an address, like /sign-in.html` : `server.html: sign-in="${signIn}" is an address, like /sign-in.html`);

  const all = new Map<string | null, Rooms>();
  for (const k of kinds) all.set(k.kind, await roomsOf(k, options, own));
  const ends = (within?: number) => Promise.all([...all.values()].map((r) => r.sync.end(within)));
  const recheck = async (): Promise<void> => void (await Promise.all([...all.values()].map((r) => r.sync.recheck())));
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

  async function page(req: Request, page: PageHtml, name: string): Promise<Response> {
    const html = (body: string, more: object = {}): Response => new Response(page.head + body + page.tail, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...more } });
    const r = all.get(page.kind);
    if (!r) {
      if (page.kind !== null) throw new Error("another room's");
      return html(page.body);
    }
    const v = await r.sync.visit(r.as(req, name));
    if (v.status === 403) return say(403, "You may not enter here");
    if (v.status !== undefined) return signIn ? empty(303, { location: signIn }) : say(401, "Sign in first");
    if (away) {
      // (with the cookie that it is about to get: to the room it is one that has it)
      const as = new Request(req);
      if (isNew(req, v)) {
        const cookie = v.cookie!.split(";")[0]!,
          // (instead of one of that name that is no good)
          name = cookie.slice(0, cookie.indexOf("=") + 1),
          rest = (req.headers.get("cookie") ?? "").split(/;\s*/).filter((c) => c && !c.startsWith(name));
        as.headers.set("cookie", [...rest, cookie].join("; "));
      }
      return away(objectOf(page.kind, v.room), as);
    }
    return html(await r.draw(req, v, page), v.cookie ? { "set-cookie": v.cookie } : {});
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
    if (!reads) return empty(405);
    if (pathname === "/" && !site) return page(req, pages.all[0]!, "");
    const sent = pathname === "/" ? null : file(pathname, req);
    if (sent || !site) return sent ?? empty(404);
    const found = pages.find(pathname);
    if (found) return page(req, found.page, found.room);
    // (one address for one page)
    if (pathname !== "/" && pathname.endsWith("/") && !pathname.startsWith("//") && pages.find(pathname.slice(0, -1))) return empty(308, { location: pathname.slice(0, -1) + search });
    return site.missing === undefined ? empty(404) : new Response(site.missing, { status: 404, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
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
