/** `<wcs-server-uploads bucket-env url accept max max-files max-total>` at Cloudflare: the list in the room's database, the content in R2. */
import type { RowChanges } from "@wcstack/state/hub";
import type { User } from "@wcstack/sync";
import { type Attrs, amount, type Here, NAME, refused, stale, type Where } from "../base.js";
import { type Joined, nobody } from "./database.js";
import { type Keeper, type Limits, sizes, takeIn } from "./intake.js";
import { accepted, typeOf } from "./names.js";
import { fromStorage, type Found, onlyNamed, type Row, Shown } from "./shown.js";

/** How long the content of a removed file stays (the change may be taken back), and of one that did not come into the list (a PUT that was given up may still arrive) (ms). */
const GRACE = 600_000;
interface R2 {
  put(key: string, body: Uint8Array): Promise<unknown>;
  get(key: string): Promise<{ size: number; body: ReadableStream<Uint8Array> } | null>;
  delete(keys: string[]): Promise<void>;
}
interface Options extends Limits {
  bucket: R2;
}
/**
 * `due` null: it is in the list. `counted`: it is, or is coming. Nothing is in the bucket without a line here, so whatever happens to the
 * room, what it leaves is found and removed. (One table, and only this room writes it: what is due can be in the list no more.)
 */
type Line = Omit<Row, "type"> & { due: number | null };

export class RoomUploads extends Shown implements Keeper {
  static readonly attributes = ["bucket-env", "url", "accept", "max", "max-files", "max-total"];
  static readonly tables = { files: { save: "save" } };
  static check(attrs: Attrs, where: Where): Options {
    const name = attrs["bucket-env"] ?? "",
      no = (why: string): never => {
        throw new Error(`<wcs-server-uploads bucket-env="${name}">: ${why}`);
      };
    const bucket = NAME.test(name) ? where.cloud!.binding(name) : null;
    if (typeof bucket?.put !== "function") no("the name of an R2 binding of wrangler.jsonc");
    return { accept: accepted(attrs.accept, no), count: amount(attrs["max-files"], 1000, no, "max-files"), ...sizes(attrs, no), bucket };
  }
  private static join(attrs: Attrs, where: Where): Joined<ReturnType<typeof statements>> {
    const { bucket } = RoomUploads.check(attrs, where);
    return where.sqlite.join(`uploads ${attrs.url}`, "", nobody, 0, (db) => {
      db.exec(`CREATE TABLE IF NOT EXISTS wcs_upload (id text PRIMARY KEY, url text not null, name text not null, size integer not null, at integer not null, owner, counted integer not null, due integer);
        CREATE INDEX IF NOT EXISTS wcs_upload_due ON wcs_upload (due) WHERE due IS NOT NULL`);
      const own = statements(db.prepare),
        url = attrs.url!;
      return {
        own,
        async tick() {
          const now = Date.now(),
            ids = own.due.all(url, now).map((r) => r.id as string);
          if (!ids.length) return;
          try {
            await bucket.delete(ids.map((id) => keyOf(where, id)));
            for (const id of ids) own.del.run(id);
          } catch (e: any) {
            console.error(`<wcs-server-uploads>: not cleared away yet: ${e.message}`);
            for (const id of ids) own.wait.run(now + GRACE, id);
          }
        },
        next: () => own.next.get(url)?.due ?? null,
      };
    });
  }
  static start(attrs: Attrs, where: Where): void {
    RoomUploads.join(attrs, where);
  }
  static rooms(attrs: Attrs, where: Where): string[] {
    return RoomUploads.join(attrs, where).own.all.all(attrs.url).length ? [where.cloud!.room!] : [];
  }

  private readonly o: Options;
  private readonly url: string;
  private readonly at: Joined<ReturnType<typeof statements>>;
  constructor(
    attrs: Attrs,
    private readonly where: Here,
  ) {
    super();
    this.o = RoomUploads.check(attrs, where);
    this.url = attrs.url!;
    this.at = RoomUploads.join(attrs, where);
    this.look();
  }
  private look(): void {
    this.all = new Map(this.at.own.all.all(this.url).map((r) => [r.id, rowOf(r)]));
  }
  protected find(r: Row): Found {
    return fromStorage(r, () => this.o.bucket.get(keyOf(this.where, r.id)));
  }
  protected take(req: Request, user: User): Promise<Response> {
    return takeIn(req, user, this.o, this, this.where);
  }
  begin(r: Row): boolean {
    const { n, all } = this.at.own.sum.get(this.url);
    if (n >= this.o.count || all + r.size > this.o.total) return false;
    this.at.own.put.run(r.id, this.url, r.name, r.size, r.at, r.owner, Date.now() + GRACE);
    return true;
  }
  async put(r: Row, body: Uint8Array): Promise<void> {
    await this.o.bucket.put(keyOf(this.where, r.id), body);
  }
  end(rows: Row[]): void {
    for (const { id } of rows) if (!this.all.has(id)) this.at.own.out.run(Date.now() + GRACE, id);
  }
  /** `undo`: the change was not saved elsewhere, so what it did to the files is taken back. */
  save({ put, del }: RowChanges, undo: boolean): void {
    const { one, name, out } = this.at.own;
    try {
      this.at.db.together(() => {
        for (const { key } of del) {
          if (!this.all.has(key as string)) throw stale();
          out.run(Date.now() + GRACE, key);
        }
        for (const { row, was } of put) {
          // a file comes in through `url` only: a row alone makes none. (One that was removed comes back only when that is taken back)
          const from: (Line & { counted: number }) | undefined = one.get(row.id, this.url);
          if (!from || (from.due !== null && !from.counted && !(undo && from.due > Date.now()))) throw was ? stale() : refused("no file");
          onlyNamed(row, rowOf(from));
          name.run(row.name, row.id);
        }
      });
    } finally {
      this.look();
    }
  }
}
const rowOf = ({ id, name, size, at, owner }: Line): Row => ({ id, name, type: typeOf(name), size, at, owner });
/** (the name of a room has no dot) */
const keyOf = ({ cloud }: Where, id: string): string => `${cloud!.room ?? "no.rooms"}/${id}`;
const statements = (sql: (text: string) => { all(...a: any[]): any[]; get(...a: any[]): any; run(...a: any[]): unknown }) => ({
  all: sql("SELECT * FROM wcs_upload WHERE url = ? AND due IS NULL"),
  one: sql("SELECT * FROM wcs_upload WHERE id = ? AND url = ?"),
  sum: sql("SELECT count(*) AS n, coalesce(sum(size), 0) AS \"all\" FROM wcs_upload WHERE url = ? AND counted"),
  put: sql("INSERT INTO wcs_upload (id, url, name, size, at, owner, counted, due) VALUES (?, ?, ?, ?, ?, ?, 1, ?)"),
  name: sql("UPDATE wcs_upload SET name = ?, counted = 1, due = NULL WHERE id = ?"),
  out: sql("UPDATE wcs_upload SET counted = 0, due = ? WHERE id = ?"),
  wait: sql("UPDATE wcs_upload SET due = ? WHERE id = ?"),
  due: sql("SELECT id FROM wcs_upload WHERE url = ? AND due <= ? ORDER BY due LIMIT 1000"),
  next: sql("SELECT min(due) AS due FROM wcs_upload WHERE url = ?"),
  del: sql("DELETE FROM wcs_upload WHERE id = ?"),
});
