import { closeSync, constants, fstatSync, mkdirSync, readFileSync, rmSync, type Stats, statSync } from "node:fs";
import { dirname, extname } from "node:path";
import { type Attrs, amount, Component, declare, type Here, refused, stale, type Where } from "../base.js";
import { openHere, perRoom, replaceFile, roomsAt } from "../place.js";

interface Options {
  file: string;
  json: boolean;
  max: number;
  poll: number;
  readonly: boolean;
}
const markOf = (s: Stats): string => `${s.ino}/${s.size}/${s.mtimeMs}/${s.ctimeMs}`;

/**
 * `<wcs-server-file path type max poll readonly>`: `value` is the file, JSON or text; written before anyone sees the change, all of it or
 * nothing. The path is the markup's: no value of the state can name a file. `{room}` in it is the room's name.
 */
export class File extends Component {
  static readonly attributes = ["path", "type", "max", "poll", "readonly"];
  static readonly wcBindable = declare(["value"], ["value"]);
  static readonly stores = { value: "save" };

  static check(attrs: Attrs, where: Where): Options {
    const { path = "", max, poll } = attrs,
      no = (why: string): never => {
        throw new Error(`<wcs-server-file path="${path}">: ${why}`);
      },
      readonly = attrs.readonly !== undefined,
      type = attrs.type ?? (extname(path) === ".json" ? "json" : "text");
    if (type !== "json" && type !== "text") no("type is json or text");
    return {
      file: perRoom(path, where, readonly, no),
      json: type === "json",
      max: amount(max, 1 << 20, no, "max"),
      poll: amount(poll, 500, no, "poll"),
      readonly,
    };
  }
  static rooms(attrs: Attrs, where: Where): string[] {
    return roomsAt(attrs.path!, where.dir);
  }

  private readonly o: Options;
  private text: string | null = null;
  private now: unknown;
  private seen: string | undefined;
  private said = "";
  private readonly timer: ReturnType<typeof setInterval>;
  constructor(attrs: Attrs, where: Here) {
    super();
    this.o = File.check(attrs, where);
    // (a file that cannot be read is a mistake to see at once)
    this.take(this.read());
    this.timer = setInterval(() => this.look(), this.o.poll);
  }
  /** The text, or null when there is no such file. */
  private read(): string | null {
    const { file, max } = this.o;
    let fd: number;
    try {
      fd = openHere(file, constants.O_RDONLY | constants.O_NONBLOCK);
    } catch (e: any) {
      if (e.code === "ENOENT") return null;
      throw e;
    }
    try {
      const s = fstatSync(fd);
      if (!s.isFile()) throw new Error(`${file} is not a file`);
      if (s.size > max) throw new Error(`${file} is larger than ${max}`);
      this.seen = markOf(s);
      return readFileSync(fd, "utf8");
    } finally {
      closeSync(fd);
    }
  }
  private take(text: string | null): void {
    let value: unknown;
    try {
      value = text === null ? undefined : this.o.json ? JSON.parse(text) : text;
    } catch {
      // (its message has a piece of the file)
      throw new Error(`${this.o.file} is not JSON`);
    }
    this.text = text;
    this.now = value;
  }
  /** Another program wrote it? What is there now, if it can be read: a file half written is looked at again. */
  private look(): void {
    try {
      const s = statSync(this.o.file, { throwIfNoEntry: false });
      if (!s || markOf(s) === this.seen) return;
      const text = this.read();
      if (text === null || text === this.text) return;
      this.take(text);
      this.said = "";
      this.tell("value", this.value);
    } catch (e: any) {
      this.seen = undefined;
      if (e.message !== this.said) console.error(`<wcs-server-file>: ${(this.said = e.message)}`);
    }
  }
  /** undefined: there is no file yet, and the state has what it starts with. */
  get value(): unknown {
    return structuredClone(this.now);
  }
  save(v: unknown): void {
    const { file, json, max, readonly } = this.o,
      // (undefined: a change is taken back, and there was no file before it)
      text = v === undefined ? null : json ? `${JSON.stringify(v, null, 2)}\n` : v;
    if (json ? JSON.stringify(v) === JSON.stringify(this.now) : text === this.text) return;
    if (readonly) throw refused("read-only", `${file} is readonly`);
    if (text !== null && typeof text !== "string") throw refused("not a text");
    if (text !== null && Buffer.byteLength(text) > max) throw refused("too large", `more than ${max}`);
    try {
      const now = this.read();
      if (now !== null && now !== this.text) {
        this.take(now);
        throw stale({ value: this.value });
      }
      this.seen = undefined;
      if (text === null) rmSync(file, { force: true });
      else {
        mkdirSync(dirname(file), { recursive: true });
        replaceFile(file, text);
      }
    } catch (e: any) {
      throw e.stale ? e : Object.assign(e, { reason: "unavailable" });
    }
    this.text = text;
    this.now = structuredClone(v);
  }
  close(): void {
    clearInterval(this.timer);
  }
}
