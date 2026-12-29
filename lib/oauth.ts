import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from "jose";
import { readBearerToken, type AuthDecision, type EnvMap } from "./auth";

/**
 * Sign-in for the manager endpoint. Vantage Admin (`server/oauth` there) signs the Owner in and issues
 * 15-minute tokens for exactly this resource; this server only checks them. `/api/mcp` never accepts them.
 */
export const READ_SCOPE = "vantage.read";
/** The Owner also allowed creating, changing and deleting records. */
export const WRITE_SCOPE = "vantage.write";
const PRODUCTION_ISSUER = "https://vantage-admin-rho.vercel.app";
const PRODUCTION_RESOURCE = "https://vantage-movers-mcp.vercel.app/api/manager-mcp";

export function oauthConfig(env: EnvMap = process.env) {
  return {
    issuer: env.VANTAGE_ADMIN_ORIGIN?.trim().replace(/\/+$/, "") || PRODUCTION_ISSUER,
    resource: env.VANTAGE_MCP_RESOURCE_URL?.trim() || PRODUCTION_RESOURCE,
  };
}

export function protectedResourceMetadata(env: EnvMap = process.env) {
  const { issuer, resource } = oauthConfig(env);
  return {
    resource,
    authorization_servers: [issuer],
    scopes_supported: [READ_SCOPE, WRITE_SCOPE, "offline_access"],
    bearer_methods_supported: ["header"],
    resource_name: "Vantage Movers",
  };
}

/**
 * Tells the client where to sign in (RFC 9728). It names both permissions, because an app may ask for exactly these:
 * Admin then offers the Owner reading only, or reading and changes.
 */
export function signInChallenge(env: EnvMap = process.env, tokenRejected = false): string {
  const { origin, pathname } = new URL(oauthConfig(env).resource);
  const error = tokenRejected ? `error="invalid_token", error_description="Sign in to Vantage again", ` : "";
  return `Bearer ${error}resource_metadata="${origin}/.well-known/oauth-protected-resource${pathname}", scope="${READ_SCOPE} ${WRITE_SCOPE}"`;
}

/** Asks a client whose sign-in only reads to ask the Owner for changes too (RFC 6750). */
export function writeChallenge(env: EnvMap = process.env): string {
  const { origin, pathname } = new URL(oauthConfig(env).resource);
  return `Bearer error="insufficient_scope", error_description="Allow changes to Vantage records", resource_metadata="${origin}/.well-known/oauth-protected-resource${pathname}", scope="${READ_SCOPE} ${WRITE_SCOPE}"`;
}

/** An access token from Admin, as opposed to an API key: a signed JWT in the Authorization header. */
export function readAccessToken(request: Request): string | undefined {
  const token = readBearerToken(request.headers.get("authorization"));
  return token && /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(token) ? token : undefined;
}

const KEY_OUTAGE_CODES: ReadonlySet<string> = new Set(["ERR_JOSE_GENERIC", "ERR_JWKS_INVALID", "ERR_JWKS_TIMEOUT"]);

const keySets = new Map<string, JWTVerifyGetKey>();
function adminKeys(issuer: string): JWTVerifyGetKey {
  let keys = keySets.get(issuer);
  if (!keys) keySets.set(issuer, (keys = createRemoteJWKSet(new URL("/api/oauth/jwks", issuer))));
  return keys;
}

/** On success the request runs with this server's own Main API key; the client never sees it. */
export async function authenticateAccessToken(
  token: string,
  env: EnvMap = process.env,
  keys?: JWTVerifyGetKey,
): Promise<AuthDecision> {
  const upstreamSecret = env.VANTAGE_API_SECRET?.trim();
  if (!upstreamSecret) return { ok: false, status: 500, error: "VANTAGE_API_SECRET is not configured on the MCP server" };
  const { issuer, resource } = oauthConfig(env);
  try {
    const { payload } = await jwtVerify(token, keys ?? adminKeys(issuer), {
      issuer,
      audience: resource,
      algorithms: ["EdDSA"],
      typ: "at+jwt",
      requiredClaims: ["sub", "exp", "iat"],
    });
    const scopes = typeof payload.scope === "string" ? payload.scope.split(" ") : [];
    if (!scopes.includes(READ_SCOPE)) {
      return { ok: false, status: 401, error: "Unauthorized" };
    }
    console.info(JSON.stringify({ msg: "auth.oauth", user: payload.sub, client: payload.client_id }));
    // Every change is saved under a name, so a token that can't say whose it is only reads.
    const actor = scopes.includes(WRITE_SCOPE) && payload.sub && typeof payload.email === "string" && payload.email
      ? { id: payload.sub, email: payload.email } : undefined;
    return { ok: true, secret: upstreamSecret, ...(actor ? { actor } : {}) };
  } catch (error) {
    // An unreachable key endpoint is our outage, not a bad sign-in: don't send the Owner to sign in again.
    if (error instanceof errors.JOSEError && !KEY_OUTAGE_CODES.has(error.code)) return { ok: false, status: 401, error: "Unauthorized" };
    console.error(JSON.stringify({ msg: "auth.oauth.keys_unavailable" }));
    return { ok: false, status: 503, error: "Vantage sign-in is temporarily unavailable" };
  }
}
