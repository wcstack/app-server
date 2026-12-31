/** Cloudflare の部屋の世界。書き込み、出入り、休止、メモリーを失うこと。影の持ち方は worlds.ts と同じ。 */
import { rmSync } from "node:fs";
import { vi } from "vitest";
import type { World } from "./explore.js";
import { ACCESS, files, item, nap, type Page, quiet, RULES, SQLITE, STATE } from "./support.js";
import { Cloud } from "./workers.js";
import { Copy } from "./worlds.js";

let dir: string;
/** 試験の前に。返すのは、後始末。 */
export function roomsApp(): () => void {
  // （目覚ましの時刻は、鳴らすときに進める）
  vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-31T10:00:00Z") });
  vi.stubEnv("ORIGINS", "http://localhost:3000");
  quiet();
  quiet("info");
  dir = files({
    "server.html": RULES.replace(' unsaved="title"', "") + SQLITE.replace("columns=", 'room-column="room" columns='),
    "access.js": ACCESS.replace("title: t.text(50), ", "").replace('"title", ', ""),
    "state.js": STATE.replace('"title", ', ""),
  });
  return () => {
    rmSync(dir, { recursive: true, force: true });
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  };
}
type Row = { id: string; text: string };
export class Room implements World {
  /** `ann` はずっといる。`bob` は出入りする。`rest`: 目覚ましが鳴る。`lose`: いきなりメモリーを失う。 */
  static readonly OPS = ["a+", "a.text", "a-", "b+", "b.in", "b.out", "rest", "lose"];
  private readonly rows = new Map<string, string>();
  private a!: Copy;
  private b: Copy | null = null;
  private n = 0;
  private constructor(private readonly c: Cloud, private readonly deaf: boolean) {}
  static async make(deaf = false): Promise<Room> {
    const w = new Room(await Cloud.of(dir), deaf);
    w.a = await w.come("ann");
    return w;
  }
  private async come(user: string): Promise<Copy> {
    const c = new Copy((await this.c.dial(user, "?room=a")) as Page, this.deaf);
    await c.open();
    return c;
  }
  async do(op: string): Promise<string | null> {
    const cell = this.c.cell("a"),
      by = op[0] === "a" ? this.a : this.b,
      first = [...this.rows.keys()][0];
    let r = { ok: true };
    if (op === "rest") {
      if (cell.alarm !== null) await cell.ring();
    } else if (op === "lose") cell.sleep();
    else if (op === "b.in") this.b ??= await this.come("bob");
    else if (op === "b.out") {
      this.b?.page.end.close();
      this.b = null;
      await nap();
    } else if (by && op.endsWith("+")) {
      const id = `${op[0]}${++this.n}`;
      r = await by.page.add("items", item(id));
      if (r.ok) this.rows.set(id, id);
    } else if (by && first && op === "a.text") {
      const v = `t${++this.n}`;
      r = await by.page.push(["=", ["items", ["id", first], "text"], v]);
      if (r.ok) this.rows.set(first, v);
    } else if (by && first && op === "a-") {
      r = await by.page.remove("items", first);
      if (r.ok) this.rows.delete(first);
    }
    if (!r.ok) return `Taken: ${JSON.stringify(r)}`;
    if (this.a.page.code !== null || (this.b && this.b.page.code !== null)) return `Connected: ${this.a.page.code} ${this.b?.page.code}`;
    const kept = cell.tables().includes("item") ? cell.rows("SELECT id, text FROM item") : [];
    return this.same("Kept", kept);
  }
  private same(law: string, rows: Row[]): string | null {
    const got = JSON.stringify(rows.map((r) => [r.id, r.text]).sort()),
      want = JSON.stringify([...this.rows].sort());
    return got === want ? null : `${law}: ${got}, not ${want}`;
  }
  async settle(): Promise<string | null> {
    for (const [who, p] of [["ann", this.a], ["bob", this.b]] as const) {
      if (!p) continue;
      let why: string | null = null;
      for (let i = 0; i < 100; i++) {
        await p.take();
        why = this.same(`Told ${who}`, p.state.items);
        if (!why) break;
        await nap(1);
      }
      if (why) return why;
    }
    return this.same("Seen", (await this.a.page.open()).items);
  }
  async end(): Promise<void> {
    this.a.page.end.close();
    this.b?.page.end.close();
    await nap();
  }
}
