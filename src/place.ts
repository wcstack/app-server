/** Where the paths of server.html lead, and the few ways the disk is written to. */
import { closeSync, constants, existsSync, lstatSync, openSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, posix, relative, resolve, sep } from "node:path";

/** A room's name. */
export const ROOM = /^[\w-]{1,64}$/;
/** Whether `to` is `from`, or in it. */
export const inside = (from: string, to: string): boolean => {
  const way = relative(from, to);
  return way.split(sep)[0] !== ".." && resolve(from, way) === resolve(to);
};
/** `path`, which may have the room's name in it. */
export function template(path: string | undefined, room: string | null, no: (why: string) => never): string {
  if (!path) return no("path=");
  if (path.includes("{room}") && room === null) no("this app has no rooms");
  // (`{room}.txt` and `{room}-notes.txt` are one file, for a room and another)
  if (path.replace(/(^|\/)\{room\}(?=\/|$)/, "").includes("{room}") || (path.includes("{room}") && path.split("/").includes(".."))) no("{room} is a directory, once: ./data/{room}/notes.txt");
  return path;
}
/** Where `path` really is: neither `..` nor a link leads out of the app. What is written to is in data/ only. */
export function place(path: string | undefined, { dir, data }: { dir: string; data: string }, room: string | null, readonly: boolean, no: (why: string) => never): string {
  const asked = resolve(dir, template(path, room, no).replaceAll("{room}", () => room!));
  if (!inside(resolve(dir), asked)) no("outside the app");
  // (what is there of the way to it)
  let up = dirname(asked);
  while (!existsSync(up)) up = dirname(up);
  const real = join(realpathSync(up), relative(up, asked));
  if (!inside(realpathSync(dir), real)) no("outside the app");
  // (the process may write nowhere else either, where its runtime can be told so)
  if (!readonly && !inside(existsSync(data) ? realpathSync(data) : data, real)) no("only what is in data/ can be written: put it there, or say readonly");
  return real;
}
/** ... of what each room has one of. */
export function perRoom(path: string | undefined, where: { dir: string; data: string; room: string | null }, readonly: boolean, no: (why: string) => never): string {
  if (where.room !== null && !readonly && !path?.includes("{room}")) no("every room would write this: put {room} in the path");
  return place(path, where, where.room, readonly, no);
}
/** Of two paths with `{room}`: whether one could be, or be in, the other, for some rooms. */
export const overlap = (a: string, b: string): boolean => compare(a, b) !== null;
/** ... and that of one room, that of another. */
export const meet = (a: string, b: string): boolean => compare(a, b) === true;
/** null: they have nothing to do with each other. True: for two different rooms. */
function compare(a: string, b: string): boolean | null {
  const [x, y] = [a, b].map((p) => posix.normalize(p).split("/").filter((s) => s && s !== ".")) as [string[], string[]];
  let other = false;
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    if (x[i] === y[i]) continue;
    const name = x[i] === "{room}" ? y[i]! : y[i] === "{room}" ? x[i]! : "";
    if (!ROOM.test(name)) return null;
    other = true;
  }
  return other;
}
/** The rooms that have something at a `path` with `{room}` in it. */
export function roomsAt(path: string, dir: string): string[] {
  const way = path.split("/"),
    i = way.indexOf("{room}"),
    up = resolve(dir, way.slice(0, i).join("/"));
  return i >= 0 && existsSync(up) ? readdirSync(up).filter((n) => ROOM.test(n) && existsSync(resolve(up, n, ...way.slice(i + 1)))) : [];
}
/** Opens what is there under this very name: a link leads elsewhere. (A restricted Deno follows it before it opens.) */
export function openHere(file: string, flags: number, mode?: number): number {
  const fd = openSync(file, flags | constants.O_NOFOLLOW, mode);
  if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) {
    closeSync(fd);
    throw Object.assign(new Error(`ELOOP: ${file} is a link`), { code: "ELOOP" });
  }
  return fd;
}
/** All of `text` or nothing: a new file takes the old one's name. */
export function replaceFile(file: string, text: string): void {
  const part = join(dirname(file), `.${basename(file)}.${process.pid}.part`);
  try {
    // (O_SYNC: on the disk before it takes the name; `fsync` is not to be had in a restricted process)
    const fd = openHere(part, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_SYNC, 0o600);
    try {
      writeFileSync(fd, text);
    } finally {
      closeSync(fd);
    }
    renameSync(part, file);
  } catch (e) {
    rmSync(part, { force: true });
    throw e;
  }
}
