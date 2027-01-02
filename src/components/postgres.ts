import type { Joint, Query, RowChanges } from "@wcstack/state/hub";
import { type Attrs, declare, type Here, refused, stale, type Where } from "../base.js";
import { added, coding, type Column, filled, fitting, holding, indexesOf, keysOf, type Lacking, missing, named, settle, type Spec } from "../tables.js";
import { columnsAt, indexesAt, isKey, type Link, type Run, Shared } from "./links.js";

/** The types of `columns=`, and what a column that is there may be. */
const TYPES: Record<string, { is: string; there: RegExp }> = {
  text: { is: "text", there: /^(text|character varying(\(\d+\))?)$/ },
  integer: { is: "bigint", there: /^(smallint|integer|bigint)$/ },
  real: { is: "double precision", there: /^(real|double precision)$/ },
  boolean: { is: "boolean", there: /^boolean$/ },
};
/** The order the rows came in: PostgreSQL has none of its own. */
const AT = "wcs_at",
  /** (of a row on its way in) */
  NTH = "wcs_n",
  AS_CAME = `"${AT}" bigint GENERATED ALWAYS AS IDENTITY`;
/** PostgreSQL cuts a longer name off, and says nothing. */
const LONGEST = 63;
const q = (name: string): string => `"${name}"`;
const typeOf = (c: Column): (typeof TYPES)[string] => TYPES[c.type.toLowerCase()]!;

interface Options extends Spec {
  link: Link;
  /** What `start` found out: whether the rows know when they came, and whether a change of one may change others (a trigger, a cascade). */
  found: { ordered: boolean; restless: boolean };
  no(why: string): never;
}
/** A row, and where it is among the others: when it came, or its key. */
interface Held {
  row: any;
  at: number | string;
}
const before = (a: Held, b: Held): number => (typeof a.at === "number" ? a.at - (b.at as number) : Buffer.compare(Buffer.from(a.at), Buffer.from(b.at as string)));

