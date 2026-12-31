/**
 * 確かめる世界。どれも本物のアプリで、その横に「保存先にあるはずのもの」（影）を持つ。影は、応えのあった操作だけを、文書の言うとおりに受ける:
 * 行の無い所への書き込みは消えたことにし、ある行の足し直しは今ある行を残し、項目の書き込みはその項目だけを変える。
 */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { type App, createApp } from "../src/app.js";
import { optionsOf } from "../src/open.js";
import type { World } from "./explore.js";
import { ALONE, dial, type Files, files, get, item, nap, ORIGIN, type Page, RULES, SQLITE, STATE } from "./support.js";

type Row = { id: string; text: string; done: boolean };
const by = <R extends { id: string }>(rows: Iterable<R>): string => JSON.stringify([...rows].sort((a, b) => (a.id < b.id ? -1 : 1)));

/** ページが持つ写し。届いた変更だけで作る。 */
export class Copy {
  state: any;
  private at = 0;
  /** `deaf`: 壊れた写し。もう一度聞くように言われても、聞かない。 */
  constructor(readonly page: Page, private readonly deaf = false) {}
  async open(): Promise<void> {
    const n = this.page.got.length;
    this.state = structuredClone((await this.page.call("open", "page", null)).state);
    this.at = n;
  }
  /** 届いた分を当てる。もう一度聞くように言われたら、聞く。 */
  async take(): Promise<void> {
    while (this.at < this.page.got.length) {
      const { rev, ops } = this.page.got[this.at++];
      if (rev === Number.MAX_SAFE_INTEGER && !this.deaf) await this.open();
      for (const [kind, path, a, del, put] of ops) {
        const list = this.state[path[0]];
        if (kind === "~") {
          const left = list.filter((r: any) => !del.includes(r.id));
          for (const [, r] of put) if (!left.some((x: any) => x.id === r.id)) left.push(structuredClone(r));
          this.state[path[0]] = left;
        } else if (path.length === 1) this.state[path[0]] = a;
        else {
          const r = list.find((x: any) => x.id === path[1][1]);
          if (r) r[path[2]] = a;
        }
      }
    }
  }
}
/** `f` が null を返すまで待つ。返さなければ、最後の答え。 */
async function settled(f: () => Promise<string | null>): Promise<string | null> {
  const end = Date.now() + 2000;
  for (;;) {
    const why = await f();
    if (!why || Date.now() > end) return why;
    await nap(2);
  }
}

