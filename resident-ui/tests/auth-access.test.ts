import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import {
  beginOidcLogin,
  completeOidcLogin,
  OIDC_STATE_COOKIE,
} from "../src/lib/oidc.ts";
import {
  allowsRole,
  createSessionToken,
  getSessionSecret,
  readSessionToken,
  requiredRole,
  verifySignedValue,
} from "../src/lib/accessControl.ts";

const issuer = "https://idp.example/realms/resident";
const env: NodeJS.ProcessEnv = {
  NODE_ENV: "production",
  ROS_AUTH_MODE: "oidc",
  ROS_AUTH_BASE_URL: "https://resident.example",
  ROS_AUTH_SESSION_SECRET: "a".repeat(64),
  ROS_OIDC_ISSUER: issuer,
  ROS_OIDC_CLIENT_ID: "resident-client",
  ROS_OIDC_CLIENT_SECRET: "client-secret-for-tests",
  ROS_OIDC_ROLE_CLAIM: "groups",
  ROS_OIDC_PROJECT_CLAIM: "projects",
  ROS_OIDC_ROLE_MAP: JSON.stringify({
    "resident-viewer": "viewer",
    "resident-editor": "editor",
    "resident-admin": "admin",
  }),
  ROS_PROJECT_ID: "group/project@main",
};

