/**
 * A process that has no use for what an attacker wants most: no code from strings, no `__proto__`, built-ins nobody can change. Node.js
 * has flags for it (cli.ts); elsewhere it is done here, before anything else is loaded.
 */
const dead = (): never => {
  throw new EvalError("code from strings is not allowed here");
};
const KINDS = [function () {}, async function () {}, function* () {}, async function* () {}];
const GLOBALS =
  "Object Array String Number Boolean Symbol BigInt Date RegExp Map Set WeakMap WeakSet WeakRef FinalizationRegistry Promise Proxy Reflect JSON Math Atomics Intl Iterator Error AggregateError EvalError RangeError ReferenceError SyntaxError TypeError URIError ArrayBuffer SharedArrayBuffer DataView Int8Array Uint8Array Uint8ClampedArray Int16Array Uint16Array Int32Array Uint32Array Float32Array Float64Array BigInt64Array BigUint64Array parseInt parseFloat isNaN isFinite encodeURIComponent decodeURIComponent encodeURI decodeURI";

export function harden(): void {
  const G = globalThis as any,
    { defineProperty, getOwnPropertyDescriptor, getPrototypeOf, freeze } = Object,
    own = Reflect.ownKeys;
  // (Bun's own streams read it: there it can be read, and not written)
  const proto = getOwnPropertyDescriptor(Object.prototype, "__proto__");
  if (proto && G.Bun) defineProperty(Object.prototype, "__proto__", { get: proto.get, set: undefined, configurable: false });
  else if (proto) delete (Object.prototype as any).__proto__;
  for (const f of KINDS) {
    const p = getPrototypeOf(f);
    if (p.constructor !== dead) defineProperty(p, "constructor", { value: dead, writable: false, configurable: false });
  }
  // (a class made by `extends Function` would still have it, so its name goes too)
  for (const [name, value] of [["eval", dead], ["Function", new Proxy(Function, { apply: dead, construct: dead })]] as const)
    try {
      defineProperty(G, name, { value, writable: false, configurable: false });
    } catch {
      // the platform refuses it itself
    }
  const all = new Set<any>();
  const visit = (o: any): void => {
    if (o === null || (typeof o !== "object" && typeof o !== "function") || all.has(o) || o === G) return;
    all.add(o);
    visit(getPrototypeOf(o));
    for (const k of own(o)) {
      const d = getOwnPropertyDescriptor(o, k);
      if (d) for (const v of [d.value, d.get, d.set]) visit(v);
    }
  };
  for (const name of GLOBALS.split(" ")) visit(G[name]);
  for (const f of KINDS) visit(getPrototypeOf(f));
  for (const i of [[], new Map(), new Set(), ""] as any[]) visit(getPrototypeOf(i[Symbol.iterator]()));
  for (const o of all) {
    // (an object that inherits from a frozen one may still have a `toString` or a `message` of its own; the same for what a class
    // inherits from its parent class: `Buffer.from` over `Uint8Array.from`)
    const heirs = typeof o === "function" && o !== Object ? o === Function.prototype || !!getOwnPropertyDescriptor(o, "prototype") : own(o).includes("constructor");
    if (heirs)
      for (const k of own(o)) {
        const d = getOwnPropertyDescriptor(o, k)!;
        if (!d.configurable || !("value" in d) || !d.writable) continue;
        const { value, enumerable } = d;
        defineProperty(o, k, {
          enumerable,
          configurable: false,
          get: () => value,
          set(this: any, v) {
            if (this === o || this === null || this === undefined) throw new TypeError(`${String(k)} of a built-in cannot be changed`);
            defineProperty(this, k, { value: v, writable: true, enumerable: true, configurable: true });
          },
        });
      }
    try {
      freeze(o);
    } catch {
      // a host object
    }
  }
}
/** What of it does not hold in this process. */
export function holes(): string[] {
  const all: string[] = [],
    makes = [() => Function("return 1")(), () => (() => {}).constructor("return 1")(), () => (0, eval)("1"), () => (async () => {}).constructor("return 1")()];
  const works = (f: () => unknown): boolean => {
    try {
      f();
      return true;
    } catch {
      return false;
    }
  };
  if (makes.some(works)) all.push("code can be made from strings");
  if (Object.getOwnPropertyDescriptor(Object.prototype, "__proto__")?.set) all.push("__proto__ can be written");
  if (!Object.isFrozen(Array.prototype) || !Object.isFrozen(Object.prototype)) all.push("built-ins can be changed");
  return all;
}
