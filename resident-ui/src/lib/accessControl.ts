import crypto from "node:crypto";

export const SESSION_COOKIE = "resident_ui_session";
export const SESSION_MAX_AGE_SECONDS = 28_800;
export type AccessRole = "viewer" | "editor" | "admin";
export type AuthMode = "local" | "oidc" | "invalid";

export interface ResidentIdentity {
  sub: string;
  role: AccessRole;
  projects: string[];
  exp: number;
}

const ROLE_LEVEL: Record<AccessRole, number> = {
  viewer: 1,
  editor: 2,
  admin: 3,
};

export function getAuthMode(env: NodeJS.ProcessEnv = process.env): AuthMode {
  const configured = env.ROS_AUTH_MODE?.trim().toLowerCase();
  if (!configured) return env.NODE_ENV === "production" ? "oidc" : "local";
  return configured === "local" || configured === "oidc" ? configured : "invalid";
}

export function getSessionSecret(env: NodeJS.ProcessEnv = process.env): string | null {
  const secret = env.ROS_AUTH_SESSION_SECRET?.trim();
  return secret && Buffer.byteLength(secret, "utf8") >= 32 ? secret : null;
}

function encode(value: string): string {
  return Buffer.from(value, "utf8").toString("base64url");
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function signValue(value: unknown, secret: string): string {
  const encoded = encode(JSON.stringify(value));
  const signature = crypto.createHmac("sha256", secret).update(encoded).digest("base64url");
  return `${encoded}.${signature}`;
}

export function verifySignedValue(token: string, secret: string): unknown | null {
  if (token.length > 16_384 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) return null;
  const [encoded, suppliedSignature] = token.split(".");
  const expected = crypto.createHmac("sha256", secret).update(encoded).digest("base64url");
  if (!safeEqual(suppliedSignature, expected)) return null;
  try {
    return JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as unknown;
  } catch (error) {
    // The HMAC was valid, so a payload that is not JSON means a bug or a leaked secret: reject it, but leave a trace.
    console.warn("verifySignedValue: firma válida pero el contenido no es JSON; se rechaza", error instanceof Error ? error.message : error);
    return null;
  }
}

export function createSessionToken(identity: ResidentIdentity, secret: string): string {
  return signValue(identity, secret);
}

export function readSessionToken(token: string | undefined, env: NodeJS.ProcessEnv = process.env, now = Date.now()): ResidentIdentity | null {
  const secret = getSessionSecret(env);
  if (!secret || !token) return null;
  const value = verifySignedValue(token, secret);
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<ResidentIdentity>;
  if (typeof candidate.sub !== "string" || candidate.sub.length < 1 || candidate.sub.length > 256 ||
      !candidate.role || !(candidate.role in ROLE_LEVEL) ||
      !Array.isArray(candidate.projects) || candidate.projects.length === 0 ||
      candidate.projects.some((project) => typeof project !== "string" || !project || project.length > 256) ||
      !Number.isSafeInteger(candidate.exp) || Number(candidate.exp) <= Math.floor(now / 1000)) return null;
  return candidate as ResidentIdentity;
}

export function localIdentity(env: NodeJS.ProcessEnv = process.env, now = Date.now()): ResidentIdentity {
  return {
    sub: "local-user",
    role: "admin",
    projects: [env.ROS_PROJECT_ID?.trim() || "*"],
    exp: Math.floor(now / 1000) + SESSION_MAX_AGE_SECONDS,
  };
}

export function hasProjectAccess(identity: ResidentIdentity, projectId: string): boolean {
  return identity.projects.includes("*") || identity.projects.includes(projectId);
}

export function requiredRole(method: string, pathname: string): AccessRole {
  const verb = method.toUpperCase();
  if (pathname === "/api/auth/logout" && verb === "POST") return "viewer";
  if (["/api/settings", "/api/files", "/api/memory", "/api/fleet", "/api/doctor"].includes(pathname)) return "admin";
  if (pathname.startsWith("/api/artifacts/")) return "editor";
  if (verb === "GET" || verb === "HEAD" || verb === "OPTIONS") return "viewer";
  if ((pathname === "/api/audit" || pathname === "/api/verifiers" || pathname === "/api/approvals") && verb === "POST") return "editor";
  if (pathname === "/api/specs" && (verb === "PUT" || verb === "POST")) return "editor";
  return "admin";
}

export function allowsRole(actual: AccessRole, required: AccessRole): boolean {
  return ROLE_LEVEL[actual] >= ROLE_LEVEL[required];
}

export function isLoopbackHost(host: string): boolean {
  const normalized = host.trim().toLowerCase().replace(/^\[|\]$/g, "");
  return normalized === "localhost" || normalized === "127.0.0.1" || normalized === "::1";
}

export function isAuthExemptPath(pathname: string): boolean {
  return pathname === "/api/health" ||
    pathname === "/api/health/ready" ||
    pathname === "/api/auth/login" ||
    pathname === "/api/auth/callback" ||
    pathname === "/api/auth/session" ||
    pathname === "/api/auth/logout" ||
    pathname === "/api/ci/junit";
}
