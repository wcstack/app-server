/** `cloudflare:workers` の代役。部屋の記憶は node:sqlite、目覚ましは `ring()` で鳴らす。 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { vi } from "vitest";
import type { onCloudflare as On } from "../src/hosts/cloudflare.js";
import { workerOf } from "../src/worker.js";
import { End, nap, Page, request } from "./support.js";

export const env: Record<string, any> = {};
export class DurableObject {
  constructor(protected readonly ctx: any) {}
}
/** 標準の Response は、101 を断る。 */
const Standard = globalThis.Response;
class Answer extends Standard {
  readonly webSocket?: Pipe;
  constructor(body?: BodyInit | null, init: ResponseInit & { webSocket?: Pipe } = {}) {
    super(body, init.status === 101 ? { ...init, status: 200 } : init);
    if (init.webSocket) this.webSocket = init.webSocket;
  }
}
class Pipe extends End {
  private kept: any = null;
  accept(): void {}
  serializeAttachment(v: any): void {
    if (JSON.stringify(v).length > 16_384) throw new Error("too large");
    this.kept = structuredClone(v);
  }
  deserializeAttachment(): any {
    return this.kept;
  }
}
class WebSocketPair {
  0 = new Pipe();
  1 = new Pipe();
  constructor() {
    this[0].other = this[1];
    this[1].other = this[0];
  }
}
/** 一つの部屋。`sleep()` で、メモリーだけを失う。 */
export class Cell {
  readonly db = new DatabaseSync(":memory:");
  readonly kept = new Map<string, any>();
  readonly sockets: Pipe[] = [];
  alarm: number | null = null;
  /** 目覚ましをかけられない。 */
  broken = false;
  room: any;
  private readonly ctx: any;
  constructor(
    readonly name: string,
    private readonly Room: any,
  ) {
    const { db, kept } = this;
    this.ctx = {
      id: { name },
      getWebSockets: () => this.sockets.filter((s) => s.readyState !== 3),
      acceptWebSocket: (ws: Pipe) => {
        this.sockets.push(ws);
        ws.addEventListener("message", (e) => void this.room.webSocketMessage(ws, (e as MessageEvent).data));
        ws.addEventListener("close", () => void this.room.webSocketClose(ws));
      },
      storage: {
        sql: {
          exec(sql: string, ...args: any[]) {
            const rows = /;\s*\S/.test(sql) ? (db.exec(sql), []) : db.prepare(sql).all(...args);
            return { toArray: () => rows };
          },
        },
        kv: {
          get: (k: string) => kept.get(k),
          put: (k: string, v: any) => void kept.set(k, structuredClone(v)),
          delete: (k: string) => kept.delete(k),
          list: ({ prefix }: { prefix: string }) => [...kept].filter(([k]) => k.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : 1)),
        },
        transactionSync(write: () => void) {
          db.exec("BEGIN");
          try {
            write();
            db.exec("COMMIT");
          } catch (e: any) {
            db.exec("ROLLBACK");
            throw e.errcode ? new Error(`${e.message}: SQLITE_CONSTRAINT`) : e;
          }
        },
        setAlarm: async (at: number) => void (this.alarm = at),
        deleteAlarm: async () => void (this.alarm = null),
        deleteAll: async () => {
          for (const t of this.tables()) db.exec(`DROP TABLE "${t}"`);
          kept.clear();
        },
      },
    };
    this.sleep();
  }
  tables(): string[] {
    return this.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name as string);
  }
  rows(sql: string): any[] {
    return this.db.prepare(sql).all();
  }
  /** 動いていたものが消え、記憶とつながりだけが残る。 */
  sleep(): void {
    this.room = new this.Room(this.ctx, env);
  }
  fetch(req: Request): Promise<Response> {
    return this.room.fetch(req);
  }
  /** 目覚ましの時刻まで進め、鳴らす。`until` までに鳴るものを、順に。 */
  async ring(until = this.alarm ?? 0): Promise<void> {
    await nap();
    for (let n = 0; this.alarm !== null && this.alarm <= until; n++) {
      if (n > 20) throw new Error("it is woken again and again");
      vi.setSystemTime(Math.max(Date.now(), this.alarm));
      this.alarm = null;
      await this.room.alarm();
      await nap();
    }
    vi.setSystemTime(Math.max(Date.now(), until));
  }
}
export class Cloud {
  readonly cells = new Map<string, Cell>();
  readonly worker: { fetch(req: Request): Promise<Response> };
  readonly said: string[];
  /** `dir` のアプリを、`wcs-app-server worker` が作るとおりに動かす。 */
  static async of(dir: string, bindings: Record<string, any> = {}): Promise<Cloud> {
    const said = workerOf(dir, join(dir, existsSync(join(dir, "app.js")) ? "app.js" : "state.js")),
      { onCloudflare } = await import("../src/hosts/cloudflare.js"),
      text = readFileSync(join(dir, "worker", "index.js"), "utf8"),
      modules = [...text.matchAll(/^import (module\d+) from (".*");/gm)].map(([, name, path]): [string, string] => [name!, join(dir, "worker", JSON.parse(path!))]),
      all = await Promise.all(modules.map(([, path]) => import(path))),
      program = new Function(...modules.map(([name]) => name), `return (${/onCloudflare\((\{[^]*\})\);\nexport/.exec(text)![1]})`);
    return new Cloud(dir, said, onCloudflare(program(...all.map((m) => m.default))), bindings);
  }
  private constructor(dir: string, said: string[], { worker, Room }: ReturnType<typeof On>, bindings: Record<string, any>) {
    vi.stubGlobal("Response", Answer);
    vi.stubGlobal("WebSocketPair", WebSocketPair);
    this.worker = worker;
    this.said = said;
    for (const k of Object.keys(env)) delete env[k];
    Object.assign(env, bindings, {
      ROOM: {
        getByName: (name: string) => {
          if (!this.cells.has(name)) this.cells.set(name, new Cell(name, Room));
          return this.cells.get(name);
        },
      },
      ASSETS: {
        async fetch(req: Request) {
          const file = join(dir, "worker", "public", decodeURIComponent(new URL(req.url).pathname));
          return existsSync(file) ? new Response(readFileSync(file)) : new Response(null, { status: 404 });
        },
      },
    });
  }
  cell(name = "no.rooms"): Cell {
    return this.cells.get(name)!;
  }
  async get(path: string, user?: string | null, init?: RequestInit): Promise<{ status: number; text: string; headers: Headers }> {
    const r = await this.worker.fetch(request(path, user, init));
    return { status: r.status, text: await r.text(), headers: r.headers };
  }
  /** ページをつなぐ。断られたら、その番号。 */
  async dial(user: string | null, query = "", headers: Record<string, string> = {}): Promise<Page | number> {
    const r = (await this.worker.fetch(request(`/wcs-state${query}`, user, { headers: { origin: "http://localhost:3000", upgrade: "websocket", ...headers } }))) as Answer;
    return r.webSocket ? (r.webSocket.code ?? new Page(r.webSocket)) : r.status;
  }
}
