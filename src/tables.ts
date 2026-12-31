/** What `columns=` and `index=` say, and what a table that is there still lacks of it. */
import type { DatabaseSync } from "node:sqlite";
import { type Attrs, NAME, refused, type Where } from "./base.js";
import type { Field } from "./shape.js";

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
/** The names go into SQL as they are, so each has to be one; and whose the rows are is said. */
export function named(spec: Spec, { shared }: Attrs, where: Where, no: (why: string) => never): Spec {
  const { room } = spec;
  if (where.room !== null && room === undefined && shared === undefined) no("every room would have every row: room-column, or shared");
  if (room !== undefined && where.room === null) no("room-column: this app has no rooms");
  if (room !== undefined && shared !== undefined) no("room-column or shared, not both");
  const all = [spec.table, spec.key, ...(spec.room === undefined ? [] : [spec.room]), ...spec.columns.map((c) => c.name), ...spec.indexes.flat()];
  for (const n of all) if (!NAME.test(n ?? "")) no(`"${n}" is not a name`);
  if (!spec.columns.some((c) => c.name === spec.key)) no(`columns= has no "${spec.key}", the key`);
  if (room !== undefined && spec.columns.some((c) => c.name === room)) no(`"${room}" is the room's: not in columns=`);
  return spec;
}
/** What a column gives back as it got it. (Of a type that is not here, nothing is known: what is written is read again anyway.) */
const HOLDS: Record<string, string[]> = { text: ["text"], integer: ["integer", "number"], real: ["integer", "number"], boolean: ["flag"] };
/** Each field that the pages have needs a column that can hold it: they would be told that it is saved. */
export function holding({ columns }: Spec, fields: Map<string, Field>, no: (why: string) => never): void {
  for (const [name, { kinds }] of fields) {
    const c = columns.find((x) => x.name === name);
    if (!c) return no(`columns= has no "${name}", which access.shape has: it would not be kept`);
    const holds = HOLDS[kind(c.type)];
    if (kinds.includes("other")) no(`"${name}" is a list or an object: no column holds one`);
    if (holds ? !kinds.some((k) => holds.includes(k)) : kinds.includes("flag")) no(`"${name}" is ${c.type}, and access.shape says ${kinds.join(" or ")}${kinds.includes("flag") ? ": boolean" : ""}`);
  }
}
/** Whether a database keeps it as it is: a NUL ends a text, half a character is none. (What a page sends is looked at before; this is for the server's own.) */
const whole = (v: unknown): boolean => typeof v !== "string" || (!v.includes("\0") && v.isWellFormed());
/** Throws when the columns cannot have the row. */
export function fitting(row: any, columns: Column[]): void {
  if (columns.some((c) => !whole(row[c.name]))) throw refused("constraint");
  const lost = Object.keys(row).find((k) => row[k] !== undefined && !columns.some((c) => c.name === k));
  if (lost !== undefined) throw refused("constraint", `a row has "${lost}", and columns= has not`);
}
/** (a key is one room's: that another room has the same is neither in its way nor told) */
export const keysOf = ({ key, room }: Spec): string[] => (room === undefined ? [key] : [key, room]);

const kind = (type: string): string => {
  const t = type.toLowerCase();
  return /int/.test(t) ? "integer" : /char|clob|text/.test(t) ? "text" : /real|floa|doub/.test(t) ? "real" : t;
};
/**
 * The SQL that makes the table what the tag says: none when it is so. What is there is never changed nor thrown away: where that would be
 * needed, `no` says what to do. `notes`: what a table that is there was not made with.
 */
export function lacking(db: DatabaseSync, spec: Spec, no: (why: string) => never, fields: Map<string, Field>): { table: string[]; indexes: string[]; notes: string[] } {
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
    return { table: [`CREATE TABLE ${table} (${all.join(", ")}, PRIMARY KEY (${keys.join(", ")}))`], indexes, notes: [] };
  }
  const type = room !== undefined && has.find((h) => h.name === room)?.type;
  if (type && kind(type) !== "text") no(`its column "${room}" is ${type}: the name of a room is a text`);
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
  const bare = fresh.find((c) => !c.flag && !/\bdefault\b/i.test(c.rest) && fields.get(c.name)?.maybe === false);
  if (bare && db.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get())
    no(`"${bare.name}" is new, and the rows there are have none: "${bare.name} ${bare.type} DEFAULT …", or t.maybe(…) in access.js`);
  const plain = (x: string): string => x.toLowerCase().replace(/\s+/g, " "),
    made = plain(String(db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ? COLLATE NOCASE").get(table)?.sql)),
    notes = columns.filter((c) => c.rest && by.has(c.name) && !made.includes(plain(c.rest))).map((c) => `its column "${c.name}" was made without "${c.rest}", and the table does not look after it`);
  return { table: fresh.map((c) => `ALTER TABLE ${table} ADD COLUMN ${c.name} ${c.type} ${c.rest}`.trim()), indexes, notes };
}
