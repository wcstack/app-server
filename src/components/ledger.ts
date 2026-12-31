import { randomUUID } from "node:crypto";
import type { Bucket } from "./buckets.js";
import { type Link, ownTable } from "./links.js";

/** How long the content of a removed file stays (the change may be taken back), and that of one that never came into the list (s). */
const GRACE = 600;
/** How often what is over is looked for (ms). */
const EACH = 60_000;
/** The beginning of an id that is being removed. */
const DEAD = "x ";
const DUE = `now() + interval '${GRACE} seconds'`;

/**
 * What is in the bucket, written down before it is there. No object is without a line here, and no row of the list without one: the
 * database sees to it (a foreign key). So a server may stop at any moment, and what it leaves is found and removed.
 *
 * `gone`: not counted any more. `due`: when to look whether the list has it; null: it has. One that is being removed gets another id in
 * one step, which the foreign key does not allow while the list has it; after that no row can name it again.
 */
export class Ledger {
  private readonly name: string;
  constructor(
    private readonly link: Link,
    private readonly table: string,
    private readonly bucket: Bucket,
  ) {
    this.name = `${table}_content`;
  }
  sql(no: (why: string) => never): Promise<string[]> {
    const t = this.name;
    return ownTable(
      this.link,
      t,
      "id text, room text, size bigint, gone boolean, due timestamp with time zone",
      ["id"],
      [
        `CREATE TABLE "${t}" (id text PRIMARY KEY, room text not null, size bigint not null, gone boolean not null, due timestamptz)`,
        `CREATE INDEX "${t}_room" ON "${t}" (room) WHERE NOT gone`,
        `CREATE INDEX "${t}_due" ON "${t}" (due) WHERE due IS NOT NULL`,
      ],
      no,
    );
  }
  /** (the name of a room has no dot) */
  private key(room: string | null, id: string): string {
    return `${this.bucket.prefix}${this.table}/${room ?? "no.rooms"}/${id}`;
  }
  /** Counts it, unless the room is full: on all servers together. */
  async begin(room: string | null, id: string, size: number, count: number, total: number): Promise<boolean> {
    let fits = false;
    await this.link.together(null, async (run) => {
      await run("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`${this.name} ${room ?? ""}`]);
      const [{ n, all }] = (await run(`SELECT count(*) AS n, coalesce(sum(size), 0)::float8 AS all FROM "${this.name}" WHERE room = $1 AND NOT gone`, [room ?? ""])).rows as [any];
      fits = n < count && all + size <= total;
      if (fits) await run(`INSERT INTO "${this.name}" (id, room, size, gone, due) VALUES ($1, $2, $3, false, ${DUE})`, [id, room ?? "", size]);
    });
    return fits;
  }
  /** The list is about to lose them, or has not got them. `now`: nobody will ask for them any more. */
  async leaving(ids: string[], now = false): Promise<void> {
    if (ids.length) await this.link.query(`UPDATE "${this.name}" SET gone = true, due = ${now ? "now()" : DUE} WHERE id = ANY($1)`, [ids]);
  }
  /** The list is about to have them, or still has them: they count, and somebody looks later whether it is so. */
  async staying(ids: string[]): Promise<void> {
    if (ids.length) await this.link.query(`UPDATE "${this.name}" SET gone = false, due = ${DUE} WHERE id = ANY($1)`, [ids]);
  }
  /** The list has them, unless somebody took them out of it in this very moment. */
  async listed(ids: string[]): Promise<void> {
    if (ids.length) await this.link.query(`UPDATE "${this.name}" SET due = NULL WHERE id = ANY($1) AND NOT gone`, [ids]);
  }
  put(room: string | null, id: string, body: Uint8Array): Promise<void> {
    return this.bucket.put(this.key(room, id), body);
  }
  get(room: string | null, id: string): ReturnType<Bucket["get"]> {
    return this.bucket.get(this.key(room, id));
  }
  /** Each server does it: two at once do no harm. */
  private async sweep(): Promise<void> {
    const t = `"${this.name}"`,
      has = `EXISTS (SELECT 1 FROM "${this.table}" AS l WHERE l.id = ${t}.id)`;
    await this.link.query(`UPDATE ${t} SET gone = false, due = NULL WHERE due <= now() AND ${has}`);
    await this.link.query(`UPDATE ${t} SET id = '${DEAD}' || id, gone = true WHERE due <= now() AND NOT starts_with(id, '${DEAD}') AND NOT ${has}`);
    const dead = await this.link.query(`SELECT id, room FROM ${t} WHERE due <= now() AND starts_with(id, '${DEAD}') ORDER BY due LIMIT 500`);
    for (let i = 0; i < dead.length; i += 8)
      await Promise.all(
        dead.slice(i, i + 8).map(async ({ id, room }) => {
          await this.bucket.del(this.key(room || null, id.slice(DEAD.length)));
          await this.link.query(`DELETE FROM ${t} WHERE id = $1`, [id]);
        }),
      );
  }
  /** Removes what is over, now and from time to time. */
  watch(): Promise<void> {
    let said = "";
    const look = (): Promise<void> =>
      this.sweep()
        .then(
          () => void (said = ""),
          (e) => {
            if (e.message !== said) console.error(`<wcs-server-uploads>: not cleared away yet: ${(said = e.message)}`);
          },
        )
        .then(() => this.link.later(EACH, () => void look()));
    return look();
  }
  /** A bucket that is not there, or not ours, is a mistake to see at the start. */
  async attempt(): Promise<void> {
    const key = this.key("start.try", randomUUID()),
      text = "wcstack";
    await this.bucket.put(key, new TextEncoder().encode(text));
    const got = await this.bucket.get(key),
      same = got && (await new Response(got.body).text()) === text;
    await this.bucket.del(key);
    if (!same) throw new Error("the bucket does not give back what it was given");
  }
}
