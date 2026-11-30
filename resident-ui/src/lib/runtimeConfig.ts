import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

export type ConfigGroup = "centinela" | "llm" | "browser" | "observability";

export interface RuntimeConfigVarDef {
  key: string;
  group: ConfigGroup;
  label: string;
  description: string;
  help: string;
  secret: boolean;
  placeholder: string;
  urlSchemes?: string[];
}

export const RUNTIME_CONFIG_SCHEMA: RuntimeConfigVarDef[] = [
  // Centinela / Preflight
  {
    key: "PREFLIGHT_URL",
    group: "centinela",
    label: "URL de Centinela (Preflight)",
    description: "URL base del servidor de Centinela AI para consultar hallazgos previos y evidencia en /audit.",
    help: "Escribe solo la URL base sin '/api/preflight' al final (ROS lo añade automáticamente). Ej.: https://centinela.tu-dominio o http://host.docker.internal:8302 si Centinela corre en tu mismo equipo Docker.",
    secret: false,
    placeholder: "https://centinela.mi-organizacion.local",
    urlSchemes: ["http:", "https:"],
  },
  {
    key: "PREFLIGHT_TOKEN",
    group: "centinela",
    label: "Token / API Key de Centinela",
    description: "Credencial Bearer para consultar /api/preflight en Centinela (cifrada AES-256-GCM en disco).",
    help: "Centinela valida esta credencial en la cabecera 'Authorization: Bearer <token>'. En instancias con API_AUTH_MODE=enforce usa el token de servicio o token OIDC vigente; déjalo vacío si tu instancia no exige autenticación.",
    secret: true,
    placeholder: "Pega un nuevo token (vacío = conservar actual)",
  },
  {
    key: "ROS_PROJECT_ID",
    group: "centinela",
    label: "Identificador de proyecto (ROS_PROJECT_ID)",
    description: "Nombre del activo/proyecto usado al consultar Centinela y aislar memoria Hub-and-Spoke.",
    help: "En Centinela corresponde al campo asset_name del inventario: GitLab/<grupo>/<proyecto>@<rama> (o el prefijo sin @rama, ej. GitLab/arquitectura/resident-agent-os). Si tu carpeta aún no está en GitLab, usa un identificador corto para aislar la memoria local.",
    secret: false,
    placeholder: "GitLab/grupo/proyecto@main",
  },
  // Proveedores LLM
  {
    key: "ROS_LLM_BASE_URL",
    group: "llm",
    label: "URL base OpenAI-compatible (ROS_LLM_BASE_URL)",
    description: "Endpoint compatible con /v1/chat/completions (vLLM, LiteLLM, Azure, OpenAI proxy, etc.).",
    help: "Indica la URL base hasta /v1 (sin /chat/completions). Útil para proxies corporativos LiteLLM, vLLM o gateways internos compatibles con la API de OpenAI.",
    secret: false,
    placeholder: "https://api.openai.com/v1",
    urlSchemes: ["http:", "https:"],
  },
  {
    key: "ROS_LLM_MODEL",
    group: "llm",
    label: "Modelo OpenAI-compatible (ROS_LLM_MODEL)",
    description: "Nombre del modelo para el endpoint OpenAI-compatible.",
    help: "Identificador exacto del modelo expuesto por tu endpoint (p. ej. gpt-4.1-mini, deepseek-coder, etc.). Si se omite, se usa el predeterminado de .agent/model-routing.json.",
    secret: false,
    placeholder: "gpt-4.1-mini",
  },
  {
    key: "ROS_LLM_API_KEY",
    group: "llm",
    label: "API Key OpenAI-compatible (ROS_LLM_API_KEY)",
    description: "Clave Bearer para ROS_LLM_BASE_URL (cifrada AES-256-GCM, nunca se devuelve al navegador).",
    help: "Se envía como Authorization: Bearer al endpoint definido en ROS_LLM_BASE_URL. Si guardas vacío no borra la clave existente; usa el botón 'Limpiar' para quitarla.",
    secret: true,
    placeholder: "sk-... (vacío = conservar actual)",
  },
  {
    key: "OPENAI_API_KEY",
    group: "llm",
    label: "OpenAI API Key (OPENAI_API_KEY)",
    description: "Clave de OpenAI para redactar borradores en /studio (cifrada AES-256-GCM).",
    help: "Habilita el proveedor OpenAI directo (https://api.openai.com/v1) para «Asistente de Borrador IA» y la generación en lote asistida en /studio.",
    secret: true,
    placeholder: "sk-... (vacío = conservar actual)",
  },
  {
    key: "OLLAMA_HOST",
    group: "llm",
    label: "Host de Ollama local (OLLAMA_HOST)",
    description: "Servidor Ollama local o en red (ej. http://host.docker.internal:11434).",
    help: "Desde resident-ui dentro de Docker usa http://host.docker.internal:11434 para conectar con Ollama corriendo en tu equipo sin enviar código fuera de tu red.",
    secret: false,
    placeholder: "http://host.docker.internal:11434",
    urlSchemes: ["http:", "https:"],
  },
  {
    key: "OLLAMA_MODEL",
    group: "llm",
    label: "Modelo Ollama (OLLAMA_MODEL)",
    description: "Modelo cargado en Ollama para borradores locales sin salir de tu red.",
    help: "Debe coincidir con un modelo ya descargado (`ollama list`), por ejemplo qwen2.5-coder:14b o llama3.1:8b.",
    secret: false,
    placeholder: "qwen2.5-coder:14b",
  },
  {
    key: "ANTHROPIC_API_KEY",
    group: "llm",
    label: "Anthropic Claude API Key",
    description: "Clave de Anthropic para el asistente de borradores IA (cifrada AES-256-GCM).",
    help: "Clave sk-ant-... de console.anthropic.com para redactar borradores de entregables y manuales en /studio.",
    secret: true,
    placeholder: "sk-ant-... (vacío = conservar actual)",
  },
  {
    key: "ANTHROPIC_MODEL",
    group: "llm",
    label: "Modelo Anthropic (ANTHROPIC_MODEL)",
    description: "Identificador del modelo Claude a invocar.",
    help: "Ejemplo: claude-sonnet-4-20250514 o claude-3-7-sonnet-latest.",
    secret: false,
    placeholder: "claude-sonnet-4-20250514",
  },
  {
    key: "GEMINI_API_KEY",
    group: "llm",
    label: "Google Gemini API Key",
    description: "Clave de Google Gemini para el asistente de borradores IA (cifrada AES-256-GCM).",
    help: "Clave de Google AI Studio / Vertex para usar Gemini en los borradores de documentación de /studio.",
    secret: true,
    placeholder: "AIza... (vacío = conservar actual)",
  },
  {
    key: "GEMINI_MODEL",
    group: "llm",
    label: "Modelo Gemini (GEMINI_MODEL)",
    description: "Identificador del modelo Gemini a invocar.",
    help: "Ejemplo: gemini-2.5-flash (rápido) o gemini-2.5-pro (análisis profundo).",
    secret: false,
    placeholder: "gemini-2.5-flash",
  },
  // Sidecar Playwright
  {
    key: "PLAYWRIGHT_WS_ENDPOINT",
    group: "browser",
    label: "Endpoint WebSocket Playwright (agent-browser)",
    description: "URL ws:// del sidecar opcional de capturas reproducibles (--profile screenshots).",
    help: "Valor por defecto en Docker Compose: ws://agent-browser:9222/playwright. Para encender el sidecar ejecuta: `docker compose --profile screenshots up -d --build agent-browser`. Luego úsalo desde /studio → Manuales → Capturar pantallas.",
    secret: false,
    placeholder: "ws://agent-browser:9222/playwright",
    urlSchemes: ["ws:", "wss:"],
  },
  // Observabilidad
  {
    key: "ROS_OTLP_ENDPOINT",
    group: "observability",
    label: "Endpoint OTLP/HTTP Logs (ROS_OTLP_ENDPOINT)",
    description: "Colector OpenTelemetry opcional para exportar logs/eventos OTLP/HTTP JSON (resourceLogs).",
    help: "agent/telemetry.py exporta cada evento en formato OTLP/HTTP JSON (`resourceLogs`) por POST. Usa la ruta `/v1/logs` de tu colector (OpenTelemetry Collector, Grafana Alloy, SigNoz, HyperDX): ej. http://host.docker.internal:4318/v1/logs (desde Docker) o http://127.0.0.1:4318/v1/logs (desde el host).",
    secret: false,
    placeholder: "http://host.docker.internal:4318/v1/logs",
    urlSchemes: ["http:", "https:"],
  },
];

