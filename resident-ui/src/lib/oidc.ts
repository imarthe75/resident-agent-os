import crypto from "node:crypto";
import {
  createSessionToken,
  getSessionSecret,
  signValue,
  verifySignedValue,
  type AccessRole,
  type ResidentIdentity,
} from "./accessControl.ts";

export const OIDC_STATE_COOKIE = "resident_ui_oidc_state";
const STATE_TTL_SECONDS = 300;
const DEFAULT_SESSION_TTL_SECONDS = 3600;

interface OidcSettings {
  issuer: string;
  clientId: string;
  clientSecret: string;
  baseUrl: URL;
  roleClaim: string;
  projectClaim: string;
  roleMap: Record<string, AccessRole>;
  scopes: string;
  sessionTtlSeconds: number;
}

interface OidcMetadata {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
}

interface LoginState {
  state: string;
  nonce: string;
  verifier: string;
  returnTo: string;
  exp: number;
}

export interface OidcLoginStart {
  authorizationUrl: string;
  stateCookie: string;
  secure: boolean;
}

export interface OidcLoginResult {
  sessionToken: string;
  identity: ResidentIdentity;
  returnTo: string;
  secure: boolean;
}

function readSettings(env: NodeJS.ProcessEnv): OidcSettings {
  const issuerRaw = env.ROS_OIDC_ISSUER?.trim() || "";
  const clientId = env.ROS_OIDC_CLIENT_ID?.trim() || "";
  const clientSecret = env.ROS_OIDC_CLIENT_SECRET?.trim() || "";
  const baseUrlRaw = env.ROS_AUTH_BASE_URL?.trim() || "";
  const secret = getSessionSecret(env);
  if (!issuerRaw || !clientId || !clientSecret || !baseUrlRaw || !secret) {
    throw new Error("Falta configuración OIDC requerida");
  }

  const issuer = new URL(issuerRaw);
  const baseUrl = new URL(baseUrlRaw);
  if (issuer.protocol !== "https:" || baseUrl.protocol !== "https:" ||
      issuer.username || issuer.password || issuer.search || issuer.hash ||
      baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash ||
      baseUrl.pathname !== "/") {
    throw new Error("La configuración OIDC debe usar URLs HTTPS válidas");
  }

  let roleMap: Record<string, AccessRole>;
  try {
    const raw = JSON.parse(env.ROS_OIDC_ROLE_MAP || "{}") as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("El mapa de roles no es un objeto");
    roleMap = {};
    for (const [claimValue, role] of Object.entries(raw)) {
      if (typeof role !== "string" || !["viewer", "editor", "admin"].includes(role)) {
        throw new Error("El mapa de roles contiene un rol inválido");
      }
      roleMap[claimValue] = role as AccessRole;
    }
  } catch (error) {
    throw new Error("ROS_OIDC_ROLE_MAP debe ser JSON válido con roles permitidos", { cause: error });
  }

  const configuredTtl = env.ROS_AUTH_SESSION_TTL_SECONDS?.trim();
  const sessionTtlSeconds = configuredTtl ? Number(configuredTtl) : DEFAULT_SESSION_TTL_SECONDS;
  if (!Number.isSafeInteger(sessionTtlSeconds) || sessionTtlSeconds < 300 || sessionTtlSeconds > 28_800) {
    throw new Error("ROS_AUTH_SESSION_TTL_SECONDS debe estar entre 300 y 28800");
  }

  return {
    issuer: issuer.toString(),
    clientId,
    clientSecret,
    baseUrl,
    roleClaim: env.ROS_OIDC_ROLE_CLAIM?.trim() || "roles",
    projectClaim: env.ROS_OIDC_PROJECT_CLAIM?.trim() || "projects",
    roleMap,
    scopes: env.ROS_OIDC_SCOPE?.trim() || "openid profile",
    sessionTtlSeconds,
  };
}

function safeReturnTo(value: string | null): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\") ||
      /[\u0000-\u001f\u007f]/.test(value)) return "/dashboard";
  return value.slice(0, 2048);
}

function pkceChallenge(verifier: string): string {
  return crypto.createHash("sha256").update(verifier).digest("base64url");
}

