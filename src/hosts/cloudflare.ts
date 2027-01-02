/**
 * Cloudflare. The Worker looks who it is and to which room they come; each room is a Durable Object with a database of its own. There the
 * request itself is looked at again: the room believes nobody who they are, and is never another room.
 *
 * A room nobody says anything in goes to sleep, and its pages stay connected. When it wakes it takes them up again, each as somebody who
 * has just come (they may have been signed out meanwhile), and lets them ask for what they missed.
 */
import { DurableObject, env } from "cloudflare:workers";
import { Socket } from "@wcstack/sync";
import { type App, type AppOptions, createApp, type Platform } from "../app.js";
import type { Parts } from "../parts.js";
import { FRAME, ONE } from "../base.js";
import { components } from "../components/cloudflare.js";
import { hold } from "../components/intake.js";
import { ofRoom, type RoomDatabases } from "../components/room.js";

/** What `wcs-app-server worker` puts into the program. */
export interface Program {
  server: string;
  index: string;
  /** ... or those of pages/ and rooms/. */
  site?: { app: string; rooms: [kind: string, html: string][]; pages: [at: string, html: string][]; missing?: string };
  /** Path → default export. */
  modules: Record<string, unknown>;
  /** The files that server.html only reads: path → text. */
  texts: Record<string, string>;
  /** The addresses of what the browser may have as it is. */
  files: string[];
  /** The parts of the page's script. */
  parts?: Parts | undefined;
}
// (all rooms of a program that happen to be in one place have 128 MB together)
hold.most = 24 << 20;
/** As sync has them: a page that gets one of the first two does not come again by itself. */
const SIGNED_OUT = 4401,
  REFUSED = 4403,
  AGAIN = 4503;
/** How long nobody says anything before a room goes to sleep (ms). */
const quiet = (): number => number("QUIET", 30_000);
const number = (name: string, usual: number): number => +(process.env[name] ?? usual);
/** For a page that is connected: a change far ahead of what it has, so it asks for all there is (`open`) on the connection it has. */
const LOOK = JSON.stringify({ type: "update", name: "patch", value: { rev: Number.MAX_SAFE_INTEGER, ops: [] } });
const isSocket = (req: Request): boolean => req.headers.get("upgrade")?.toLowerCase() === "websocket";
/** What is refused at the handshake a page cannot read: it is let in, told, and let go. */
function tell(code: number): Response {
  const { 0: page, 1: ws } = new (globalThis as any).WebSocketPair();
  ws.accept();
  ws.close(code);
  return new Response(null, { status: 101, webSocket: page } as ResponseInit);
}

