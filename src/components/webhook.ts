import { timingSafeEqual } from "node:crypto";
import { NotSaved, receiver } from "@wcstack/state/hub";
import { type Attrs, Component, declare, empty, type Here, say, type Where } from "../base.js";
import { named } from "../shape.js";
import { hold } from "./intake.js";
import { signedBy, WAY_NAMES } from "./signed.js";

/** The most a body may have (bytes): a service sends all it knows of a thing, whoever listens. */
const MOST = 1 << 20;
/** Bytes in memory of which it is not known yet who sent them. */
let unknown = 0;

/** All of it; or what to answer instead. */
export async function bodyOf(req: Request): Promise<Buffer | Response> {
  const all: Uint8Array[] = [];
  let got = 0;
  try {
    for await (const c of (req.body ?? []) as AsyncIterable<Uint8Array>) {
      got += c.byteLength;
      unknown += c.byteLength;
      if (got > MOST) return empty(413);
      if (unknown > hold.most) return empty(503);
      all.push(c);
    }
    return Buffer.concat(all);
  } finally {
    unknown -= got;
  }
}
interface Options {
  url: string;
  /** Of a request: whether its body is from who may send it; null: it is not, whatever it says. */
  from(headers: Headers): ((body: Uint8Array) => boolean) | null;
  read(body: string): unknown;
  /** The service only asks whether anybody is here. */
  asks(headers: Headers): boolean;
}
/**
 * `<wcs-server-webhook url token-env shape>`, or `signed="github" secret-env` instead of the token: `received` with the body, built by
 * `receive.<shape>` of access.js. Without one of the two or a shape the server does not start. The sender hears whether it was kept, and
 * sends again what was not.
 */
export class Webhook extends Component {
  static readonly attributes = ["url", "token-env", "signed", "secret-env", "shape"];
  static readonly wcBindable = declare(["received"]);
  static check({ url = "", "token-env": token, signed, "secret-env": secret, shape = "" }: Attrs, where: Where): Options {
    const no = (why: string): never => {
      throw new Error(`<wcs-server-webhook url="${url}">: ${why}`);
    };
    if (where.room !== null) no("not with rooms yet");
    if ((token === undefined) === (secret === undefined) || (secret === undefined) !== (signed === undefined))
      no(`token-env="…" for a sender that says a token, or signed="${WAY_NAMES.join("|")}" and secret-env="…" for a service that signs`);
    const env = (name: string, what: string): string => process.env[name] || no(`${what}, and the environment has no "${name}"`),
      of: any = Object.hasOwn(where.receive, shape) ? where.receive[shape] : no(`access.js has no receive.${shape}`),
      build = receiver(of);
    if (signed === undefined) {
      const want = Buffer.from(`Bearer ${env(token!, "token-env= names the variable with the token")}`);
      return {
        url,
        from(headers) {
          const got = Buffer.from(headers.get("authorization") ?? "");
          return got.length === want.length && timingSafeEqual(got, want) ? () => true : null;
        },
        read: build,
        asks: () => false,
      };
    }
    if (!WAY_NAMES.includes(signed)) no(`signed="${signed}" is not known here: ${WAY_NAMES.join(", ")}`);
    // (such a service adds fields when it likes: what the shape does not name is left out, not refused)
    const pick = named(of);
    return {
      url,
      from: signedBy(signed, env(secret!, "secret-env= names the variable with the secret")),
      read: (body) => build(JSON.stringify(pick(JSON.parse(body)))),
      asks: (headers) => signed === "github" && headers.get("x-github-event") === "ping",
    };
  }
  constructor(attrs: Attrs, where: Here) {
    super();
    const { url, from, read, asks } = Webhook.check(attrs, where);
    where.routes.set(url, async (req) => {
      if (req.method !== "POST") return empty(405);
      const right = from(req.headers);
      if (!right) return empty(401);
      const bytes = await bodyOf(req);
      if (bytes instanceof Response) return bytes;
      if (!right(bytes)) return empty(401);
      if (asks(req.headers)) return empty(204);
      let body: unknown;
      try {
        body = read(new TextDecoder().decode(bytes));
      } catch (e: any) {
        // (who asks is known: they, or who looks into their list of what was sent, may read what is wrong)
        return say(400, e.message);
      }
      try {
        await this.ask("received", { body });
      } catch (e: any) {
        if (!(e instanceof NotSaved)) console.error(e);
        return empty(e?.code === "constraint" ? 422 : 503);
      }
      return empty(204);
    });
  }
}
