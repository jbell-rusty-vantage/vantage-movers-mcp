import { createMcpHandler } from "mcp-handler";
import { authenticateMcpRequest } from "@/lib/auth";
import { authenticateAccessToken, readAccessToken, signInChallenge } from "@/lib/oauth";
import { runWithRequestContext } from "@/lib/request-context";
import { registerVantageTools } from "@/lib/tools/register";
import { registerManagerPrompts } from "@/lib/prompts";
import { VANTAGE_MANAGER_INSTRUCTIONS } from "@/lib/company";

export const runtime = "nodejs";
export const maxDuration = 60;

const handler = createMcpHandler((server) => {
  registerVantageTools(server, { manager: true });
  registerManagerPrompts(server);
}, {
  serverInfo: { name: "vantage-movers-manager", version: "0.2.0" },
  instructions: VANTAGE_MANAGER_INSTRUCTIONS,
});

async function handle(request: Request) {
  const token = readAccessToken(request);
  const decision = token ? await authenticateAccessToken(token) : authenticateMcpRequest(request, "manager-mcp");
  if (!decision.ok) {
    const headers = decision.status === 401 ? { "www-authenticate": signInChallenge(process.env, Boolean(token)) } : undefined;
    return Response.json({ ok: false, error: decision.error }, { status: decision.status, headers });
  }
  return runWithRequestContext({ apiSecret: decision.secret, actor: decision.actor }, () => handler(request));
}

export const GET = handle;
export const POST = handle;