const nameOf = ({ table, room }: Spec, x: string[]): string => [table, ...(room === undefined || x[0] === room ? [] : [room]), ...x].join("_");
/** The SQL that makes the table what the tag says, as `lacking` of tables.ts. */
async function lacking({ link, no, found, ...spec }: Options, { fields }: Where): Promise<Lacking> {
  const { table, columns, room } = spec,
    keys = keysOf(spec).reverse(),
    name = q(table),
    list = (names: string[]): string => names.map(q).join(", "),
    made = (c: Column): string => `${q(c.name)} ${typeOf(c).is}${typeOf(c) === TYPES.text ? ' COLLATE "C"' : ""} ${c.rest}`.trim();
  const [has, unique] = await Promise.all([columnsAt(link, table), indexesAt(link, table)]);
  // (the room first, the key last: as the queries filter and sort; and the empty ones first, as they ask for them)
  const indexes = spec.indexes
    .map((x) => (room === undefined ? x : [room, ...x]))
    .filter((x) => !unique.some((u) => u.whole && x.every((n, i) => u.names[i] === n)))
    .map((x) => `CREATE INDEX ${q(nameOf(spec, x))} ON ${name} (${[...x, spec.key].map((n) => (n === room ? q(n) : `${q(n)} NULLS FIRST`)).join(", ")})`);
  if (!has.length) {
    const all = [...columns.map(made), ...(room === undefined ? [] : [`${q(room)} text not null`]), AS_CAME];
    return { table: [`CREATE TABLE ${name} (${all.join(", ")}, PRIMARY KEY (${list(keys)}))`], indexes, notes: [] };
  }
  const by = new Map(has.map((h) => [h.name, h]));
  const type = room !== undefined && by.get(room)?.type;
  if (type && !TYPES.text!.there.test(type)) no(`its column "${room}" is ${type}: the name of a room is a text`);
  if (!isKey(keys, has, unique))
    no(`it needs the key (${keys}): ALTER TABLE ${name} ADD PRIMARY KEY (${list(keys)}), or a unique index of just these. None may be null, nor have a collation for which two texts are the same`);
  for (const c of columns) {
    const h = by.get(c.name);
    if (!h) continue;
    if (!typeOf(c).there.test(h.type)) no(`its column "${c.name}" is ${h.type}, and columns= says ${c.type}`);
    if (h.worked || h.own === "a") no(`its column "${c.name}" is one that the database fills in: leave it out of columns=`);
  }
  const { fresh, bare } = added(spec, has.map((h) => ({ name: h.name, must: h.must && !h.other && !h.own })), fields, no);
  if (bare && (await link.query(`SELECT 1 FROM ${name} LIMIT 1`)).length) no(missing(bare));
  const notes: string[] = [];
  for (const c of columns) {
    const h = by.get(c.name),
      lost = h && ([["not null", h.must], ["default", h.other], ["check", h.rules.includes("c")], ["references", h.rules.includes("f")]] as const).find(([word, is]) => !is && new RegExp(`\\b${word.replace(" ", "\\s+")}\\b`, "i").test(c.rest));
    if (lost) notes.push(`its column "${c.name}" has no "${lost[0]}", which columns= says`);
  }
  const at = by.get(AT);
  found.ordered = at?.type === "bigint" && at.must && !!(at.own || at.other);
  // (its own triggers, and those that a foreign key with a cascade is)
  const [t] = await link.query("SELECT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = to_regclass($1) AND NOT tgisinternal) OR EXISTS (SELECT 1 FROM pg_constraint WHERE confrelid = to_regclass($1) AND (confdeltype IN ('c', 'n', 'd') OR confupdtype IN ('c', 'n', 'd'))) AS restless", [name]);
  found.restless = t.restless;
  if (!found.ordered) notes.push(`its rows come in the order of "${spec.key}"; for the order they were made in: ALTER TABLE ${name} ADD COLUMN ${AS_CAME}`);
  return { table: fresh.map((c) => `ALTER TABLE ${name} ADD COLUMN ${made(c)}`), indexes, notes };
}

const joints = new WeakMap<Link, Joint>();
function jointOf(link: Link): Joint {
  let joint = joints.get(link);
  if (!joint) joints.set(link, (joint = { save: (all) => Postgres.saveAll(all) }));
  return joint;
}

/**
 * `<wcs-server-postgres database-env table key columns index room-column shared>`: `<wcs-server-sqlite>` for an app that several servers run.
 * What one of them saves the others hear of at once.
 */
export class Postgres extends Shared {
  static readonly attributes = ["database-env", "table", "key", "columns", "index", "room-column", "shared"];
  static readonly wcBindable = declare(["rows"], ["rows"]);
  // (`ordered`: where a row is is the database's to say, for all servers alike)
  static readonly tables = { rows: { find: "find", get: "get", save: "save", together: "joint", ordered: true } };

