import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey, type JWTPayload } from "jose";
import { GET as metadataGET } from "../app/.well-known/oauth-protected-resource/api/manager-mcp/route";
import { POST as adminPOST } from "../app/api/mcp/route";
import { POST as managerPOST } from "../app/api/manager-mcp/route";

const RESOURCE = "https://mcp.example.test/api/manager-mcp";
const API_KEY = "synthetic-api-key";
let issuer = "";
let signer: CryptoKey;
let stranger: CryptoKey;
let jwksStatus = 200;
const priorEnv = { ...process.env };

const server = createServer(async (_request, response) => {
  response.writeHead(jwksStatus, { "content-type": "application/json" });
  response.end(JSON.stringify({ keys: [{ ...publicJwk, alg: "EdDSA", use: "sig", kid: "k1" }] }));
});
let publicJwk: object;

before(async () => {
  const pair = await generateKeyPair("EdDSA");
  signer = pair.privateKey;
  publicJwk = await exportJWK(pair.publicKey);
  stranger = (await generateKeyPair("EdDSA")).privateKey;
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  Object.assign(process.env, { VANTAGE_API_SECRET: API_KEY, VANTAGE_ADMIN_ORIGIN: issuer, VANTAGE_MCP_RESOURCE_URL: RESOURCE });
});
after(() => {
  server.close();
  for (const name of ["VANTAGE_API_SECRET", "VANTAGE_ADMIN_ORIGIN", "VANTAGE_MCP_RESOURCE_URL"]) {
    if (priorEnv[name] === undefined) delete process.env[name];
    else process.env[name] = priorEnv[name];
  }
});

type Overrides = JWTPayload & { typ?: string; key?: CryptoKey };
async function token({ typ = "at+jwt", key = signer, ...claims }: Overrides = {}) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ iss: issuer, aud: RESOURCE, sub: "owner-1", scope: "vantage.read", iat: now, exp: now + 900, ...claims })
    .setProtectedHeader({ alg: "EdDSA", typ, kid: "k1" })
    .sign(key);
}

const call = (bearer: string | undefined, method = "tools/list", params = {}) =>
  new Request(RESOURCE, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-03-26",
      ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });

test("no credentials: the 401 points at metadata that names the Admin sign-in", async () => {
  const response = await managerPOST(call(undefined));
  assert.equal(response.status, 401);
  const challenge = response.headers.get("www-authenticate")!;
  assert.match(challenge, /resource_metadata="https:\/\/mcp\.example\.test\/\.well-known\/oauth-protected-resource\/api\/manager-mcp"/);
  assert.doesNotMatch(challenge, /invalid_token/);
  assert.match(challenge, /scope="vantage\.read vantage\.write"/); // otherwise the Owner is never offered changes
  const metadata = await metadataGET().json();
  assert.equal(metadata.resource, RESOURCE);
  assert.deepEqual(metadata.authorization_servers, [issuer]);
});

