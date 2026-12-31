/** One connection for the same tag in every room: a visitor costs no open file. */
import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface Member {
  /** Another program, or a member that shares the rows, wrote. Throws when it cannot be read: it is called again. */
  changed(): void;
}
export interface Joined<Q> {
  db: DatabaseSync;
  live: Set<Member>;
  own: Q;
  leave(member: Member): void;
}
/** For who only looks. */
export const nobody: Member = { changed() {} };
interface Made<Q> {
  own: Q;
  /** With each look at the file. */
  tick?(live: Set<Member>): void;
}
const open = new Map<string, Joined<any>>();

export function join<Q>(key: string, file: string, member: Member, poll: number, make: (db: DatabaseSync) => Made<Q>): Joined<Q> {
  let c = open.get(key) as Joined<Q> | undefined;
  if (!c) {
    mkdirSync(dirname(file), { recursive: true });
    const fresh = !existsSync(file);
    const db = new DatabaseSync(file, { timeout: 1000 });
    try {
      // (it stays with the file, so a file that was there keeps what it has)
      if (fresh) db.exec("PRAGMA journal_mode = WAL");
      const { own, tick } = make(db),
        live = new Set<Member>(),
        // (another number once another connection wrote)
        asked = db.prepare("PRAGMA data_version"),
        version = (): unknown => asked.get()!.data_version;
      let seen = version(),
        said = "";
      // (what it could not read now, a table that is just being made anew, it asks for again)
      const late = new Set<Member>();
      const timer = setInterval(() => {
        const wrong: string[] = [];
        const attempt = (fn: () => void, m?: Member): void => {
          try {
            fn();
          } catch (e: any) {
            if (m) late.add(m);
            wrong.push(e.message);
          }
        };
        attempt(() => {
          const v = version(),
            due = v === seen ? [...late] : [...live];
          seen = v;
          late.clear();
          for (const m of due) if (live.has(m)) attempt(() => m.changed(), m);
          tick?.(live);
        });
        if (wrong.join() !== said && (said = wrong.join())) console.error(`${file}: ${said}`);
      }, poll);
      c = {
        db,
        live,
        own,
        leave(m) {
          live.delete(m);
          if (live.size) return;
          clearInterval(timer);
          open.delete(key);
          db.close();
        },
      };
    } catch (e) {
      db.close();
      throw e;
    }
    open.set(key, c);
  }
  c.live.add(member);
  return c;
}
/** All that `write` does, or none of it. Nobody else writes from its start on. */
export function together(db: DatabaseSync, write: () => void): void {
  try {
    db.exec("BEGIN IMMEDIATE");
    write();
    db.exec("COMMIT");
  } catch (e: any) {
    if (db.isTransaction) db.exec("ROLLBACK");
    if (e.stale || e.reason) throw e;
    // (19: a constraint of the table)
    throw Object.assign(e, { reason: (e.errcode & 0xff) === 19 ? "constraint" : "unavailable" });
  }
}