const SCHEMA_BY_KEY = new Map(RUNTIME_CONFIG_SCHEMA.map((d) => [d.key, d]));

interface EncryptedSecretPayload {
  iv: string;
  tag: string;
  ct: string;
  masked: string;
}

interface StoredRuntimeConfig {
  schema_version: "1.0";
  updated_at: string;
  values: Record<string, string>;
  secrets: Record<string, EncryptedSecretPayload>;
}

export interface PublicSettingItem {
  key: string;
  group: ConfigGroup;
  label: string;
  description: string;
  help: string;
  secret: boolean;
  placeholder: string;
  configured: boolean;
  source: "ui" | "env" | "none";
  value: string | null;
  masked: string | null;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0", "resident-ui"]);

function normalizeHost(rawHost: string | null): string {
  if (!rawHost) return "";
  const trimmed = rawHost.trim().toLowerCase();
  if (trimmed.startsWith("[")) {
    const end = trimmed.indexOf("]");
    return end !== -1 ? trimmed.slice(0, end + 1) : trimmed;
  }
  const idx = trimmed.indexOf(":");
  return idx !== -1 ? trimmed.slice(0, idx) : trimmed;
}

/**
 * Fail-closed write authorization guard for mutating endpoints (PUT /api/settings, PUT/POST /api/files).
 * Local loopback requests are allowed by default; remote hosts (via ROS_UI_ALLOWED_HOSTS) MUST supply
 * X-Resident-Admin-Token matching ROS_UI_ADMIN_TOKEN.
 */
export function checkWriteAuthorization(
  hostHeader: string | null,
  tokenHeader: string | null
): { ok: true } | { ok: false; status: number; error: string } {
  const norm = normalizeHost(hostHeader);
  const configuredToken = (process.env.ROS_UI_ADMIN_TOKEN || "").trim();

  if (LOCAL_HOSTS.has(norm)) {
    if (configuredToken && (tokenHeader || "").trim() !== configuredToken) {
      return {
        ok: false,
        status: 401,
        error: "ROS_UI_ADMIN_TOKEN está configurado: envía el token en la cabecera X-Resident-Admin-Token.",
      };
    }
    return { ok: true };
  }

  if (!configuredToken) {
    return {
      ok: false,
      status: 403,
      error:
        "Escritura bloqueada desde host remoto (fail-closed): configura ROS_UI_ADMIN_TOKEN en el entorno del servidor para habilitar cambios remotos.",
    };
  }

  const provided = (tokenHeader || "").trim();
  const a = Buffer.from(provided, "utf-8");
  const b = Buffer.from(configuredToken, "utf-8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return {
      ok: false,
      status: 401,
      error: "Token de administración inválido o ausente (X-Resident-Admin-Token).",
    };
  }
  return { ok: true };
}

