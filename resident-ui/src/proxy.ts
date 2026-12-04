import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  SESSION_COOKIE,
  allowsRole,
  getAuthMode,
  getSessionSecret,
  hasProjectAccess,
  isAuthExemptPath,
  isLoopbackHost,
  localIdentity,
  readSessionToken,
  requiredRole,
  type ResidentIdentity,
} from "@/lib/accessControl";
import { getPaths } from "@/lib/agentData";
import { appendChainedTelemetryEvent } from "@/lib/telemetryChain";

const DEFAULT_ALLOWED_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "::1",
  "[::1]",
  "resident-ui",
]);

function normalizeHost(rawHost: string | null): string {
  if (!rawHost) return "";
  const trimmed = rawHost.trim().toLowerCase();
  if (trimmed.startsWith("[")) {
    const end = trimmed.indexOf("]");
    return end !== -1 ? trimmed.slice(0, end + 1) : trimmed;
  }
  const colonIdx = trimmed.indexOf(":");
  return colonIdx !== -1 ? trimmed.slice(0, colonIdx) : trimmed;
}

function getAllowedHosts(): Set<string> {
  const allowed = new Set(DEFAULT_ALLOWED_HOSTS);
  const extra = process.env.ROS_UI_ALLOWED_HOSTS || "";
  for (const item of extra.split(",")) {
    const norm = normalizeHost(item);
    if (norm) allowed.add(norm);
  }
  return allowed;
}

export function isAllowedHost(hostHeader: string | null): boolean {
  const norm = normalizeHost(hostHeader);
  if (!norm) return false;
  return getAllowedHosts().has(norm);
}

function buildCsp(): string {
  const isDev = process.env.NODE_ENV !== "production";
  const scriptSrc = isDev
    ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
    : "script-src 'self' 'unsafe-inline'";
  return [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self' data:",
    "worker-src 'self' blob:",
    "connect-src 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

function getSecurityHeaders(): Record<string, string> {
  return {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Content-Security-Policy": buildCsp(),
  };
}

export function proxy(request: NextRequest) {
  const securityHeaders = getSecurityHeaders();
  const requestId =
    request.headers.get("x-request-id") ||
    request.headers.get("traceparent") ||
    crypto.randomUUID();

  // DNS-rebinding guard (inspired by Alibaba Open Code Review viewer/hostguard.go).
  const hostHeader = request.headers.get("host");
  if (!isAllowedHost(hostHeader)) {
    return withSecurityHeaders(
      NextResponse.json(
        { error: "Forbidden host header", correlation_id: requestId },
        { status: 403 }
      ),
      requestId,
      securityHeaders
    );
  }

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-request-id", requestId);

  const pathname = request.nextUrl.pathname;
  const mode = getAuthMode();
  const isApi = pathname.startsWith("/api/");
  let identity: ResidentIdentity | null = null;

  if (pathname === "/login" && mode === "local") {
    return withSecurityHeaders(NextResponse.redirect(new URL("/dashboard", request.url)), requestId, securityHeaders);
  }

  if (!isAuthExemptPath(pathname) && pathname !== "/login") {
    if (mode === "invalid") {
      return withSecurityHeaders(
        NextResponse.json({ error: "La autenticación no está configurada correctamente." }, { status: 503 }),
        requestId,
        securityHeaders
      );
    }
    if (mode === "local") {
      const requestHost = normalizeHost(hostHeader);
      if (!isLoopbackHost(requestHost)) {
        return withSecurityHeaders(
          NextResponse.json({ error: "El modo local solo acepta acceso por loopback." }, { status: 403 }),
          requestId,
          securityHeaders
        );
      }
      identity = localIdentity();
    } else {
      if (!getSessionSecret()) {
        return withSecurityHeaders(
          NextResponse.json({ error: "La autenticación OIDC no está configurada." }, { status: 503 }),
          requestId,
          securityHeaders
        );
      }
      identity = readSessionToken(request.cookies.get(SESSION_COOKIE)?.value);
      if (!identity) {
        if (isApi) {
          return withSecurityHeaders(
            NextResponse.json({ error: "Autenticación requerida.", correlation_id: requestId }, { status: 401 }),
            requestId,
            securityHeaders
          );
        }
        const loginUrl = new URL("/login", request.url);
        loginUrl.searchParams.set("returnTo", `${pathname}${request.nextUrl.search}`);
        return withSecurityHeaders(NextResponse.redirect(loginUrl), requestId, securityHeaders);
      }
    }

    const required = requiredRole(request.method, pathname);
    if (!allowsRole(identity.role, required)) {
      return withSecurityHeaders(
        NextResponse.json({ error: "Permiso insuficiente.", correlation_id: requestId }, { status: 403 }),
        requestId,
        securityHeaders
      );
    }
    const requestedProject = ["project", "project_id", "projectId"]
      .map((key) => request.nextUrl.searchParams.get(key))
      .find((value) => Boolean(value));
    if (requestedProject && !hasProjectAccess(identity, requestedProject)) {
      return withSecurityHeaders(
        NextResponse.json({ error: "El usuario no tiene acceso a este proyecto.", correlation_id: requestId }, { status: 403 }),
        requestId,
        securityHeaders
      );
    }
    if (isApi && !["GET", "HEAD", "OPTIONS"].includes(request.method.toUpperCase())) {
      const { agentDir } = getPaths();
      const audit = appendChainedTelemetryEvent(agentDir, {
        timestamp: new Date().toISOString(),
        service: "resident-ui",
        source: "authorization",
        level: "INFO",
        session_id: `user:${identity.sub}`,
        correlation_id: requestId,
        event: "authorized_api_mutation",
        outcome: "request_authorized",
        detail: { actor: identity.sub, role: identity.role, method: request.method, path: pathname },
      });
      if (!audit) {
        return withSecurityHeaders(
          NextResponse.json({ error: "No se pudo registrar la acción; la solicitud no fue ejecutada.", correlation_id: requestId }, { status: 503 }),
          requestId,
          securityHeaders
        );
      }
    }
  }

  if (isApi && pathname !== "/api/health" && !isAuthExemptPath(pathname)) {
    console.info(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: "INFO",
      service: "resident-ui",
      correlation_id: requestId,
      actor: identity?.sub || "unauthenticated",
      role: identity?.role || null,
      method: request.method,
      path: pathname,
    }));
  }
  return withSecurityHeaders(NextResponse.next({ request: { headers: requestHeaders } }), requestId, securityHeaders);
}

function withSecurityHeaders(
  response: NextResponse,
  requestId: string,
  headers: Record<string, string>
): NextResponse {
  response.headers.set("x-request-id", requestId);
  for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
