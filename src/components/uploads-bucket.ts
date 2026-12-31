import type { RowChanges } from "@wcstack/state/hub";
import type { User } from "@wcstack/sync";
import { type Attrs, amount, type Here, NAME, refused, stale, type Where } from "../base.js";
import type { Field } from "../shape.js";
import { settle } from "../tables.js";
import { type Bucket, bucketOf } from "./buckets.js";
import { type Keeper, type Limits, sizes, takeIn } from "./intake.js";
import { Ledger } from "./ledger.js";
import type { Link } from "./links.js";
import { accepted, typeOf } from "./names.js";
import { Postgres } from "./postgres.js";
import { type Found, onlyNamed, type Row, Shown } from "./shown.js";

interface Options extends Limits {
  link: Link;
  table: string;
  bucket: Bucket;
  /** The tag its list would be, and what such a tag is told. */
  inner: Attrs;
  where: Where;
  no(why: string): never;
}
/** Those of each app: all rooms share one, and with it the token it has. */
const buckets = new WeakMap<Link, Map<string, Bucket>>();
function shared(link: Link, name: string | undefined, no: (why: string) => never): Bucket {
  const all = buckets.get(link) ?? new Map<string, Bucket>(),
    b = all.get(name!) ?? bucketOf(name, no);
  buckets.set(link, all.set(name!, b));
  return b;
}
const field = (maybe: boolean, ...kinds: string[]): Field => ({ kinds, maybe });
/** (the type is what the name says) */
const kept = ({ id, name, size, at, owner }: Row): object => ({ id, name, size, at, owner });

/**
 * `<wcs-server-uploads bucket-env url-env table url accept max max-files max-total>`: as with `path`, for an app that several servers run.
 * The list is a table, the content an object in a bucket. The server hands the content through: it looks each time who it is, and the
 * bucket is open to nobody else.
 */
export class BucketUploads extends Shown implements Keeper {
  static readonly attributes = ["bucket-env", "url-env", "table", "url", "accept", "max", "max-files", "max-total"];
  static readonly tables = { files: { save: "save", ordered: true } };
  static check(attrs: Attrs, where: Where): Options {
    const { table = "", "max-files": count } = attrs;
    const no = (why: string): never => {
      throw new Error(`<wcs-server-uploads table="${table}">: ${why}`);
    };
    // (with what is added to it, it is still one that PostgreSQL does not cut off)
    if (!NAME.test(table) || table.length > 50) no("table= is a name of 50 letters at most");
    // (a column has one type; what has the owner in access.shape may be either)
    const owner = where.fields.get("owner")?.kinds ?? [];
    if (owner.length !== 1) no("owner is t.text(…) or t.integer() in access.shape: a column holds one of them");
    const inner: Attrs = {
      "url-env": attrs["url-env"],
      table,
      columns: `id text not null references "${table}_content" (id), name text not null, size integer not null, at integer not null, owner ${owner[0]}`,
      ...(where.room === null ? {} : { "room-column": "room" }),
    };
    const own = {
      ...where,
      fields: new Map([["id", field(false, "text")], ["name", field(false, "text")], ["size", field(false, "integer")], ["at", field(false, "integer")], ["owner", field(true, owner[0]!)]]),
    };
    const { link } = Postgres.check(inner, own);
    return {
      accept: accepted(attrs.accept, no),
      count: amount(count, 1000, no, "max-files"),
      ...sizes(attrs, no),
      link,
      table,
      bucket: shared(link, attrs["bucket-env"], no),
      inner,
      where: own,
      no,
    };
  }
  static async sql(attrs: Attrs, where: Where): Promise<string[]> {
    const { link, table, bucket, inner, where: own, no } = BucketUploads.check(attrs, where),
      ledger = await new Ledger(link, table, bucket).sql(no),
      [{ there, refers }] = (await link.query(
        `SELECT to_regclass($1) IS NOT NULL AS there, EXISTS (SELECT 1 FROM pg_constraint WHERE contype = 'f' AND conrelid = to_regclass($1) AND confrelid = to_regclass($2) AND confupdtype IN ('a', 'r')
          AND conkey = ARRAY(SELECT attnum FROM pg_attribute WHERE attrelid = conrelid AND attname = 'id') AND confkey = ARRAY(SELECT attnum FROM pg_attribute WHERE attrelid = confrelid AND attname = 'id')) AS refers`,
        [`"${table}"`, `"${table}_content"`],
      )) as [any];
    // (without it, or if it followed a change of the id, the content of a file in the list could be cleared away)
    if (there && !refers) no(`"id" has to refer to the other table, and not to follow it (ON UPDATE CASCADE): ALTER TABLE "${table}" ADD FOREIGN KEY (id) REFERENCES "${table}_content" (id)`);
    return [...ledger, ...(await Postgres.sql(inner, own))];
  }
  static async start(attrs: Attrs, where: Where): Promise<void> {
    const { link, table, bucket, inner, where: own, no } = BucketUploads.check(attrs, where),
      ledger = new Ledger(link, table, bucket);
    await settle(`<wcs-server-uploads table="${table}">`, { table: await BucketUploads.sql(attrs, where), indexes: [], notes: [] }, where.develop ? (sql) => link.make(sql) : null, no);
    await Postgres.start(inner, own);
    await ledger.attempt().catch((e) => no(e.message));
    await ledger.watch();
  }
  static rooms(attrs: Attrs, where: Where): Promise<string[]> {
    const { inner, where: own } = BucketUploads.check(attrs, where);
    return Postgres.rooms(inner, own);
  }

