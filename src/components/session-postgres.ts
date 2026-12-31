import { type Attrs, amount, Component, DAY, declare, type Here, NAME, refused, stale, type Where } from "../base.js";
import { type Link, type Member, Turns } from "./links.js";
import { reviving } from "./session.js";

interface Options {
  link: Link;
  table: string;
  /** How long a value nobody uses is kept (s). */
  keep: number;
  max: number;
  no(why: string): never;
}
/** Those somebody is in, for the clock that tidies up. */
const visited = new Set<PostgresSession>();

/** `<wcs-server-session url-env table days max>`: as with `path`, for an app that several servers run. */
export class PostgresSession extends Component implements Member {
  static readonly attributes = ["url-env", "table", "days", "max"];
  static readonly wcBindable = declare(["value"], ["value"]);
  static readonly stores = { value: "save" };

  static check({ "url-env": env, table = "", days, max }: Attrs, where: Where): Options {
    const no = (why: string): never => {
      throw new Error(`<wcs-server-session table="${table}">: ${why}`);
    };
    if (where.room === null) no("this app has no rooms: <wcs-server-postgres>");
    if (!NAME.test(table)) no(`"${table}" is not a name: another app in this database has its own`);
    return { link: where.links.of(env, no), table, keep: (amount(days, 30, no, "days") * DAY) / 1000, max: amount(max, 262_144, no, "max"), no };
  }
  static async sql(attrs: Attrs, where: Where): Promise<string[]> {
    const { link, table, no } = PostgresSession.check(attrs, where),
      has = await link.query("SELECT attname AS name, format_type(atttypid, atttypmod) AS type FROM pg_attribute WHERE attrelid = to_regclass($1) AND attnum > 0 AND NOT attisdropped ORDER BY attnum", [`"${table}"`]);
    if (!has.length)
      return [`CREATE TABLE "${table}" (id text not null, name text not null, value text not null, used timestamptz not null, PRIMARY KEY (id, name))`, `CREATE INDEX "${table}_used" ON "${table}" (used)`];
    const is = has.map((h) => `${h.name} ${h.type}`).join(", ");
    if (is !== "id text, name text, value text, used timestamp with time zone") no(`this table is something else (${is}): give another name`);
    return [];
  }
  static async start(attrs: Attrs, where: Where): Promise<void> {
    const { link, table, keep, no } = PostgresSession.check(attrs, where),
      sql = await PostgresSession.sql(attrs, where);
    if (where.develop) await link.make(sql);
    else if (sql.length) no(`there is no such table. This would make it:\n  ${sql.join(";\n  ")};`);
    const tidy = async (): Promise<void> => {
      // (first those that are here, however long: only what nobody is in is forgotten)
      const here = [...visited].filter((s) => s.o.link === link && s.table === table);
      await link.query(`UPDATE "${table}" SET used = now() WHERE (id, name) IN (SELECT * FROM unnest($1::text[], $2::text[]))`, [here.map((s) => s.room), here.map((s) => s.name)]);
      await link.query(`DELETE FROM "${table}" WHERE used <= now() - make_interval(secs => $1)`, [keep]);
    };
    const again = (): void => link.later(Math.min(3_600_000, (keep * 1000) / 4), () => void tidy().catch((e) => link.say(e)).then(again));
    await tidy();
    again();
  }
  static async rooms(attrs: Attrs, where: Where): Promise<string[]> {
    const { link, table, keep } = PostgresSession.check(attrs, where);
    return (await link.query(`SELECT DISTINCT id FROM "${table}" WHERE used > now() - make_interval(secs => $1)`, [keep])).map((r) => r.id);
  }

  readonly table: string;
  readonly room: string;
  readonly ready: Promise<void>;
  private readonly o: Options;
  private readonly name: string;
  private readonly revive: (text: string | null) => unknown;
  private readonly turns = new Turns();
  private text: string | null = null;
  private closed = false;
  constructor(attrs: Attrs, where: Here) {
    super();
    this.o = PostgresSession.check(attrs, where);
    this.table = this.o.table;
    this.room = where.room!;
    this.name = where.bound.value!;
    this.revive = reviving(where, this.name);
    this.o.link.join(this);
    this.ready = this.o.link.heard().then(() =>
      this.turns.take(async () => {
        this.text = await this.read();
      }),
    );
  }
  visited(): void {
    visited.add(this);
    if (this.text !== null) this.o.link.query(`UPDATE "${this.table}" SET used = now() WHERE id = $1 AND name = $2`, [this.room, this.name]).catch((e) => this.o.link.say(e));
  }
  private async read(): Promise<string | null> {
    const [r] = await this.o.link.query(`SELECT value FROM "${this.table}" WHERE id = $1 AND name = $2 AND used > now() - make_interval(secs => $3)`, [this.room, this.name, this.o.keep]);
    return r?.value ?? null;
  }
  /** Another server wrote it? (Forgotten there while somebody is here: it is written again with the next change.) */
  changed(): void {
    this.turns
      .take(async () => {
        if (this.closed) return;
        const now = await this.read();
        if (this.closed || now === null || now === this.text) return;
        this.text = now;
        this.tell("value", this.value);
      })
      .catch((e) => {
        this.o.link.say(e);
        this.o.link.later(1000, () => this.changed());
      });
  }
  get value(): unknown {
    return this.revive(this.text);
  }
  save(v: unknown): Promise<void> {
    const text = v === undefined ? null : JSON.stringify(v),
      { link, max, keep } = this.o,
      table = `"${this.table}"`,
      id = [this.room, this.name];
    if (text !== null && Buffer.byteLength(text) > max) throw refused("too large", `more than ${max}`);
    return this.turns.take(async () => {
      if (text === this.text) return;
      await link.together(this, async (run) => {
        const read = async (): Promise<any> => (await run(`SELECT value, used > now() - make_interval(secs => $3) AS good FROM ${table} WHERE id = $1 AND name = $2 FOR UPDATE`, [...id, keep])).rows[0];
        const other = (value: string): Error => {
          this.text = value;
          return stale({ value: this.value });
        };
        const now = await read();
        if (now?.good && now.value !== this.text) throw other(now.value);
        if (text === null) await run(`DELETE FROM ${table} WHERE id = $1 AND name = $2`, id);
        else if (now) await run(`UPDATE ${table} SET value = $3, used = now() WHERE id = $1 AND name = $2`, [...id, text]);
        // (another server's came in this moment)
        else if (!(await run(`INSERT INTO ${table} (id, name, value, used) VALUES ($1, $2, $3, now()) ON CONFLICT DO NOTHING RETURNING id`, [...id, text])).rows.length) throw other((await read())!.value);
      });
      this.text = text;
    });
  }
  close(): void {
    this.closed = true;
    visited.delete(this);
    this.o.link.leave(this);
  }
}
