"use client";

import { useState } from "react";
import EmptyStateGuide from "@/components/EmptyStateGuide";
import HelpTooltip from "@/components/HelpTooltip";
import UsageGuide from "@/components/UsageGuide";
import { useAgentStore } from "@/store/agentStore";

export default function MemoryPanel() {
  const {
    memories,
    sessionSummaries,
    valkeyKeys,
    valkeyDbSize,
    services,
    memoryError,
    memoryProject,
    setMemoryProject,
    fetchMemory,
  } = useAgentStore();

  const [searchQuery, setSearchQuery] = useState("");
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newContent, setNewContent] = useState("");
  const [newMemoryType, setNewMemoryType] = useState<"episodic" | "semantic" | "procedural">("semantic");
  const [newEvidenceLevel, setNewEvidenceLevel] = useState<"CIERTO" | "PROBABLE" | "HIPOTESIS">("CIERTO");
  const [newImportance, setNewImportance] = useState("0.7");
  const [saving, setSaving] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  const handleSaveMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newContent.trim()) {
      setSaveFeedback({ ok: false, message: "Escribe el contenido del recuerdo o lección antes de guardar." });
      return;
    }
    setSaving(true);
    setSaveFeedback(null);
    try {
      const res = await fetch("/api/memory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: newContent.trim(),
          memory_type: newMemoryType,
          evidence_level: newEvidenceLevel,
          project_id: memoryProject.trim() || undefined,
          importance_score: Number(newImportance) || 0.7,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSaveFeedback({ ok: false, message: data.error || `HTTP ${res.status}` });
        return;
      }
      setNewContent("");
      setShowCreateForm(false);
      setSaveFeedback({
        ok: true,
        message: `Recuerdo guardado sin LLM (FTS PostgreSQL, id=${String(data.id).slice(0, 8)}…).`,
      });
      await fetchMemory(memoryProject, searchQuery);
    } catch (err) {
      setSaveFeedback({
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSaving(false);
    }
  };

  const getEvidenceStyle = (level: string) => {
    switch ((level || "").toUpperCase()) {
      case "CIERTO":
        return "text-green-300 bg-green-950/40 border-green-800";
      case "PROBABLE":
        return "text-cyan-300 bg-cyan-950/40 border-cyan-800";
      default:
        return "text-yellow-300 bg-yellow-950/40 border-yellow-800";
    }
  };

  return (
    <div className="space-y-5 h-full flex flex-col">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-bold text-zinc-100">Memoria Semántica</h1>
            <HelpTooltip
              title="¿Cómo recuerda el agente?"
              text="Usa dos memorias complementarias: Valkey (memoria rápida de corto plazo para la sesión actual) y PostgreSQL + pgvector (memoria duradera de largo plazo donde guarda lecciones, hechos verificados y resúmenes por proyecto)."
            />
          </div>
          <p className="text-xs text-zinc-400 mt-0.5">
            Consulta y registra recuerdos persistentes en PostgreSQL (búsqueda Full-Text en español activa sin LLM/Ollama, más pgvector cuando hay embeddings) y claves activas en Valkey.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void fetchMemory(memoryProject, searchQuery);
          }}
          className="flex flex-wrap items-center gap-2"
        >
          <label htmlFor="memory-project-filter" className="text-xs font-mono text-zinc-400">
            project_id:
          </label>
          <input
            id="memory-project-filter"
            type="text"
            value={memoryProject}
            onChange={(e) => setMemoryProject(e.target.value)}
            placeholder="todos los proyectos"
            className="bg-zinc-900 border border-zinc-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-green-500 w-40"
          />
          <label htmlFor="memory-text-search" className="text-xs font-mono text-zinc-400">
            buscar:
          </label>
          <input
            id="memory-text-search"
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="texto libre (FTS español)"
            className="bg-zinc-900 border border-zinc-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-green-500 w-48"
          />
          <HelpTooltip
            title="Filtro por proyecto y búsqueda sin LLM"
            text="Filtra por project_id para aislar un repositorio en el Hub y/o escribe palabras clave para buscar con Full-Text Search (tsvector en español) directamente en PostgreSQL sin necesidad de Ollama ni proveedores de embeddings."
          />
          <button
            type="submit"
            className="text-xs font-mono px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 cursor-pointer"
          >
            ↻ Consultar
          </button>
          <button
            type="button"
            onClick={() => {
              setShowCreateForm((prev) => !prev);
              setSaveFeedback(null);
            }}
            className="text-xs font-mono px-3 py-1.5 rounded-lg bg-green-900/60 hover:bg-green-800/70 border border-green-700 text-green-100 cursor-pointer"
          >
            {showCreateForm ? "✕ Cancelar" : "➕ Guardar recuerdo (sin LLM)"}
          </button>
        </form>
      </div>

      {saveFeedback && (
        <div
          className={`p-3 rounded-lg border text-xs font-mono ${
            saveFeedback.ok
              ? "border-green-800 bg-green-950/40 text-green-200"
              : "border-red-800 bg-red-950/40 text-red-200"
          }`}
        >
          {saveFeedback.message}
        </div>
      )}

      {showCreateForm && (
        <form
          onSubmit={handleSaveMemory}
          className="bg-zinc-900 border border-zinc-700 rounded-lg p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-mono font-bold uppercase text-green-300">
              Nuevo recuerdo / lección persistente (PostgreSQL FTS sin embeddings)
            </h2>
            <span className="text-[11px] font-mono text-zinc-400">
              project_id: {memoryProject.trim() || "default"}
            </span>
          </div>
          <textarea
            value={newContent}
            onChange={(e) => setNewContent(e.target.value)}
            rows={3}
            placeholder="Ej.: En este proyecto las migraciones Alembic usan uuidv7() y timestamptz..."
            className="w-full bg-zinc-950 border border-zinc-700 rounded-lg p-2.5 text-xs font-mono text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-green-500"
          />
          <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
            <label className="flex items-center gap-1.5 text-zinc-300">
              Tipo:
              <select
                value={newMemoryType}
                onChange={(e) => setNewMemoryType(e.target.value as "episodic" | "semantic" | "procedural")}
                className="bg-zinc-950 border border-zinc-700 rounded px-2 py-1 text-zinc-100"
              >
                <option value="semantic">semantic (hecho / convención)</option>
                <option value="procedural">procedural (cómo resolver)</option>
                <option value="episodic">episodic (incidente / evento)</option>
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-zinc-300">
              Evidencia:
              <select
                value={newEvidenceLevel}
                onChange={(e) => setNewEvidenceLevel(e.target.value as "CIERTO" | "PROBABLE" | "HIPOTESIS")}
                className="bg-zinc-950 border border-zinc-700 rounded px-2 py-1 text-zinc-100"
              >
                <option value="CIERTO">CIERTO</option>
                <option value="PROBABLE">PROBABLE</option>
                <option value="HIPOTESIS">HIPOTESIS</option>
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-zinc-300">
              Importancia (0–1):
              <input
                type="number"
                min="0"
                max="1"
                step="0.1"
                value={newImportance}
                onChange={(e) => setNewImportance(e.target.value)}
                className="w-16 bg-zinc-950 border border-zinc-700 rounded px-2 py-1 text-zinc-100"
              />
            </label>
            <button
              type="submit"
              disabled={saving}
              className="ml-auto px-3 py-1.5 rounded-lg bg-green-700 hover:bg-green-600 disabled:opacity-50 text-white font-bold cursor-pointer"
            >
              {saving ? "Guardando..." : "Guardar en PostgreSQL"}
            </button>
          </div>
        </form>
      )}

      <UsageGuide title="Cómo consultar y alimentar la memoria (funciona sin Ollama)" steps={[
        "Pulsa «➕ Guardar recuerdo (sin LLM)» o usa la herramienta MCP ros_remember desde tu IDE para guardar decisiones y lecciones con búsqueda Full-Text en español (sin vectores falsos ni proveedor externo).",
        "Al cerrar sesiones de Claude Code, el hook session-end guarda automáticamente un resumen en memory.session_summaries usando AGENT_POSTGRES_* (o POSTGRES_*).",
        "Las etiquetas CIERTO, PROBABLE e HIPÓTESIS son niveles registrados; revisa la evidencia antes de utilizar un recuerdo.",
      ]} />
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 flex-1">
        <div className="bg-zinc-900 border border-zinc-800 rounded-lg p-5 flex flex-col space-y-4">
          <div className="flex justify-between items-start gap-2">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-zinc-200 tracking-wide uppercase">
                  Memoria de largo plazo (PostgreSQL + pgvector)
                </h2>
                <HelpTooltip
                  title="Memoria de largo plazo (PostgreSQL + pgvector)"
                  text="Base de datos permanente donde el agente guarda conocimiento reutilizable entre sesiones y resúmenes finales. Cada recuerdo lleva nivel de evidencia: CIERTO (verificado), PROBABLE o HIPÓTESIS."
                />
              </div>
              <p className="text-xs text-zinc-400 font-mono mt-0.5">
                {services.postgres?.connected
                  ? `Conectado a ${services.postgres.host}:${services.postgres.port}/${services.postgres.database}`
                  : "DESCONECTADO"}
              </p>
            </div>
          </div>

          {memoryError.postgres && (
            <div className="p-3 border border-yellow-800 bg-yellow-950/30 rounded-lg text-xs font-mono text-yellow-200">
              PostgreSQL: {memoryError.postgres}
            </div>
          )}

          <div className="space-y-3 overflow-y-auto flex-1">
            {memoryError.postgres ? (
              <p className="text-xs text-zinc-400">No se pudo consultar la memoria; su contenido es desconocido.</p>
            ) : memories.length === 0 ? (
              <EmptyStateGuide
                title="Sin recuerdos disponibles para este filtro"
                explanation="Si la conexión está disponible, consulta otro proyecto o revisa que el Hub esté iniciado. Si ya tienes otro PostgreSQL en el puerto 5432, define POSTGRES_HOST_PORT=55432 en .env antes de levantar el Hub:"
                command="docker compose up -d --wait agent-db agent-cache && python3 -m agent memory"
              />
            ) : (
              memories.map((m) => (
                <div key={m.id} className="p-4 border border-zinc-800 bg-zinc-950/40 rounded-lg space-y-2">
                  <div className="flex flex-wrap justify-between items-center gap-2">
                    <span className="px-2 py-0.5 rounded text-[10px] uppercase font-bold border border-zinc-700 text-zinc-200">
                      {m.memory_type}
                    </span>
                    <span className={`px-2 py-0.5 rounded text-[10px] uppercase font-bold border ${getEvidenceStyle(m.evidence_level)}`}>
                      {m.evidence_level}
                    </span>
                    {m.project_id && (
                      <span className="text-[10px] text-zinc-400 font-mono">
                        proyecto={m.project_id}
                      </span>
                    )}
                    <span className="text-[10px] text-zinc-400 font-mono ml-auto">
                      importancia={m.importance_score}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-200 leading-relaxed font-mono">{m.content}</p>
                </div>
              ))
            )}

            {!memoryError.postgres && sessionSummaries.length > 0 && (
              <div className="pt-2 border-t border-zinc-800 space-y-2">
                <div className="text-xs font-mono font-bold text-zinc-300 uppercase">
                  Resúmenes de sesión (memory.session_summaries)
                </div>
                {sessionSummaries.map((s) => (
                  <div key={s.id} className="p-3 border border-zinc-800 bg-zinc-950/40 rounded-lg text-xs font-mono text-zinc-300 whitespace-pre-wrap">
                    {s.summary}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="bg-zinc-900 border border-zinc-800 rounded-lg p-5 flex flex-col space-y-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-zinc-200 tracking-wide uppercase">
                Caché de corto plazo (Valkey)
              </h2>
              <HelpTooltip
                title="Caché de corto plazo (Valkey)"
                text="Memoria ultrarrápida y temporal donde el agente guarda resultados recientes o claves de trabajo activo para no repetir consultas costosas. Que esté vacía cuando el agente está en reposo es completamente normal."
              />
            </div>
            <p className="text-xs text-zinc-400 font-mono mt-0.5">
              {services.valkey?.connected
                ? `Conectado a ${services.valkey.host}:${services.valkey.port} · claves totales: ${valkeyDbSize ?? "no disponible"}`
                : "DESCONECTADO"}
            </p>
          </div>

          {memoryError.valkey && (
            <div className="p-3 border border-red-800 bg-red-950/30 rounded-lg text-xs font-mono text-red-200">
              Valkey: {memoryError.valkey}
            </div>
          )}

          <div className="space-y-2 overflow-y-auto flex-1 font-mono text-xs">
            {memoryError.valkey ? (
              <p className="text-zinc-400">No se pudo consultar la caché; sus claves son desconocidas.</p>
            ) : valkeyKeys.length === 0 ? (
              <div className="p-4 border border-zinc-800 bg-zinc-950/40 rounded-lg text-zinc-400">
                {services.valkey?.connected
                  ? "Valkey conectado, pero sin claves activas en este momento."
                  : "Sin conexión a Valkey. Levanta agent-cache con docker compose up -d agent-cache."}
              </div>
            ) : (
              valkeyKeys.map((item) => (
                <div
                  key={item.key}
                  className="p-3 border border-zinc-800 bg-zinc-950/40 rounded-lg flex items-center justify-between"
                >
                  <span className="text-zinc-200 break-all">{item.key}</span>
                  <span className="text-[10px] bg-green-950 text-green-300 border border-green-800 px-2 py-0.5 rounded uppercase ml-2">
                    {item.status}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