function getConfigPaths(dataDir: string) {
  return {
    configPath: path.join(dataDir, "runtime-config.json"),
    keyPath: path.join(dataDir, ".config.key"),
  };
}

function getOrCreateEncryptionKey(dataDir: string, createIfMissing: boolean): Buffer | null {
  const envSecret = (process.env.ROS_CONFIG_SECRET || "").trim();
  if (envSecret) {
    return crypto.createHash("sha256").update(envSecret, "utf-8").digest();
  }
  const { keyPath } = getConfigPaths(dataDir);
  if (fs.existsSync(keyPath)) {
    try {
      const hex = fs.readFileSync(keyPath, "utf-8").trim();
      const buf = Buffer.from(hex, "hex");
      if (buf.length === 32) return buf;
    } catch (err) {
      console.error(`[runtimeConfig] Failed reading encryption key ${keyPath}:`, err);
      return null;
    }
  }
  if (!createIfMissing) return null;
  fs.mkdirSync(dataDir, { recursive: true });
  const key = crypto.randomBytes(32);
  fs.writeFileSync(keyPath, key.toString("hex") + "\n", { encoding: "utf-8", mode: 0o600 });
  return key;
}

export function maskSecret(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (trimmed.length <= 4) return "••••";
  return `••••${trimmed.slice(-4)}`;
}

