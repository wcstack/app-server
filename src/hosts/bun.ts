/** Bun: Bun.serve, which has the sockets too. */
import { Socket } from "@wcstack/sync";
import type { App } from "../app.js";
import { FRAME } from "../base.js";
import { BEAT, HOST, PORT, untilEnd } from "../open.js";

declare const Bun: any;
export async function run(app: App): Promise<void> {
  const all = new Set<any>();
  const server = Bun.serve({
    port: PORT,
    hostname: HOST,
    idleTimeout: 120,
    maxRequestBodySize: 1 << 30,
    fetch(req: Request, host: any) {
      if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") return app.serve(req);
      if (new URL(req.url).pathname !== "/wcs-state" || !app.allowed(req)) return new Response(null, { status: 403 });
      // (what is looked at again later: without the socket of the request)
      const kept = new Request(req.url, { headers: [...req.headers] });
      return host.upgrade(req, { data: { req: kept } }) ? undefined : new Response(null, { status: 400 });
    },
    websocket: {
      maxPayloadLength: FRAME,
      idleTimeout: (BEAT * 4) / 1000,
      sendPings: true,
      open(ws: any) {
        const socket = new Socket({ send: (t) => ws.send(t), close: (code) => ws.close(code), waiting: () => ws.getBufferedAmount() });
        ws.data.socket = socket;
        all.add(ws);
        app.connect(ws.data.req, socket).catch((e) => console.error(e));
      },
      message(ws: any, data: unknown) {
        ws.data.socket.received(data);
      },
      close(ws: any) {
        all.delete(ws);
        ws.data.socket.closed();
      },
    },
  });
  // (Bun's own pings go out only shortly before its limit: a load balancer may be sooner)
  setInterval(() => {
    for (const ws of all) ws.ping();
  }, BEAT).unref();
  untilEnd(async () => {
    const over = server.stop();
    await app.end();
    await Promise.race([over, new Promise((ok) => setTimeout(ok, 500))]);
  });
}
