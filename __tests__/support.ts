/** 一時フォルダーに置いた小さなアプリと、その相手（ページの役）。 */
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRemoteCoreProxy, WebSocketClientTransport } from "@wc-bindable/remote";
import { vi } from "vitest";
import { type App, type AppOptions, createApp } from "../src/app.js";
import { optionsOf } from "../src/open.js";

export const ORIGIN = "http://localhost:3000";
export const nap = (ms = 0): Promise<void> => new Promise((ok) => setTimeout(ok, ms));
export const until = async (f: () => unknown, n = 300): Promise<boolean> => {
  for (let i = 0; i < n; i++) {
    if (await f()) return true;
    await nap(5);
  }
  return false;
};
export const fails = async (f: () => unknown): Promise<string> => {
  try {
    await f();
    return "";
  } catch (e) {
    return (e as Error).message;
  }
};
/** `console.error` などに渡されたもの。 */
export const quiet = (how: "error" | "warn" | "info" = "error"): string[] => {
  const said: string[] = [];
  vi.spyOn(console, how).mockImplementation((...a) => void said.push(a.map((x) => x?.message ?? String(x)).join(" ")));
  return said;
};

const base = mkdtempSync(join(tmpdir(), "app-server-"));
process.on("exit", () => rmSync(base, { recursive: true, force: true }));
let count = 0;
/** ファイル名 → 中身。`null` は、置かない。 */
export type Files = Record<string, string | null>;
export const INDEX = `<!DOCTYPE html><html><head><title>t</title></head><body><wcs-state src="./state.js" enable-ssr></wcs-state><b data-wcs="textContent: title"></b></body></html>`;
export const STATE = `export default { $remote: { paths: ["title", "items"], status: "sync" }, $listKeys: { items: "id" }, title: "first", items: [], sync: null };`;
export const ACCESS = `const user = (req) => /user=(\\w+)/.exec(req.headers.get("cookie") ?? "")?.[1];
export default {
  authenticate: (req) => (user(req) ? { user: { id: user(req) } } : null),
  room: (_user, params) => params.get("room"),
  shape: (t) => ({ title: t.text(50), items: t.list({ id: t.text(20), text: t.text(50), done: t.flag() }, 50) }),
  write: ["title", "items"],
};`;
/** 部屋の無いアプリ。 */
export const ALONE = ACCESS.replace('room: (_user, params) => params.get("room")', "room: false");
export const SQLITE = `<wcs-server-sqlite path="./data/app.db" table="item" columns="id text, text text, done boolean" data-wcs="rows: items"></wcs-server-sqlite>`;
export const RULES = `<wcs-state src="./state.js"></wcs-state><wcs-server-access src="./access.js" unsaved="title"></wcs-server-access>`;

export function files(more: Files = {}): string {
  const dir = join(base, `app-${++count}`),
    all: Files = { "index.html": INDEX, "state.js": STATE, "access.js": ALONE, "server.html": RULES + SQLITE, ...more };
  mkdirSync(join(dir, "data"), { recursive: true });
  for (const [name, text] of Object.entries(all)) {
    if (text === null) continue;
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}
export function copyOf(example: string): string {
  const dir = join(base, `${example}-${++count}`);
  cpSync(fileURLToPath(new URL(`../examples/${example}`, import.meta.url)), dir, { recursive: true, filter: (f) => !/[\\/]data([\\/]|$)/.test(f) });
  mkdirSync(join(dir, "data"), { recursive: true });
  return dir;
}
const running: App[] = [];
export async function start(dir: string, more: Partial<AppOptions> = {}): Promise<App> {
  quiet("info");
  const app = await createApp({ ...optionsOf(dir, true), recheck: 20, ...more });
  running.push(app);
  return app;
}
export const endAll = async (): Promise<void> => void (await Promise.all(running.splice(0).map((a) => a.end(0))));

export const request = (path: string, user?: string | null, init: RequestInit = {}): Request =>
  new Request(ORIGIN + path, { ...init, headers: { host: "localhost:3000", ...(user ? { cookie: `user=${user}` } : {}), ...(init.headers as object) } });
export async function get(app: App, path: string, user?: string | null, init?: RequestInit): Promise<{ status: number; text: string; headers: Headers }> {
  const r = await app.serve(request(path, user, init));
  return { status: r.status, text: await r.text(), headers: r.headers };
}

const DECLARATION = {
  protocol: "wc-bindable",
  version: 1,
  properties: [{ name: "patch", event: "wcs-state:patch" }],
  commands: ["open", "push", "call", "window"].map((name) => ({ name, async: true })),
};
/** 標準の WebSocket の片側。 */
export class End extends EventTarget {
  other!: End;
  readyState = 1;
  bufferedAmount = 0;
  code: number | null = null;
  send(data: string): void {
    void Promise.resolve().then(() => this.other.readyState === 1 && this.other.dispatchEvent(new MessageEvent("message", { data })));
  }
  close(code = 1005): void {
    this.shut(code);
    this.other.shut(code);
  }
  private shut(code: number): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.code = code;
    this.dispatchEvent(Object.assign(new Event("close"), { code }));
  }
}
let pages = 0;
/** つながったページ。 */
export class Page {
  readonly got: any[] = [];
  private seq = 0;
  /** (as the real one has: a server does nothing twice that one page has numbered the same) */
  private readonly name = `page-${++pages}`;
  private readonly proxy: any;
  constructor(readonly end = new End()) {
    if (!end.other) (end.other = new End()).other = end;
    this.proxy = createRemoteCoreProxy(DECLARATION as any, new WebSocketClientTransport(this.end as any));
    const { event, getter } = this.proxy.constructor.wcBindable.properties[0];
    this.proxy.addEventListener(event, (e: Event) => void (getter(e) && this.got.push(getter(e))));
  }
  get code(): number | null {
    return this.end.code;
  }
  call(name: string, ...args: any[]): Promise<any> {
    return this.proxy.invoke(name, ...args);
  }
  async open(): Promise<any> {
    return (await this.call("open", this.name, null)).state;
  }
  push(...ops: any[]): Promise<any> {
    return this.call("push", this.name, ++this.seq, ops);
  }
  set(path: string, value: unknown): Promise<any> {
    return this.push(["=", path.split("."), value]);
  }
  add(list: string, ...rows: any[]): Promise<any> {
    return this.push(["~", list.split("."), "id", [], rows.map((r) => [null, r])]);
  }
  remove(list: string, ...ids: string[]): Promise<any> {
    return this.push(["~", list.split("."), "id", ids, []]);
  }
}
export async function dial(app: App, user: string | null, query = "", headers: Record<string, string> = {}): Promise<Page> {
  const p = new Page();
  await app.connect(request(`/wcs-state${query}`, user, { headers: { origin: ORIGIN, ...headers } }), p.end.other);
  return p;
}
export const item = (id: string, text = id, done = false): object => ({ id, text, done });