  static check(attrs: Attrs, where: Where): Options {
    const { table = "", key = "id", columns = "", index = "", "room-column": room } = attrs;
    const no = (why: string): never => {
      throw new Error(`<wcs-server-postgres table="${table}">: ${why}`);
    };
    const spec = named({ table, key, columns: filled(columns, where.fields, no), indexes: indexesOf(index), room }, attrs, where, no);
    for (const n of [table, ...spec.columns.map((c) => c.name), ...(room === undefined ? [] : [room]), ...spec.indexes.map((x) => nameOf(spec, x))]) {
      if (n.length > LONGEST) no(`"${n}" is longer than a name may be in PostgreSQL (${LONGEST})`);
      if (n === AT || n === NTH) no(`"${n}" is this tag's own`);
    }
    for (const c of spec.columns) {
      if (!Object.hasOwn(TYPES, c.type.toLowerCase())) no(`"${c.name} ${c.type}": a column is ${Object.keys(TYPES).join(", ")}`);
      if (c.type.toLowerCase() === "integer" && where.fields.get(c.name)?.kinds.includes("number")) no(`"${c.name}" is integer, and access.shape says number: real`);
    }
    holding(spec, where.fields, no);
    const link = where.links.of(attrs["database-env"], no);
    return { ...spec, link, found: link.found(table), no };
  }
  static async sql(attrs: Attrs, where: Where): Promise<string[]> {
    const { table, indexes } = await lacking(Postgres.check(attrs, where), where);
    return [...table, ...indexes];
  }
  /** The table is the app's own: only `dev` makes one. */
  static async start(attrs: Attrs, where: Where): Promise<void> {
    const o = Postgres.check(attrs, where);
    await settle(`<wcs-server-postgres table="${o.table}">`, await lacking(o, where), where.develop ? (sql) => o.link.make(sql) : null, o.no);
  }
  static async rooms(attrs: Attrs, where: Where): Promise<string[]> {
    const { link, table, room } = Postgres.check(attrs, where);
    return room === undefined ? [] : (await link.query(`SELECT DISTINCT ${q(room)} AS room FROM ${q(table)}`)).map((r) => String(r.room));
  }

