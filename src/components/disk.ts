/** SQLite in files of the app. */
import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { place } from "../place.js";
import { type Database, type Databases, failing, type Joined, type Member } from "./database.js";

const open = new Map<string, Joined<any>>();
function connect(file: string): Database {
  const db = new DatabaseSync(file, { timeout: 1000 });
  return {
    exec: (sql) => db.exec(sql),
    prepare: (sql) => db.prepare(sql),
    close: () => db.close(),
    together(write) {
      try {
        db.exec("BEGIN IMMEDIATE");
        write();
        db.exec("COMMIT");
      } catch (e: any) {
        if (db.isTransaction) db.exec("ROLLBACK");
        // (19: a constraint of the table)
        throw failing(e, (e.errcode & 0xff) === 19);
      }
    },
  };
}
export const disk: Databases = {
  own: "",
  place: (path, where, no) => place(path, where, null, false, no),
  base: (file) => file,
  exists: existsSync,
  look: (file) => connect(existsSync(file) ? file : ":memory:"),
  say: (what) => console.info(what),
  join(key, file, member, poll, make) {
    let c = open.get(key);
    if (!c) {
      mkdirSync(dirname(file), { recursive: true });
      const fresh = !existsSync(file);
      const db = connect(file);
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
          // (another connection notices by itself)
          near: () => live,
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
  },
};
