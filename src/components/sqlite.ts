import type { Joint, Query, RowChanges } from "@wcstack/state/hub";
import { type Attrs, amount, Component, declare, type Here, refused, stale, type Where } from "../base.js";
import { coding, type Column, filled, fitting, holding, indexesOf, keysOf, type Lacking, lacking, named, settle, type Spec } from "../tables.js";
import { type Database, type Databases, type Joined, nobody, type Statement } from "./database.js";

interface Options extends Spec {
  file: string;
  poll: number;
  no(why: string): never;
}
interface Statements {
  all: Statement;
  one: Statement;
  put: Statement;
  del: Statement;
  /** What pages asked, by its text. */
  asked: Map<string, Statement>;
}

/** The tables of one database that a room has: what one change does to several of them is saved at once, by the connection of the first. */
const joints = new WeakMap<Databases, Map<string, Joint>>();
function jointOf(all: Databases, file: string): Joint {
  let of = joints.get(all);
  if (!of) joints.set(all, (of = new Map()));
  const base = all.base(file);
  let joint = of.get(base);
  if (!joint)
    of.set(
      base,
      (joint = {
        save(saves: { core: Sqlite; changes: RowChanges }[]) {
          const { db } = saves[0]!.core.file;
          for (const { core, changes } of saves) core.fits(changes);
          // (a row that another's refers to, in a table before: it goes after it, and comes before it)
          db.together(() => {
            for (const { core, changes } of [...saves].reverse()) core.write(db, { put: [], del: changes.del });
            for (const { core, changes } of saves) core.write(db, { put: changes.put, del: [] });
          });
          for (const { core } of saves) core.wrote();
        },
      }),
    );
  return joint;
}

/**
 * `<wcs-server-sqlite path table key columns index room-column shared poll>`: `rows` is the table, saved row by row before anyone sees a
 * change. Bound to a list of `$remote.windows` it is never read whole.
 */
export class Sqlite extends Component {
  static readonly attributes = ["path", "table", "key", "columns", "index", "poll", "room-column", "shared"];
  static readonly wcBindable = declare(["rows"], ["rows"]);
  static readonly tables = { rows: { find: "find", get: "get", save: "save", together: "joint" } };

  static check(attrs: Attrs, where: Where): Options {
    const { path, table = "", key = "id", columns = "", index = "", poll, "room-column": room } = attrs;
    const no = (why: string): never => {
      throw new Error(`<wcs-server-sqlite table="${table}">: ${why}`);
    };
    const spec = named({ table, key, columns: filled(columns, where.fields, no), indexes: indexesOf(index), room }, attrs, where, no);
    holding(spec, where.fields, no);
    return { ...spec, file: where.sqlite.place(path, where, no), poll: amount(poll, 500, no, "poll"), no };
  }
  /** What the table lacks; in a file that is not there, all of it. */
  static sql(attrs: Attrs, where: Where): string[] {
    const { table, indexes } = Sqlite.lacking(attrs, where);
    // (with it, who reads does not wait for who writes)
    return [...(where.sqlite.exists(Sqlite.check(attrs, where).file) ? [] : ["PRAGMA journal_mode = WAL"]), ...table, ...indexes];
  }
  private static lacking(attrs: Attrs, where: Where): Lacking {
    const o = Sqlite.check(attrs, where),
      db = where.sqlite.look(o.file);
    try {
      return lacking(db, o, o.no, where.fields);
    } finally {
      db.close();
    }
  }
  /** The table is the app's own: only `dev` makes one. */
  static start(attrs: Attrs, where: Where): Promise<void> {
    const o = Sqlite.check(attrs, where),
      make = (sql: string[]): void => {
        const c = where.sqlite.join(`make ${o.file}`, o.file, nobody, 60_000, () => ({ own: null }));
        try {
          for (const q of sql) {
            c.db.exec(q);
            where.sqlite.say(`${attrs.path}: ${q}`);
          }
        } finally {
          c.leave(nobody);
        }
      };
    return settle(`<wcs-server-sqlite table="${o.table}">`, Sqlite.lacking(attrs, where), where.develop ? make : null, o.no);
  }
  static rooms(attrs: Attrs, where: Where): string[] {
    const o = Sqlite.check(attrs, where);
    if (o.room === undefined) return [];
    const db = where.sqlite.look(o.file);
    try {
      return db.prepare(`SELECT DISTINCT ${o.room} AS room FROM ${o.table}`).all().map((r) => String(r.room));
    } finally {
      db.close();
    }
  }

