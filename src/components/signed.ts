/** How a service signs what it sends: with a secret that it and this server know. */
import { createHmac, timingSafeEqual } from "node:crypto";

/** How old a signature with a time in it may be (s): what somebody has recorded is of no use later. */
const OLD = 300;
/** What was signed is `before` and the body; one of `all` has to be right. */
interface Said {
  before: string;
  all: string[];
}
const HEX = /^[0-9a-f]{64}$/;
/** Name → what a request says of its signature; null: nothing that could be right. */
const WAYS: Readonly<Record<string, (headers: Headers) => Said | null>> = {
  // https://docs.github.com/webhooks/using-webhooks/validating-webhook-deliveries
  github(headers) {
    const [how, value = ""] = (headers.get("x-hub-signature-256") ?? "").split("=");
    return how === "sha256" && HEX.test(value) ? { before: "", all: [value] } : null;
  },
  // https://docs.stripe.com/webhooks#verify-manually (while a secret is replaced there is one v1 for each)
  stripe(headers) {
    const pairs = (headers.get("stripe-signature") ?? "").split(",").map((p) => p.trim().split("=")),
      of = (name: string): string[] => pairs.flatMap(([k, v = ""]) => (k === name ? [v] : [])),
      [at = "", more] = of("t"),
      all = of("v1").filter((v) => HEX.test(v));
    return more === undefined && /^\d{1,12}$/.test(at) && Math.abs(Date.now() / 1000 - +at) <= OLD && all.length ? { before: `${at}.`, all } : null;
  },
};
export const WAY_NAMES = Object.keys(WAYS);
/** For a request: whether a body is what was signed; null when its headers say already that it is not. */
export function signedBy(way: string, secret: string): (headers: Headers) => ((body: Uint8Array) => boolean) | null {
  const read = WAYS[way]!;
  return (headers) => {
    const said = read(headers);
    return (
      said &&
      ((body) => {
        const right = createHmac("sha256", secret).update(said.before).update(body).digest();
        return said.all.some((v) => timingSafeEqual(Buffer.from(v, "hex"), right));
      })
    );
  };
}