export function onCloudflare({ server, index, site, modules, texts, files, parts }: Program): { worker: { fetch(req: Request): Promise<Response> }; Room: typeof DurableObject } {
  const known = new Set(files);
  function open(room: string | null, on: Pick<Platform, "sqlite" | "away" | "only" | "clock" | "command">): Promise<App> {
    const { ORIGINS } = process.env;
    if (!ORIGINS) throw new Error("ORIGINS is needed: the site's own address, as a browser shows it (vars of wrangler.jsonc: https://shop.example)");
    const options: AppOptions = {
      server,
      index,
      ...(site ? { site: { ...site, rooms: new Map(site.rooms), pages: new Map(site.pages) } } : {}),
      load: async (path) => modules[path],
      dir: "/",
      data: "/data",
      origins: ORIGINS.split(",").map((o) => o.trim()),
      // (Cloudflare sends them before this is asked; what comes here has another method, or is written in another way)
      file: (pathname, req) => (known.has(pathname) ? env.ASSETS.fetch(req) : null),
      // (nobody could do it by hand, room by room; and nothing that is there is changed)
      develop: true,
      parts,
      recheck: number("RECHECK", 5000),
      on: {
        ...on,
        components,
        links: () => ({ of: (_env, no) => no("there is no PostgreSQL here"), end: async () => {} }),
        cloud: { name: room, room: room?.split(".")[+!!site] || null, texts: new Map(Object.entries(texts)), binding: (name) => env[name] },
      },
    };
    return createApp(options);
  }

  let front: Promise<App> | undefined;
  const away = (room: string | null, req: Request): Promise<Response> => env.ROOM.getByName(room ?? ONE).fetch(req);
  const worker = {
    async fetch(req: Request): Promise<Response> {
      try {
        const app = await (front ??= open(null, { sqlite: ofRoom(null), away }).catch((e) => {
          front = undefined;
          throw e;
        }));
        if (!isSocket(req)) return await app.serve(req);
        if (new URL(req.url).pathname !== "/wcs-state" || !app.allowed(req)) return new Response(null, { status: 403 });
        const to = await app.enter(req);
        return typeof to === "number" ? tell(to === 401 ? SIGNED_OUT : REFUSED) : await away(to.room, req);
      } catch (e) {
        console.error(e);
        return new Response(null, { status: 500 });
      }
    },
  };

  class Room extends DurableObject {
    private app: Promise<App> | null = null;
    /** What is still being put away. */
    private ending: Promise<void> | undefined;
    /** `ready`: it is known who it is, and what they said meanwhile is taken. */
    private readonly sockets = new Map<any, { s: Socket; ready: Promise<void> }>();
    /** Those that were ended here: what still comes from them is not heard. */
    private readonly over = new WeakSet<any>();
    private readonly clocks = new Map<string, { next(): number; run(): Promise<void> }>();
    private databases: RoomDatabases = ofRoom(this.ctx.storage);
    /** (an object that an alarm woke may not know its name) */
    private readonly name: string = this.ctx.id.name ?? this.kv.get("name");
    /** What its pages share is gone when it sleeps. */
    private loose = false;
    /** What is not over yet: requests, commands. */
    private busy = 0;
    /** When somebody said something last. */
    private last = 0;
    /** What the alarm is set to, as far as it is known. */
    private next: number | undefined;

    private get kv(): any {
      return this.ctx.storage.kv;
    }
    private due(): [key: string, at: number][] {
      return [...this.kv.list({ prefix: "due " })];
    }
    private setDue(key: string, at: number | null): void {
      if (at === null) this.kv.delete(`due ${key}`);
      else if (this.kv.get(`due ${key}`) !== at) this.kv.put(`due ${key}`, at);
    }
    private open(): Promise<App> {
      if (this.app) return this.app;
      const app = (async () => {
        await this.ending;
        this.databases = ofRoom(this.ctx.storage);
        const room = this.name === ONE ? null : this.name;
        const made = await open(room, {
          sqlite: this.databases,
          only: { room },
          clock: (key, next, run) => {
            this.clocks.set(`due clock ${key}`, { next, run });
            if (this.kv.get(`due clock ${key}`) === undefined) this.setDue(`clock ${key}`, Date.now() + next());
            return () => {};
          },
          command: (run) => this.during(run),
        });
        // (one that is not in server.html any more)
        for (const [key] of this.due()) if (key.startsWith("due clock ") && !this.clocks.has(key)) this.kv.delete(key);
        this.loose = made.loose;
        this.resume(made);
        return made;
      })();
      this.app = app;
      app.catch(() => (this.app = null));
      return app;
    }
    /** The pages that are connected, and of which this program knows nothing: it slept. */
    private resume(app: App): void {
      for (const ws of this.ctx.getWebSockets()) {
        if (ws.readyState !== 1) continue;
        this.last = Date.now();
        if (this.join(app, ws)) ws.send(LOOK);
      }
    }
    /** `from`: what it asked for the connection with. */
    private join(app: App, ws: any, from: Pick<Request, "url" | "headers"> | null = ws.deserializeAttachment()): Socket | null {
      if (!from) {
        this.shut(ws, AGAIN);
        return null;
      }
      const s: Socket = new Socket({
        send: (text) => void (ws.readyState === 1 && ws.send(text)),
        // (one that is put to sleep is over for the app, and the page does not notice)
        close: (code) => void (this.sockets.has(ws) && this.shut(ws, code)),
      });
      const ready = app
        .connect(new Request(from.url, { headers: from.headers }), s)
        .catch((e) => console.error(e))
        // (it said something, and was gone before this was awake)
        .then(() => void (ws.readyState !== 1 && this.webSocketClose(ws)));
      this.sockets.set(ws, { s, ready });
      return s;
    }
    /** (it comes again by itself, unless the code says that it may not) */
    private shut(ws: any, code: number): void {
      this.over.add(ws);
      this.sockets.delete(ws);
      ws.close(code);
    }
    /** It is not put to sleep before `run` is over. */
    private during<R>(run: () => R): R {
      const over = (): void => {
        this.busy--;
        this.last = Date.now();
        this.plan().catch((e) => console.error(e));
      };
      this.busy++;
      let r: any;
      try {
        r = run();
      } catch (e) {
        over();
        throw e;
      }
      if (typeof r?.then === "function") return r.finally(over);
      over();
      return r;
    }
    /** (what nothing keeps would be gone: then it stays awake while somebody is here) */
    private get still(): boolean {
      return !this.busy && !(this.loose && this.sockets.size);
    }
    /** Sets the alarm to what comes first. */
    private async plan(): Promise<void> {
      const now = Date.now();
      if (this.app) this.setDue("stores", this.databases.next());
      const all = this.due().map(([, at]) => at);
      if (this.app && this.still) all.push(this.last + quiet());
      if (!all.length) return;
      const at = Math.max(now + 1000, Math.min(...all));
      // (one that is earlier plans anew)
      if (this.next !== undefined && this.next > now && this.next <= at) return;
      this.next = at;
      if (this.kv.get("name") === undefined) this.kv.put("name", this.name);
      await this.ctx.storage.setAlarm(at);
    }
    async fetch(req: Request): Promise<Response> {
      return this.during(async () => {
        const app = await this.open();
        if (!isSocket(req)) return app.serve(req);
        const { 0: page, 1: ws } = new (globalThis as any).WebSocketPair();
        this.ctx.acceptWebSocket(ws);
        try {
          ws.serializeAttachment({ url: req.url, headers: [...req.headers] });
        } catch {
          // more than the platform keeps with a connection (16 KB)
        }
        this.join(app, ws, req);
        return new Response(null, { status: 101, webSocket: page } as ResponseInit);
      });
    }
    async webSocketMessage(ws: any, data: string | ArrayBuffer): Promise<void> {
      await this.during(async () => {
        if ((typeof data === "string" ? data.length : data.byteLength) > FRAME) {
          const s = this.sockets.get(ws)?.s;
          this.shut(ws, 1009);
          return s?.closed();
        }
        let app: App;
        try {
          app = await this.open();
        } catch (e) {
          // what was said is not done: they come again, and say it again
          console.error(e);
          for (const w of this.ctx.getWebSockets()) if (w.readyState === 1) this.shut(w, AGAIN);
          return;
        }
        if (!this.over.has(ws)) (this.sockets.get(ws)?.s ?? this.join(app, ws))?.received(data);
      });
    }
    async webSocketClose(ws: any): Promise<void> {
      await this.during(async () => {
        const c = this.sockets.get(ws);
        await c?.ready;
        this.sockets.delete(ws);
        c?.s.closed();
      });
      await this.ending;
      await this.clear();
    }
    webSocketError(ws: any): Promise<void> {
      return this.webSocketClose(ws);
    }
    async alarm(): Promise<void> {
      this.next = undefined;
      try {
        await this.wake();
        await this.plan();
      } catch (e) {
        // (the platform tries some times and then never again: a clock would stand still)
        console.error(e);
        await this.ctx.storage.setAlarm(Date.now() + 60_000);
      }
    }
    private async wake(): Promise<void> {
      const now = Date.now(),
        due = this.due().filter(([, at]) => at <= now);
      if (due.length) {
        this.busy++;
        try {
          await this.open();
          for (const [key] of due) {
            const c = this.clocks.get(key);
            if (!c) continue;
            this.kv.put(key, Date.now() + c.next());
            await c.run();
          }
          await this.databases.tick();
        } finally {
          this.busy--;
        }
      }
      if (this.app) {
        const app = await this.app;
        if (this.still && Date.now() - this.last >= quiet()) await this.sleep(app);
      } else await this.clear();
    }
    private sleep(app: App): Promise<void> {
      this.setDue("stores", this.databases.next());
      this.app = null;
      this.sockets.clear();
      return (this.ending = app
        .end(5000)
        .then(() => this.clear())
        .catch((e) => console.error(e)));
    }
    /** Somebody who only looked leaves nothing, not even an empty table. */
    private async clear(): Promise<void> {
      // (the only one of its kind)
      if (this.name === ONE || this.name.endsWith(".") || this.app || this.busy || this.ctx.getWebSockets().some((ws: any) => ws.readyState === 1) || !this.databases.bare()) return;
      this.next = undefined;
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.deleteAll();
    }
  }
  return { worker, Room };
}
