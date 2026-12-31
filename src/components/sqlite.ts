import { existsSync } from "node:fs";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import type { Query, RowChanges } from "@wcstack/state/hub";
import { type Attrs, amount, Component, declare, type Here, refused, stale, type Where } from "../base.js";
import { place } from "../place.js";
import { type Column, columnsOf, holding, indexesOf, keysOf, lacking, named, type Spec } from "../tables.js";
import { type Joined, join, nobody, together } from "./database.js";

interface Options extends Spec {
  file: string;
  poll: number;
  no(why: string): never;
}
interface Statements {
  all: StatementSync;
  one: StatementSync;
  put: StatementSync;
  del: StatementSync;
  /** What pages asked, by its text. */
  asked: Map<string, StatementSync>;
}
/** Whether SQLite keeps it as it is: a NUL ends a text, half a character is none. (What a page sends is looked at before; this is for the server's own.) */
const whole = (v: unknown): boolean => typeof v !== "string" || (!v.includes("\0") && v.isWellFormed());

/**
 * `<wcs-server-sqlite path table key columns index room-column shared poll>`: `rows` is the table, saved row by row before anyone sees a
 * change. Bound to a list of `$remote.windows` it is never read whole.
 */
export class Sqlite extends Component {
  static readonly attributes = ["path", "table", "key", "columns", "index", "poll", "room-column", "shared"];
  static readonly wcBindable = declare(["rows"], ["rows"]);
  static readonly tables = { rows: { find: "find", get: "get", save: "save" } };

  static check(attrs: Attrs, where: Where): Options {
    const { path, table = "", key = "id", columns = "", index = "", poll, "room-column": room, shared } = attrs;
    const no = (why: string): never => {
      throw new Error(`<wcs-server-sqlite table="${table}">: ${why}`);
    };
    if (where.room !== null && room === undefined && shared === undefined) no("every room would have every row: room-column, or shared");
    if (room !== undefined && where.room === null) no("room-column: this app has no rooms");
    if (room !== undefined && shared !== undefined) no("room-column or shared, not both");
    const spec = named({ table, key, columns: columnsOf(columns), indexes: indexesOf(index), room }, no);
    if (room !== undefined && spec.columns.some((c) => c.name === room)) no(`"${room}" is the room's: not in columns=`);
    holding(spec, where.fields, no);
    return { ...spec, file: place(path, where, null, false, no), poll: amount(poll, 500, no, "poll"), no };
  }
  /** What the table lacks; in a file that is not there, all of it. */
  static sql(attrs: Attrs, where: Where): string[] {
    const { table, indexes } = Sqlite.lacking(attrs, where);
    // (with it, who reads does not wait for who writes)
    return [...(existsSync(Sqlite.check(attrs, where).file) ? [] : ["PRAGMA journal_mode = WAL"]), ...table, ...indexes];
  }
  private static lacking(attrs: Attrs, where: Where): ReturnType<typeof lacking> {
    const o = Sqlite.check(attrs, where),
      db = new DatabaseSync(existsSync(o.file) ? o.file : ":memory:");
    try {
      return lacking(db, o, o.no, where.fields);
    } finally {
      db.close();
    }
  }
  /** The table is the app's own: only `dev` makes one. */
  static start(attrs: Attrs, where: Where): void {
    const o = Sqlite.check(attrs, where),
      { table, indexes, notes } = Sqlite.lacking(attrs, where);
    for (const n of notes) console.warn(`<wcs-server-sqlite table="${o.table}">: ${n}`);
    if (!where.develop) {
      if (table.length) o.no(`the table is not as server.html says. Nothing was changed; this would make it so:\n  ${[...table, ...indexes].join(";\n  ")};`);
      for (const i of indexes) console.warn(`<wcs-server-sqlite table="${o.table}">: there is no such index: ${i};`);
      return;
    }
    const c = join(`make ${o.file}`, o.file, nobody, 60_000, () => ({ own: null }));
    try {
      for (const q of [...table, ...indexes]) {
        c.db.exec(q);
        console.info(`${attrs.path}: ${q}`);
      }
    } finally {
      c.leave(nobody);
    }
  }
  static rooms(attrs: Attrs, where: Where): string[] {
    const o = Sqlite.check(attrs, where);
    if (o.room === undefined) return [];
    const db = new DatabaseSync(o.file, { timeout: 1000 });
    try {
      return db.prepare(`SELECT DISTINCT ${o.room} AS room FROM ${o.table}`).all().map((r) => String(r.room));
    } finally {
      db.close();
    }
  }

