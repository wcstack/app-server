/** What the tags that keep something in SQLite ask of whoever has it: files on the disk (disk.ts), or the database of a room at Cloudflare (room.ts). */
import type { Where } from "../base.js";

export interface Statement {
  all(...args: any[]): any[];
  get(...args: any[]): any;
  run(...args: any[]): unknown;
}
export interface Database {
  exec(sql: string): void;
  prepare(sql: string): Statement;
  /** All that `write` does, or none of it. Nobody else writes from its start on. Throws what a store throws. */
  together(write: () => void): void;
  close(): void;
}
export interface Member {
  /** Another program, or a member that shares the rows, wrote. Throws when it cannot be read: it is called again. */
  changed(): void;
}
/** One connection for the same tag in every room: a visitor costs no open file. */
export interface Joined<Q> {
  db: Database;
  live: Set<Member>;
  /** Who would not notice by themselves what one of them writes. */
  near(): Iterable<Member>;
  own: Q;
  leave(member: Member): void;
}
/** For who only looks. */
export const nobody: Member = { changed() {} };
export interface Made<Q> {
  own: Q;
  /** From time to time. */
  tick?(live: Set<Member>): void | Promise<void>;
  /** When `tick` has something to do (ms since 1970), for who does not look all the time. null: nothing. */
  next?(live: ReadonlySet<Member>): number | null;
}
export interface Databases {
  /** What the names of the tags' own tables begin with, where the app's tables are beside them. */
  own: string;
  place(path: string | undefined, where: Where, no: (why: string) => never): string;
  /** Files with the same one are one database. */
  base(file: string): string;
  exists(file: string): boolean;
  /** A connection to look at it with; to an empty one when it is not there. */
  look(file: string): Database;
  /** `poll`: every how many ms it is looked at (another program may write it). */
  join<Q>(key: string, file: string, member: Member, poll: number, make: (db: Database) => Made<Q>): Joined<Q>;
  /** What was done to a table. */
  say(what: string): void;
}
/** ... `e`, as a store throws it. */
export const failing = (e: any, constraint: boolean): any => (e.stale || e.reason ? e : Object.assign(e, { reason: constraint ? "constraint" : "unavailable" }));