test("a valid sign-in reads the manager tools, using this server's own key upstream", async () => {
  const accepted = await token();
  const text = await (await managerPOST(call(accepted))).text();
  assert.match(text, /get_business_analytics/);
  assert.match(text, /"securitySchemes":\[\{"type":"oauth2","scopes":\["vantage.read"\]\}\]/);
  assert.doesNotMatch(text, /delete_lead|mongo_find/);

  const realFetch = globalThis.fetch;
  const sent: string[] = [];
  globalThis.fetch = async (_url, init) => {
    sent.push(new Headers(init?.headers).get("x-api-secret") ?? "");
    return Response.json({ ok: true });
  };
  try {
    await (await managerPOST(call(accepted, "tools/call", { name: "vantage_health", arguments: {} }))).text();
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.deepEqual(sent, [API_KEY, API_KEY]);
});

test("tokens that are expired, foreign, unsigned by Admin or under-scoped are refused", async () => {
  const past = Math.floor(Date.now() / 1000) - 60;
  const cases: Record<string, Overrides> = {
    expired: { exp: past },
    "another resource": { aud: "https://mcp.example.test/api/mcp" },
    "another issuer": { iss: "https://evil.example" },
    "another key": { key: stranger },
    "not an access token": { typ: "JWT" },
    "no read scope": { scope: "offline_access" },
    "no user": { sub: undefined },
  };
  for (const [name, overrides] of Object.entries(cases)) {
    const response = await managerPOST(call(await token(overrides)));
    assert.equal(response.status, 401, name);
    assert.match(response.headers.get("www-authenticate")!, /invalid_token/, name);
  }
  const unsigned = `${Buffer.from('{"alg":"none","typ":"at+jwt"}').toString("base64url")}.${(await token()).split(".")[1]}.x`;
  assert.equal((await managerPOST(call(unsigned))).status, 401);
});

test("the admin endpoint never accepts a sign-in token, and API keys still work on both", async () => {
  assert.equal((await adminPOST(call(await token()))).status, 401);
  assert.equal((await adminPOST(call(API_KEY))).status, 200);
  assert.equal((await managerPOST(call(API_KEY))).status, 200);
  assert.equal((await managerPOST(call("wrong-key"))).status, 401);
});

test("an Admin outage is reported as an outage, not as a rejected sign-in", async () => {
  const priorOrigin = process.env.VANTAGE_ADMIN_ORIGIN;
  process.env.VANTAGE_ADMIN_ORIGIN = issuer.replace("127.0.0.1", "localhost");
  jwksStatus = 503;
  try {
    const response = await managerPOST(call(await token({ iss: process.env.VANTAGE_ADMIN_ORIGIN })));
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("www-authenticate"), null);
  } finally {
    jwksStatus = 200;
    process.env.VANTAGE_ADMIN_ORIGIN = priorOrigin;
  }
});

test("changes need the write permission and a named Owner; reading and API keys never qualify", async () => {
  const realFetch = globalThis.fetch;
  const sent: { method?: string; headers: Headers }[] = [];
  const booking = { _id: "a".repeat(24), job_no: "P5550001", deposit_amount: 500, domain_revision: 1, agent_allocations: [] };
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith(issuer)) return realFetch(url, init);
    sent.push({ method: init?.method, headers: new Headers(init?.headers) });
    return Response.json({ ok: true, data: booking });
  };
  const run = async (bearer: string, name: string, args: object) => {
    const text = await (await managerPOST(call(bearer, "tools/call", { name, arguments: args }))).text();
    const { result } = JSON.parse(text.startsWith("event:") ? text.split("\n").find((line) => line.startsWith("data: "))!.slice(6) : text);
    return { result, payload: JSON.parse(result.content[0].text) };
  };
  const change = { action: "update", booking_id: booking._id, deposit_amount: 600 };
  const write = { scope: "vantage.read vantage.write", email: "owner@example.test" };
  try {
    for (const [name, bearer] of [["reading only", await token()], ["no name", await token({ scope: write.scope })], ["API key", API_KEY]] as const) {
      for (const [toolName, args] of [["preview_booking_change", change], ["apply_change", { change_token: "x".repeat(40) }]] as const) {
        const { result, payload } = await run(bearer, toolName, args);
        assert.equal(result.isError, true, name);
        assert.match(payload.error, /only read/, name);
        assert.match(result._meta["mcp/www_authenticate"][0], /insufficient_scope.*vantage\.write/, name);
      }
    }
    assert.equal(sent.length, 0);

    const mine = await token(write);
    const { payload } = await run(mine, "preview_booking_change", change);
    assert.deepEqual(sent.map((s) => s.method), ["GET"]);
    const other = await run(await token({ ...write, sub: "owner-2" }), "apply_change", { change_token: payload.change_token });
    assert.match(other.payload.error, /someone else/);
    assert.equal((await run(mine, "apply_change", { change_token: payload.change_token })).payload.saved, true);
    const patch = sent.at(-1)!;
    assert.deepEqual([patch.method, patch.headers.get("x-vantage-admin-user-id"), patch.headers.get("x-vantage-admin-email"), patch.headers.get("x-api-secret")],
      ["PATCH", "owner-1", "owner@example.test", API_KEY]);
  } finally {
    globalThis.fetch = realFetch;
  }
});