  readonly ready: Promise<void>;
  private readonly o: Options;
  private readonly room: string | null;
  private readonly ledger: Ledger;
  private readonly rows: Postgres;
  /** Counted, and not in the list yet. */
  private readonly coming = new Map<string, Row>();
  /** Taken off the list by the last change, which may be taken back. */
  private readonly gone = new Map<string, Row>();
  constructor(
    attrs: Attrs,
    private readonly where: Here,
  ) {
    super();
    this.o = BucketUploads.check(attrs, where);
    this.room = where.room;
    this.ledger = new Ledger(this.o.link, this.o.table, this.o.bucket);
    this.rows = new Postgres(this.o.inner, { ...where, ...this.o.where, room: where.room, bound: { rows: where.bound.files! } });
    this.rows.addEventListener("wcs-server:rows", () => {
      this.look();
      this.tell("files", this.files);
    });
    this.ready = this.rows.ready.then(() => this.look());
    this.ready.catch(() => {});
  }
  private look(): void {
    this.all = new Map(this.rows.rows.map((r) => [r.id, { ...r, type: typeOf(r.name) }]));
  }
  protected find(r: Row): Found {
    return {
      size: r.size,
      // (what is under an id never changes)
      etag: `"${r.id}"`,
      sound: true,
      body: async () => {
        try {
          const got = await this.ledger.get(this.room, r.id);
          if (got?.size === r.size) return got.body;
          await got?.body?.cancel();
          console.error(`<wcs-server-uploads>: ${r.id}: ${got ? `${got.size} bytes, not ${r.size}` : "not in the bucket"}`);
        } catch (e: any) {
          console.error(e.message);
        }
        return null;
      },
    };
  }
  protected take(req: Request, user: User): Promise<Response> {
    return takeIn(req, user, this.o, this, this.where);
  }
  async begin(row: Row): Promise<boolean> {
    if (!(await this.ledger.begin(this.room, row.id, row.size, this.o.count, this.o.total))) return false;
    this.coming.set(row.id, row);
    return true;
  }
  put(row: Row, body: Uint8Array): Promise<void> {
    return this.ledger.put(this.room, row.id, body);
  }
  async end(rows: Row[]): Promise<void> {
    for (const { id } of rows) this.coming.delete(id);
    // (should its row come after all, the foreign key refuses it once it is cleared away)
    await this.ledger.leaving(rows.map((r) => r.id).filter((id) => !this.all.has(id) && !this.gone.has(id))).catch((e) => console.error(e.message));
  }
  /** `undo`: the change was not saved elsewhere, so what it did to the files is taken back. */
  async save({ put, del }: RowChanges, undo: boolean): Promise<void> {
    if (!undo) this.gone.clear();
    const fresh: string[] = [],
      changed = put.map(({ row, was }) => {
        // a file comes in through `url` only: a row alone makes none
        const mine = this.all.get(row.id),
          from: any = mine ?? this.coming.get(row.id) ?? (undo ? this.gone.get(row.id) : undefined);
        if (!from) throw was ? stale() : refused("no file");
        onlyNamed(row, from);
        if (!mine) fresh.push(row.id);
        return { row: kept({ ...from, name: row.name }), was: was && kept({ ...from, name: was.name }) };
      }),
      ids = del.map((d) => d.key as string),
      lost = ids.flatMap((id) => this.all.get(id) ?? []);
    if (lost.length < ids.length) throw stale();
    try {
      // (first when to look, then the change: whatever happens in between, somebody looks)
      await this.ledger.leaving(ids);
      if (undo) await this.ledger.staying(fresh);
      await this.rows.save({ put: changed, del: lost.map((r) => ({ key: r.id, was: kept(r) })) });
    } catch (e: any) {
      this.look();
      // (unless another server has removed them)
      await this.ledger.staying(ids.filter((id) => this.all.has(id))).catch((x) => console.error(x.message));
      throw e.stale || e.reason ? e : refused("unavailable", e.message);
    }
    for (const r of lost) this.gone.set(r.id, r);
    this.look();
    await this.ledger.listed(fresh).catch((x) => console.error(x.message));
  }
  close(): void {
    this.rows.close();
  }
}