function jwt(privateKey: crypto.KeyObject, claims: Record<string, unknown>, kid = "resident-key"): string {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", kid, typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const input = `${header}.${payload}`;
  const signature = crypto.sign("RSA-SHA256", Buffer.from(input), privateKey).toString("base64url");
  return `${input}.${signature}`;
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

test("OIDC login uses state, nonce, PKCE and same-origin return paths", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => jsonResponse({
    issuer,
    authorization_endpoint: `${issuer}/authorize`,
    token_endpoint: `${issuer}/token`,
    jwks_uri: `${issuer}/jwks`,
  });
  try {
    const login = await beginOidcLogin("//attacker.example", env);
    const authorize = new URL(login.authorizationUrl);
    const secret = getSessionSecret(env);
    assert.ok(secret);
    const state = verifySignedValue(login.stateCookie, secret) as Record<string, unknown>;
    assert.equal(authorize.searchParams.get("state"), state.state);
    assert.equal(authorize.searchParams.get("nonce"), state.nonce);
    assert.equal(authorize.searchParams.get("code_challenge_method"), "S256");
    assert.ok(authorize.searchParams.get("code_challenge"));
    assert.equal(state.returnTo, "/dashboard");
    assert.equal(login.secure, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("OIDC callback verifies signed identity and restricts session to configured project", async () => {
  const originalFetch = globalThis.fetch;
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = publicKey.export({ format: "jwk" });
  const login = {
    state: "random-state",
    nonce: "random-nonce",
    verifier: "pkce-verifier",
    returnTo: "/roles",
    exp: Math.floor(Date.now() / 1000) + 300,
  };
  const secret = getSessionSecret(env);
  assert.ok(secret);
  const stateCookie = crypto.createHmac("sha256", secret)
    .update(Buffer.from(JSON.stringify(login)).toString("base64url"))
    .digest("base64url");
  const encodedState = Buffer.from(JSON.stringify(login)).toString("base64url");
  const signedStateCookie = `${encodedState}.${stateCookie}`;
  const idToken = jwt(privateKey, {
    iss: issuer,
    aud: "resident-client",
    sub: "user-123",
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 300,
    nonce: login.nonce,
    groups: ["resident-editor"],
    projects: ["group/project@main", "another/project"],
  });

  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith("/.well-known/openid-configuration")) {
      return jsonResponse({
        issuer,
        authorization_endpoint: `${issuer}/authorize`,
        token_endpoint: `${issuer}/token`,
        jwks_uri: `${issuer}/jwks`,
      });
    }
    if (url === `${issuer}/token`) {
      assert.equal(init?.method, "POST");
      assert.equal(new Headers(init?.headers).get("authorization"), `Basic ${Buffer.from("resident-client:client-secret-for-tests").toString("base64")}`);
      const body = new URLSearchParams(String(init?.body));
      assert.equal(body.get("code_verifier"), login.verifier);
      return jsonResponse({ id_token: idToken, access_token: "unused" });
    }
    if (url === `${issuer}/jwks`) return jsonResponse({ keys: [{ ...jwk, kid: "resident-key", use: "sig", alg: "RS256" }] });
    throw new Error(`Unexpected OIDC URL ${url}`);
  };

  try {
    const result = await completeOidcLogin("one-time-code", login.state, signedStateCookie, env);
    assert.equal(result.identity.sub, "user-123");
    assert.equal(result.identity.role, "editor");
    assert.deepEqual(result.identity.projects, ["group/project@main"]);
    assert.equal(result.returnTo, "/roles");
    assert.deepEqual(readSessionToken(result.sessionToken, env)?.projects, ["group/project@main"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("OIDC callback rejects an invalid state and an unassigned project", async () => {
  await assert.rejects(() => completeOidcLogin("code", "wrong", "invalid", env), /Estado de autenticación inválido/);

  const originalFetch = globalThis.fetch;
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = publicKey.export({ format: "jwk" });
  const login = {
    state: "state-2",
    nonce: "nonce-2",
    verifier: "verifier-2",
    returnTo: "/dashboard",
    exp: Math.floor(Date.now() / 1000) + 300,
  };
  const secret = getSessionSecret(env);
  assert.ok(secret);
  const encodedState = Buffer.from(JSON.stringify(login)).toString("base64url");
  const signature = crypto.createHmac("sha256", secret).update(encodedState).digest("base64url");
  const token = jwt(privateKey, {
    iss: issuer,
    aud: "resident-client",
    sub: "user-456",
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 300,
    nonce: login.nonce,
    groups: ["resident-viewer"],
    projects: ["other/project"],
  });
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.endsWith("/.well-known/openid-configuration")) {
      return jsonResponse({
        issuer,
        authorization_endpoint: `${issuer}/authorize`,
        token_endpoint: `${issuer}/token`,
        jwks_uri: `${issuer}/jwks`,
      });
    }
    if (url === `${issuer}/token`) return jsonResponse({ id_token: token });
    if (url === `${issuer}/jwks`) return jsonResponse({ keys: [{ ...jwk, kid: "resident-key", use: "sig", alg: "RS256" }] });
    throw new Error(`Unexpected OIDC URL ${url}`);
  };
  try {
    await assert.rejects(
      () => completeOidcLogin("code", login.state, `${encodedState}.${signature}`, env),
      /no tiene rol o alcance/
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("OIDC state-cookie name remains distinct from the authenticated session cookie", () => {
  assert.equal(OIDC_STATE_COOKIE, "resident_ui_oidc_state");
});

test("role policy separates read, editor, and administrator operations and rejects tampering", () => {
  assert.equal(requiredRole("GET", "/api/role-evidence"), "viewer");
  assert.equal(requiredRole("POST", "/api/audit"), "editor");
  assert.equal(requiredRole("PUT", "/api/specs"), "editor");
  assert.equal(requiredRole("GET", "/api/memory"), "admin");
  assert.equal(requiredRole("POST", "/api/files"), "admin");
  assert.equal(allowsRole("viewer", "editor"), false);
  assert.equal(allowsRole("editor", "viewer"), true);

  const identity = {
    sub: "user-123",
    role: "viewer" as const,
    projects: ["group/project@main"],
    exp: Math.floor(Date.now() / 1000) + 60,
  };
  const token = createSessionToken(identity, env.ROS_AUTH_SESSION_SECRET!);
  assert.deepEqual(readSessionToken(token, env)?.projects, identity.projects);
  const tampered = `${token[0] === "a" ? "b" : "a"}${token.slice(1)}`;
  assert.equal(readSessionToken(tampered, env), null);
  assert.equal(readSessionToken(createSessionToken({ ...identity, exp: 1 }, env.ROS_AUTH_SESSION_SECRET!), env), null);
});
