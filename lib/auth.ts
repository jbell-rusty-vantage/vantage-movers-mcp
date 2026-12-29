import { createHash, timingSafeEqual } from "node:crypto";
import type { Actor } from "./request-context";

export const API_SECRET_HEADER = "x-api-secret";

export type ExtractedApiSecret = {
  secret: string;
  source: "authorization" | "x-api-secret" | "x-vantage-api-secret";
};

export function readBearerToken(authorizationHeader: string | null): string | undefined {
  const authorization = authorizationHeader?.trim();
  if (!authorization?.toLowerCase().startsWith("bearer ")) {
    return undefined;
  }
  const token = authorization.slice("bearer ".length).trim();
  return token || undefined;
}

export function extractApiSecret(input: {
  authorization?: string | null;
  apiSecret?: string | null;
  vantageApiSecret?: string | null;
  bearerToken?: string | null;
}): ExtractedApiSecret | undefined {
  const bearer = input.bearerToken?.trim() || readBearerToken(input.authorization ?? null);
  if (bearer) {
    return { secret: bearer, source: "authorization" };
  }

  const apiSecret = input.apiSecret?.trim();
  if (apiSecret) {
    return { secret: apiSecret, source: "x-api-secret" };
  }

  const vantageApiSecret = input.vantageApiSecret?.trim();
  if (vantageApiSecret) {
    return { secret: vantageApiSecret, source: "x-vantage-api-secret" };
  }

  return undefined;
}

export function extractApiSecretFromRequest(
  request: Request,
  bearerToken?: string,
): ExtractedApiSecret | undefined {
  return extractApiSecret({
    authorization: request.headers.get("authorization"),
    apiSecret: request.headers.get(API_SECRET_HEADER),
    vantageApiSecret: request.headers.get("x-vantage-api-secret"),
    bearerToken,
  });
}

export function secretsEqual(provided: string, expected: string): boolean {
  const providedDigest = createHash("sha256").update(provided).digest();
  const expectedDigest = createHash("sha256").update(expected).digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}

export type AuthDecision =
  | { ok: true; secret: string; actor?: Actor }
  | { ok: false; status: 401 | 500 | 503; error: string };

export function authenticateApiSecret(input: {
  provided?: ExtractedApiSecret;
  expectedSecret?: string;
  candidateSecret?: string;
  requireServerSecret?: boolean;
}): AuthDecision {
  const expected = input.expectedSecret?.trim();
  const candidate = input.candidateSecret?.trim();
  const provided = input.provided?.secret.trim();

  if ((input.requireServerSecret || candidate) && !expected) {
    return {
      ok: false,
      status: 500,
      error: "VANTAGE_API_SECRET is not configured on the MCP server",
    };
  }

  if (!provided) {
    return {
      ok: false,
      status: 401,
      error:
        "Missing VANTAGE_API_SECRET. Send it as Authorization: Bearer <secret> or x-api-secret.",
    };
  }

  if (expected && !secretsEqual(provided, expected) && !(candidate && secretsEqual(provided, candidate))) {
    return { ok: false, status: 401, error: "Unauthorized" };
  }

  return { ok: true, secret: provided };
}

export type EnvMap = Record<string, string | undefined>;

export function isProductionRuntime(env: EnvMap = process.env): boolean {
  return env.VERCEL_ENV === "production";
}

export function authenticateMcpRequest(request: Request, family: "mcp" | "manager-mcp", env: EnvMap = process.env): AuthDecision {
  const decision = authenticateApiSecret({
    provided: extractApiSecretFromRequest(request),
    expectedSecret: env.VANTAGE_API_SECRET,
    candidateSecret: env.VANTAGE_API_SECRET_NEXT,
    requireServerSecret: isProductionRuntime(env),
  });
  if (!decision.ok || !env.VANTAGE_API_SECRET_NEXT?.trim()) return decision;

  const slot = secretsEqual(decision.secret, env.VANTAGE_API_SECRET!.trim()) ? "current" : "candidate";
  console.info(JSON.stringify({ msg: "auth.rotation.match", family, slot, deployment: env.VERCEL_DEPLOYMENT_ID }));

  // An MCP-only candidate can use a separate credential for the main API.
  const upstreamSecret = env.VANTAGE_API_SECRET_NEXT_UPSTREAM?.trim();
  return slot === "candidate" && upstreamSecret
    ? { ok: true, secret: upstreamSecret }
    : decision;
}
