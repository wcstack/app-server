import { existsSync, lstatSync, statSync } from "node:fs";
import { join } from "node:path";
import { type Attrs, empty, type Here, type Where } from "../base.js";
import { place } from "../place.js";
import { Listed, type Listing, listing } from "./listed.js";
import { asName, extension, typeOf } from "./names.js";
import type { Row } from "./shown.js";

/**
 * `<wcs-server-directory path url accept max-files poll>`: `files` is the files somebody put there, under their own names. It is only
 * read: there is nothing in it that writes.
 */
export class Directory extends Listed {
  static readonly attributes = ["path", "url", "accept", "max-files", "poll"];
  static check(attrs: Attrs, where: Where): Listing {
    const no = (why: string): never => {
        throw new Error(`<wcs-server-directory path="${attrs.path}">: ${why}`);
      },
      dir = place(attrs.path, where, where.room, true, no);
    if (!attrs.path!.includes("{room}") && !statSync(dir, { throwIfNoEntry: false })?.isDirectory()) no("not a directory");
    return listing("wcs-server-directory", dir, attrs, no);
  }
  /** A room for which nobody made a directory has no files. */
  private readonly mayLack: boolean;
  constructor(attrs: Attrs, where: Here) {
    super(Directory.check(attrs, where));
    this.mayLack = attrs.path!.includes("{room}");
    this.watch();
  }
  protected override names(): string[] {
    return this.mayLack && !existsSync(this.o.dir) ? [] : super.names();
  }
  protected async take(): Promise<Response> {
    return empty(405);
  }
  protected scan(names: string[]): Map<string, Row> {
    const now = new Map<string, Row>();
    for (const n of names) {
      if (now.size >= this.o.count) break;
      if (!this.o.accept.has(extension(n)) || asName(n) !== n) continue;
      const s = lstatSync(join(this.o.dir, n), { throwIfNoEntry: false });
      if (s?.isFile()) now.set(n, { id: n, name: n, type: typeOf(n), size: s.size, at: Math.round(s.mtimeMs), owner: null });
    }
    return now;
  }
}
