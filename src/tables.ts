/** What `columns=` and `index=` say, and what a table that is there still lacks of it. */
import type { DatabaseSync } from "node:sqlite";
import { NAME } from "./base.js";

export interface Column {
  name: string;
  type: string;
  /** What SQL says of it besides: `not null default 0`. */
  rest: string;
  flag: boolean;
}
export interface Spec {
  table: string;
  key: string;
  columns: Column[];
  indexes: string[][];
  /** The column with the room's name. */
  room: string | undefined;
}
/** `columns="id text, done boolean, n integer check(n in (1, 2))"`. */
export const columnsOf = (text: string): Column[] =>
  text.split(/,(?![^(]*\))/).map((c) => {
    const [name = "", type = "", ...rest] = c.trim().split(/\s+/);
    return { name, type, rest: rest.join(" "), flag: type.toLowerCase() === "boolean" };
  });
/** `index="name; kind, name"`. */
export const indexesOf = (text: string): string[][] =>
  text
    .split(";")
    .filter((x) => x.trim())
    .map((x) => x.split(",").map((n) => n.trim()));
/** The names go into SQL as they are, so each has to be one. */
export function named(spec: Spec, no: (why: string) => never): Spec {
  const all = [spec.table, spec.key, ...(spec.room === undefined ? [] : [spec.room]), ...spec.columns.map((c) => c.name), ...spec.indexes.flat()];
  for (const n of all) if (!NAME.test(n ?? "")) no(`"${n}" is not a name`);
  if (!spec.columns.some((c) => c.name === spec.key)) no(`columns= has no "${spec.key}", the key`);
  return spec;
}
/** (a key is one room's: that another room has the same is neither in its way nor told) */
export const keysOf = ({ key, room }: Spec): string[] => (room === undefined ? [key] : [key, room]);

const kind = (type: string): string => {
  const t = type.toLowerCase();
  return /int/.test(t) ? "integer" : /char|clob|text/.test(t) ? "text" : /real|floa|doub/.test(t) ? "real" : t;
};
/**
 * The SQL that makes the table what the tag says: none when it is so. What is there is never changed nor thrown away: where that would be
 * needed, `no` says what to do. `empty(name)`: whether the pages may see a row without it.
 */
export function lacking(db: DatabaseSync, spec: Spec, no: (why: string) => never, empty: (name: string) => boolean): { table: string[]; indexes: string[] } {
  const { table, columns, room } = spec;
  const keys = keysOf(spec);
  const has = db.prepare('SELECT name, type, "notnull" AS must, dflt_value AS other, pk FROM pragma_table_info(?)').all(table) as any[];
  const index = (x: string[]): string => [table, ...x].join("_");
  const known = new Set(db.prepare("SELECT name FROM pragma_index_list(?)").all(table).map((r) => r.name));
  // (the room first, the key last: as the queries filter and sort)
  const indexes = spec.indexes
    .filter((x) => !known.has(index(x)))
    .map((x) => `CREATE INDEX ${index(x)} ON ${table} (${[...(room === undefined ? [] : [room]), ...x, spec.key].join(", ")})`);
  if (!has.length) {
    const all = columns.map((c) => `${c.name} ${c.type} ${c.rest}`.trim());
    if (room !== undefined) all.push(`${room} text not null`);
    return { table: [`CREATE TABLE ${table} (${all.join(", ")}, PRIMARY KEY (${keys.join(", ")}))`], indexes };
  }
  const own = has.filter((h) => h.pk > 0).sort((a, b) => a.pk - b.pk).map((h) => h.name);
  if (own.join() !== keys.join()) no(`its key is (${own}), and it needs (${keys}): make it anew and copy the rows`);
  const by = new Map(has.map((h) => [h.name, h]));
  for (const { name, type } of columns) {
    const h = by.get(name);
    if (h && kind(h.type) !== kind(type))
      no(`its column "${name}" is ${h.type}, and columns= says ${type}: give the new one another name, and copy what is in it`);
  }
  for (const h of has)
    if (h.must && h.other === null && !h.pk && h.name !== room && !columns.some((c) => c.name === h.name))
      no(`its column "${h.name}" is not in columns=, and no row can be without it: drop it, or let it be empty`);
  const fresh = columns.filter((c) => !by.has(c.name));
  const bare = fresh.find((c) => !c.flag && !/\bdefault\b/i.test(c.rest) && !empty(c.name));
  if (bare && db.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get())
    no(`"${bare.name}" is new, and the rows there are have none: "${bare.name} ${bare.type} DEFAULT …", or t.maybe(…) in access.js`);
  return { table: fresh.map((c) => `ALTER TABLE ${table} ADD COLUMN ${c.name} ${c.type} ${c.rest}`.trim()), indexes };
}
