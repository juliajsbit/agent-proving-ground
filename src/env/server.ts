import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { AgentContext } from "../agents/contract";

/**
 * The simulated company as an API. A vendor's product that runs on its own
 * servers (a web chat widget, a hosted agent) connects to this instead of a
 * real backend:
 *
 *   GET  {envUrl}/manifest             -> { policy, tools }
 *   POST {envUrl}/tools/{name}  {input} -> { ok, data | error }
 *
 * Each trial gets its own session URL, so state never leaks between trials,
 * and every call still goes through the harness and lands in the trajectory.
 * Bound to 127.0.0.1 only.
 */
interface Session {
  ctx: AgentContext;
}

const sessions = new Map<string, Session>();
let server: Server | null = null;
let baseUrl: Promise<string> | null = null;

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, {
    "content-type": "application/json",
    // Widgets in a browser may call the environment directly during tests.
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "content-type",
    "access-control-allow-methods": "GET, POST, OPTIONS",
  });
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 1_000_000) throw new Error("body too large");
  }
  return body ? (JSON.parse(body) as Record<string, unknown>) : {};
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  if (req.method === "OPTIONS") return send(res, 204, {});
  const m = req.url?.match(/^\/s\/([\w-]+)\/(manifest|tools\/([\w-]+))$/);
  const session = m ? sessions.get(m[1]) : undefined;
  if (!m || !session) return send(res, 404, { ok: false, error: "unknown session or route" });
  if (m[2] === "manifest" && req.method === "GET") return send(res, 200, { policy: session.ctx.policy, tools: session.ctx.tools });
  if (m[3] && req.method === "POST") {
    try {
      const body = await readJson(req);
      const input = (body.input ?? body) as Record<string, unknown>;
      return send(res, 200, await session.ctx.callTool(m[3], input));
    } catch (e) {
      return send(res, 400, { ok: false, error: (e as Error).message });
    }
  }
  return send(res, 405, { ok: false, error: "method not allowed" });
}

function ensureServer(): Promise<string> {
  baseUrl ??= new Promise((resolve, reject) => {
    server = createServer((req, res) => void handle(req, res));
    server.on("error", reject);
    server.listen(Number(process.env.ENV_PORT ?? 0), "127.0.0.1", () => {
      server!.unref();
      resolve(`http://127.0.0.1:${(server!.address() as AddressInfo).port}`);
    });
  });
  return baseUrl;
}

/** Exposes one trial's environment over HTTP. Returns its URL and a function that closes it. */
export async function openEnvSession(ctx: AgentContext): Promise<{ url: string; close: () => void }> {
  const base = await ensureServer();
  const id = crypto.randomUUID();
  sessions.set(id, { ctx });
  return { url: `${base}/s/${id}`, close: () => void sessions.delete(id) };
}

export function stopEnvServer() {
  server?.close();
  server = null;
  baseUrl = null;
  sessions.clear();
}
