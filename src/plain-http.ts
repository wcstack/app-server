/** Over plain HTTP a browser has no `crypto.randomUUID` (localhost excepted), and `$remote` and most state files want it. The same, of `getRandomValues`, which is there. */
const C = globalThis.crypto;
if (typeof C.randomUUID !== "function")
  Object.defineProperty(Object.getPrototypeOf(C), "randomUUID", {
    configurable: true,
    writable: true,
    value: () => {
      const b = C.getRandomValues(new Uint8Array(16));
      b[6] = (b[6]! & 15) | 64;
      b[8] = (b[8]! & 63) | 128;
      return [...b].map((n, i) => ([4, 6, 8, 10].includes(i) ? "-" : "") + n.toString(16).padStart(2, "0")).join("");
    },
  });
export {};
