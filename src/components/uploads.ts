import { constants, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import type { RowChanges, StateHub } from "@wcstack/state/hub";
import type { User } from "@wcstack/sync";
import { type Attrs, amount, empty, type Here, refused, say, stale, type Where } from "../base.js";
import { perRoom, replaceFile, roomsAt } from "../place.js";
import { drain, filesIn, HOLD } from "./intake.js";
import { Listed, type Listing, listing, type Row } from "./listed.js";
import { asName, extension, ID, isWhat, typeOf } from "./names.js";

/** A file without its `.json` is one that is still coming, for this long (ms). */
const LEFT = 3_600_000;
interface Options extends Listing {
  /** Of one file, and of all of them. */
  max: number;
  total: number;
}

/**
 * `<wcs-server-uploads path url accept max max-files max-total poll>`: where `<wcs-upload>` sends to. A POST to `url` adds, a GET of
 * `url/<id>` reads, and a row removed from the list is a file removed: what access.js says about the rows is what it says about the files.
 *
 * On the disk a file has the name the server made, beside `<id>.json` with the rest; the second one being there is what makes it exist.
 */
export class Uploads extends Listed {
  static readonly attributes = ["path", "url", "accept", "max", "max-files", "max-total", "poll"];
  static readonly tables = { files: { save: "save" } };
  static check(attrs: Attrs, where: Where): Options {
    const no = (why: string): never => {
      throw new Error(`<wcs-server-uploads path="${attrs.path}">: ${why}`);
    };
    const max = amount(attrs.max, 10 << 20, no, "max");
    if (max > HOLD / 2) no(`max is ${HOLD / 2} at most: a file is held in memory while it comes in`);
    return {
      ...listing("wcs-server-uploads", perRoom(attrs.path, where, false, no), attrs, no),
      max,
      total: amount(attrs["max-total"], 100 * max, no, "max-total"),
    };
  }
  static rooms(attrs: Attrs, where: Where): string[] {
    return roomsAt(attrs.path!, where.dir);
  }

  declare protected readonly o: Options;
  private readonly hub: StateHub;
  private readonly list: string;
  private readonly allowed: Here["allowed"];
  /** Kept, and not in the list yet. */
  private readonly coming = new Map<string, Row>();
  /** Taken off the list: the content waits until it is sure that the change was saved. */
  /** When each `.json` was read. */
  private readonly read = new Map<string, number>();
  private readonly gone = new Map<string, { row: Row; since: number }>();
  constructor(attrs: Attrs, where: Here) {
    super(Uploads.check(attrs, where));
    this.hub = where.hub;
    this.list = where.bound.files!;
    this.allowed = where.allowed;
    // (what a crash left: only names this class makes, and nothing that another process may be about to finish)
    for (const n of this.names())
      if ((/^\.[0-9a-f-]{36}\.json\.\d+\.part$/.test(n) || (ID.test(n) && !existsSync(this.at(`${n}.json`)))) && Date.now() - (lstatSync(this.at(n), { throwIfNoEntry: false })?.mtimeMs ?? 0) > LEFT)
        rmSync(this.at(n), { force: true });
    this.watch();
  }
  private at(name: string): string {
    return join(this.o.dir, name);
  }
  /** (made by the first file: somebody who only looks leaves nothing behind) */
  protected override names(): string[] {
    return existsSync(this.o.dir) ? readdirSync(this.o.dir) : [];
  }
  protected override tick(): void {
    for (const [id, g] of this.gone) if (Date.now() - g.since > 60_000) this.forget(id);
  }
  protected scan(names: string[]): Map<string, Row> {
    const now = new Map<string, Row>(),
      there = new Set(names);
    for (const n of names) {
      const id = n.endsWith(".json") ? n.slice(0, -5) : "";
      if (!ID.test(id) || !there.has(id)) continue;
      const s = lstatSync(this.at(id), { throwIfNoEntry: false });
      if (!s?.isFile()) continue;
      // (a row it knows is as it was, unless another process gave it another name)
      const at = lstatSync(this.at(n), { throwIfNoEntry: false })?.mtimeMs,
        known = at !== undefined && this.read.get(id) === at ? this.all.get(id) : undefined,
        r = known ?? this.told(id);
      if (at !== undefined) this.read.set(id, at);
      if (r) now.set(id, { id, name: r.name, type: typeOf(r.name), size: s.size, at: r.at, owner: r.owner });
    }
    return now;
  }
  private told(id: string): Pick<Row, "name" | "at" | "owner"> | null {
    try {
      const { name, at, owner } = JSON.parse(readFileSync(this.at(`${id}.json`), "utf8"));
      if (asName(name) === name && this.o.accept.has(extension(name)) && Number.isSafeInteger(at) && (owner === null || typeof owner === "string" || typeof owner === "number"))
        return { name, at, owner };
    } catch {
      // as below
    }
    console.error(`<wcs-server-uploads>: ${id}.json is not as it was written: left out`);
    return null;
  }
  private forget(id: string): void {
    this.gone.delete(id);
    rmSync(this.at(id), { force: true });
  }
  private write(r: Row): void {
    replaceFile(this.at(`${r.id}.json`), JSON.stringify({ name: r.name, at: r.at, owner: r.owner }));
    this.all.set(r.id, r);
    this.gone.delete(r.id);
  }
  private drop(r: Row): void {
    rmSync(this.at(`${r.id}.json`));
    this.all.delete(r.id);
    if (!this.coming.has(r.id)) this.gone.set(r.id, { row: r, since: Date.now() });
  }
  /** `undo`: the change was not saved elsewhere, so what it did to the files is taken back. */
  save({ put, del }: RowChanges, undo: boolean): void {
    if (!undo) for (const id of [...this.gone.keys()]) this.forget(id);
    const back: (() => void)[] = [];
    try {
      for (const { key } of del) {
        const r = this.all.get(key as string);
        if (!r || !existsSync(this.at(`${r.id}.json`))) throw stale();
        this.drop(r);
        back.push(() => this.write(r));
      }
      for (const { row, was } of put) {
        // a file comes in through `url` only: a row alone makes none
        const mine = this.all.get(row.id),
          from: any = mine ?? this.coming.get(row.id) ?? (undo ? this.gone.get(row.id)?.row : undefined);
        if (!from) throw was ? stale() : refused("no file");
        if (Object.keys(row).some((k) => k !== "name" && row[k] !== from[k])) throw refused("read-only");
        if (mine && (was?.name !== mine.name || this.told(row.id)?.name !== mine.name)) throw stale();
        if (mine && row.name === mine.name) continue;
        if (asName(row.name) !== row.name || extension(row.name) !== extension(from.name)) throw refused("name");
        this.write({ ...from, name: row.name });
        back.push(() => (mine ? this.write(mine) : this.drop(from)));
      }
    } catch (e: any) {
      for (const f of back.reverse())
        try {
          f();
        } catch (x) {
          console.error(x);
        }
      throw e.stale || e.reason ? e : Object.assign(e, { reason: "unavailable" });
    } finally {
      this.mark();
    }
  }
  protected async take(req: Request, user: User): Promise<Response> {
    if (req.method !== "POST") return empty(405);
    // (another site's page sends this person's cookie too)
    if (!this.allowed(req)) {
      if (+(req.headers.get("content-length") ?? 0) <= HOLD) await drain(req);
      return say(403, "another site");
    }
    return filesIn(req, JSON.stringify(user.id), this.o.max, (files) => this.keep(files, user));
  }
  /** (counted from this moment on: others ask in the same one) */
  private hasRoom(row: Row): boolean {
    const here = [...this.all.values(), ...[...this.coming.values()].filter((r) => !this.all.has(r.id))];
    if (here.length >= this.o.count || here.reduce((n, r) => n + r.size, row.size) > this.o.total) return false;
    this.coming.set(row.id, row);
    return true;
  }
  /** What to answer, once nothing of what was refused is left. */
  private async keep(files: globalThis.File[], user: User): Promise<Response> {
    const rows: Row[] = [],
      at = Date.now();
    try {
      for (const f of files) {
        const name = asName(f.name);
        if (!name) return say(400, "name");
        const body = new Uint8Array(await f.arrayBuffer());
        // (nor what is not what it says it is)
        if (!this.o.accept.has(extension(name)) || !isWhat(name, body)) return say(415, "type");
        if (body.length > this.o.max) return say(413, "too large");
        const row = { id: crypto.randomUUID(), name, type: typeOf(name), size: body.length, at, owner: user.id };
        if (!this.hasRoom(row)) return say(507, "full");
        rows.push(row);
        mkdirSync(this.o.dir, { recursive: true, mode: 0o700 });
        const h = await open(this.at(row.id), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW | constants.O_SYNC, 0o600);
        try {
          await h.writeFile(body);
        } finally {
          await h.close();
        }
      }
      const r = (await this.hub.add(user, this.list, rows)) as { ok: boolean; reason: string };
      if (!r.ok) return say(r.reason.startsWith("not saved") ? 503 : 403, r.reason);
      return say(201, rows.map((x) => x.id).join("\n"));
    } catch (e) {
      console.error(e);
      return say(503, "unavailable");
    } finally {
      for (const { id } of rows) {
        this.coming.delete(id);
        if (!this.all.has(id) && !this.gone.has(id)) rmSync(this.at(id), { force: true });
      }
    }
  }
  override close(): void {
    super.close();
    for (const id of [...this.gone.keys()]) this.forget(id);
  }
}
