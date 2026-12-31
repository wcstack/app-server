/** Deno: Deno.serve, which has the sockets too. */
import type { App } from "../app.js";
import { BEAT, HOST, PORT, untilEnd } from "../open.js";

declare const Deno: any;
export async function run(app: App): Promise<void> {
  const failed = (e: unknown): Response => {
    console.error(e);
    return new Response(null, { status: 500 });
  };
  const server = Deno.serve({ port: PORT, hostname: HOST, onListen() {}, onError: failed }, (req: Request) => {
    if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") return app.serve(req);
    if (new URL(req.url).pathname !== "/wcs-state" || !app.allowed(req)) return new Response(null, { status: 403 });
    // (not readable after the upgrade)
    const kept = new Request(req.url, { headers: [...req.headers] }),
      { socket, response } = Deno.upgradeWebSocket(req, { idleTimeout: BEAT / 1000 });
    socket.onopen = () => app.connect(kept, socket).catch(failed);
    return response;
  });
  untilEnd(async () => {
    const over = server.shutdown();
    await app.end();
    await Promise.race([over, new Promise((ok) => setTimeout(ok, 500))]);
  });
}
