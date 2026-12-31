import { type Attrs, amount, DAY, declare, type Here, NAME, refused, stale, type Where } from "../base.js";
import { columnsAt, indexesAt, isKey, type Link, Shared } from "./links.js";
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
export class PostgresSession extends Shared {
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
      [has, indexes] = await Promise.all([columnsAt(link, table), indexesAt(link, table)]);
    if (!has.length)
      return [`CREATE TABLE "${table}" (id text not null, name text not null, value text not null, used timestamptz not null, PRIMARY KEY (id, name))`, `CREATE INDEX "${table}_used" ON "${table}" (used)`];
    const is = has.map((h) => `${h.name} ${h.type}`).join(", ");
    if (is !== "id text, name text, value text, used timestamp with time zone") no(`this table is something else (${is}): give another name`);
    if (!isKey(["id", "name"], has, indexes)) no("this table has no key (id, name): two servers would each have a row of their own");
    return [];
  }
  static async start(attrs: Attrs, where: Where): Promise<void> {
    const { link, table, keep, no } = PostgresSession.check(attrs, where),
      sql = await PostgresSession.sql(attrs, where);
    if (where.develop) await link.make(sql);
    else if (sql.length) no(`there is no such table. This would make it:\n  ${sql.join(";\n  ")};`);
    const tidy = async (): Promise<void> => {
      // (first those that are here, however long: only what nobody is in is forgotten)
      const here = [...visited].filter((s) => s.link === link && s.table === table);
      await link.query(`UPDATE "${table}" SET used = now() WHERE (id, name) IN (SELECT * FROM unnest($1::text[], $2::text[]))`, [here.map((s) => s.room), here.map((s) => s.name)]);
      await link.query(`DELETE FROM "${table}" WHERE used <= now() - make_interval(secs => $1)`, [keep]);
    };
    // (another server may be at it: what is over is not read, and goes the next time)
    const again = (): Promise<void> =>
      tidy()
        .catch((e) => console.error(e.message))
        .then(() => link.later(Math.min(3_600_000, (keep * 1000) / 4), again));
    await again();
  }
  static async rooms(attrs: Attrs, where: Where): Promise<string[]> {
    const { link, table, keep } = PostgresSession.check(attrs, where);
    return (await link.query(`SELECT DISTINCT id FROM "${table}" WHERE used > now() - make_interval(secs => $1)`, [keep])).map((r) => r.id);
  }

  private readonly o: Options;
  private readonly name: string;
  private readonly first: unknown;
  private readonly revive: (text: string | null) => unknown;
  private text: string | null = null;
  constructor(attrs: Attrs, where: Here) {
    const o = PostgresSession.check(attrs, where);
    super(o.link, o.table, where.room);
    this.o = o;
    this.name = where.bound.value!;
    this.first = where.first(this.name);
    this.revive = reviving(this.first, where, this.name);
  }
  protected async begin(): Promise<void> {
    this.text = await this.read();
  }
  visited(): void {
    visited.add(this);
    if (this.text !== null) this.link.query(`UPDATE "${this.table}" SET used = now() WHERE id = $1 AND name = $2`, [this.room, this.name]).catch((e) => console.error(e.message));
  }
  private async read(): Promise<string | null> {
    const [r] = await this.link.query(`SELECT value FROM "${this.table}" WHERE id = $1 AND name = $2 AND used > now() - make_interval(secs => $3)`, [this.room, this.name, this.o.keep]);
    return r?.value ?? null;
  }
  /** Another server wrote it, or took back what it wrote. (Gone without a word: it was forgotten while somebody is here, and the next change writes it again.) */
  protected async look(told: boolean): Promise<void> {
    const now = await this.read();
    if (this.closed || (now === null && !told) || now === this.text) return;
    this.text = now;
    this.tell("value", this.value ?? this.first);
  }
  get value(): unknown {
    return this.revive(this.text);
  }
  save(v: unknown): Promise<void> {
    const text = v === undefined ? null : JSON.stringify(v),
      { max, keep } = this.o,
      table = `"${this.table}"`,
      id = [this.room, this.name];
    if (text !== null && Buffer.byteLength(text) > max) throw refused("too large", `more than ${max}`);
    return this.turn(async () => {
      if (text === this.text) return;
      await this.link.together(this, async (run) => {
        const read = async (): Promise<any> => (await run(`SELECT value, used > now() - make_interval(secs => $3) AS good FROM ${table} WHERE id = $1 AND name = $2 FOR UPDATE`, [...id, keep])).rows[0];
        const other = (value: string): Error => {
          this.text = value;
          return stale({ value: this.value ?? this.first });
        };
        const now = await read();
        if (now?.good && now.value !== this.text) throw other(now.value);
        if (text === null) await run(`DELETE FROM ${table} WHERE id = $1 AND name = $2`, id);
        else if (now) await run(`UPDATE ${table} SET value = $3, used = now() WHERE id = $1 AND name = $2`, [...id, text]);
        // (another server's came in this moment)
        else if (!(await run(`INSERT INTO ${table} (id, name, value, used) VALUES ($1, $2, $3, now()) ON CONFLICT DO NOTHING RETURNING id`, [...id, text])).rows.length) {
          const theirs = await read();
          throw theirs ? other(theirs.value) : stale();
        }
      });
      this.text = text;
    });
  }
  override close(): void {
    visited.delete(this);
    super.close();
  }
}
