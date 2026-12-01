"use client";

import { useEffect, useState } from "react";
import HelpTooltip from "@/components/HelpTooltip";
import UsageGuide from "@/components/UsageGuide";

interface Routing {
  available: boolean;
  error: string | null;
  admin_token_required: boolean;
  tiers: Record<string, { providers?: Record<string, string> }>;
}

export default function ModelRoutingEditor({ onSaved }: { onSaved: () => void }) {
  const [routing, setRouting] = useState<Routing | null>(null);
  const [tier, setTier] = useState("");
  const [provider, setProvider] = useState("");
  const [choice, setChoice] = useState("");
  const [custom, setCustom] = useState("");
  const [token, setToken] = useState("");
  const [feedback, setFeedback] = useState("");
  const [saving, setSaving] = useState(false);

  function applyRouting(data: Routing) {
    setRouting(data);
    const firstTier = Object.keys(data.tiers)[0] || "";
    const firstProvider = Object.keys(data.tiers[firstTier]?.providers || {})[0] || "";
    setTier(firstTier);
    setProvider(firstProvider);
    setChoice(data.tiers[firstTier]?.providers?.[firstProvider] || "");
    setCustom("");
  }

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/routing", { cache: "no-store", signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json() as Promise<Routing>;
      })
      .then((data) => applyRouting(data))
      .catch((error) => {
        if (controller.signal.aborted) return;
        console.error("[ModelRoutingEditor] Failed loading routing:", error);
        setFeedback("No se pudo cargar el ruteo.");
      });
    return () => controller.abort();
  }, []);

  const providers = routing?.tiers[tier]?.providers || {};
  const current = providers[provider] || "";
  const models = Array.from(new Set(Object.values(routing?.tiers || {})
    .map((item) => item.providers?.[provider])
    .filter((model): model is string => Boolean(model))));

  function chooseTier(value: string) {
    const nextProviders = routing?.tiers[value]?.providers || {};
    const nextProvider = Object.keys(nextProviders)[0] || "";
    setTier(value);
    setProvider(nextProvider);
    setChoice(nextProviders[nextProvider] || "");
    setCustom("");
  }

  function chooseProvider(value: string) {
    setProvider(value);
    setChoice(providers[value] || "");
    setCustom("");
  }

  async function save() {
    const model = choice === "__custom__" ? custom.trim() : choice;
    setSaving(true);
    setFeedback("");
    try {
      const response = await fetch("/api/routing", {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...(token.trim() ? { "x-resident-admin-token": token.trim() } : {}) },
        body: JSON.stringify({ tier, provider, previous: current, model }),
      });
      const result: { ok: boolean; error?: string } = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || `HTTP ${response.status}`);
      setFeedback("Configuración guardada con respaldo. La disponibilidad del modelo no se ha verificado.");
      setRouting((previous) => previous ? {
        ...previous,
        tiers: {
          ...previous.tiers,
          [tier]: {
            ...previous.tiers[tier],
            providers: { ...previous.tiers[tier].providers, [provider]: model },
          },
        },
      } : previous);
      setChoice(model);
      setCustom("");
      onSaved();
    } catch (error) {
      console.error("[ModelRoutingEditor] Failed saving routing:", error);
      setFeedback(error instanceof Error ? error.message : "No se pudo guardar el ruteo.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="border border-zinc-700 rounded p-4 space-y-3">
      <h3 className="font-bold text-sm">Editar modelo por nivel y proveedor</h3>
      <UsageGuide title="Cómo editar el ruteo de modelos" steps={[
        "Selecciona un nivel y proveedor para cambiar el modelo que comparten los agentes y tareas asignados a esa combinación.",
        "Puedes elegir un identificador ya escrito en el archivo o introducir otro exacto; el editor no consulta al proveedor para validar que exista o esté disponible.",
        "Guardar modifica .agent/model-routing.json y conserva una copia de respaldo. Comprueba por separado que el proveedor y el modelo respondan.",
        "El guardado no actualiza automáticamente los archivos de agente de Claude; usa el comando indicado abajo cuando necesites regenerar esa proyección.",
      ]} />
      <p className="text-xs text-zinc-400">
        Las opciones provienen del archivo actual, no de un catálogo vivo. El cambio afecta a todos los agentes y tareas de ese nivel.
        Para actualizar los agentes proyectados de Claude, ejecuta <code>python3 scripts/sync_agent_dirs.py --target . --only agents</code>.
      </p>
      {routing?.available && (
        <div className="flex flex-wrap gap-3 text-sm">
          <div>
            <div className="flex items-center gap-1"><label htmlFor="routing-tier">Nivel</label><HelpTooltip title="Nivel de ruteo" text="Selecciona el nivel compartido por los agentes y tareas que lo utilizan." /></div>
            <select id="routing-tier" className="block bg-zinc-800 p-2" value={tier} onChange={(event) => chooseTier(event.target.value)}>
              {Object.keys(routing.tiers).map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </div>
          <div>
            <div className="flex items-center gap-1"><label htmlFor="routing-provider">Proveedor</label><HelpTooltip title="Proveedor" text="Elige un proveedor que ya exista en ese nivel del archivo." /></div>
            <select id="routing-provider" className="block bg-zinc-800 p-2" value={provider} onChange={(event) => chooseProvider(event.target.value)}>
              {Object.keys(providers).map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </div>
          <div>
            <div className="flex items-center gap-1"><label htmlFor="routing-model">Modelo</label><HelpTooltip title="Modelo" text="Elige uno de los identificadores configurados o escribe otro exacto; el sistema no comprueba su disponibilidad." /></div>
            <select id="routing-model" className="block bg-zinc-800 p-2" value={choice} onChange={(event) => setChoice(event.target.value)}>
              {models.map((value) => <option key={value} value={value}>{value}</option>)}
              <option value="__custom__">Otro identificador…</option>
            </select>
          </div>
          {choice === "__custom__" && <div>
            <div className="flex items-center gap-1"><label htmlFor="routing-custom-model">Identificador exacto</label><HelpTooltip title="Identificador exacto" text="Escribe el nombre de modelo que el proveedor seleccionado reconoce. Se guarda tal cual y no se valida contra el servicio." /></div>
            <input id="routing-custom-model" className="block bg-zinc-800 p-2" value={custom} maxLength={128} onChange={(event) => setCustom(event.target.value)} />
          </div>}
          {routing.admin_token_required && <div>
            <div className="flex items-center gap-1"><label htmlFor="routing-admin-token">Token de administración</label><HelpTooltip title="Token de administración" text="Credencial configurada en ROS_UI_ADMIN_TOKEN para autorizar este guardado. Se envía en la solicitud y no se guarda en el navegador." /></div>
            <input id="routing-admin-token" autoComplete="current-password" className="block bg-zinc-800 p-2" type="password" value={token} onChange={(event) => setToken(event.target.value)} />
          </div>}
          <div className="flex items-center gap-1 self-end">
            <button type="button" disabled={saving || !tier || !provider || !choice} onClick={() => void save()} className="bg-green-700 rounded px-3 py-2 disabled:opacity-50">
              {saving ? "Guardando…" : "Guardar modelo"}
            </button>
            <HelpTooltip title="Guardar modelo" text="Actualiza el nivel y proveedor seleccionados en .agent/model-routing.json y crea un respaldo. No prueba la conexión ni la disponibilidad del modelo." />
          </div>
        </div>
      )}
      {routing && !routing.available && <p role="alert">Archivo de ruteo no disponible: {routing.error}</p>}
      {feedback && <p role="status" className="text-sm">{feedback}</p>}
    </section>
  );
}