async function fetchMetadata(settings: OidcSettings): Promise<OidcMetadata> {
  const issuerBase = settings.issuer.endsWith("/") ? settings.issuer : `${settings.issuer}/`;
  const discoveryUrl = new URL(".well-known/openid-configuration", issuerBase).toString();
  const response = await fetch(discoveryUrl, {
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(6000),
    headers: { accept: "application/json" },
  });
  if (!response.ok) throw new Error(`El proveedor OIDC devolvió HTTP ${response.status}`);
  const text = await response.text();
  if (text.length > 64 * 1024) throw new Error("La respuesta de descubrimiento OIDC excede el límite");
  const metadata = JSON.parse(text) as Partial<OidcMetadata>;
  if (metadata.issuer !== settings.issuer ||
      typeof metadata.authorization_endpoint !== "string" ||
      typeof metadata.token_endpoint !== "string" ||
      typeof metadata.jwks_uri !== "string") {
    throw new Error("Metadatos OIDC incompletos o issuer no coincidente");
  }
  for (const endpoint of [metadata.authorization_endpoint, metadata.token_endpoint, metadata.jwks_uri]) {
    const parsed = new URL(endpoint);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.hash) {
      throw new Error("El proveedor OIDC anunció un endpoint inseguro");
    }
  }
  return metadata as OidcMetadata;
}

export async function beginOidcLogin(
  returnTo: string | null,
  env: NodeJS.ProcessEnv = process.env,
  now = Date.now()
): Promise<OidcLoginStart> {
  const settings = readSettings(env);
  const secret = getSessionSecret(env);
  if (!secret) throw new Error("ROS_AUTH_SESSION_SECRET no está configurado correctamente");
  const metadata = await fetchMetadata(settings);
  const state: LoginState = {
    state: crypto.randomBytes(32).toString("base64url"),
    nonce: crypto.randomBytes(32).toString("base64url"),
    verifier: crypto.randomBytes(48).toString("base64url"),
    returnTo: safeReturnTo(returnTo),
    exp: Math.floor(now / 1000) + STATE_TTL_SECONDS,
  };
  const callback = new URL("/api/auth/callback", settings.baseUrl).toString();
  const authorize = new URL(metadata.authorization_endpoint);
  authorize.searchParams.set("response_type", "code");
  authorize.searchParams.set("client_id", settings.clientId);
  authorize.searchParams.set("redirect_uri", callback);
  authorize.searchParams.set("scope", settings.scopes);
  authorize.searchParams.set("state", state.state);
  authorize.searchParams.set("nonce", state.nonce);
  authorize.searchParams.set("code_challenge", pkceChallenge(state.verifier));
  authorize.searchParams.set("code_challenge_method", "S256");
  return {
    authorizationUrl: authorize.toString(),
    stateCookie: signValue(state, secret),
    secure: settings.baseUrl.protocol === "https:",
  };
}

function mappedRole(claims: Record<string, unknown>, settings: OidcSettings): AccessRole | null {
  const values = claims[settings.roleClaim];
  const roleClaims = typeof values === "string" ? [values] : Array.isArray(values) ? values : [];
  const roles = roleClaims
    .filter((value): value is string => typeof value === "string")
    .map((value) => settings.roleMap[value])
    .filter((role): role is AccessRole => role !== undefined);
  return roles.sort((a, b) => ["viewer", "editor", "admin"].indexOf(b) - ["viewer", "editor", "admin"].indexOf(a))[0] || null;
}

function projectScopes(claims: Record<string, unknown>, settings: OidcSettings): string[] {
  const values = claims[settings.projectClaim];
  const projects = typeof values === "string" ? [values] : Array.isArray(values) ? values : [];
  return [...new Set(projects.filter((project): project is string =>
    typeof project === "string" && project.length > 0 && project.length <= 256 &&
    !/[\u0000-\u001f\u007f]/.test(project)
  ))];
}

