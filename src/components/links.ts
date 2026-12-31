/** The connections to PostgreSQL. Several servers may run the app: each tells the others what it changed, by NOTIFY. */
import { randomUUID } from "node:crypto";
import pg from "pg";
import { NAME, refused, sleep, stale } from "../base.js";

const CHANNEL = "wcs_state";
/** (`bigint` is a number in the state; one that no number holds stays a text, which access.shape does not take for a number) */
const INT8 = 20;
const types = {
  getTypeParser: (oid: number, format?: any): any =>
    oid === INT8 ? (v: string) => (Number.isSafeInteger(+v) ? +v : v) : pg.types.getTypeParser(oid, format),
};
/** What went wrong, for the log: PostgreSQL's own error has the row in it, and the address its password. */
const clean = (env: string, e: any): Error & { code?: string } =>
  Object.assign(new Error(`${env}: ${e.message || e.errors?.[0]?.message || e.code}`), { code: e.code as string | undefined });

export type Run = (sql: string, args?: unknown[]) => Promise<{ rows: any[] }>;
/** Who is told of changes. */
export interface Member {
  readonly table: string;
  /** null: it has the rows of all rooms. */
  readonly room: string | null;
  changed(): void;
}

/** One database. */
export class Link {
  /** (this server is not told of what it wrote) */
  private readonly id = randomUUID();
  private readonly members = new Set<Member>();
  private readonly options: pg.ClientConfig;
  private readonly pool: pg.Pool;
  private ear: pg.Client | null = null;
  private listening: Promise<void> | undefined;
  private ended = false;
  /** Of each table, whether its rows know when they came (postgres.ts). */
  readonly ordered = new Map<string, boolean>();
  private said = "";
  private readonly stops = new Set<() => void>();
  constructor(
    private readonly env: string,
    url: string,
    private readonly beat: number,
  ) {
    this.options = { connectionString: url, types, connectionTimeoutMillis: 5000, keepAlive: true, application_name: "wcstack" };
    // (looked at now; what is wrong with it is not said, for it has the password)
    try {
      new pg.Client(this.options);
    } catch {
      throw new Error(`${env} is not an address: postgres://user:password@host:5432/name`);
    }
    this.pool = new pg.Pool({ ...this.options, max: +(process.env.PG_CONNECTIONS ?? 8), statement_timeout: 5000, lock_timeout: 3000, query_timeout: 8000 });
    // (one that breaks while nobody uses it is made anew; one in use tells its query, but an event nobody hears would end the process)
    this.pool.on("error", (e) => this.say(clean(env, e)));
    this.pool.on("connect", (c) => c.on("error", () => {}));
  }
  /** Into the log, once: a database that is away is asked again and again. */
  say(e: Error): void {
    if (e.message !== this.said) console.error((this.said = e.message));
  }
  /** `fn` in `ms`, unless all is over by then. */
  later(ms: number, fn: () => void): void {
    const stop = sleep(ms, () => {
      this.stops.delete(stop);
      fn();
    });
    this.stops.add(stop);
  }
  /** Resolves once the changes of others are heard: what is read after it misses none. */
  heard(): Promise<void> {
    return (this.listening ??= this.listen().catch((e) => {
      this.listening = undefined;
      throw e;
    }));
  }
  private async listen(): Promise<void> {
    const c = new pg.Client(this.options);
    let over = false;
    const lost = (): void => {
      if (over) return;
      over = true;
      this.ear = null;
      if (!this.ended) this.again(200);
    };
    c.on("notification", ({ payload = "" }) => {
      const [who, table, room] = payload.split(" ");
      if (who !== this.id) this.tell(table!, room || null);
    });
    try {
      // (before it is there, whoever waits for it hears that it failed)
      c.on("error", () => this.ear === c && lost());
      await c.connect();
      await c.query(`LISTEN ${CHANNEL}`);
    } catch (e) {
      over = true;
      c.end().catch(() => {});
      throw clean(this.env, e);
    }
    if (this.ended) return c.end();
    this.ear = c;
    c.on("end", lost);
    // (a connection may die without a word, at a gateway that forgot it: then nothing is heard any more, and nothing says so)
    const look = (): void => {
      if (over) return;
      let stop = (): void => {};
      const late = new Promise((_, no) => (stop = sleep(this.beat, () => no(new Error("no answer")))));
      Promise.race([c.query("SELECT 1"), late])
        .then(() => this.later(this.beat, look))
        .catch((e) => {
          if (over) return;
          this.say(new Error(`${this.env}: the connection that listens is gone: ${e.message}`));
          lost();
          (c as any).connection.stream.destroy();
        })
        .finally(() => stop());
    };
    this.later(this.beat, look);
  }
  private again(ms: number): void {
    this.later(ms, () =>
      this.listen().then(
        // (whatever was said meanwhile)
        () => this.members.forEach((m) => m.changed()),
        (e) => {
          this.say(e);
          this.again(Math.min(ms * 2, 5000));
        },
      ),
    );
  }
  join(m: Member): void {
    this.members.add(m);
  }
  leave(m: Member): void {
    this.members.delete(m);
  }
  private tell(table: string, room: string | null, but?: Member): void {
    for (const m of this.members) if (m !== but && m.table === table && (room === null || m.room === null || m.room === room)) m.changed();
  }
  async query(sql: string, args?: unknown[]): Promise<any[]> {
    try {
      const { rows } = await this.pool.query(sql, args as any[]);
      this.said = "";
      return rows;
    } catch (e) {
      throw clean(this.env, e);
    }
  }
  /** All that `write` does, or none of it; then everybody else who has these rows is told. */
  async together(member: Member, write: (run: Run) => Promise<void>): Promise<void> {
    const { table, room } = member;
    let c: pg.PoolClient | undefined,
      sent = false;
    try {
      c = await this.pool.connect();
      await c.query("BEGIN");
      await write((sql, args) => c!.query(sql, args as any[]));
      await c.query("SELECT pg_notify($1, $2)", [CHANNEL, `${this.id} ${table} ${room ?? ""}`]);
      sent = true;
      await c.query("COMMIT");
      c.release();
    } catch (e: any) {
      // (a connection that is not sound any more does not go back)
      await c?.query("ROLLBACK").then(
        () => c!.release(),
        (x) => c!.release(x),
      );
      if (e.stale || e.reason) throw e;
      const { message, code = "" } = clean(this.env, e);
      // two servers at once, and this one is to begin again: a deadlock, a lock that took too long
      if (["40P01", "40001", "55P03"].includes(code)) throw stale();
      // (a value that does not fit, a constraint, a trigger that says no)
      if (/^(2[23]|P0001)/.test(code)) throw refused("constraint", message);
      // (nobody knows whether it was saved: whoever has it here looks)
      if (sent) this.later(200, () => this.tell(table, room));
      throw refused("unavailable", message);
    }
    setImmediate(() => this.tell(table, room, member));
  }
  /** What `dev` makes. */
  async make(sql: string[]): Promise<void> {
    if (!sql.length) return;
    // (an index may take longer than any query may)
    const c = new pg.Client(this.options);
    c.on("error", () => {});
    try {
      await c.connect();
      // (`;` between them: all or none)
      await c.query(sql.join(";\n"));
      for (const q of sql) console.info(`${this.env}: ${q}`);
    } catch (e) {
      throw clean(this.env, e);
    } finally {
      await c.end().catch(() => {});
    }
  }
  async end(): Promise<void> {
    this.ended = true;
    for (const stop of this.stops) stop();
    await Promise.allSettled([this.ear?.end(), this.pool.end()]);
  }
}
/** The databases of an app, by the variable that has the address. */
export class Links {
  private readonly all = new Map<string, Link>();
  constructor(private readonly beat = 10_000) {}
  of(env: string | undefined, no: (why: string) => never): Link {
    if (!env || !NAME.test(env)) return no("url-env= is the name of a variable, which has the address");
    const known = this.all.get(env);
    if (known) return known;
    const url = process.env[env];
    if (!url) return no(`the environment has no ${env}`);
    let link: Link;
    try {
      link = new Link(env, url, this.beat);
    } catch (e: any) {
      return no(e.message);
    }
    this.all.set(env, link);
    return link;
  }
  async end(): Promise<void> {
    await Promise.all([...this.all.values()].map((l) => l.end()));
  }
}
/** One thing after another: what was read before a change was saved does not come after it. */
export class Turns {
  private last: Promise<unknown> = Promise.resolve();
  take<R>(fn: () => Promise<R>): Promise<R> {
    const r = this.last.then(fn);
    this.last = r.catch(() => {});
    return r;
  }
}
