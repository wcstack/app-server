/** Files in one directory. */
import { closeSync, constants, createReadStream, existsSync, fstatSync, readdirSync, readSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { type Attrs, amount } from "../base.js";
import { openHere } from "../place.js";
import { accepted, isWhat } from "./names.js";
import { type Found, type Row, Shown } from "./shown.js";

export interface Listing {
  tag: string;
  dir: string;
  accept: Set<string>;
  count: number;
  poll: number;
}
export function listing(tag: string, dir: string, { accept, "max-files": count, poll }: Attrs, no: (why: string) => never): Listing {
  if (existsSync(dir) && realpathSync(dir) !== dir) no("outside the app (a link)");
  return { tag, dir, accept: accepted(accept, no), count: amount(count, 1000, no, "max-files"), poll: amount(poll, 1000, no, "poll") };
}

export abstract class Listed extends Shown {
  private seen = "";
  private said = "";
  private timer: ReturnType<typeof setInterval> | undefined;
  constructor(protected readonly o: Listing) {
    super();
  }
  protected abstract scan(names: string[]): Map<string, Row>;
  protected tick(): void {}
  protected names(): string[] {
    return readdirSync(this.o.dir);
  }
  protected watch(): void {
    this.look(false);
    if (this.said) throw new Error(`<${this.o.tag}>: ${this.said}`);
    this.timer = setInterval(() => {
      this.look(true);
      this.tick();
    }, this.o.poll);
  }
  /** What is there now: another program, or a person, may have put it there or taken it away. */
  private look(tell: boolean): void {
    try {
      const now = this.scan(this.names().filter((n) => !n.startsWith(".")).sort()),
        before = this.seen;
      this.said = "";
      this.mark(now);
      if (this.seen === before) return;
      this.all = now;
      if (tell) this.tell("files", this.files);
    } catch (e: any) {
      if (e.message !== this.said) console.error(`<${this.o.tag}>: ${(this.said = e.message)}`);
    }
  }
  protected mark(files = this.all): void {
    this.seen = [...files.values()]
      .map((r) => `${r.id}/${r.size}/${r.at}/${r.name}`)
      .sort()
      .join("\n");
  }
  protected find(r: Row): Found | null {
    let fd: number;
    try {
      fd = openHere(join(this.o.dir, r.id), constants.O_RDONLY | constants.O_NONBLOCK);
    } catch {
      return null;
    }
    const close = (): void => closeSync(fd);
    try {
      const s = fstatSync(fd),
        start = Buffer.alloc(16);
      if (s.isFile()) {
        readSync(fd, start, 0, 16, 0);
        return {
          size: s.size,
          etag: `"${s.ino}-${s.size}-${Math.round(s.mtimeMs)}"`,
          sound: isWhat(r.name, start),
          // (as long as it said, whatever is added to the file meanwhile)
          body: () => Readable.toWeb(createReadStream("", { fd, start: 0, end: s.size - 1 })) as unknown as BodyInit,
          close,
        };
      }
    } catch (e) {
      close();
      throw e;
    }
    close();
    return null;
  }
  close(): void {
    clearInterval(this.timer);
  }
}
