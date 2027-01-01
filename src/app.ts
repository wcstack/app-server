/**
 * An app of server.html, index.html, state.js and access.js, as requests and sockets see it. Nothing here knows what it runs on:
 * hosts/ has one host for each runtime, which gives it `Request`s and sockets.
 */
import { resolve } from "node:path";
import { compile } from "@wcstack/server-lite";
import { createStateHub, type receiver, type StateHub } from "@wcstack/state/hub";
import { createSync, type Sync, type SyncAccess, type Visit } from "@wcstack/sync";
import { parse } from "parse5";
import { type Cloud, type Core, empty, type Here, type Kind, type Linked, say, sleep, type Where } from "./base.js";
import type { Databases } from "./components/database.js";
import { type Part, readMarkup, type Tags } from "./markup.js";
import { type McpAccess, mcpOf, toolsOf } from "./mcp.js";
import { inside, meet, ROOM } from "./place.js";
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
export interface AppOptions {
  /** The two pages. */
  server: string;
  index: string;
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
/** The components of a room, and its page. */
interface Open {
  page: { render(): string | Promise<string> };
  doors: Map<string, Core>;
  clocks: [key: string, fire: () => Promise<unknown>][];
  visited(): void;
}

/** What server.html, access.js and the state file say, looked at together. */
async function read({ server, index, load, dir, data, develop, on }: AppOptions, links: Linked) {
  const markup = readMarkup(server, on.components),
    state = await load(markup.state),
    { receive = {}, routes = {}, mcp, ...access } = (await load(markup.access)) as AppAccess,
    { head, body, tail } = partsOf(index);
  if (!state || typeof state !== "object") throw new Error(`${markup.state}: no default export`);
  const hub = (): StateHub => createStateHub(state, { access }),
    trial = hub(),
    alone = access.mode !== "single" && access.room === false;
  // a mistake in the markup is seen at the start, not when somebody enters the first room: the page is compiled, and each component bound, once for nobody
  try {
    compile(body, { states: { [markup.state]: trial.current() } });
  } catch (e: any) {
    throw new Error(`index.html: ${e.message}`, { cause: e });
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
  // With what it keeps in a database several servers may run it: what only one of them has would be another thing on each.
  if (!markup.alone && markup.parts.some((p) => p.attrs["url-env"] !== undefined)) {
    const other = (what: string, instead: string): never => {
      throw new Error(`server.html: ${what}: several servers may run an app with a database, and each would have its own. ${instead}, or say <wcs-server-access instances="one">`);
    };
    for (const { tag, attrs, Kind } of markup.parts) {
      if (attrs.path && inside(data, resolve(dir, attrs.path))) other(`<${tag} path="${attrs.path}">`, "Keep it in the database");
      if (Kind.clock) other(`<${tag}>`, "Let one clock outside call a <wcs-server-webhook>");
    }
    if (markup.unsaved.length) other(`unsaved="${markup.unsaved}"`, "Keep it in the database");
  }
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
      throw new Error(`server.html: <${p.tag} data-wcs="${p.text}">: ${e.message}`, { cause: e });
    }
    // (what is written there would be told to nobody when it is not kept, and the sender of a webhook hears that it was)
    for (const [name, path] of Object.entries(p.bound))
      if ((Kind.tables?.[name] || Kind.stores?.[name]) && p.attrs.readonly === undefined && trial.loose([]).length === trial.loose([path]).length)
        throw new Error(`server.html: <${p.tag} data-wcs="${p.text}">: "${path}" is not in $remote.paths, and only what is shared is kept`);
    for (const { attrs } of markup.parts)
      if (p.attrs.path?.includes("{room}") && attrs.path && meet(p.attrs.path, attrs.path))
        throw new Error(`server.html: <${p.tag} path="${p.attrs.path}">: for some room it is the same place as "${attrs.path}" for another`);
    Kind.check(p.attrs, where(p), (core) => hub().bind(core, p.bound)());
  }
  const agents = mcp && { mcp, tools: toolsOf(mcp, access as SyncAccess, state) };
  return { markup, state, access: access as SyncAccess, routes, agents, head, body, tail, alone, where };
}
/** index.html, before its body, in it, and after it. (By a parser: a comment may have a `<body>` in it.) */
function partsOf(index: string): { head: string; body: string; tail: string } {
  const html = (parse(index, { sourceCodeLocationInfo: true }).childNodes as any[]).find((n) => n.tagName === "html"),
    { startTag, endTag } = html.childNodes.find((n: any) => n.tagName === "body")?.sourceCodeLocation ?? {};
  if (!startTag || !endTag) throw new Error("index.html: no <body> … </body>");
  return { head: index.slice(0, startTag.endOffset), body: index.slice(startTag.endOffset, endTag.startOffset), tail: index.slice(endTag.startOffset) };
}
/** The SQL that the tables of server.html still need, file by file (`wcs-app-server sql`). */
export async function sqlOf(options: AppOptions): Promise<{ at: string; sql: string[] }[]> {
  const links = options.on.links();
  try {
    const { markup, where } = await read(options, links),
      all: { at: string; sql: string[] }[] = [];
    for (const p of markup.parts) if (p.Kind.sql) all.push({ at: p.attrs.path ?? p.attrs["url-env"]!, sql: await p.Kind.sql(p.attrs, where(p)) });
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
async function made(options: AppOptions, links: Linked): Promise<App> {
  const { markup, state, access, routes, agents, head, body, tail, alone, where } = await read(options, links),
    { parts, addresses, signIn } = markup,
    { origins, file, recheck } = options,
    { away, only, clock = byTimer } = options.on,
    names = new Set(origins.map((o) => new URL(o).host)),
    own = new Map<string, (req: Request) => Promise<Response>>(),
    doors = new Set(parts.flatMap((p) => (p.Kind.door ? [p.attrs.url!] : []))),
    hooks = new Set(parts.flatMap((p) => (p.attrs.url && !p.Kind.door ? [p.attrs.url] : [])));
  for (const [path, fn] of Object.entries(routes))
    if (typeof fn !== "function" || !addresses.add(path, false))
      throw new Error(`access: routes: "${path}" is an address of its own, like "/sign-in", with a function`);
  if (agents && !addresses.add("/mcp", false)) throw new Error(`access: mcp: "/mcp" is its address, and something else has it`);
  if (signIn?.startsWith("/")) {
    const at = new URL(signIn, "http://localhost").pathname;
    if (at === "/" || (!Object.hasOwn(routes, at) && !file(at, new Request("http://localhost")))) throw new Error(`server.html: sign-in="${signIn}": there is no such page in public/, nor in routes of access.js`);
  } else if (signIn !== undefined && !/^https?:/.test(signIn)) throw new Error(`server.html: sign-in="${signIn}" is an address, like /sign-in.html`);
  if (!away) for (const p of parts) await p.Kind.start?.(p.attrs, where(p));

  const first = (path: string): unknown => path.split(".").reduce((v: any, k) => v?.[k], state),
    opened = new Map<string | null, Open>();
  async function open(hub: StateHub, room: string | null): Promise<() => void> {
    // (what it keeps would be put into another's place)
    if (only && only.room !== room) throw new Error("another room's");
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
        page: compile(body, { states: { [markup.state]: await hub.current() } }) as Open["page"],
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

  if (agents) own.set("/mcp", mcpOf(agents.mcp, agents.tools, { own: fromHere, visit: sync.visit, use: sync.use, away }));

  /** One clock for all rooms. When it is due every room has its turn, those too that nobody is in and only the stores know of. */
  const clocks = new Map<string, () => void>();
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

  /** A browser that has not brought the cookie of `mode: "single"` has no state yet, but for the page. */
  const isNew = (req: Request, v: Visit): boolean => {
    const cookie = v.status === undefined && v.cookie?.split(";")[0];
    return !!cookie && !(req.headers.get("cookie") ?? "").split(/;\s*/).includes(cookie);
  };
  async function door(req: Request, at: string, id: string | null): Promise<Response> {
    const v = await sync.visit(req);
    if (v.status !== undefined || isNew(req, v)) return empty(v.status ?? 401);
    if (away) return away(v.room, req);
    return sync.use(v.room, () => {
      const o = opened.get(v.room)!;
      o.visited();
      return o.doors.get(at)!.handle!(req, { user: v.user, id });
    });
  }
  async function page(req: Request): Promise<Response> {
    const v = await sync.visit(req);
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
      return away(v.room, as);
    }
    const { search } = new URL(req.url);
    const drawn = await sync.use(v.room, (hub) => {
      const o = opened.get(v.room)!;
      o.visited();
      return hub.draw(v.user, { search }, () => o.page.render());
    });
    const headers = { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...(v.cookie ? { "set-cookie": v.cookie } : {}) };
    return new Response(head + drawn + tail, { headers });
  }
  async function answer(req: Request): Promise<Response> {
    const { pathname, host } = new URL(req.url);
    if (pathname === "/wcs-health") return say(ended ? 503 : 200, ended ? "ending" : "ok");
    // (any name can be made to lead here: a page of that name would then be this very site to the browser)
    if (!names.has(req.headers.get("host") ?? host)) return say(421, "not a name of this site (ORIGINS)");
    if (ended) return empty(503, { "retry-after": "1" });
    if (away && hooks.has(pathname)) return away(null, req);
    const hook = own.get(pathname);
    if (hook) return hook(req);
    const reads = req.method === "GET" || req.method === "HEAD";
    if (Object.hasOwn(routes, pathname)) return reads || sync.allowed(req) ? routes[pathname]!(req, sync) : say(403, "another site");
    const [, at = "", id] = /^(\/[\w-]+)(?:\/([^/]+))?$/.exec(pathname) ?? [];
    if (doors.has(at)) {
      let name: string | null;
      try {
        name = id === undefined ? null : decodeURIComponent(id);
      } catch {
        return empty(404);
      }
      return door(req, at, name);
    }
    if (!reads) return empty(405);
    return pathname === "/" ? page(req) : (file(pathname, req) ?? empty(404));
  }
  return {
    allowed: sync.allowed,
    loose: markup.unsaved.length > 0,
    async enter(req) {
      const v = await sync.visit(req);
      return v.status ?? (isNew(req, v) ? 401 : { room: v.room });
    },
    async connect(req, socket) {
      await sync.connect(req, socket);
      if (!stays) return;
      const v = await sync.visit(req).catch(() => null);
      if (v && v.status === undefined) opened.get(v.room)?.visited();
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
      for (const stop of clocks.values()) stop();
      await sync.end(within);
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
