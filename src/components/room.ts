/** At Cloudflare: the one database that a room has (a Durable Object's), whatever file a tag names. Nobody else writes it. */
import { template } from "../place.js";
import { type Database, type Databases, failing, type Joined, type Made } from "./database.js";

/** A path that is only a name here: as the other runtimes want it, so that an app runs on them, too. */
export function named(path: string | undefined, room: string | null, no: (why: string) => never): string {
  const p = template(path, room, no);
  // (`{room}` stays as it is: another room has another database)
  return /^\.\/data\/[\w./{}-]+$/.test(p) && !p.split("/").includes("..") ? p : no("a path in ./data/, of letters, digits, . _ - and /");
}
/** (of the platform's own: they are nobody's data) */
const theirs = /^(?:sqlite_|_cf_|__cf_)/;

export interface RoomDatabases extends Databases {
  /** Does what is due. */
  tick(): Promise<void>;
  /** When something is due next. */
  next(): number | null;
  /** Nothing is kept in it. */
  bare(): boolean;
}
/** `storage`: of the Durable Object. Without one (the Worker before the rooms) the tags are only looked at. */
export function ofRoom(storage: any): RoomDatabases {
  const run = (sql: string, args: any[]): any[] => storage.sql.exec(sql, ...args).toArray();
  const db: Database = {
    exec: (sql) => void run(sql, []),
    prepare: (sql) => ({ all: (...args) => run(sql, args), get: (...args) => run(sql, args)[0], run: (...args) => run(sql, args) }),
    close() {},
    together(write) {
      try {
        storage.transactionSync(write);
      } catch (e: any) {
        throw failing(e, /SQLITE_CONSTRAINT/.test(e.message));
      }
    },
  };
  const all = new Map<string, Joined<any> & Made<any>>();
  return {
    // (the app's tables are in the same database)
    own: "wcs_",
    place: (path, _where, no) => named(path, null, no),
    base: () => "",
    exists: () => true,
    look: () => db,
    say() {},
    join(key, _file, member, _poll, make) {
      let c = all.get(key);
      if (!c) {
        const live = new Set<any>();
        all.set(key, (c = { ...make(db), db, live, near: () => [...all.values()].flatMap((o) => [...o.live]), leave: (m) => void live.delete(m) }));
      }
      c.live.add(member);
      return c;
    },
    async tick() {
      for (const c of all.values()) await c.tick?.(c.live);
    },
    next() {
      const due = [...all.values()].flatMap((c) => c.next?.(c.live) ?? []);
      return due.length ? Math.min(...due) : null;
    },
    bare: () =>
      run("SELECT name FROM sqlite_master WHERE type = 'table'", [])
        .filter((t) => !theirs.test(t.name))
        .every((t) => !run(`SELECT 1 FROM "${t.name}" LIMIT 1`, []).length),
  };
}