  private readonly columns: Column[];
  private readonly code: ReturnType<typeof coding>;
  private readonly key: string;
  /** (then the pages ask for what they need, and it is never read whole) */
  private readonly windowed: boolean;
  /** The room, for the queries that ask for it. */
  private readonly mine: string[];
  private readonly from: string;
  private readonly table: string;
  readonly file: Joined<Statements>;
  readonly joint: Joint;
  private readonly make: (db: Database) => Statements;
  /** ... on the connection of another table of the same file. */
  private readonly there = new WeakMap<Database, Statements>();
  constructor(attrs: Attrs, where: Here) {
    super();
    const o = Sqlite.check(attrs, where),
      { table, key, columns, room } = o,
      names = columns.map((c) => c.name),
      all = room === undefined ? names : [...names, room];
    this.columns = columns;
    this.code = coding(columns, where.fields, Number);
    this.windowed = where.hub.isTable(where.bound.rows!);
    this.key = key;
    this.table = table;
    this.mine = room === undefined ? [] : [where.room!];
    // one table for every room: each reads and writes its own rows only, whatever key a page sends
    this.from = `FROM ${table} WHERE ${room === undefined ? "1" : `${room} = ?`}`;
    const same = JSON.stringify([o.file, table, key, attrs.columns, room, o.poll]);
    this.make = (db) => ({
      asked: new Map(),
      all: db.prepare(`SELECT ${names} ${this.from} ORDER BY rowid`),
      one: db.prepare(`SELECT ${names} ${this.from} AND ${key} = ?`),
      put: db.prepare(
        `INSERT INTO ${table} (${all}) VALUES (${all.map(() => "?")}) ON CONFLICT (${keysOf(o)}) DO UPDATE SET ${names.map((n) => `${n} = excluded.${n}`)}`,
      ),
      del: db.prepare(`DELETE ${this.from} AND ${key} = ?`),
    });
    this.joint = jointOf(where.sqlite, o.file);
    this.file = where.sqlite.join(same, o.file, this, o.poll, (db) => ({ own: this.make(db) }));
  }
  changed(): void {
    this.tell("rows", this.windowed ? undefined : this.rows);
  }
  get rows(): any[] {
    return this.file.own.all.all(...this.mine).map((r) => this.code.out(r));
  }
  get(keys: any[]): any[] {
    return keys.flatMap((k) => {
      const r = this.file.own.one.get(...this.mine, k);
      return r ? [this.code.out(r)] : [];
    });
  }
  /** The names in the query are the shape's (the hub made it); its values are bound, never part of the text. */
  find({ where, order, offset, limit }: Query, total: boolean): { rows: any[]; total: number | null } {
    const flags = new Set(this.columns.filter((c) => c.flag).map((c) => c.name)),
      args: any[] = [...this.mine],
      test = {
        is: (f: string) => `${f} IS ?`,
        contains: (f: string) => `instr(lower(${f}), lower(?)) > 0`,
        from: (f: string) => `${f} >= ?`,
        to: (f: string) => `${f} <= ?`,
      };
    let filter = "";
    for (const [f, how, v] of where) {
      args.push(flags.has(f) ? +v : v);
      filter += ` AND ${test[how](f)}`;
    }
    const down = (yes: boolean): string => (yes ? " DESC" : ""),
      // (the key last, so that a page of the list has no row twice)
      sort = order.length ? [...order.map(([f, d]) => f + down(d)), this.key + down(order.at(-1)![1])] : ["rowid"],
      names = this.columns.map((c) => c.name),
      rows = this.asked(`SELECT ${names} ${this.from}${filter} ORDER BY ${sort} LIMIT ? OFFSET ?`).all(...args, limit, offset);
    return { rows: rows.map((r) => this.code.out(r)), total: total ? (this.asked(`SELECT count(*) AS n ${this.from}${filter}`).get(...args)!.n as number) : null };
  }
  private asked(sql: string): Statement {
    const { asked } = this.file.own;
    let s = asked.get(sql);
    if (!s) {
      if (asked.size > 200) asked.clear();
      asked.set(sql, (s = this.file.db.prepare(sql)));
    }
    return s;
  }
  save(changes: RowChanges): void {
    this.fits(changes);
    const { db } = this.file;
    db.together(() => this.write(db, changes));
    this.wrote();
  }
  fits({ put }: RowChanges): void {
    for (const { row } of put) fitting(row, this.columns);
  }
  /** In a transaction of `db`. */
  write(db: Database, { put, del }: RowChanges): void {
    let on = db === this.file.db ? this.file.own : this.there.get(db);
    if (!on) this.there.set(db, (on = this.make(db)));
    const { one, put: insert, del: remove } = on;
    // (what is compared here is what is replaced: nobody else writes in between)
    const check = (key: any, was: any): void => {
      const now = one.get(...this.mine, key);
      if (JSON.stringify(now && this.code.in(now)) !== JSON.stringify(was && this.code.in(was))) throw stale();
    };
    for (const { key, was } of del) {
      check(key, was);
      remove.run(...this.mine, key as any);
    }
    for (const { row, was } of put) {
      check(row[this.key], was);
      const given = this.code.in(row);
      insert.run(...given, ...this.mine);
      // (a column may make something else of it: 5 is "5.0" in one of text)
      const kept = one.get(...this.mine, given[this.columns.findIndex((c) => c.name === this.key)]),
        other = this.columns.find((c, i) => kept?.[c.name] !== given[i]);
      if (other) throw refused("constraint", `"${other.name}" would not be kept as it is (${other.type})`);
    }
  }
  /** The others hear of it. */
  wrote(): void {
    // (its own connection does not hear of it: the other rooms of a shared table, and another list of the same rows)
    for (const m of this.file.near())
      if (m !== this && m instanceof Sqlite && m.table === this.table && (!this.mine.length || !m.mine.length || m.mine[0] === this.mine[0]))
        setImmediate(() => {
          try {
            if (m.file.live.has(m)) m.changed();
          } catch (e) {
            console.error(e);
          }
        });
  }
  close(): void {
    this.file.leave(this);
  }
}
