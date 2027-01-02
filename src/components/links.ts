/** The connections to PostgreSQL. Several servers may run the app: each tells the others what it changed, by NOTIFY. */
import { randomUUID } from "node:crypto";
import pg from "pg";
import { Component, NAME, refused, sleep, stale } from "../base.js";

const CHANNEL = "wcs_state";
/** (`bigint` is a number in the state; one that no number holds stays a text, which access.shape does not take for a number) */
const INT8 = 20;
const types = {
  getTypeParser: (oid: number, format?: any): any =>
    oid === INT8 ? (v: string) => (Number.isSafeInteger(+v) ? +v : v) : pg.types.getTypeParser(oid, format),
};
/** What went wrong, for the log: PostgreSQL's own error has the row in it, or (22…: a value does not fit) the value, and the address its password. */
const clean = (env: string, e: any): Error & { code?: string } => {
  const code = e.code as string | undefined;
  return Object.assign(new Error(`${env}: ${code?.startsWith("22") ? `a value does not fit its column (${code})` : e.message || e.errors?.[0]?.message || code}`), { code });
};

export type Run = (sql: string, args?: unknown[]) => Promise<{ rows: any[] }>;
/** Who is told of changes. */
export interface Member {
  readonly table: string;
  /** null: it has the rows of all rooms. */
  readonly room: string | null;
  /** `told`: somebody said so; not only a connection that may have missed it. */
  changed(told: boolean): void;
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
  private readonly tables = new Map<string, { ordered: boolean; restless: boolean }>();
  /** What is known of a table (postgres.ts): one that was just made is in order. */
  found(table: string): { ordered: boolean; restless: boolean } {
    let f = this.tables.get(table);
    if (!f) this.tables.set(table, (f = { ordered: true, restless: false }));
    return f;
  }
  private readonly stops = new Set<() => void>();
  constructor(
    private readonly env: string,
    url: string,
    private readonly beat: number,
  ) {
    this.options = { connectionString: url, types, connectionTimeoutMillis: 5000, keepAlive: true, application_name: "wcstack" };
    // (looked at now; what is wrong with it is not said, for it has the password)
    try {
      if (!/^postgres(ql)?:\/\//.test(url)) throw null;
      new pg.Client(this.options);
    } catch (e: any) {
      throw new Error(e?.path ? `${env}: ${e.path} cannot be read (${e.code})` : `${env} is not an address: postgres://user:password@host:5432/name`);
    }
    this.pool = new pg.Pool({ ...this.options, max: +(process.env.PG_CONNECTIONS ?? 8), statement_timeout: 5000, lock_timeout: 3000, query_timeout: 8000 });
    // (one that breaks while nobody uses it is made anew; one in use tells its query, but an event nobody hears would end the process)
    this.pool.on("error", (e) => console.error(clean(env, e).message));
    this.pool.on("connect", (c) => c.on("error", () => {}));
  }
  /** `fn` in `ms`, unless all is over by then. */
  later(ms: number, fn: () => void): void {
    if (this.ended) return;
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
    // (a connection may die without a word, at a gateway that forgot it: then nothing is heard any more, and nothing says so but this)
    const c = new pg.Client({ ...this.options, query_timeout: this.beat });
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
    const look = (): void => {
      if (over) return;
      c.query("SELECT 1").then(
        () => this.later(this.beat, look),
        (e) => {
          if (over) return;
          console.error(`${this.env}: the connection that listens is gone: ${e.message}`);
          lost();
          (c as any).connection.stream.destroy();
        },
      );
    };
    this.later(this.beat, look);
  }
  private again(ms: number, said = ""): void {
    this.later(ms, () =>
      this.listen().then(
        // (whatever was said meanwhile)
        () => this.members.forEach((m) => m.changed(false)),
        (e) => {
          if (e.message !== said) console.error(e.message);
          this.again(Math.min(ms * 2, 5000), e.message);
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
    for (const m of this.members) if (m !== but && m.table === table && (room === null || m.room === null || m.room === room)) m.changed(true);
  }
  async query(sql: string, args?: unknown[]): Promise<any[]> {
    try {
      return (await this.pool.query(sql, args as any[])).rows;
    } catch (e) {
      throw clean(this.env, e);
    }
  }
  /** All that `write` does, or none of it; then everybody else who has the rows of `members` is told. */
  async together(members: readonly Member[], write: (run: Run) => Promise<void>): Promise<void> {
    let c: pg.PoolClient | undefined,
      sent = false;
    try {
      c = await this.pool.connect();
      await c.query("BEGIN");
      await write((sql, args) => c!.query(sql, args as any[]));
      for (const { table, room } of members) await c.query("SELECT pg_notify($1, $2)", [CHANNEL, `${this.id} ${table} ${room ?? ""}`]);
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
      // two servers at once, and this one is to begin again
      if (code === "40P01" || code === "40001") throw stale();
      // (a value that does not fit, a constraint, a trigger that says no)
      if (/^(2[23]|P0001)/.test(code)) throw refused("constraint", message);
      // (nobody knows whether it was saved: whoever has it here looks)
      if (sent) this.later(200, () => members.forEach(({ table, room }) => this.tell(table, room)));
      throw refused("unavailable", message);
    }
    setImmediate(() => members.forEach((m) => this.tell(m.table, m.room, m)));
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
    if (!env || !NAME.test(env)) return no("database-env= is the name of a variable, which has the address");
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
/** What a room has of a table, read once and told of changes from then on. */
export abstract class Shared extends Component implements Member {
  readonly ready: Promise<void>;
  protected closed = false;
  private asked = false;
  /** What was wrong the last time, so that a database that is away is in the log once. */
  private wrong = "";
  private last: Promise<unknown> = Promise.resolve();
  constructor(
    protected readonly link: Link,
    readonly table: string,
    readonly room: string | null,
  ) {
    super();
    link.join(this);
    // (after `new`: a subclass is not whole before)
    this.ready = link.heard().then(() => this.turn(() => this.begin()));
    // (whoever waits for it hears of it; when another component could not be made, nobody does)
    this.ready.catch(() => {});
  }
  protected abstract begin(): Promise<void>;
  /** Reads again, and tells what is new. */
  protected abstract look(told: boolean): Promise<void>;
  /** One thing after another: what was read before a change was saved does not come after it. */
  protected turn<R>(fn: () => Promise<R>): Promise<R> {
    const r = this.last.then(fn);
    this.last = r.catch(() => {});
    return r;
  }
  private told = false;
  changed(told: boolean): void {
    this.told ||= told;
    if (this.asked) return;
    this.asked = true;
    this.turn(async () => {
      this.asked = false;
      const { told } = this;
      this.told = false;
      if (this.closed) return;
      try {
        await this.look(told);
        this.wrong = "";
      } catch (e: any) {
        if (e.message !== this.wrong) console.error((this.wrong = e.message));
        this.link.later(1000, () => this.changed(told));
      }
    });
  }
  close(): void {
    this.closed = true;
    this.link.leave(this);
  }
}
/** The columns of a table that is there, in their order. */
export const columnsAt = (link: Link, table: string): Promise<any[]> =>
  link.query(
    `SELECT attname AS name, format_type(atttypid, atttypmod) AS type, attnotnull AS must, atthasdef AS other, attidentity AS own, attgenerated AS worked,
      coalesce((SELECT collisdeterministic FROM pg_collation WHERE oid = attcollation), true) AS exact,
      (SELECT coalesce(array_agg(contype::text), '{}') FROM pg_constraint WHERE conrelid = attrelid AND attnum = ANY(conkey)) AS rules
    FROM pg_attribute WHERE attrelid = to_regclass($1) AND attnum > 0 AND NOT attisdropped ORDER BY attnum`,
    [`"${table}"`],
  );
/** ... and its indexes: the columns of each, and whether they are a key. */
export const indexesAt = (link: Link, table: string): Promise<{ sure: boolean; whole: boolean; names: string[] }[]> =>
  link.query(
    `SELECT indisunique AND indisvalid AND indimmediate AND indpred IS NULL AND indexprs IS NULL AS sure, indpred IS NULL AS whole,
      ARRAY(SELECT coalesce(attname::text, '') FROM unnest(indkey[0:indnkeyatts - 1]) WITH ORDINALITY AS k (n, i) LEFT JOIN pg_attribute ON attrelid = indrelid AND attnum = n ORDER BY i) AS names
    FROM pg_index WHERE indrelid = to_regclass($1)`,
    [`"${table}"`],
  );
/** The SQL of a table that only a tag of ours reads: none when it is there. `columns`: name and type of each, as `format_type` says it. */
export async function ownTable(link: Link, table: string, columns: string, keys: string[], make: string[], no: (why: string) => never): Promise<string[]> {
  const [has, indexes] = await Promise.all([columnsAt(link, table), indexesAt(link, table)]);
  if (!has.length) return make;
  const is = has.map((h) => `${h.name} ${h.type}`).join(", ");
  if (is !== columns) no(`the table "${table}" is something else (${is}): give another name`);
  if (!isKey(keys, has, indexes)) no(`the table "${table}" has no key (${keys.join(", ")}): two servers would each have a row of their own`);
  return [];
}
/** Whether no two rows can have the same in all of `keys`. */
export const isKey = (keys: string[], has: any[], indexes: { sure: boolean; names: string[] }[]): boolean =>
  keys.every((k) => has.some((h) => h.name === k && h.must && h.exact)) && indexes.some((u) => u.sure && u.names.length === keys.length && keys.every((k) => u.names.includes(k)));