function encryptSecret(plain: string, key: Buffer): EncryptedSecretPayload {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plain, "utf-8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    ct: ct.toString("base64"),
    masked: maskSecret(plain),
  };
}

function decryptSecret(payload: EncryptedSecretPayload, key: Buffer): string | null {
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(payload.iv, "base64"));
    decipher.setAuthTag(Buffer.from(payload.tag, "base64"));
    const plain = Buffer.concat([decipher.update(Buffer.from(payload.ct, "base64")), decipher.final()]);
    return plain.toString("utf-8");
  } catch (err) {
    console.error("[runtimeConfig] Failed decrypting secret (key mismatch or corrupted payload):", err);
    return null;
  }
}

function readStoredConfig(dataDir: string): StoredRuntimeConfig {
  const { configPath } = getConfigPaths(dataDir);
  if (!fs.existsSync(configPath)) {
    return { schema_version: "1.0", updated_at: "", values: {}, secrets: {} };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, "utf-8")) as Partial<StoredRuntimeConfig>;
    return {
      schema_version: "1.0",
      updated_at: typeof parsed.updated_at === "string" ? parsed.updated_at : "",
      values: parsed.values && typeof parsed.values === "object" ? parsed.values : {},
      secrets: parsed.secrets && typeof parsed.secrets === "object" ? parsed.secrets : {},
    };
  } catch (err) {
    console.error(`[runtimeConfig] Invalid JSON in ${configPath}:`, err);
    return { schema_version: "1.0", updated_at: "", values: {}, secrets: {} };
  }
}

