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

function jsonWithHeaders(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: {
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "X-Frame-Options": "DENY",
      "Cache-Control": "no-store",
    },
  });
}

function doErrorResponse(err: unknown): Response {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.toLowerCase().includes("exceeded allowed volume") || msg.toLowerCase().includes("free tier")) {
    return jsonWithHeaders(
      { error: "Daily Cloudflare free-tier limit reached. Please try again after 00:00 UTC." },
      503
    );
  }
  return jsonWithHeaders({ error: "Room service temporarily unavailable." }, 502);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === "/api/health" && request.method === "GET") {
      return jsonWithHeaders({ ok: true, service: "color-clash" });
    }

    // POST /api/rooms -> create a new room (friend room or solo vs bots)
    if (pathname === "/api/rooms" && request.method === "POST") {
      let body: Record<string, unknown> = {};
      const rawBody = await request.text();
      if (rawBody.trim().length > 0) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(rawBody);
        } catch {
          return jsonWithHeaders({ error: "Invalid JSON body." }, 400);
        }
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          return jsonWithHeaders({ error: "Request body must be a JSON object." }, 400);
        }
        body = parsed as Record<string, unknown>;
      }

      const solo = body.solo === true;
      let handSize: HandSize = 7;
      if (body.handSize !== undefined) {
        if (body.handSize !== 6 && body.handSize !== 7 && body.handSize !== 8) {
          return jsonWithHeaders({ error: "handSize must be 6, 7, or 8." }, 400);
        }
        handSize = body.handSize;
      }

      let botDifficulty: BotDifficulty = "smart";
      if (body.botDifficulty !== undefined) {
        if (body.botDifficulty !== "easy" && body.botDifficulty !== "smart") {
          return jsonWithHeaders({ error: "botDifficulty must be 'easy' or 'smart'." }, 400);
        }
        botDifficulty = body.botDifficulty;
      }

      let botCount: number | undefined;
      let hostToken: string | undefined;
      let hostName: string | undefined;
      if (solo) {
        const bc = body.botCount === undefined ? 3 : Number(body.botCount);
        if (!Number.isInteger(bc) || bc < 1 || bc > 6) {
          return jsonWithHeaders({ error: "botCount must be an integer from 1 to 6." }, 400);
        }
        botCount = bc;
        if (typeof body.hostToken !== "string" || body.hostToken.length < 4 || body.hostToken.length > 128) {
          return jsonWithHeaders({ error: "Solo games require a valid hostToken (4-128 chars)." }, 400);
        }
        hostToken = body.hostToken;
        hostName = typeof body.hostName === "string" ? body.hostName : "You";
      }

      const code = generateRoomCode(6);
      const id = env.ROOM.idFromName(code);
      const stub = env.ROOM.get(id);

      let initRes: Response;
      try {
        initRes = await stub.fetch(
          new Request(`https://room.internal/init`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              code,
              solo,
              botCount,
              botDifficulty,
              handSize,
              hostName,
              hostToken,
            }),
          })
        );
      } catch (err) {
        return doErrorResponse(err);
      }

      if (!initRes.ok) {
        const text = await initRes.text();
        return jsonWithHeaders({ error: text || "Failed to create room" }, 500);
      }

      return jsonWithHeaders({ code });
    }

    // /api/rooms/:code/info
    const infoMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/info$/i);
    if (infoMatch && request.method === "GET") {
      const code = decodeURIComponent(infoMatch[1]).toUpperCase();
      if (!isValidCode(code)) {
        return jsonWithHeaders({ exists: false, error: "Invalid room code" }, 400);
      }
      const id = env.ROOM.idFromName(code);
      const stub = env.ROOM.get(id);
      try {
        return await stub.fetch(new Request(`https://room.internal/info`));
      } catch (err) {
        return doErrorResponse(err);
      }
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
      try {
        return await stub.fetch(
          new Request(`https://room.internal/ws?code=${encodeURIComponent(code)}`, {
            headers: request.headers,
          })
        );
      } catch (err) {
        return doErrorResponse(err);
      }
    }

    return jsonWithHeaders({ error: "Not found" }, 404);
  },
} satisfies ExportedHandler<Env>;