  private readonly columns: (Column & { maybe: boolean })[];
  private readonly key: string;
  /** (then the pages ask for what they need, and it is never read whole) */
  private readonly windowed: boolean;
  /** The room, for the queries that ask for it. */
  private readonly mine: string[];
  private readonly from: string;
  private readonly file: Joined<Statements>;
  constructor(attrs: Attrs, where: Here) {
    super();
    const o = Sqlite.check(attrs, where),
      { table, key, columns, room } = o,
      names = columns.map((c) => c.name),
      all = room === undefined ? names : [...names, room];
    this.columns = columns.map((c) => ({ ...c, maybe: where.fields.get(c.name)?.maybe ?? false }));
    this.windowed = where.hub.isTable(where.bound.rows!);
    this.key = key;
    this.mine = room === undefined ? [] : [where.room!];
    // one table for every room: each reads and writes its own rows only, whatever key a page sends
    this.from = `FROM ${table} WHERE ${room === undefined ? "1" : `${room} = ?`}`;
    const same = JSON.stringify([o.file, table, key, attrs.columns, room, o.poll]);
    this.file = join(same, o.file, this, o.poll, (db) => ({
      own: {
        asked: new Map(),
        all: db.prepare(`SELECT ${names} ${this.from} ORDER BY rowid`),
        one: db.prepare(`SELECT ${names} ${this.from} AND ${key} = ?`),
        put: db.prepare(
          `INSERT INTO ${table} (${all}) VALUES (${all.map(() => "?")}) ON CONFLICT (${keysOf(o)}) DO UPDATE SET ${names.map((n) => `${n} = excluded.${n}`)}`,
        ),
        del: db.prepare(`DELETE ${this.from} AND ${key} = ?`),
      },
    }));
  }
  changed(): void {
    this.tell("rows", this.windowed ? undefined : this.rows);
  }
  private out(r: any): any {
    return Object.fromEntries(this.columns.map((c) => [c.name, c.flag && !(c.maybe && r[c.name] === null) ? !!r[c.name] : r[c.name]]));
  }
  private in(r: any): any[] {
    return this.columns.map((c) => (c.flag && !(c.maybe && r[c.name] == null) ? +!!r[c.name] : (r[c.name] ?? null)));
  }
  get rows(): any[] {
    return this.file.own.all.all(...this.mine).map((r) => this.out(r));
  }
  get(keys: any[]): any[] {
    return keys.flatMap((k) => {
      const r = this.file.own.one.get(...this.mine, k);
      return r ? [this.out(r)] : [];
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
    return { rows: rows.map((r) => this.out(r)), total: total ? (this.asked(`SELECT count(*) AS n ${this.from}${filter}`).get(...args)!.n as number) : null };
  }
  private asked(sql: string): StatementSync {
    const { asked } = this.file.own;
    let s = asked.get(sql);
    if (!s) {
      if (asked.size > 200) asked.clear();
      asked.set(sql, (s = this.file.db.prepare(sql)));
    }
    return s;
  }
  save({ put, del }: RowChanges): void {
    for (const { row } of put) {
      if (this.columns.some((c) => !whole(row[c.name]))) throw refused("constraint");
      const lost = Object.keys(row).find((k) => row[k] !== undefined && !this.columns.some((c) => c.name === k));
      if (lost !== undefined) throw refused("constraint", `a row has "${lost}", and columns= has not`);
    }
    const { one, put: insert, del: remove } = this.file.own;
    // (what is compared here is what is replaced: nobody else writes in between)
    const check = (key: any, was: any): void => {
      const now = one.get(...this.mine, key);
      if (JSON.stringify(now && this.in(now)) !== JSON.stringify(was && this.in(was))) throw stale();
    };
    together(this.file.db, () => {
      for (const { key, was } of del) {
        check(key, was);
        remove.run(...this.mine, key as any);
      }
      for (const { row, was } of put) {
        check(row[this.key], was);
        const given = this.in(row);
        insert.run(...given, ...this.mine);
        // (a column may make something else of it: 5 is "5.0" in one of text)
        const kept = one.get(...this.mine, given[this.columns.findIndex((c) => c.name === this.key)]),
          other = this.columns.find((c, i) => kept?.[c.name] !== given[i]);
        if (other) throw refused("constraint", `"${other.name}" would not be kept as it is (${other.type})`);
      }
    });
    // (its own connection does not hear of it: the other rooms of a shared table)
    if (!this.mine.length)
      for (const m of this.file.live)
        if (m !== this)
          setImmediate(() => {
            try {
              if (this.file.live.has(m)) m.changed();
            } catch (e) {
              console.error(e);
            }
          });
  }
  close(): void {
    this.file.leave(this);
  }
}
