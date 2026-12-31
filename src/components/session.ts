import { type Attrs, amount, Component, DAY, declare, filled, type Here, refused, stale, type Where } from "../base.js";
import { type Databases, type Joined, type Member, nobody, type Statement } from "./database.js";

interface Options {
  file: string;
  /** How long a value nobody uses is kept (ms). */
  keep: number;
  max: number;
  poll: number;
}
interface Statements {
  get: Statement;
  put: Statement;
  use: Statement;
  del: Statement;
  old: Statement;
  rooms: Statement;
  first: Statement;
}

/** What a kept text is in the state at `name`. undefined: nothing is kept, or nothing that can be used, and the state has what it starts with. */
export function reviving(start: unknown, { hub }: Here, name: string): (text: string | null) => unknown {
  return (text) => {
    if (text === null) return undefined;
    const v = filled(start, JSON.parse(text));
    if (hub.fits(name, v)) return v;
    console.error(`<wcs-server-session>: what was kept at "${name}" is not as access.shape says any more: it starts anew`);
    return undefined;
  };
}

/**
 * `<wcs-server-session path days max poll>`: `value` is kept for each room (with `mode: "single"`: each browser, or person), and forgotten
 * when nobody has been there for `days`. For what may be lost one day, a cart or a form half filled in; an order belongs into a table.
 * The file is this tag's own, so it makes its table itself.
 */
export class Session extends Component {
  static readonly attributes = ["path", "days", "max", "poll"];
  static readonly wcBindable = declare(["value"], ["value"]);
  static readonly stores = { value: "save" };

  static check({ path, days, max, poll }: Attrs, where: Where): Options {
    const no = (why: string): never => {
      throw new Error(`<wcs-server-session path="${path}">: ${why}`);
    };
    if (where.room === null) no("this app has no rooms: <wcs-server-file>");
    if (path?.includes("{room}")) no("one file for all of them: without {room}");
    return {
      file: where.sqlite.place(path, where, no),
      keep: amount(days, 30, no, "days") * DAY,
      max: amount(max, 262_144, no, "max"),
      poll: amount(poll, 1000, no, "poll"),
    };
  }
  private static join(o: Options, at: Databases, member: Member): Joined<Statements> {
    return at.join(JSON.stringify([o.file, o.keep, o.poll]), o.file, member, o.poll, (db) => {
      const t = `${at.own}session`;
      db.exec(`CREATE TABLE IF NOT EXISTS ${t} (id text not null, name text not null, value text not null, used integer not null, PRIMARY KEY (id, name)) WITHOUT ROWID;
        CREATE INDEX IF NOT EXISTS ${t}_used ON ${t} (used)`);
      const own = {
        get: db.prepare(`SELECT value FROM ${t} WHERE id = ? AND name = ? AND used > ?`),
        put: db.prepare(`INSERT INTO ${t} (id, name, value, used) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET value = excluded.value, used = excluded.used`),
        use: db.prepare(`UPDATE ${t} SET used = ? WHERE id = ? AND name = ?`),
        del: db.prepare(`DELETE FROM ${t} WHERE id = ? AND name = ?`),
        old: db.prepare(`DELETE FROM ${t} WHERE used <= ?`),
        rooms: db.prepare(`SELECT DISTINCT id FROM ${t} WHERE used > ?`),
        first: db.prepare(`SELECT min(used) AS used FROM ${t}`),
      };
      const each = Math.min(3_600_000, o.keep / 4);
      let next = 0;
      return {
        own,
        tick(live) {
          if (Date.now() < next) return;
          next = Date.now() + each;
          db.together(() => {
            // (first those that are here, however long: only what nobody is in is forgotten)
            for (const m of live) if (m instanceof Session) m.use();
            own.old.run(Date.now() - o.keep);
          });
        },
        next(live) {
          const { used } = own.first.get(),
            // (in time, where somebody is here: for one that has slept until it was too old it would be gone)
            soon = [...live].some((m) => m instanceof Session && m.here) ? each : 0;
          return used === null ? null : Math.max(used + o.keep - soon, next);
        },
      };
    });
  }
  /** A file that cannot be had is seen at the start. */
  static start(attrs: Attrs, where: Where): void {
    Session.join(Session.check(attrs, where), where.sqlite, nobody).leave(nobody);
  }
  static rooms(attrs: Attrs, where: Where): string[] {
    const o = Session.check(attrs, where),
      c = Session.join(o, where.sqlite, nobody);
    try {
      return c.own.rooms.all(Date.now() - o.keep).map((r) => String(r.id));
    } finally {
      c.leave(nobody);
    }
  }

  private readonly o: Options;
  private readonly room: string;
  private readonly name: string;
  private readonly first: unknown;
  private readonly revive: (text: string | null) => unknown;
  private readonly file: Joined<Statements>;
  private text: string | null;
  private here = false;
  constructor(attrs: Attrs, where: Here) {
    super();
    this.o = Session.check(attrs, where);
    this.room = where.room!;
    this.name = where.bound.value!;
    this.first = where.first(this.name);
    this.revive = reviving(this.first, where, this.name);
    this.file = Session.join(this.o, where.sqlite, this);
    this.text = this.read();
  }
  /** What is kept is kept longer. (What is over stays over; and the server's own clock is no visitor.) */
  visited(): void {
    this.here = true;
    this.use();
  }
  use(): void {
    if (this.here && this.text !== null) this.file.own.use.run(Date.now(), this.room, this.name);
  }
  private read(): string | null {
    return (this.file.own.get.get(this.room, this.name, Date.now() - this.o.keep)?.value as string | undefined) ?? null;
  }
  /** Another process of this app wrote it? (Forgotten there while somebody is here: it is written again with the next change.) */
  changed(): void {
    const now = this.read();
    if (now === null || now === this.text) return;
    this.text = now;
    // (an event has no `undefined`: the state would get a null)
    this.tell("value", this.value ?? this.first);
  }
  get value(): unknown {
    return this.revive(this.text);
  }
  /** (undefined: a change is taken back, and there was nothing before it) */
  save(v: unknown): void {
    const text = v === undefined ? null : JSON.stringify(v);
    if (text === this.text) return;
    if (text !== null && Buffer.byteLength(text) > this.o.max) throw refused("too large", `more than ${this.o.max}`);
    this.file.db.together(() => {
      const now = this.read();
      if (now !== null && now !== this.text) {
        this.text = now;
        throw stale({ value: this.value ?? this.first });
      }
      if (text === null) this.file.own.del.run(this.room, this.name);
      else this.file.own.put.run(this.room, this.name, text, Date.now());
    });
    this.text = text;
  }
  close(): void {
    this.file.leave(this);
  }
}
