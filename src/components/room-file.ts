/** `<wcs-server-file>` where there is no disk: what is only read comes with the program, what is written is a row of the room's database. */
import { type Attrs, amount, Component, declare, type Here, refused, type Where } from "../base.js";
import { type Joined, nobody } from "./database.js";
import { named } from "./room.js";

interface Options {
  path: string;
  json: boolean;
  max: number;
  readonly: boolean;
}
interface Statements {
  get: { get(path: string): any };
  put: { run(path: string, text: string): unknown };
  del: { run(path: string): unknown };
}
export class RoomFile extends Component {
  static readonly attributes = ["path", "type", "max", "poll", "readonly"];
  static readonly wcBindable = declare(["value"], ["value"]);
  static readonly stores = { value: "save" };

  static check({ path = "", type = path.endsWith(".json") ? "json" : "text", max, readonly }: Attrs, where: Where): Options {
    const no = (why: string): never => {
      throw new Error(`<wcs-server-file path="${path}">: ${why}`);
    };
    if (type !== "json" && type !== "text") no("type is json or text");
    if (readonly !== undefined) {
      if (!where.cloud!.texts.has(path)) no("it does not come with the program: a readonly file is one of the app's directory, without {room}");
    } else if (where.room !== null && !path.includes("{room}")) no("every room would write this: put {room} in the path");
    return { path: readonly === undefined ? named(path, where.room, no) : path, json: type === "json", max: amount(max, 1 << 20, no, "max"), readonly: readonly !== undefined };
  }
  private static join(where: Where): Joined<Statements> {
    return where.sqlite.join("file", "", nobody, 0, (db) => {
      db.exec("CREATE TABLE IF NOT EXISTS wcs_file (path text PRIMARY KEY, text text not null)");
      return {
        own: {
          get: db.prepare("SELECT text FROM wcs_file WHERE path = ?"),
          put: db.prepare("INSERT INTO wcs_file (path, text) VALUES (?, ?) ON CONFLICT DO UPDATE SET text = excluded.text"),
          del: db.prepare("DELETE FROM wcs_file WHERE path = ?"),
        },
      };
    });
  }
  static rooms(attrs: Attrs, where: Where): string[] {
    const o = RoomFile.check(attrs, where);
    return !o.readonly && RoomFile.join(where).own.get.get(o.path) ? [where.cloud!.room!] : [];
  }

  private readonly o: Options;
  private readonly own: Statements | null;
  private text: string | null;
  constructor(attrs: Attrs, where: Here) {
    super();
    this.o = RoomFile.check(attrs, where);
    this.own = this.o.readonly ? null : RoomFile.join(where).own;
    this.text = this.own ? (this.own.get.get(this.o.path)?.text ?? null) : where.cloud!.texts.get(this.o.path)!;
    try {
      void this.value;
    } catch {
      throw new Error(`${this.o.path} is not JSON`);
    }
  }
  /** undefined: there is no file yet, and the state has what it starts with. */
  get value(): unknown {
    return this.text === null ? undefined : this.o.json ? JSON.parse(this.text) : this.text;
  }
  save(v: unknown): void {
    const { path, json, max } = this.o,
      // (undefined: a change is taken back, and there was no file before it)
      text = v === undefined ? null : json ? JSON.stringify(v) : v;
    if (text === (json && this.text !== null ? JSON.stringify(this.value) : this.text)) return;
    if (!this.own) throw refused("read-only", `${path} is readonly`);
    if (text !== null && typeof text !== "string") throw refused("not a text");
    if (text !== null && Buffer.byteLength(text) > max) throw refused("too large", `more than ${max}`);
    if (text === null) this.own.del.run(path);
    else this.own.put.run(path, text);
    this.text = text;
  }
}
