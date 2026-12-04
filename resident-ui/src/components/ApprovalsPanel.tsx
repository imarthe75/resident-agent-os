"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import HelpTooltip from "@/components/HelpTooltip";

type ApprovalKind = "decision" | "exception" | "approval";
type ApprovalStatus = "PENDIENTE" | "APROBADA" | "RECHAZADA" | "REVOCADA";

interface ApprovalEventRecord {
  event_id: string;
  id: string;
  action: "create" | "transition";
  kind: ApprovalKind;
  title: string;
  status: ApprovalStatus;
  decided_by: string;
  decided_role: string;
  rationale: string;
  reference: string | null;
  expires_at: string | null;
  created_at: string;
  entry_hash: string;
}

interface ApprovalItem {
  id: string;
  kind: ApprovalKind;
  title: string;
  status: ApprovalStatus;
  decided_by: string;
  decided_role: string;
  rationale: string;
  reference: string | null;
  expires_at: string | null;
  expired: boolean;
  created_at: string;
  updated_at: string;
  history: ApprovalEventRecord[];
}

interface ApprovalsState {
  path: string;
  integrity: {
    status: "SIN_DATOS" | "INTEGRA" | "ALTERADA";
    checked_events: number;
    broken_at_line: number | null;
    detail: string;
  };
  counts: {
    total: number;
    pendiente: number;
    aprobada: number;
    rechazada: number;
    revocada: number;
    expired_exceptions: number;
  };
  items: ApprovalItem[];
}

const KIND_LABELS: Record<ApprovalKind, string> = {
  decision: "Decisión",
  exception: "Excepción de riesgo",
  approval: "Aprobación",
};

const STATUS_STYLE: Record<ApprovalStatus, string> = {
  PENDIENTE: "border-yellow-700 bg-yellow-950/40 text-yellow-200",
  APROBADA: "border-green-700 bg-green-950/40 text-green-200",
  RECHAZADA: "border-red-700 bg-red-950/40 text-red-200",
  REVOCADA: "border-zinc-600 bg-zinc-900 text-zinc-300",
};

