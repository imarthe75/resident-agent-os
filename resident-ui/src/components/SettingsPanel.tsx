"use client";

import { useEffect, useMemo, useState } from "react";
import HelpTooltip from "@/components/HelpTooltip";
import UsageGuide from "@/components/UsageGuide";

interface PublicSettingItem {
  key: string;
  group: "centinela" | "llm" | "browser" | "observability";
  label: string;
  description: string;
  help?: string;
  secret: boolean;
  placeholder: string;
  configured: boolean;
  source: "ui" | "env" | "none";
  value: string | null;
  masked: string | null;
}

interface SettingsPayload {
  updated_at: string | null;
  encryption_mode: "env_secret" | "local_key_0600";
  admin_token_required: boolean;
  items: PublicSettingItem[];
}

interface TestResult {
  ok: boolean;
  target: string;
  status: string;
  latency_ms: number;
  detail: string;
}

const GROUPS: Array<{
  id: PublicSettingItem["group"];
  title: string;
  subtitle: string;
  guideTitle: string;
  guideSteps: string[];
  guideCommand?: string;
  tests: Array<{ id: string; label: string }>;
}> = [
  {
    id: "centinela",
    title: "🛡️ Centinela AI / Preflight",
    subtitle: "Conecta /audit con tu instancia corporativa de Centinela para enriquecer hallazgos locales.",
    guideTitle: "Cómo conectar con Centinela AI (Preflight)",
    guideSteps: [
      "PREFLIGHT_URL: coloca solo la URL base de Centinela sin '/api/preflight' (ej. https://centinela.tu-dominio o http://host.docker.internal:8302 si corre en tu mismo host Docker).",
      "PREFLIGHT_TOKEN: credencial Bearer aceptada por GET /api/preflight (token de servicio o token de sesión). Si tu instancia corre sin autenticación, déjalo vacío.",
      "ROS_PROJECT_ID: usa el asset_name del inventario de Centinela (ej. GitLab/<grupo>/<proyecto>@<rama> o el prefijo sin @rama). Si el proyecto aún no está en GitLab, sirve para aislar la memoria local.",
      "Pulsa «Guardar cambios» y luego «⚡ Probar conexión con Centinela»: verás si el activo fue reconocido (known_asset=true) y qué motores lo han auditado.",
    ],
    tests: [{ id: "centinela", label: "⚡ Probar conexión con Centinela" }],
  },
  {
    id: "llm",
    title: "🤖 Proveedores LLM (Fase 3 · Borrador asistido por IA)",
    subtitle: "Configura uno o varios proveedores para habilitar «Redactar borrador con LLM» y la generación asistida en lote en /studio.",
    guideTitle: "Cómo habilitar borradores asistidos por IA en /studio",
    guideSteps: [
      "Sin LLM configurado, las acciones deterministas de /studio pueden usarse si están instaladas sus dependencias; la redacción asistida por IA no está disponible.",
      "Para borradores locales sin salir de tu red: levanta Ollama en tu equipo y define OLLAMA_HOST=http://host.docker.internal:11434 + OLLAMA_MODEL=qwen2.5-coder:14b.",
      "Para proveedores en la nube o proxy corporativo (LiteLLM/vLLM/OpenAI/Anthropic/Gemini): pega la API key y guarda; se cifra en disco con AES-256-GCM (permisos 0600) y nunca regresa al navegador.",
    ],
    tests: [
      { id: "openai_compatible", label: "⚡ Probar OpenAI / Compatible" },
      { id: "ollama", label: "⚡ Probar Ollama" },
      { id: "anthropic", label: "⚡ Probar Anthropic" },
      { id: "gemini", label: "⚡ Probar Gemini" },
    ],
  },
  {
    id: "browser",
    title: "📸 Sidecar de Capturas (Playwright)",
    subtitle: "Endpoint WebSocket del contenedor opcional agent-browser (--profile screenshots).",
    guideTitle: "Cómo activar y usar Playwright (capturas de manuales)",
    guideSteps: [
      "Por defecto resident-ui arranca ligero sin Chromium. Para habilitar capturas automáticas de pantalla levanta el sidecar opcional con el comando de abajo.",
      "Deja PLAYWRIGHT_WS_ENDPOINT en ws://agent-browser:9222/playwright (o ws://127.0.0.1:9222/playwright si corres fuera de Docker) y pulsa «⚡ Probar sidecar Playwright» hasta ver CONECTADO.",
      "Ve a /studio → pestaña Manuales → «Capturar pantallas (Playwright)»: ingresa la URL de tu aplicación (si corre en tu PC fuera de Docker usa http://host.docker.internal:<puerto>) y un guion JSON de pasos.",
    ],
    guideCommand: "docker compose --profile screenshots up -d --build agent-browser",
    tests: [{ id: "playwright", label: "⚡ Probar sidecar Playwright" }],
  },
  {
    id: "observability",
    title: "📡 Observabilidad y Telemetría (OTLP/HTTP)",
    subtitle: "Exportador OTLP/HTTP opcional para enviar eventos de telemetría (resourceLogs) a tu colector OpenTelemetry.",
    guideTitle: "Cómo activar y usar el exportador OTLP",
    guideSteps: [
      "Además del registro local encadenado con SHA-256 (.agent/telemetry/events.jsonl), agent/telemetry.py puede reenviar cada evento por HTTP POST en formato OTLP/HTTP JSON (resourceLogs).",
      "Apunta ROS_OTLP_ENDPOINT al receptor OTLP/HTTP de logs de tu colector (OpenTelemetry Collector, Grafana Alloy, SigNoz o HyperDX): normalmente puerto 4318 y ruta /v1/logs.",
      "Desde resident-ui (Docker) usa http://host.docker.internal:4318/v1/logs; desde CLI Python en tu equipo usa http://127.0.0.1:4318/v1/logs. Luego pulsa «⚡ Probar colector OTLP».",
    ],
    guideCommand: "docker run -d --name otel-collector -p 4318:4318 otel/opentelemetry-collector-contrib:latest",
    tests: [{ id: "otlp", label: "⚡ Probar colector OTLP" }],
  },
];