function writeStoredConfigAtomic(dataDir: string, cfg: StoredRuntimeConfig): void {
  const { configPath } = getConfigPaths(dataDir);
  fs.mkdirSync(dataDir, { recursive: true });
  const tmpPath = `${configPath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(cfg, null, 2) + "\n", { encoding: "utf-8", mode: 0o600 });
  fs.renameSync(tmpPath, configPath);
}

/**
 * Returns the merged runtime environment (`process.env` + decrypted UI overrides in `data/runtime-config.json`).
 * Safe to pass to server-side HTTP clients and child processes; NEVER serialize back to the browser.
 */
export function resolveRuntimeEnv(dataDir?: string): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === "string") merged[k] = v;
  }
  if (!dataDir) return merged;

  const stored = readStoredConfig(dataDir);
  for (const [k, v] of Object.entries(stored.values)) {
    if (SCHEMA_BY_KEY.has(k) && typeof v === "string" && v.trim()) {
      merged[k] = v.trim();
    }
  }

  const secretKeys = Object.keys(stored.secrets).filter((k) => SCHEMA_BY_KEY.get(k)?.secret);
  if (secretKeys.length > 0) {
    const key = getOrCreateEncryptionKey(dataDir, false);
    if (key) {
      for (const k of secretKeys) {
        const dec = decryptSecret(stored.secrets[k], key);
        if (dec !== null && dec.trim()) {
          merged[k] = dec.trim();
        }
      }
    }
  }
  return merged;
}

/**
 * Returns the write-only safe view of settings for GET /api/settings (NEVER includes raw secrets).
 */
export function getPublicSettingsView(dataDir: string): {
  updated_at: string | null;
  encryption_mode: "env_secret" | "local_key_0600";
  admin_token_required: boolean;
  items: PublicSettingItem[];
} {
  const stored = readStoredConfig(dataDir);
  const items: PublicSettingItem[] = RUNTIME_CONFIG_SCHEMA.map((def) => {
    const base = {
      key: def.key,
      group: def.group,
      label: def.label,
      description: def.description,
      help: def.help,
      placeholder: def.placeholder,
    };
    const envVal = (process.env[def.key] || "").trim();
    if (def.secret) {
      const uiSec = stored.secrets[def.key];
      if (uiSec && uiSec.ct) {
        return { ...base, secret: true, configured: true, source: "ui", value: null, masked: uiSec.masked || "••••" };
      }
      if (envVal) {
        return { ...base, secret: true, configured: true, source: "env", value: null, masked: maskSecret(envVal) };
      }
      return { ...base, secret: true, configured: false, source: "none", value: null, masked: null };
    }

    const uiVal = (stored.values[def.key] || "").trim();
    if (uiVal) {
      return { ...base, secret: false, configured: true, source: "ui", value: uiVal, masked: null };
    }
    if (envVal) {
      return { ...base, secret: false, configured: true, source: "env", value: envVal, masked: null };
    }
    return { ...base, secret: false, configured: false, source: "none", value: "", masked: null };
  });

  return {
    updated_at: stored.updated_at || null,
    encryption_mode: (process.env.ROS_CONFIG_SECRET || "").trim() ? "env_secret" : "local_key_0600",
    admin_token_required: Boolean((process.env.ROS_UI_ADMIN_TOKEN || "").trim()),
    items,
  };
}

export function updateRuntimeSettings(
  dataDir: string,
  updates: Record<string, string | null>,
  clearKeys: string[] = []
): { ok: true; updated_keys: string[]; cleared_keys: string[] } | { ok: false; error: string } {
  const stored = readStoredConfig(dataDir);
  const updatedKeys: string[] = [];
  const clearedKeys: string[] = [];

  for (const rawKey of clearKeys) {
    const def = SCHEMA_BY_KEY.get(rawKey);
    if (!def) continue;
    if (def.secret) {
      if (stored.secrets[def.key]) {
        delete stored.secrets[def.key];
        clearedKeys.push(def.key);
      }
    } else if (stored.values[def.key] !== undefined) {
      delete stored.values[def.key];
      clearedKeys.push(def.key);
    }
  }

  let encKey: Buffer | null = null;

  for (const [k, rawVal] of Object.entries(updates)) {
    const def = SCHEMA_BY_KEY.get(k);
    if (!def) {
      return { ok: false, error: `Variable no autorizada en el esquema de configuración: ${k}` };
    }
    if (rawVal === null) {
      if (def.secret) delete stored.secrets[k];
      else delete stored.values[k];
      clearedKeys.push(k);
      continue;
    }
    if (typeof rawVal !== "string") {
      return { ok: false, error: `El valor de ${k} debe ser una cadena de texto.` };
    }
    const val = rawVal.trim();

    if (def.secret) {
      // Empty string for a secret means "keep existing secret untouched"
      if (!val) continue;
      if (!encKey) {
        encKey = getOrCreateEncryptionKey(dataDir, true);
        if (!encKey) return { ok: false, error: "No se pudo inicializar la clave de cifrado local." };
      }
      stored.secrets[k] = encryptSecret(val, encKey);
      updatedKeys.push(k);
    } else {
      if (!val) {
        if (stored.values[k] !== undefined) {
          delete stored.values[k];
          clearedKeys.push(k);
        }
        continue;
      }
      if (def.urlSchemes && def.urlSchemes.length > 0) {
        try {
          const parsed = new URL(val);
          if (!def.urlSchemes.includes(parsed.protocol)) {
            return {
              ok: false,
              error: `${k} requiere uno de estos esquemas: ${def.urlSchemes.join(", ")}`,
            };
          }
        } catch {
          return { ok: false, error: `${k} no es una URL válida.` };
        }
      }
      stored.values[k] = val;
      updatedKeys.push(k);
    }
  }

  stored.updated_at = new Date().toISOString();
  writeStoredConfigAtomic(dataDir, stored);
  return { ok: true, updated_keys: updatedKeys, cleared_keys: [...new Set(clearedKeys)] };
}

export async function testRuntimeConnection(
  dataDir: string,
  target: "centinela" | "openai_compatible" | "ollama" | "anthropic" | "gemini" | "playwright" | "otlp"
): Promise<{ ok: boolean; target: string; status: string; latency_ms: number; detail: string }> {
  const env = resolveRuntimeEnv(dataDir);
  const t0 = Date.now();

  const tcpCheck = (rawUrl: string, allowedProtocols: string[]) =>
    new Promise<{ ok: boolean; detail: string }>((resolve) => {
      let host: string;
      let port: number;
      try {
        const u = new URL(rawUrl);
        if (!allowedProtocols.includes(u.protocol)) {
          return resolve({ ok: false, detail: `Esquema inválido: ${u.protocol}` });
        }
        host = u.hostname;
        port = Number(u.port || (u.protocol === "https:" || u.protocol === "wss:" ? 443 : 80));
      } catch {
        return resolve({ ok: false, detail: "URL inválida" });
      }
      const sock = net.createConnection({ host, port });
      let done = false;
      const finish = (ok: boolean, detail: string) => {
        if (done) return;
        done = true;
        sock.destroy();
        resolve({ ok, detail });
      };
      sock.setTimeout(3000);
      sock.once("connect", () => finish(true, `Conexión TCP aceptada en ${host}:${port}`));
      sock.once("timeout", () => finish(false, `Tiempo agotado conectando a ${host}:${port}`));
      sock.once("error", (err) => finish(false, err.message));
    });

  try {
    if (target === "centinela") {
      const base = (env.PREFLIGHT_URL || "").trim().replace(/\/$/, "");
      if (!base) {
        return { ok: false, target, status: "NO_CONFIGURADO", latency_ms: 0, detail: "PREFLIGHT_URL no está configurado." };
      }
      const headers: Record<string, string> = {};
      if (env.PREFLIGHT_TOKEN) {
        headers.Authorization = `Bearer ${env.PREFLIGHT_TOKEN}`;
        headers["X-API-Key"] = env.PREFLIGHT_TOKEN;
      }
      const assetRaw = env.ROS_PROJECT_ID || "resident-agent-os";
      const asset = encodeURIComponent(assetRaw);
      const res = await fetch(`${base}/api/preflight?asset=${asset}`, {
        headers,
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) {
        return {
          ok: false,
          target,
          status: `ERROR HTTP ${res.status}`,
          latency_ms: Date.now() - t0,
          detail: `Centinela respondió HTTP ${res.status} (revisa PREFLIGHT_URL / PREFLIGHT_TOKEN)`,
        };
      }
      let detail = `Centinela respondió correctamente en ${base}/api/preflight`;
      let status = `HTTP ${res.status}`;
      try {
        const body = (await res.json()) as {
          known_asset?: boolean;
          asset?: string;
          last_audit?: string | null;
          engines_seen?: string[];
        };
        if (body.known_asset === true) {
          const engines = Array.isArray(body.engines_seen) && body.engines_seen.length ? body.engines_seen.join(", ") : "sin motores registrados";
          detail = `Activo reconocido en Centinela: ${body.asset || assetRaw} (último escaneo: ${body.last_audit || "desconocido"}; motores: ${engines}).`;
        } else if (body.known_asset === false) {
          status = `HTTP ${res.status} · ACTIVO NO REGISTRADO`;
          detail = `Conexión OK con ${base}/api/preflight, pero Centinela no conoce el activo "${assetRaw}". Usa el nombre exacto del inventario (ej. GitLab/<grupo>/<proyecto>@<rama>).`;
        }
      } catch (parseErr) {
        console.debug(`[runtimeConfig] Non-JSON preflight response from ${base}:`, parseErr);
      }
      return {
        ok: true,
        target,
        status,
        latency_ms: Date.now() - t0,
        detail,
      };
    }

    if (target === "ollama") {
      const host = (env.OLLAMA_HOST || "").trim().replace(/\/$/, "");
      if (!host) {
        return { ok: false, target, status: "NO_CONFIGURADO", latency_ms: 0, detail: "OLLAMA_HOST no está configurado." };
      }
      const res = await fetch(`${host}/api/tags`, { signal: AbortSignal.timeout(5000) });
      const data = res.ok ? ((await res.json()) as { models?: Array<{ name?: string }> }) : null;
      return {
        ok: res.ok,
        target,
        status: res.ok ? `HTTP ${res.status}` : `ERROR HTTP ${res.status}`,
        latency_ms: Date.now() - t0,
        detail: res.ok
          ? `Ollama activo (${data?.models?.length ?? 0} modelo(s) disponibles)`
          : `Ollama respondió HTTP ${res.status}`,
      };
    }

    if (target === "openai_compatible") {
      const base = (env.ROS_LLM_BASE_URL || env.OPENAI_BASE_URL || "https://api.openai.com/v1").trim().replace(/\/$/, "");
      const key = (env.ROS_LLM_API_KEY || env.OPENAI_API_KEY || "").trim();
      if (!key && !env.ROS_LLM_BASE_URL) {
        return { ok: false, target, status: "NO_CONFIGURADO", latency_ms: 0, detail: "Configura OPENAI_API_KEY o ROS_LLM_BASE_URL." };
      }
      const headers: Record<string, string> = {};
      if (key) headers.Authorization = `Bearer ${key}`;
      const res = await fetch(`${base}/models`, { headers, signal: AbortSignal.timeout(6000) });
      return {
        ok: res.ok,
        target,
        status: res.ok ? `HTTP ${res.status}` : `ERROR HTTP ${res.status}`,
        latency_ms: Date.now() - t0,
        detail: res.ok ? `Endpoint ${base}/models validado.` : `El servidor respondió HTTP ${res.status}.`,
      };
    }

    if (target === "anthropic") {
      const key = (env.ANTHROPIC_API_KEY || "").trim();
      if (!key) {
        return { ok: false, target, status: "NO_CONFIGURADO", latency_ms: 0, detail: "ANTHROPIC_API_KEY no está configurado." };
      }
      const res = await fetch("https://api.anthropic.com/v1/models", {
        headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
        signal: AbortSignal.timeout(6000),
      });
      return {
        ok: res.ok,
        target,
        status: res.ok ? `HTTP ${res.status}` : `ERROR HTTP ${res.status}`,
        latency_ms: Date.now() - t0,
        detail: res.ok ? "Clave de Anthropic validada contra /v1/models." : `Anthropic respondió HTTP ${res.status}.`,
      };
    }

    if (target === "gemini") {
      const key = (env.GEMINI_API_KEY || env.GOOGLE_API_KEY || "").trim();
      if (!key) {
        return { ok: false, target, status: "NO_CONFIGURADO", latency_ms: 0, detail: "GEMINI_API_KEY no está configurado." };
      }
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`,
        { signal: AbortSignal.timeout(6000) }
      );
      return {
        ok: res.ok,
        target,
        status: res.ok ? `HTTP ${res.status}` : `ERROR HTTP ${res.status}`,
        latency_ms: Date.now() - t0,
        detail: res.ok ? "Clave de Gemini validada contra /v1beta/models." : `Gemini respondió HTTP ${res.status}.`,
      };
    }

    if (target === "playwright") {
      const ws = (env.PLAYWRIGHT_WS_ENDPOINT || "").trim();
      if (!ws) {
        return { ok: false, target, status: "NO_CONFIGURADO", latency_ms: 0, detail: "PLAYWRIGHT_WS_ENDPOINT no está configurado." };
      }
      const r = await tcpCheck(ws, ["ws:", "wss:"]);
      return {
        ok: r.ok,
        target,
        status: r.ok ? "CONECTADO" : "DESCONECTADO",
        latency_ms: Date.now() - t0,
        detail: r.detail,
      };
    }

    if (target === "otlp") {
      const ep = (env.ROS_OTLP_ENDPOINT || "").trim();
      if (!ep) {
        return { ok: false, target, status: "NO_CONFIGURADO", latency_ms: 0, detail: "ROS_OTLP_ENDPOINT no está configurado." };
      }
      const r = await tcpCheck(ep, ["http:", "https:"]);
      return {
        ok: r.ok,
        target,
        status: r.ok ? "CONECTADO" : "DESCONECTADO",
        latency_ms: Date.now() - t0,
        detail: r.detail,
      };
    }

    return { ok: false, target, status: "INVALIDO", latency_ms: 0, detail: `Destino no soportado: ${target}` };
  } catch (err) {
    console.error(`[runtimeConfig] Connection test failed for ${target}:`, err);
    return {
      ok: false,
      target,
      status: "ERROR",
      latency_ms: Date.now() - t0,
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}
