import { timingSafeEqual } from "node:crypto";
import { NotSaved, receiver } from "@wcstack/state/hub";
import { type Attrs, Component, declare, empty, type Here, type Where } from "../base.js";

/** The most a body may have (characters). */
const MOST = 65_536;
/**
 * `<wcs-server-webhook url token-env shape>`: `received` with the body, built by `receive.<shape>` of access.js. Without a token or a shape
 * the server does not start. The sender hears whether it was kept, and sends again what was not.
 */
export class Webhook extends Component {
  static readonly attributes = ["url", "token-env", "shape"];
  static readonly wcBindable = declare(["received"]);
  static check({ url = "", "token-env": env = "", shape = "" }: Attrs, where: Where): { url: string; token: string; read(body: string): unknown } {
    const no = (why: string): never => {
      throw new Error(`<wcs-server-webhook url="${url}">: ${why}`);
    };
    if (where.room !== null) no("not with rooms yet");
    if (!/^\/[\w-]+(\/[\w-]+)*$/.test(url)) no("url= is an address of its own, like /hooks/orders");
    const token = process.env[env] || no(`token-env= names the variable with the token, and the environment has no "${env}"`),
      of: any = Object.hasOwn(where.receive, shape) ? where.receive[shape] : no(`access.js has no receive.${shape}`);
    return { url, token, read: receiver(of) };
  }
  constructor(attrs: Attrs, where: Here) {
    super();
    const { url, token, read } = Webhook.check(attrs, where),
      want = Buffer.from(`Bearer ${token}`);
    if (where.routes.has(url)) throw new Error(`<wcs-server-webhook url="${url}">: another one has this address`);
    where.routes.set(url, async (req) => {
      const got = Buffer.from(req.headers.get("authorization") ?? "");
      if (req.method !== "POST") return empty(405);
      if (got.length !== want.length || !timingSafeEqual(got, want)) return empty(401);
      let text = "",
        body: unknown;
      const utf8 = new TextDecoder();
      for await (const c of (req.body ?? []) as AsyncIterable<Uint8Array>) if ((text += utf8.decode(c, { stream: true })).length > MOST) return empty(413);
      try {
        body = read(text);
      } catch {
        return empty(400);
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
