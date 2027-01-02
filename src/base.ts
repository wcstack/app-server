/** What every server component is made of. */
import type { StateHub } from "@wcstack/state/hub";
import type { User } from "@wcstack/sync";
import type { Databases } from "./components/database.js";
import type { Links } from "./components/links.js";
import type { Field } from "./shape.js";

/** The attributes of a tag. */
export type Attrs = Record<string, string | undefined>;

/** What a component is told when it is made. */
export interface Where {
  /** The app's directory, and the only one in it that is written to. */
  dir: string;
  data: string;
  /** The room it is made for; null in an app without rooms. */
  room: string | null;
  /** `wcs-app-server dev`: a table that is missing is made, a new column added. */
  develop: boolean;
  /** `receive` of access.js. */
  receive: Record<string, unknown>;
  /** What access.shape says of a row of the list the tag is bound to. */
  fields: Map<string, Field>;
  /** The app's connections to PostgreSQL. */
  links: Linked;
  sqlite: Databases;
  /** At Cloudflare. */
  cloud?: Cloud;
}
/** (without the program that speaks to PostgreSQL, where there is none) */
export type Linked = Pick<Links, "of" | "end">;
export interface Cloud {
  /** The one room there is; null: the app has none, or this is the Worker before them. */
  room: string | null;
  /** ... and how it is known among those of all kinds. */
  name: string | null;
  /** The files of the app that come with the program. */
  texts: ReadonlyMap<string, string>;
  /** What wrangler.jsonc gives the program under a name. */
  binding(name: string): any;
}
/** ... and when it is made for a room. */
export interface Here extends Where {
  /** Addresses of the server's own. */
  routes: Map<string, (req: Request) => Promise<Response>>;
  /** Whether a request comes from a page of this site. */
  allowed(req: Request): boolean;
  hub: StateHub;
  /** Property → path of the tag's `data-wcs`. */
  bound: Record<string, string>;
  /** What the state starts with at a path. */
  first(path: string): unknown;
  /** The clock of `key` is due: `fire` is called with this room open. */
  timer(key: string, fire: () => Promise<unknown>): void;
}

export interface Core extends EventTarget {
  /** Resolves once it has what it keeps: it is bound after that. */
  readonly ready?: Promise<unknown>;
  /** Somebody is here (and not only the server's clock). */
  visited?(): void;
  close?(): void;
  /** A request to its `url`, by somebody who may enter the room. `id`: what comes after it. */
  handle?(req: Request, who: { user: User; id: string | null }): Promise<Response>;
}
/** The most a page says at once. */
/** In the place of a room's name, where there is only one state. (No room has it: a name has no dot.) */
export const ONE = "no.rooms";
export const FRAME = 1 << 20;
/** A tag's class. */
export interface Kind {
  new (attrs: any, where: Here): Core;
  /** The attributes it reads: any other is a mistake, and the server does not start. */
  attributes: readonly string[];
  wcBindable: { properties: { name: string; event: string; getter?: (e: any) => unknown }[] };
  /** Property → the method that saves it. */
  stores?: Record<string, string>;
  tables?: Record<string, object>;
  /** Its `url` is for those who may enter the room (`handle`). */
  door?: boolean;
  /** Looks at what the tag says, and makes nothing. Throws. */
  check(attrs: Attrs, where: Where, bind: (core: object) => void): unknown;
  /** Once, before any room is opened. */
  start?(attrs: Attrs, where: Where): void | Promise<void>;
  /** The rooms it has something of. */
  rooms?(attrs: Attrs, where: Where): string[] | Promise<string[]>;
  /** A clock for all rooms: its name, and how long until it is due. */
  clock?(attrs: Attrs, bound: Record<string, string>): { key: string; next(): number };
  /** The SQL its table needs to be as server.html says. */
  sql?(attrs: Attrs, where: Where): string[] | Promise<string[]>;
}

export const declare = (properties: string[], inputs: string[] = []): any => ({
  protocol: "wc-bindable",
  version: 1,
  properties: properties.map((name) => ({ name, event: `wcs-server:${name}` })),
  inputs: inputs.map((name) => ({ name })),
});
export class Component extends EventTarget {
  tell(name: string, detail?: unknown): void {
    this.dispatchEvent(new CustomEvent(`wcs-server:${name}`, { detail }));
  }
  /** ... and waits until what the state's handlers wrote is saved. Rejects when it is not. */
  protected async ask(name: string, detail: unknown): Promise<void> {
    const waits: Promise<unknown>[] = [];
    const waitUntil = (p: Promise<unknown>): void => void waits.push(p);
    this.dispatchEvent(Object.assign(new CustomEvent(`wcs-server:${name}`, { detail }), { waitUntil }));
    await Promise.all(waits);
  }
}

export const NAME = /^[A-Za-z_]\w*$/;
/** For a store to throw: `reason` is for the user, the message for the log. */
export const refused = (reason: string, message = reason): Error => Object.assign(new Error(message), { reason });
/** ... : what is kept is not as it was read. */
export const stale = (more: object = {}): Error => Object.assign(new Error("stale"), { stale: true, ...more });
export const empty = (status: number, headers: Record<string, string> = {}): Response =>
  new Response(null, { status, headers: { "cache-control": "no-store", ...headers } });
export const say = (status: number, text: string): Response =>
  new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** `v` with what `first` has and it has not (a state file that got a field since). A list is as it was. */
export function filled(first: unknown, v: unknown): unknown {
  if (!isObject(first) || !isObject(v)) return v === undefined ? first : v;
  const out: Record<string, unknown> = { ...first };
  for (const k of Object.keys(v)) out[k] = Object.hasOwn(first, k) ? filled(first[k], v[k]) : v[k];
  return out;
}

export const DAY = 86_400_000;
/** The longest a timer of the platform waits: with more it is due at once. */
const LONGEST = 2 ** 31 - 1;
/** `fn` once, `ms` from now, however long that is. Gives what stops it. */
export function sleep(ms: number, fn: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>;
  const wait = (left: number): void => {
    timer = setTimeout(() => (left > LONGEST ? wait(left - LONGEST) : fn()), Math.min(left, LONGEST));
  };
  wait(ms);
  return () => clearTimeout(timer);
}
/** `n` of an attribute, more than 0. */
export const amount = (text: string | undefined, usual: number, no: (why: string) => never, name: string): number => {
  const n = text === undefined ? usual : +text;
  return n > 0 && Number.isFinite(n) ? n : no(`${name} is a number`);
};
