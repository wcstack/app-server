/** Deno: Deno.serve, which has the sockets too. */
import { Socket } from "@wcstack/sync";
import type { App } from "../app.js";
import { FRAME } from "../base.js";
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
    const wrapped = new Socket({ send: (s) => socket.send(s), close: (code) => socket.close(code), waiting: () => socket.bufferedAmount });
    socket.onopen = () => app.connect(kept, wrapped).catch(failed);
    // (the other runtimes have a limit for it)
    socket.onmessage = (e: MessageEvent) => ((e.data.length ?? e.data.size ?? e.data.byteLength) > FRAME ? socket.close(1009) : wrapped.received(e.data));
    socket.onclose = () => wrapped.closed();
    socket.onerror = () => {};
    return response;
  });
  untilEnd(async () => {
    // (its shutdown cuts what is under way, so it comes last)
    await app.end();
    await Promise.race([server.shutdown(), new Promise((ok) => setTimeout(ok, 500))]);
  });
}