export default function ApprovalsPanel() {
  const [state, setState] = useState<ApprovalsState | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // Create form state
  const [kind, setKind] = useState<ApprovalKind>("decision");
  const [title, setTitle] = useState("");
  const [initialStatus, setInitialStatus] = useState<ApprovalStatus>("PENDIENTE");
  const [decidedBy, setDecidedBy] = useState("");
  const [decidedRole, setDecidedRole] = useState("Arquitectura");
  const [reference, setReference] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [rationale, setRationale] = useState("");

  // Filter state
  const [kindFilter, setKindFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [query, setQuery] = useState("");

  // Inline transition state
  const [activeTransition, setActiveTransition] = useState<{
    id: string;
    targetStatus: ApprovalStatus;
  } | null>(null);
  const [trActor, setTrActor] = useState("");
  const [trRole, setTrRole] = useState("Responsable");
  const [trRationale, setTrRationale] = useState("");
  const [trExpires, setTrExpires] = useState("");

  const loadState = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/approvals", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setState((await res.json()) as ApprovalsState);
    } catch (err) {
      console.error("[ApprovalsPanel] Failed loading approvals:", err);
      setFeedback({ ok: false, text: "No se pudo leer .agent/approvals.jsonl." });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/approvals", { cache: "no-store" })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<ApprovalsState>;
      })
      .then((payload) => {
        if (!cancelled) setState(payload);
      })
      .catch((err) => {
        console.error("[ApprovalsPanel] Failed loading approvals:", err);
        if (!cancelled) setFeedback({ ok: false, text: "No se pudo leer .agent/approvals.jsonl." });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/approvals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create",
          kind,
          title,
          status: initialStatus,
          decided_by: decidedBy,
          decided_role: decidedRole,
          reference: reference.trim() || null,
          expires_at: expiresAt.trim() || null,
          rationale,
        }),
      });
      const out = (await res.json()) as { ok: boolean; error?: string; state?: ApprovalsState; record?: ApprovalEventRecord };
      if (!res.ok || !out.ok || !out.state) {
        setFeedback({ ok: false, text: out.error || `Error al guardar (HTTP ${res.status}).` });
        return;
      }
      setState(out.state);
      setTitle("");
      setReference("");
      setExpiresAt("");
      setRationale("");
      setFeedback({
        ok: true,
        text: `Registro ${out.record?.id || ""} guardado y encadenado con SHA-256 en .agent/approvals.jsonl.`,
      });
    } catch (err) {
      console.error("[ApprovalsPanel] Create error:", err);
      setFeedback({ ok: false, text: "Error de red al guardar el registro." });
    } finally {
      setSaving(false);
    }
  };

  const handleTransition = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTransition) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/approvals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "transition",
          id: activeTransition.id,
          status: activeTransition.targetStatus,
          decided_by: trActor,
          decided_role: trRole,
          rationale: trRationale,
          expires_at: trExpires.trim() || null,
        }),
      });
      const out = (await res.json()) as { ok: boolean; error?: string; state?: ApprovalsState };
      if (!res.ok || !out.ok || !out.state) {
        setFeedback({ ok: false, text: out.error || `No se pudo actualizar (HTTP ${res.status}).` });
        return;
      }
      setState(out.state);
      setActiveTransition(null);
      setTrRationale("");
      setTrExpires("");
      setFeedback({
        ok: true,
        text: `Transición a ${activeTransition.targetStatus} anexada a .agent/approvals.jsonl (sin modificar eventos previos).`,
      });
    } catch (err) {
      console.error("[ApprovalsPanel] Transition error:", err);
      setFeedback({ ok: false, text: "Error de red al registrar la transición." });
    } finally {
      setSaving(false);
    }
  };

  const filteredItems = useMemo(() => {
    if (!state) return [];
    const q = query.trim().toLowerCase();
    return state.items.filter((item) => {
      if (kindFilter !== "all" && item.kind !== kindFilter) return false;
      if (statusFilter === "VENCIDAS") {
        if (!item.expired) return false;
      } else if (statusFilter !== "all" && item.status !== statusFilter) {
        return false;
      }
      if (q) {
        const hay = `${item.id} ${item.title} ${item.decided_by} ${item.decided_role} ${item.reference || ""} ${item.rationale}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [state, kindFilter, statusFilter, query]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-bold text-zinc-100">Decisiones, Excepciones y Aprobaciones Humanas</h1>
            <HelpTooltip
              title="Bitácora humana append-only"
              text="Registra decisiones técnicas, excepciones de riesgo con vencimiento y aprobaciones de entrega en .agent/approvals.jsonl (versionable en Git). Cada evento se encadena con SHA-256 sin sobrescribir historia. El agente nunca puede aprobar por sí mismo."
            />
          </div>
          <p className="text-xs text-zinc-400 mt-0.5">
            Fuente versionable: <code className="text-zinc-300">.agent/approvals.jsonl</code> · Encadenamiento{" "}
            <code className="text-zinc-300">SHA-256</code> · Visible también en <code className="text-zinc-300">/roles</code>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadState()}
            className="px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-mono text-zinc-200 cursor-pointer"
          >
            ↻ Verificar cadena
          </button>
          <a
            href="/api/approvals?format=md"
            className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-600 text-xs font-mono text-zinc-100"
          >
            ⬇️ Exportar Markdown
          </a>
        </div>
      </div>

      {/* Estado de integridad y resumen */}
      {state && (
        <div className="bg-zinc-900 border border-zinc-800 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`px-2.5 py-0.5 rounded border font-semibold ${
                state.integrity.status === "INTEGRA"
                  ? "border-green-700 bg-green-950/40 text-green-300"
                  : state.integrity.status === "ALTERADA"
                    ? "border-red-700 bg-red-950/40 text-red-300"
                    : "border-zinc-700 bg-zinc-950 text-zinc-400"
              }`}
            >
              Cadena SHA-256: {state.integrity.status}
            </span>
            <span className="text-zinc-400">{state.integrity.detail}</span>
          </div>
          <div className="flex flex-wrap gap-2 text-[11px]">
            <span className="px-2 py-0.5 rounded bg-zinc-950 border border-zinc-800 text-zinc-300">
              Total: {state.counts.total}
            </span>
            <span className="px-2 py-0.5 rounded bg-green-950/30 border border-green-900 text-green-300">
              Aprobadas: {state.counts.aprobada}
            </span>
            <span className="px-2 py-0.5 rounded bg-yellow-950/30 border border-yellow-900 text-yellow-300">
              Pendientes: {state.counts.pendiente}
            </span>
            {state.counts.expired_exceptions > 0 && (
              <span className="px-2 py-0.5 rounded bg-red-950/40 border border-red-800 text-red-300 font-bold">
                ⚠ Excepciones vencidas: {state.counts.expired_exceptions}
              </span>
            )}
          </div>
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

      {/* Formulario de nuevo registro */}
      <form onSubmit={(e) => void handleCreate(e)} className="bg-zinc-900 border border-zinc-800 rounded-lg p-5 space-y-4">
        <div className="flex items-center justify-between gap-2 border-b border-zinc-800 pb-2">
          <h2 className="text-sm font-bold text-zinc-100">➕ Registrar decisión, excepción o aprobación</h2>
          <span className="text-[11px] font-mono text-zinc-400">Solo personas responsables (se rechazan identidades IA/bot)</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs font-mono">
          <label className="space-y-1">
            <span className="text-zinc-400">Tipo de registro</span>
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as ApprovalKind)}
              className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5 text-zinc-100"
            >
              <option value="decision">Decisión técnica / alcance</option>
              <option value="exception">Excepción / riesgo aceptado</option>
              <option value="approval">Aprobación de entrega / etapa</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-zinc-400">Estado inicial</span>
            <select
              value={initialStatus}
              onChange={(e) => setInitialStatus(e.target.value as ApprovalStatus)}
              className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5 text-zinc-100"
            >
              <option value="PENDIENTE">PENDIENTE</option>
              <option value="APROBADA">APROBADA</option>
              <option value="RECHAZADA">RECHAZADA</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-zinc-400">
              Vencimiento {kind === "exception" ? "(obligatorio, AAAA-MM-DD)" : "(opcional, AAAA-MM-DD)"}
            </span>
            <input
              type="date"
              required={kind === "exception"}
              value={expiresAt}
              onChange={(e) => setExpiresAt(e.target.value)}
              className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5 text-zinc-100"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs font-mono">
          <label className="space-y-1 md:col-span-2">
            <span className="text-zinc-400">Título breve</span>
            <input
              type="text"
              required
              minLength={4}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ej. Aprobar excepción temporal de TLS interno hasta migración de proxy"
              className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5 text-zinc-100"
            />
          </label>

          <label className="space-y-1">
            <span className="text-zinc-400">Referencia (ADR / spec / hallazgo)</span>
            <input
              type="text"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="Ej. DECISIONS/0009, RF-04 o SEC-TLS-01"
              className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5 text-zinc-100"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
          <label className="space-y-1">
            <span className="text-zinc-400">Persona responsable (nombre o correo)</span>
            <input
              type="text"
              required
              minLength={2}
              value={decidedBy}
              onChange={(e) => setDecidedBy(e.target.value)}
              placeholder="Ej. María López / mlopez@org"
              className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5 text-zinc-100"
            />
          </label>

          <label className="space-y-1">
            <span className="text-zinc-400">Rol / área</span>
            <input
              type="text"
              value={decidedRole}
              onChange={(e) => setDecidedRole(e.target.value)}
              placeholder="Ej. Seguridad, Arquitectura, Gestión, QA"
              className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5 text-zinc-100"
            />
          </label>
        </div>

        <label className="block space-y-1 text-xs font-mono">
          <span className="text-zinc-400">Justificación y alcance (obligatorio, mínimo 8 caracteres)</span>
          <textarea
            required
            minLength={8}
            rows={3}
            value={rationale}
            onChange={(e) => setRationale(e.target.value)}
            placeholder="Describe el motivo, controles compensatorios o criterio de aceptación…"
            className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-2 text-zinc-100"
          />
        </label>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving || state?.integrity.status === "ALTERADA"}
            className="px-4 py-2 rounded-lg bg-green-600 hover:bg-green-500 text-white text-xs font-mono font-semibold cursor-pointer disabled:opacity-50"
          >
            {saving ? "Registrando…" : "✓ Registrar en .agent/approvals.jsonl"}
          </button>
        </div>
      </form>

      {/* Filtros y listado */}
      <div className="bg-zinc-900 border border-zinc-800 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
          <select
            aria-label="Filtrar por tipo"
            value={kindFilter}
            onChange={(e) => setKindFilter(e.target.value)}
            className="bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5 text-zinc-100"
          >
            <option value="all">Todos los tipos</option>
            <option value="decision">Decisiones</option>
            <option value="exception">Excepciones</option>
            <option value="approval">Aprobaciones</option>
          </select>

          <select
            aria-label="Filtrar por estado"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5 text-zinc-100"
          >
            <option value="all">Todos los estados</option>
            <option value="PENDIENTE">Pendientes</option>
            <option value="APROBADA">Aprobadas</option>
            <option value="RECHAZADA">Rechazadas</option>
            <option value="REVOCADA">Revocadas</option>
            <option value="VENCIDAS">Excepciones vencidas</option>
          </select>

          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar por ID, título, responsable o referencia…"
            className="flex-1 min-w-52 bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5 text-zinc-100"
          />
        </div>

        {loading && !state ? (
          <div className="text-xs font-mono text-zinc-400">Cargando bitácora de aprobaciones…</div>
        ) : filteredItems.length === 0 ? (
          <div className="p-4 rounded border border-zinc-800 bg-zinc-950 text-xs font-mono text-zinc-400">
            No hay registros que coincidan con el filtro actual.
          </div>
        ) : (
          <div className="space-y-3">
            {filteredItems.map((item) => (
              <div key={item.id} className="p-4 rounded-lg border border-zinc-800 bg-zinc-950/70 space-y-2.5 text-xs font-mono">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-zinc-400">{item.id}</span>
                      <span className="px-2 py-0.5 rounded border border-cyan-800 bg-cyan-950/40 text-cyan-200 text-[10px]">
                        {KIND_LABELS[item.kind]}
                      </span>
                      <span className={`px-2 py-0.5 rounded border text-[10px] font-bold ${STATUS_STYLE[item.status]}`}>
                        {item.status}
                      </span>
                      {item.expired && (
                        <span className="px-2 py-0.5 rounded border border-red-700 bg-red-950/50 text-red-200 text-[10px] font-bold">
                          ⚠ VENCIDA ({item.expires_at})
                        </span>
                      )}
                    </div>
                    <div className="text-sm font-sans font-semibold text-zinc-100">{item.title}</div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {item.status !== "APROBADA" && (
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTransition({ id: item.id, targetStatus: "APROBADA" });
                          setTrExpires(item.expires_at || "");
                        }}
                        className="px-2 py-1 rounded bg-green-950/50 hover:bg-green-900 border border-green-700 text-green-200 text-[11px] cursor-pointer"
                      >
                        ✓ Aprobar
                      </button>
                    )}
                    {item.status !== "RECHAZADA" && (
                      <button
                        type="button"
                        onClick={() => setActiveTransition({ id: item.id, targetStatus: "RECHAZADA" })}
                        className="px-2 py-1 rounded bg-red-950/50 hover:bg-red-900 border border-red-700 text-red-200 text-[11px] cursor-pointer"
                      >
                        ✕ Rechazar
                      </button>
                    )}
                    {item.status === "APROBADA" && (
                      <button
                        type="button"
                        onClick={() => setActiveTransition({ id: item.id, targetStatus: "REVOCADA" })}
                        className="px-2 py-1 rounded bg-zinc-900 hover:bg-zinc-800 border border-zinc-600 text-zinc-200 text-[11px] cursor-pointer"
                      >
                        ↺ Revocar
                      </button>
                    )}
                  </div>
                </div>

                <p className="font-sans text-xs text-zinc-300 leading-relaxed">{item.rationale}</p>

                <div className="flex flex-wrap gap-3 text-[11px] text-zinc-400">
                  <span>Responsable: <strong className="text-zinc-200">{item.decided_by}</strong> ({item.decided_role})</span>
                  {item.reference && <span>Ref: <code className="text-zinc-300">{item.reference}</code></span>}
                  {item.expires_at && <span>Vence: <code className="text-zinc-300">{item.expires_at}</code></span>}
                  <span>Actualizado: {item.updated_at.slice(0, 19).replace("T", " ")} UTC</span>
                </div>

                {activeTransition?.id === item.id && (
                  <form
                    onSubmit={(e) => void handleTransition(e)}
                    className="mt-2 p-3 rounded border border-cyan-800 bg-zinc-900 space-y-2"
                  >
                    <div className="text-cyan-200 font-bold">
                      Registrar transición → {activeTransition.targetStatus} (evento nuevo en cadena SHA-256)
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                      <input
                        type="text"
                        required
                        minLength={2}
                        value={trActor}
                        onChange={(e) => setTrActor(e.target.value)}
                        placeholder="Persona responsable"
                        className="bg-zinc-950 border border-zinc-700 rounded px-2 py-1 text-zinc-100"
                      />
                      <input
                        type="text"
                        value={trRole}
                        onChange={(e) => setTrRole(e.target.value)}
                        placeholder="Rol / área"
                        className="bg-zinc-950 border border-zinc-700 rounded px-2 py-1 text-zinc-100"
                      />
                      {item.kind === "exception" && activeTransition.targetStatus === "APROBADA" && (
                        <input
                          type="date"
                          required
                          value={trExpires}
                          onChange={(e) => setTrExpires(e.target.value)}
                          className="bg-zinc-950 border border-zinc-700 rounded px-2 py-1 text-zinc-100"
                        />
                      )}
                    </div>
                    <input
                      type="text"
                      required
                      minLength={8}
                      value={trRationale}
                      onChange={(e) => setTrRationale(e.target.value)}
                      placeholder="Motivo de la decisión (mínimo 8 caracteres)…"
                      className="w-full bg-zinc-950 border border-zinc-700 rounded px-2 py-1 text-zinc-100"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="submit"
                        disabled={saving}
                        className="px-3 py-1 rounded bg-cyan-600 hover:bg-cyan-500 text-white font-semibold cursor-pointer disabled:opacity-50"
                      >
                        Confirmar {activeTransition.targetStatus}
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTransition(null)}
                        className="px-3 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 cursor-pointer"
                      >
                        Cancelar
                      </button>
                    </div>
                  </form>
                )}

                {item.history.length > 1 && (
                  <details className="text-[11px] text-zinc-400">
                    <summary className="cursor-pointer hover:text-zinc-200">
                      Ver historial inmutable ({item.history.length} eventos)
                    </summary>
                    <ul className="mt-1.5 space-y-1 pl-3 border-l border-zinc-800">
                      {item.history.map((ev) => (
                        <li key={ev.event_id}>
                          {ev.created_at.slice(0, 19).replace("T", " ")} · <strong>{ev.status}</strong> por {ev.decided_by} ({ev.decided_role}): {ev.rationale}{" "}
                          <span className="text-zinc-500">[{ev.entry_hash.slice(0, 10)}]</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
