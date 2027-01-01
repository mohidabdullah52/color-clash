import { GameRoom } from "./room";
import type { BotDifficulty, HandSize } from "../shared/engine";

export { GameRoom };

export interface Env {
  ROOM: DurableObjectNamespace<GameRoom>;
  ASSETS: Fetcher;
}

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function generateRoomCode(length = 6): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let code = "";
  for (let i = 0; i < length; i++) {
    code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return code;
}

function isValidCode(code: string): boolean {
  return /^[A-Z2-9]{4,10}$/.test(code);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === "/api/health" && request.method === "GET") {
      return Response.json({ ok: true, service: "color-clash" });
    }

    // POST /api/rooms -> create a new room (friend room or solo vs bots)
    if (pathname === "/api/rooms" && request.method === "POST") {
      let body: {
        solo?: boolean;
        botCount?: number;
        botDifficulty?: BotDifficulty;
        handSize?: HandSize;
        hostName?: string;
        hostToken?: string;
      } = {};
      try {
        body = (await request.json()) as typeof body;
      } catch {
        // empty body is fine for default room creation
      }

      const code = generateRoomCode(6);
      const id = env.ROOM.idFromName(code);
      const stub = env.ROOM.get(id);

      const initRes = await stub.fetch(
        new Request(`https://room.internal/init`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            code,
            solo: Boolean(body.solo),
            botCount: body.botCount,
            botDifficulty: body.botDifficulty,
            handSize: body.handSize,
            hostName: body.hostName,
            hostToken: body.hostToken,
          }),
        })
      );

      if (!initRes.ok) {
        const text = await initRes.text();
        return Response.json({ error: text || "Failed to create room" }, { status: 500 });
      }

      return Response.json({ code });
    }

    // /api/rooms/:code/info
    const infoMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/info$/i);
    if (infoMatch && request.method === "GET") {
      const code = decodeURIComponent(infoMatch[1]).toUpperCase();
      if (!isValidCode(code)) {
        return Response.json({ exists: false, error: "Invalid room code" }, { status: 400 });
      }
      const id = env.ROOM.idFromName(code);
      const stub = env.ROOM.get(id);
      return stub.fetch(new Request(`https://room.internal/info`));
    }

    // /api/rooms/:code/ws
    const wsMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/ws$/i);
    if (wsMatch) {
      const code = decodeURIComponent(wsMatch[1]).toUpperCase();
      if (!isValidCode(code)) {
        return new Response("Invalid room code", { status: 400 });
      }
      const upgradeHeader = request.headers.get("Upgrade");
      if (!upgradeHeader || upgradeHeader.toLowerCase() !== "websocket") {
        return new Response("Expected Upgrade: websocket", { status: 426 });
      }
      const id = env.ROOM.idFromName(code);
      const stub = env.ROOM.get(id);
      return stub.fetch(
        new Request(`https://room.internal/ws`, {
          headers: request.headers,
        })
      );
    }

    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