/** 表（SQLite）と文章のファイル。ページ二つ、ほかのプログラム、サーバーの始まり直し。 */
export class Disk implements World {
  static readonly OPS = ["a+1", "a.text1", "b.done1", "b-1", "x+1", "x.text1", "x-1", "a.title", "x.title", "wait", "restart"];
  readonly rows = new Map<string, Row>();
  title: string | null = null;
  protected app!: App;
  protected pages: Copy[] = [];
  private readonly dir = files({
    "server.html": `${RULES.replace(' unsaved="title"', "")}${SQLITE.replace("table=", 'poll="3" table=')}<wcs-server-file path="./data/title.txt" poll="3" data-wcs="value: title"></wcs-server-file>`,
  });
  protected db!: DatabaseSync;
  /** 書くたびに違う値にする。 */
  private n = 0;
  static async make<D extends Disk>(this: new () => D): Promise<D> {
    const w = new this();
    await w.begin();
    w.db = new DatabaseSync(`${w.dir}/data/app.db`, { timeout: 1000 });
    return w;
  }
  private async begin(): Promise<void> {
    this.app = await createApp({ ...optionsOf(this.dir, true), recheck: 60_000 });
    this.pages = [new Copy(await dial(this.app, "ann")), new Copy(await dial(this.app, "bob"))];
    await Promise.all(this.pages.map((p) => p.open()));
  }
  /** 操作は「だれが・何を・どの行に」。 */
  protected async act(op: string): Promise<{ ok: boolean; reason?: string }> {
    const [, who, what, id] = /^([abx])([+-]|\.[a-z]+)(\d?)$/.exec(op)!,
      v = `${who}${++this.n}`,
      row = this.rows.get(id!);
    if (who === "x") {
      if (what === ".title") {
        writeFileSync(`${this.dir}/data/title.txt`, v);
        this.title = v;
      } else if (what === "+") {
        this.db.prepare("INSERT OR REPLACE INTO item VALUES (?, ?, 0)").run(id!, v);
        this.rows.set(id!, item(id!, v) as Row);
      } else if (what === "-") {
        this.db.prepare("DELETE FROM item WHERE id = ?").run(id!);
        this.rows.delete(id!);
      } else {
        this.db.prepare("UPDATE item SET text = ? WHERE id = ?").run(v, id!);
        if (row) row.text = v;
      }
      return { ok: true };
    }
    const copy = this.pages[who === "a" ? 0 : 1]!,
      { page } = copy;
    // （ページが書くのは、自分に見えている行だけ。足すのは、見えていない行だけ）
    await copy.take();
    if (id && copy.state.items.some((r: Row) => r.id === id) === (what === "+")) return { ok: true };
    const field = (name: string, value: unknown) => page.push(["=", ["items", ["id", id], name], value]);
    let r: { ok: boolean; reason?: string };
    if (what === ".title") {
      r = await page.set("title", v);
      if (r.ok) this.title = v;
    } else if (what === "+") {
      r = await page.add("items", item(id!, v));
      if (r.ok && !row) this.rows.set(id!, item(id!, v) as Row);
    } else if (what === "-") {
      r = await page.remove("items", id!);
      if (r.ok) this.rows.delete(id!);
    } else if (what === ".text") {
      r = await field("text", v);
      if (r.ok && row) row.text = v;
    } else {
      // （ページは、今と同じ値を送らない）
      const done = !copy.state.items.find((r: Row) => r.id === id).done;
      r = await field("done", done);
      if (r.ok && row) row.done = done;
    }
    return r;
  }
  async do(op: string): Promise<string | null> {
    if (op === "wait") return this.settle();
    if (op === "restart") {
      await this.app.end(1000);
      await this.begin();
      return this.kept() ?? (await this.seen());
    }
    const r = await this.act(op);
    // （断る理由は、この世界には無い）
    return r.ok ? this.kept() : `Taken: ${JSON.stringify(r)}`;
  }
  /** 応えのあったものは、もう保存されている。ほかのプログラムが書いたものは、失われていない。 */
  protected kept(): string | null {
    const rows = this.db.prepare("SELECT * FROM item").all().map((r: any) => ({ id: r.id, text: r.text, done: !!r.done }));
    if (by(rows) !== by(this.rows.values())) return `Kept: ${by(rows)}, not ${by(this.rows.values())}`;
    let title: string | null = null;
    try {
      title = readFileSync(`${this.dir}/data/title.txt`, "utf8");
    } catch {
      // まだ無い
    }
    return title === this.title ? null : `Kept: title ${title}, not ${this.title}`;
  }
  private differs(state: any): string | null {
    const title = this.title ?? "first";
    return by(state.items as Row[]) === by(this.rows.values()) && state.title === title ? null : `${JSON.stringify([state.title, state.items])}, not ${JSON.stringify([title, ...this.rows.values()])}`;
  }
  /** 新しく開いたページには、保存先のとおりに見える。 */
  private async seen(): Promise<string | null> {
    const why = this.differs(await this.pages[0]!.page.open());
    return why && `Seen: ${why}`;
  }
  async settle(): Promise<string | null> {
    return (
      this.kept() ??
      (await settled(() => this.seen())) ??
      // 開いたままのページにも、聞き直さずに届いている
      (await settled(async () => {
        for (const [i, p] of this.pages.entries()) {
          await p.take();
          const why = this.differs(p.state);
          if (why) return `Told: page ${i}: ${why}`;
        }
        return null;
      }))
    );
  }
  async end(): Promise<void> {
    await this.app.end(0);
    this.db.close();
    rmSync(this.dir, { recursive: true, force: true });
  }
}