async function verifyIdToken(
  token: string,
  nonce: string,
  settings: OidcSettings,
  metadata: OidcMetadata,
  env: NodeJS.ProcessEnv
): Promise<Record<string, unknown>> {
  if (token.length > 16_384) throw new Error("El token OIDC excede el límite");
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("El token OIDC no es JWT");
  const header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8")) as Record<string, unknown>;
  const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as Record<string, unknown>;
  const algorithm = header.alg;
  const keyId = header.kid;
  if ((algorithm !== "RS256" && algorithm !== "ES256") || typeof keyId !== "string" ||
      typeof claims.sub !== "string" || claims.sub.length < 1 || claims.sub.length > 256 ||
      claims.iss !== settings.issuer || !Number.isSafeInteger(claims.exp) ||
      !Number.isSafeInteger(claims.iat) || typeof claims.nonce !== "string" || !safeStringEqual(claims.nonce, nonce)) {
    throw new Error("El token OIDC tiene claims inválidos");
  }
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (Number(claims.exp) <= nowSeconds || Number(claims.iat) > nowSeconds + 60 ||
      (typeof claims.nbf === "number" && claims.nbf > nowSeconds + 60)) {
    throw new Error("El token OIDC está vencido o aún no es válido");
  }
  const audiences = typeof claims.aud === "string" ? [claims.aud] : Array.isArray(claims.aud) ? claims.aud : [];
  if (!audiences.includes(settings.clientId) ||
      (audiences.length > 1 && claims.azp !== settings.clientId)) {
    throw new Error("La audiencia del token OIDC no coincide");
  }

  const jwksResponse = await fetch(metadata.jwks_uri, {
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(6000),
    headers: { accept: "application/json" },
  });
  if (!jwksResponse.ok) throw new Error(`El JWKS OIDC devolvió HTTP ${jwksResponse.status}`);
  const jwksText = await jwksResponse.text();
  if (jwksText.length > 256 * 1024) throw new Error("El JWKS OIDC excede el límite");
  const jwks = JSON.parse(jwksText) as { keys?: Array<Record<string, unknown>> };
  const jwk = jwks.keys?.find((key) =>
    key.kid === keyId && key.use !== "enc" &&
    (key.alg === undefined || key.alg === algorithm) &&
    ((algorithm === "RS256" && key.kty === "RSA") || (algorithm === "ES256" && key.kty === "EC" && key.crv === "P-256"))
  );
  if (!jwk) throw new Error("No se encontró la llave pública OIDC");
  const publicKey = crypto.createPublicKey({ key: jwk as JsonWebKey, format: "jwk" });
  const signingInput = Buffer.from(`${parts[0]}.${parts[1]}`, "utf8");
  const signature = Buffer.from(parts[2], "base64url");
  const validSignature = crypto.verify(
    algorithm === "RS256" ? "RSA-SHA256" : "sha256",
    signingInput,
    algorithm === "ES256" ? { key: publicKey, dsaEncoding: "ieee-p1363" } : publicKey,
    signature
  );
  if (!validSignature) throw new Error("Firma del token OIDC inválida");

  const role = mappedRole(claims, settings);
  const projects = projectScopes(claims, settings);
  const configuredProject = env.ROS_PROJECT_ID?.trim();
  if (!role || projects.length === 0 || !configuredProject ||
      !(projects.includes("*") || projects.includes(configuredProject))) {
    throw new Error("La identidad no tiene rol o alcance para este proyecto");
  }
  return { ...claims, __resident_project_id: configuredProject };
}

function safeStringEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function completeOidcLogin(
  code: string,
  suppliedState: string | null,
  stateCookie: string | undefined,
  env: NodeJS.ProcessEnv = process.env
): Promise<OidcLoginResult> {
  const settings = readSettings(env);
  const secret = getSessionSecret(env);
  if (!secret || !stateCookie || !suppliedState) throw new Error("Estado de autenticación ausente");
  const decoded = verifySignedValue(stateCookie, secret);
  if (!decoded || typeof decoded !== "object") throw new Error("Estado de autenticación inválido");
  const state = decoded as Partial<LoginState>;
  if (typeof state.state !== "string" || !safeStringEqual(state.state, suppliedState) ||
      typeof state.nonce !== "string" || typeof state.verifier !== "string" ||
      typeof state.returnTo !== "string" || !Number.isSafeInteger(state.exp) ||
      Number(state.exp) <= Math.floor(Date.now() / 1000)) {
    throw new Error("Estado de autenticación vencido o no coincidente");
  }

  const metadata = await fetchMetadata(settings);
  const callback = new URL("/api/auth/callback", settings.baseUrl).toString();
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: callback,
    client_id: settings.clientId,
    code_verifier: state.verifier,
  });
  const tokenResponse = await fetch(metadata.token_endpoint, {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
    headers: {
      accept: "application/json",
      "content-type": "application/x-www-form-urlencoded",
      authorization: `Basic ${Buffer.from(`${settings.clientId}:${settings.clientSecret}`).toString("base64")}`,
    },
    body,
  });
  if (!tokenResponse.ok) throw new Error(`El proveedor OIDC rechazó el intercambio (HTTP ${tokenResponse.status})`);
  const tokenText = await tokenResponse.text();
  if (tokenText.length > 64 * 1024) throw new Error("La respuesta de tokens OIDC excede el límite");
  const tokenPayload = JSON.parse(tokenText) as Record<string, unknown>;
  if (typeof tokenPayload.id_token !== "string") throw new Error("La respuesta OIDC no contiene id_token");
  const claims = await verifyIdToken(tokenPayload.id_token, state.nonce, settings, metadata, env);
  const role = mappedRole(claims, settings);
  const projects = [String(claims.__resident_project_id)];
  if (!role) throw new Error("La identidad no tiene un rol permitido");
  const identity: ResidentIdentity = {
    sub: String(claims.sub),
    role,
    projects,
    exp: Math.floor(Date.now() / 1000) + settings.sessionTtlSeconds,
  };
  return {
    sessionToken: createSessionToken(identity, secret),
    identity,
    returnTo: safeReturnTo(state.returnTo),
    secure: settings.baseUrl.protocol === "https:",
  };
}