  private readonly o: Options;
  private readonly columns: Column[];
  private readonly code: ReturnType<typeof coding>;
  private readonly names: string;
  /** (then the pages ask for what they need, and it is never read whole) */
  private readonly windowed: boolean;
  private held: Held[] = [];
  /** What saves one change of several of its tables at once. */
  readonly joint: Joint;
  constructor(attrs: Attrs, where: Here) {
    const o = Postgres.check(attrs, where);
    super(o.link, o.table, o.room === undefined ? null : where.room);
    this.o = o;
    this.joint = jointOf(o.link);
    this.columns = o.columns;
    this.code = coding(o.columns, where.fields, Boolean);
    this.names = o.columns.map((c) => q(c.name)).join(", ");
    this.windowed = where.hub.isTable(where.bound.rows!);
  }
  protected async begin(): Promise<void> {
    if (!this.windowed) await this.read();
  }
  /** Another server wrote, or another room here with the same rows. */
  protected async look(): Promise<void> {
    if (this.windowed) return this.tell("rows");
    const was = JSON.stringify(this.held);
    await this.read();
    if (!this.closed && JSON.stringify(this.held) !== was) this.tell("rows", this.rows);
  }
  /** `WHERE` of this room's rows: each room reads and writes its own only, whatever key a page sends. */
  private mine(args: unknown[]): string {
    return this.room === null ? "TRUE" : `${q(this.o.room!)} = $${args.push(this.room)}`;
  }
  private out(r: any): any {
    // (left out, it would be empty after the next change of the row)
    const odd = this.columns.find((c) => typeof r[c.name] !== "boolean" && typeOf(c) !== TYPES.text && r[c.name] !== null && !Number.isFinite(r[c.name]));
    if (odd) throw new Error(`table "${this.table}": "${odd.name}" of the row "${r[this.o.key]}" is a number the state cannot hold`);
    return this.code.out(r);
  }
  private hold(r: any): Held {
    return { row: this.out(r), at: this.o.found.ordered ? r[AT] : r[this.o.key] };
  }
  private readonly read = async (): Promise<void> => {
    const args: unknown[] = [],
      { key, columns } = this.o,
      text = columns.find((c) => c.name === key)!.type.toLowerCase() === "text",
      sort = this.o.found.ordered ? q(AT) : q(key) + (text ? ' COLLATE "C"' : "");
    const rows = await this.o.link.query(`SELECT ${this.names}${this.o.found.ordered ? `, ${q(AT)}` : ""} FROM ${q(this.table)} WHERE ${this.mine(args)} ORDER BY ${sort}`, args);
    this.held = rows.map((r) => this.hold(r));
  };
  get rows(): any[] {
    return this.held.map((h) => ({ ...h.row }));
  }
  async get(keys: any[]): Promise<any[]> {
    const args: unknown[] = [keys];
    return (await this.o.link.query(`SELECT ${this.names} FROM ${q(this.table)} WHERE ${q(this.o.key)} = ANY($1) AND ${this.mine(args)}`, args)).map((r) => this.out(r));
  }
  /** The names in the query are the shape's (the hub made it); its values are bound, never part of the text. */
  async find({ where, order, offset, limit }: Query, total: boolean): Promise<{ rows: any[]; total: number | null }> {
    const { link, key } = this.o,
      args: unknown[] = [],
      test = {
        is: (f: string, v: string) => `${f} = ${v}`,
        // (as the database sees letters: with "C", the collation of the columns `dev` makes, only A to Z have a small one)
        contains: (f: string, v: string) => `strpos(lower(${f} COLLATE "default"), lower(${v}::text COLLATE "default")) > 0`,
        from: (f: string, v: string) => `${f} >= ${v}`,
        to: (f: string, v: string) => `${f} <= ${v}`,
      };
    const from = `FROM ${q(this.table)} WHERE ${[this.mine(args), ...where.map(([f, how, v]) => (v === null ? `${q(f)} IS NULL` : test[how](q(f), `$${args.push(v)}`)))].join(" AND ")}`,
      by = (f: string, down: boolean): string => `${q(f)} ${down ? "DESC NULLS LAST" : "ASC NULLS FIRST"}`,
      // (the key last, so that a page of the list has no row twice)
      sort = order.length ? [...order.map(([f, down]) => by(f, down)), by(key, order.at(-1)![1])].join(", ") : q(this.o.found.ordered ? AT : key);
    const counted = total ? link.query(`SELECT count(*) AS n ${from}`, [...args]) : null;
    const [rows, n] = await Promise.all([link.query(`SELECT ${this.names} ${from} ORDER BY ${sort} LIMIT $${args.push(limit)} OFFSET $${args.push(offset)}`, args), counted]);
    return { rows: rows.map((r) => this.out(r)), total: n && n[0].n };
  }
  save(changes: RowChanges): Promise<void> {
    return Postgres.saveAll([{ core: this, changes }]);
  }
  /** All of it or nothing, in one transaction. */
  static async saveAll(saves: { core: Postgres; changes: RowChanges }[]): Promise<void> {
    for (const { core, changes } of saves) for (const { row } of changes.put) fitting(row, core.columns);
    const cores = saves.map(({ core }) => core),
      { link } = cores[0]!.o;
    const work = async (): Promise<void> => {
      const held = cores.map((c) => new Map(c.held.map((h) => [h.row[c.o.key], h])));
      try {
        await link.together(cores, async (run) => {
          // (the tables in one order, so that two servers do not wait for each other)
          for (const { core, changes } of [...saves].sort((a, b) => (a.core.table < b.core.table ? -1 : 1))) await core.lock(run, changes);
          // (a row that another's refers to, in a table before: it goes after it, and comes before it)
          for (const [i, { core, changes }] of [...saves.entries()].reverse()) await core.remove(run, changes, held[i]!);
          for (const [i, { core, changes }] of saves.entries()) await core.put(run, changes, held[i]!);
        });
      } catch (e: any) {
        if (e.stale) await Promise.all(cores.map((c) => c.windowed || c.read()));
        throw e;
      }
      for (const [i, c] of cores.entries()) {
        // (another server's row that came in after this one may have been heard of before)
        if (!c.windowed) c.held = [...held[i]!.values()].sort(before);
        if (c.o.found.restless) c.changed(false);
      }
    };
    await cores.reduce((then, c) => () => c.turn(then), work)();
  }
  /** What is there is as it was, and stays so until the end: nobody else writes in between. */
  async lock(run: Run, { put, del }: RowChanges): Promise<void> {
    const { key } = this.o,
      was = new Map<any, any>([...del.map((d) => [d.key, d.was] as const), ...put.map((p) => [p.row[key], p.was] as const)]),
      args: unknown[] = [[...was.keys()]];
    // (in one order, as the tables)
    const { rows } = await run(`SELECT ${this.names} FROM ${q(this.table)} WHERE ${q(key)} = ANY($1) AND ${this.mine(args)} ORDER BY ${q(key)} FOR UPDATE`, args),
      there = new Map(rows.map((r) => [r[key], r]));
    for (const [k, w] of was) if (JSON.stringify(there.has(k) && this.code.in(there.get(k))) !== JSON.stringify(!!w && this.code.in(w))) throw stale();
  }
  async remove(run: Run, { del }: RowChanges, now: Map<any, Held>): Promise<void> {
    if (!del.length) return;
    const key = q(this.o.key),
      a: unknown[] = [del.map((d) => d.key)];
    const { rows } = await run(`DELETE FROM ${q(this.table)} WHERE ${key} = ANY($1) AND ${this.mine(a)} RETURNING ${key}`, a);
    if (rows.length !== del.length) throw refused("constraint", `a trigger of "${this.table}" keeps a row that was removed`);
    for (const d of del) now.delete(d.key);
  }
  async put(run: Run, { put }: RowChanges, now: Map<any, Held>): Promise<void> {
    const { key } = this.o,
      table = q(this.table),
      at = this.columns.findIndex((c) => c.name === key),
      as = `AS x (${this.columns.map((c) => `${q(c.name)} ${typeOf(c).is}`).join(", ")}, ${NTH} bigint)`,
      json = (rows: any[][]): string => JSON.stringify(rows.map((r, i) => ({ ...Object.fromEntries(this.columns.map((c, k) => [c.name, r[k]])), [NTH]: i })));
    const back = this.columns.map((c) => `t.${q(c.name)}`).join(", ") + (this.o.found.ordered ? `, t.${q(AT)}` : "");
    /** (a column, or a trigger, may make something else of it) */
    const written = (given: any[][], rows: any[]): void => {
      const kept = new Map(rows.map((r) => [r[key], r]));
      for (const g of given) {
        const r = kept.get(g[at]),
          other = this.columns.find((c, i) => r?.[c.name] !== g[i]);
        if (other) throw refused("constraint", `"${other.name}" would not be kept as it is (${other.type})`);
        now.set(g[at], this.hold(r));
      }
    };
    const given = (fresh: boolean): any[][] => put.filter((p) => !p.was === fresh).map((p) => this.code.in(p.row)),
      old = given(false),
      fresh = given(true);
    if (old.length && this.columns.length > 1) {
      const a: unknown[] = [json(old)],
        set = this.columns.filter((c) => c.name !== key).map((c) => `${q(c.name)} = x.${q(c.name)}`);
      written(old, (await run(`UPDATE ${table} AS t SET ${set.join(", ")} FROM jsonb_to_recordset($1::jsonb) ${as} WHERE t.${q(key)} = x.${q(key)} AND ${this.mine(a)} RETURNING ${back}`, a)).rows);
    }
    if (fresh.length) {
      const a: unknown[] = [json(fresh)],
        [room, value] = this.room === null ? ["", ""] : [`, ${q(this.o.room!)}`, `, $${a.push(this.room)}`];
      const { rows } = await run(
        `INSERT INTO ${table} AS t (${this.names}${room}) SELECT ${this.columns.map((c) => `x.${q(c.name)}`).join(", ")}${value} FROM jsonb_to_recordset($1::jsonb) ${as} ORDER BY x.${NTH} ON CONFLICT (${keysOf(this.o).map(q).join(", ")}) DO NOTHING RETURNING ${back}`,
        a,
      );
      // (another server's came in this moment)
      if (rows.length !== fresh.length) throw stale();
      written(fresh, rows);
    }
  }
}
