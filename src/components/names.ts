/** Files as people name them, and what each may be shown as. */

/** Anything else is only ever saved to the reader's disk. The second: how such a file begins. */
const TYPES = new Map<string, [type: string, is?: RegExp]>([
  ["png", ["image/png", /^\x89PNG\r\n\x1a\n/]],
  ["jpg", ["image/jpeg", /^\xff\xd8\xff/]],
  ["jpeg", ["image/jpeg", /^\xff\xd8\xff/]],
  ["gif", ["image/gif", /^GIF8[79]a/]],
  ["webp", ["image/webp", /^RIFF[^]{4}WEBP/]],
  ["pdf", ["application/pdf", /^%PDF-/]],
  ["txt", ["text/plain; charset=utf-8"]],
  ["csv", ["text/csv; charset=utf-8"]],
  ["zip", ["application/zip", /^PK/]],
]);
export const extension = (name: string): string => {
  const i = name.lastIndexOf(".");
  return i > 0 ? name.slice(i + 1).toLowerCase() : "";
};
export const headerType = (name: string): string => TYPES.get(extension(name))?.[0] ?? "application/octet-stream";
/** ... in a row of the list. */
export const typeOf = (name: string): string => headerType(name).split(";")[0]!;
/** Whether it begins as its name says. */
export const isWhat = (name: string, start: Uint8Array): boolean => {
  const is = TYPES.get(extension(name))?.[1];
  return !is || is.test(Buffer.from(start.subarray(0, 16)).toString("latin1"));
};
/** As it is in an address, with what `encodeURIComponent` leaves out. */
export const percent = (s: string): string => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
/** The name the server gives a file. */
export const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** A name as a person may give it: it is shown, and never used as a path. */
export function asName(v: unknown): string | null {
  if (typeof v !== "string" || !v.isWellFormed()) return null;
  const n = v.normalize("NFC").trim();
  return n && n.length <= 200 && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}/\\]/u.test(n) && !n.startsWith(".") ? n : null;
}
/** `accept=".png,.pdf"`. */
export function accepted(accept: string | undefined, no: (why: string) => never): Set<string> {
  const all = (accept ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  for (const x of all) if (!/^\.[a-z0-9]+$/.test(x)) no(`accept: "${x}" is not like .png`);
  if (!all.length) no('accept=".png,.pdf": what may be in it');
  return new Set(all.map((x) => x.slice(1)));
}
