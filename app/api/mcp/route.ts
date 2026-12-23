import { NextResponse, type NextRequest } from "next/server";
import { limited } from "@/lib/http/rateLimit";
import { apiAuth } from "@/lib/auth/api";
import { handleMessage } from "@/lib/mcp/server";

const MAX_BODY = 64 * 1024;

/** Browsers send Origin; coding agents don't. A page on another site must never reach this endpoint (DNS rebinding, CSRF). */
function foreignOrigin(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  const own = new Set([req.nextUrl.origin, process.env.APP_URL?.replace(/\/$/, "")]);
  return !own.has(origin);
}

/** MCP over Streamable HTTP, stateless: each POST is one JSON-RPC message answered with JSON. Only a token turns it on. */
export async function POST(req: NextRequest) {
  if (foreignOrigin(req)) return NextResponse.json({ error: "Requests from other websites are not accepted." }, { status: 403 });
  const tooMany = limited(req, "api");
  if (tooMany) return tooMany;
  const auth = await apiAuth(req);
  // Tokens only: a browser session has full access, which a coding agent should never inherit.
  if (!auth?.tokenId) return NextResponse.json({ error: "Missing or invalid token. Create one in Settings → API tokens." }, { status: 401, headers: { "www-authenticate": 'Bearer realm="aftershock"' } });
  const body = await req.text();
  if (Buffer.byteLength(body) > MAX_BODY) return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Request too large" } }, { status: 413 });
  let msg: unknown;
  try {
    msg = JSON.parse(body);
  } catch {
    return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 });
  }
  const reply = await handleMessage(msg, { workspaceId: auth.workspaceId, scope: auth.scope });
  if (!reply) return new NextResponse(null, { status: 202 });
  return NextResponse.json(reply);
}

/** No server-initiated stream: clients only POST. */
export function GET() {
  return new NextResponse(null, { status: 405, headers: { allow: "POST" } });
}

export function DELETE() {
  return new NextResponse(null, { status: 405, headers: { allow: "POST" } });
}