export default function SettingsPanel() {
  const [data, setData] = useState<SettingsPayload | null>(null);
  const [draftValues, setDraftValues] = useState<Record<string, string>>({});
  const [adminToken, setAdminToken] = useState<string>("");
  const [saving, setSaving] = useState<boolean>(false);
  const [testingTarget, setTestingTarget] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, TestResult>>({});
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const applyPayload = (payload: SettingsPayload) => {
    setData(payload);
    const nextDraft: Record<string, string> = {};
    for (const item of payload.items || []) {
      nextDraft[item.key] = item.secret ? "" : item.value || "";
    }
    setDraftValues(nextDraft);
  };

  useEffect(() => {
    let cancelled = false;
    fetch("/api/settings", { cache: "no-store" })
      .then((r) => r.json() as Promise<SettingsPayload>)
      .then((payload) => {
        if (!cancelled) applyPayload(payload);
      })
      .catch((err) => {
        console.error("[SettingsPanel] Failed loading settings:", err);
        if (!cancelled) setFeedback({ ok: false, text: "No se pudo cargar la configuración del entorno." });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const buildHeaders = (): Record<string, string> => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (adminToken.trim()) {
      headers["x-resident-admin-token"] = adminToken.trim();
    }
    return headers;
  };

  const handleSave = async () => {
    if (!data) return;
    setSaving(true);
    setFeedback(null);
    try {
      const payloadValues: Record<string, string> = {};
      for (const item of data.items) {
        const val = draftValues[item.key] ?? "";
        if (item.secret) {
          // Only send secret if user typed a new value
          if (val.trim()) payloadValues[item.key] = val.trim();
        } else {
          // Only send plain override if different from current env-only value or already stored in UI
          if (item.source === "ui" || val.trim() !== (item.value || "").trim()) {
            payloadValues[item.key] = val.trim();
          }
        }
      }

      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: buildHeaders(),
        body: JSON.stringify({ values: payloadValues }),
      });
      const out = await res.json();
      if (!res.ok || !out.ok) {
        setFeedback({ ok: false, text: out.error || `Error guardando configuración (HTTP ${res.status}).` });
        return;
      }
      applyPayload(out as SettingsPayload);
      const changed = (out.updated_keys?.length || 0) + (out.cleared_keys?.length || 0);
      setFeedback({
        ok: true,
        text:
          changed > 0
            ? `Configuración guardada y aplicada en caliente (${changed} variable(s) actualizada(s)).`
            : "Sin cambios pendientes (los secretos previos se conservaron intactos).",
      });
    } catch (err) {
      console.error("[SettingsPanel] Failed saving settings:", err);
      setFeedback({ ok: false, text: "Error de red al guardar la configuración." });
    } finally {
      setSaving(false);
    }
  };

  const handleClearKey = async (key: string) => {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: buildHeaders(),
        body: JSON.stringify({ values: {}, clear: [key] }),
      });
      const out = await res.json();
      if (!res.ok || !out.ok) {
        setFeedback({ ok: false, text: out.error || `No se pudo limpiar ${key}.` });
        return;
      }
      applyPayload(out as SettingsPayload);
      setFeedback({ ok: true, text: `Se eliminó el override local de ${key} (si existe en .env, volverá a ese valor).` });
    } catch (err) {
      console.error(`[SettingsPanel] Failed clearing ${key}:`, err);
      setFeedback({ ok: false, text: `Error limpiando ${key}.` });
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (target: string) => {
    setTestingTarget(target);
    try {
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target }),
      });
      const out = (await res.json()) as TestResult;
      setTestResults((prev) => ({ ...prev, [target]: out }));
    } catch (err) {
      console.error(`[SettingsPanel] Connection test ${target} failed:`, err);
      setTestResults((prev) => ({
        ...prev,
        [target]: { ok: false, target, status: "ERROR", latency_ms: 0, detail: "Error de red ejecutando la prueba." },
      }));
    } finally {
      setTestingTarget(null);
    }
  };

  const itemsByGroup = useMemo(() => {
    const map: Record<string, PublicSettingItem[]> = {};
    for (const item of data?.items || []) {
      if (!map[item.group]) map[item.group] = [];
      map[item.group].push(item);
    }
    return map;
  }, [data]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-bold text-zinc-100">Configuración del Entorno e Integraciones</h1>
            <HelpTooltip
              title="Configuración segura en caliente"
              text="Guarda variables de Centinela, proveedores LLM, sidecar Playwright y telemetría fuera de Git (en data/runtime-config.json). Las API keys y tokens se cifran en disco con AES-256-GCM y la API nunca los devuelve al navegador. Se aplican al instante sin reiniciar contenedores."
            />
          </div>
          <UsageGuide title="Cómo modificar y comprobar la configuración" steps={[
            "Edita los campos y pulsa Guardar cambios; un campo secreto vacío conserva el valor anterior. Si se exige, introduce el token administrador para guardar.",
            "La papelera elimina el valor guardado desde la interfaz: si existe en el entorno, se vuelve a usar ese valor.",
            "Probar conexión usa la configuración guardada, no los cambios pendientes. Cada sección incluye una guía con requisitos adicionales.",
          ]} />
          <p className="text-xs text-zinc-400 mt-0.5">
            Secretos cifrados en disco (<code className="text-zinc-300">AES-256-GCM</code>, permisos <code className="text-zinc-300">0600</code>, fuera del repositorio) y aplicados en caliente a <code className="text-zinc-300">/studio</code> y <code className="text-zinc-300">/audit</code>.
          </p>
        </div>

        <button
          type="button"
          disabled={saving || !data}
          onClick={() => void handleSave()}
          className="px-4 py-2 rounded-lg bg-green-600 hover:bg-green-500 text-white text-xs font-mono font-semibold cursor-pointer disabled:opacity-50"
        >
          {saving ? "Guardando…" : "💾 Guardar cambios"}
        </button>
      </div>

      {/* Estado de cifrado y token admin opcional */}
      {data && (
        <div className="bg-zinc-900 border border-zinc-800 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
          <div className="flex flex-wrap items-center gap-3">
            <span className="px-2 py-0.5 rounded border border-green-800 bg-green-950/40 text-green-300">
              Cifrado: AES-256-GCM ({data.encryption_mode === "env_secret" ? "ROS_CONFIG_SECRET" : "clave local data/.config.key 0600"})
            </span>
            {data.updated_at && (
              <span className="text-zinc-400">
                Último cambio: {new Date(data.updated_at).toLocaleString("es-MX")}
              </span>
            )}
          </div>
          {data.admin_token_required && (
            <label className="inline-flex items-center gap-2 text-amber-200">
              <span>Token admin (ROS_UI_ADMIN_TOKEN):</span>
              <input
                type="password"
                value={adminToken}
                onChange={(e) => setAdminToken(e.target.value)}
                placeholder="Requerido para guardar"
                className="bg-zinc-950 border border-amber-700 rounded px-2.5 py-1 text-xs text-zinc-100 w-52"
              />
            </label>
          )}
        </div>
      )}

      {feedback && (
        <div
          className={`p-3 rounded-lg border text-xs font-mono ${
            feedback.ok
              ? "border-green-800 bg-green-950/40 text-green-200"
              : "border-red-800 bg-red-950/40 text-red-200"
          }`}
        >
          {feedback.text}
        </div>
      )}

      {!data ? (
        <div className="p-6 bg-zinc-900 border border-zinc-800 rounded-lg text-xs font-mono text-zinc-400">
          Cargando configuración del entorno…
        </div>
      ) : (
        <div className="space-y-5">
          {GROUPS.map((group) => {
            const items = itemsByGroup[group.id] || [];
            return (
              <section key={group.id} className="bg-zinc-900 border border-zinc-800 rounded-lg p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-zinc-800 pb-3">
                  <div>
                    <h2 className="text-sm font-bold text-zinc-100">{group.title}</h2>
                    <p className="text-xs text-zinc-400 mt-0.5">{group.subtitle}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {group.tests.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        disabled={testingTarget !== null}
                        onClick={() => void handleTest(t.id)}
                        className="px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 border border-zinc-600 text-[11px] font-mono text-zinc-100 cursor-pointer disabled:opacity-50"
                      >
                        {testingTarget === t.id ? "Probando…" : t.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Guía rápida desplegable por sección */}
                <details className="bg-zinc-950/70 border border-zinc-800 rounded-lg px-3.5 py-2.5 text-xs">
                  <summary className="cursor-pointer font-mono text-cyan-300 hover:text-cyan-200 select-none">
                    📖 {group.guideTitle}
                  </summary>
                  <div className="mt-2.5 space-y-2 text-zinc-300 leading-relaxed">
                    <ol className="list-decimal list-inside space-y-1.5 text-[11px]">
                      {group.guideSteps.map((step, idx) => (
                        <li key={idx}>{step}</li>
                      ))}
                    </ol>
                    {group.guideCommand && (
                      <div className="mt-2 bg-zinc-900 border border-zinc-700 rounded p-2 font-mono text-[11px] text-green-300 flex items-center justify-between gap-2">
                        <code className="overflow-x-auto">{group.guideCommand}</code>
                        <button
                          type="button"
                          onClick={() => {
                            if (typeof navigator !== "undefined" && navigator.clipboard) {
                              void navigator.clipboard.writeText(group.guideCommand || "");
                            }
                          }}
                          className="shrink-0 px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 border border-zinc-600 text-[10px] text-zinc-200 cursor-pointer"
                        >
                          Copiar
                        </button>
                      </div>
                    )}
                  </div>
                </details>

                {/* Resultados de pruebas de conexión del grupo */}
                {group.tests.some((t) => testResults[t.id]) && (
                  <div className="space-y-2">
                    {group.tests.map((t) => {
                      const r = testResults[t.id];
                      if (!r) return null;
                      return (
                        <div
                          key={t.id}
                          className={`p-2.5 rounded border text-xs font-mono flex flex-wrap items-center justify-between gap-2 ${
                            r.ok
                              ? "border-green-800 bg-green-950/30 text-green-200"
                              : "border-yellow-800 bg-yellow-950/30 text-yellow-200"
                          }`}
                        >
                          <span>
                            <strong>{t.id}</strong> · {r.status} ({r.latency_ms}ms): {r.detail}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {items.map((item) => (
                    <div
                      key={item.key}
                      className="bg-zinc-950 border border-zinc-800 rounded-lg p-3.5 space-y-2 text-xs font-mono"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-1.5">
                            <div className="font-bold text-zinc-100">{item.label}</div>
                            {item.help && <HelpTooltip title={item.label} text={item.help} />}
                          </div>
                          <div className="text-[10px] text-zinc-500">{item.key}</div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span
                            className={`px-2 py-0.5 rounded border text-[10px] ${
                              item.source === "ui"
                                ? "border-cyan-800 bg-cyan-950/40 text-cyan-300"
                                : item.source === "env"
                                  ? "border-green-800 bg-green-950/40 text-green-300"
                                  : "border-zinc-700 bg-zinc-900 text-zinc-400"
                            }`}
                          >
                            {item.source === "ui"
                              ? item.secret
                                ? `UI (${item.masked})`
                                : "UI"
                              : item.source === "env"
                                ? item.secret
                                  ? `ENV (${item.masked})`
                                  : "ENV"
                                : "SIN DEFINIR"}
                          </span>
                          {item.source === "ui" && (
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => void handleClearKey(item.key)}
                              title={`Eliminar valor guardado en UI para ${item.key}`}
                              className="px-1.5 py-0.5 rounded bg-zinc-900 hover:bg-red-950 border border-zinc-700 hover:border-red-700 text-zinc-400 hover:text-red-200 text-[10px] cursor-pointer"
                            >
                              🗑
                            </button>
                          )}
                        </div>
                      </div>

                      <p className="font-sans text-[11px] text-zinc-400 leading-relaxed">{item.description}</p>

                      <input
                        type={item.secret ? "password" : "text"}
                        autoComplete="off"
                        value={draftValues[item.key] ?? ""}
                        onChange={(e) => setDraftValues((prev) => ({ ...prev, [item.key]: e.target.value }))}
                        placeholder={item.placeholder}
                        aria-label={item.label}
                        className="w-full bg-zinc-900 border border-zinc-700 focus:border-green-500 focus:outline-none rounded px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500"
                      />
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