const UPLOADS: Files = {
  "state.js": STATE.replace('"items"]', '"items", "files"]').replace('items: "id"', 'items: "id", files: "id"').replace("title:", "files: [], title:"),
  "access.js": ALONE.replace("title: t.text(50)", "title: t.text(50), files: t.list({ id: t.text(200), name: t.text(200), type: t.text(99), size: t.integer(0), at: t.integer(0), owner: t.maybe(t.text(50)) }, 100)").replace('"items"],', '"items", "files"],'),
  "server.html": `${RULES}${SQLITE}<wcs-server-uploads path="./data/files" url="/up" accept=".txt" max-files="2" poll="3" data-wcs="files: files"></wcs-server-uploads>`,
};
/** 送られたファイル: 一覧と中身。二つまで入る。 */
export class Files2 implements World {
  static readonly OPS = ["send", "remove", "rename", "x.remove", "x.lose", "wait", "restart"];
  /** 一覧にあるはずのもの。古い順。 */
  readonly there: { id: string; name: string; text: string }[] = [];
  private readonly gone: string[] = [];
  private readonly dir: string;
  protected app!: App;
  private page!: Page;
  private n = 0;
  /** ほかのプログラムが消したことに、サーバーがまだ気づいていないかもしれない。 */
  private behind = false;
  private constructor(max: number) {
    this.dir = files({ ...UPLOADS, "server.html": (UPLOADS["server.html"] as string).replace('max-files="2"', `max-files="${max}"`) });
  }
  static async make(max = 2): Promise<Files2> {
    const w = new Files2(max);
    await w.begin();
    return w;
  }
  private async begin(): Promise<void> {
    this.app = await createApp({ ...optionsOf(this.dir, true), recheck: 60_000 });
    this.page = await dial(this.app, "ann");
    await this.page.open();
  }
  async do(op: string): Promise<string | null> {
    const [first] = this.there;
    if (op === "wait") return this.settle();
    if (op === "restart") {
      await this.app.end(1000);
      await this.begin();
    } else if (op === "send") {
      const name = `${++this.n}.txt`,
        text = `content ${this.n}`,
        f = new FormData();
      f.append("file", new File([text], name));
      const body = new Response(f),
        bytes = new Uint8Array(await body.arrayBuffer()),
        r = await get(this.app, "/up", "ann", { method: "POST", body: bytes, headers: { "content-type": body.headers.get("content-type")!, "content-length": String(bytes.length), origin: ORIGIN } });
      // （ほかのプログラムが消したことに、まだ気づいていないときは、いっぱいでもよい）
      if (r.status === 201) this.there.push({ id: r.text, name, text });
      else if (r.status !== 507 || (this.there.length < 2 && !this.behind)) return `Taken: ${r.status} ${r.text} with ${this.there.length}`;
      if (this.there.length > 2) return `Full: ${this.there.length}`;
    } else if (first && op === "remove") {
      const r = await this.page.remove("files", first.id);
      if (!r.ok) return `Taken: ${JSON.stringify(r)}`;
      this.gone.push(this.there.shift()!.id);
    } else if (first && op === "rename") {
      const name = `r${++this.n}.txt`,
        r = await this.page.push(["=", ["files", ["id", first.id], "name"], name]);
      if (!r.ok) return `Taken: ${JSON.stringify(r)}`;
      first.name = name;
    } else if (first && op.startsWith("x.")) {
      // だれかがディスクの上で消した。記録ごとか、中身だけか
      rmSync(`${this.dir}/data/files/${first.id}`);
      if (op === "x.remove") rmSync(`${this.dir}/data/files/${first.id}.json`);
      this.gone.push(this.there.shift()!.id);
      this.behind = true;
    }
    return this.read();
  }
  /** 一覧にあるものは読め、消えたものは読めない。 */
  private async read(): Promise<string | null> {
    for (const f of this.there) {
      const r = await get(this.app, `/up/${f.id}`, "ann");
      if (r.status !== 200 || r.text !== f.text) return `Read: ${f.name} is ${r.status} ${r.text}`;
    }
    for (const id of this.gone) if ((await get(this.app, `/up/${id}`, "ann")).status !== 404) return `Gone: ${id} is still read`;
    return null;
  }
  async settle(): Promise<string | null> {
    const why =
      (await this.read()) ??
      (await settled(async () => {
        const got = by((await this.page.open()).files.map(({ id, name }: any) => ({ id, name }))),
          want = by(this.there.map(({ id, name }) => ({ id, name })));
        return got === want ? null : `Seen: ${got}, not ${want}`;
      }));
    this.behind = false;
    return why;
  }
  async end(): Promise<void> {
    await this.app.end(0);
    rmSync(this.dir, { recursive: true, force: true });
  }
}
