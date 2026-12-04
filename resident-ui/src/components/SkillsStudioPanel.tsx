"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import HelpTooltip from "@/components/HelpTooltip";
import UsageGuide from "@/components/UsageGuide";

interface ActionDependencyState {
  ready: boolean;
  missing: string[];
  install_hint: string | null;
}

interface ManifestActionSpec {
  id: string;
  label: string;
  description: string;
  runtime: string;
  script: string;
  requires: string[];
  outputs: string[];
  availability: ActionDependencyState;
}

interface CatalogTemplateItem {
  id: string;
  label: string;
  path: string;
  has_schema?: boolean;
  has_manifest?: boolean;
  has_example?: boolean;
  builder?: string;
}

interface DiscoveredSkillAction {
  skill: string;
  title: string;
  category: string;
  kind: string;
  description: string;
  skill_dir: string;
  actions: ManifestActionSpec[];
  items: CatalogTemplateItem[];
  examples: Array<{ id: string; label: string; path: string }>;
  ai_draft: {
    supported: boolean;
    output_format: "markdown" | "json";
    default_code?: string;
    human_only_note?: string;
  };
}

interface OperationalActionItem {
  id: string;
  title: string;
  description: string;
  help: string;
  script_rel: string;
  available: boolean;
  missing_reason: string | null;
  writes_workspace: boolean;
  inputs: Array<{
    name: string;
    label: string;
    help: string;
    type: "text" | "textarea" | "boolean" | "number";
    placeholder?: string;
    default?: string | boolean | number;
  }>;
}

interface GeneratedFileMeta {
  name: string;
  rel_path: string;
  size_bytes: number;
  mime: string;
  download_url: string;
  preview_text?: string;
}

interface ContrastRow {
  pair: string;
  fg: string;
  bg: string;
  ratio: string;
  status: "CUMPLE" | "NO_CUMPLE" | "INFO";
}

interface SkillRunRecord {
  run_id: string;
  created_at: string;
  kind: "skill" | "operation";
  skill: string;
  action_id: string;
  label: string;
  ok: boolean;
  exit_code: number;
  duration_ms: number;
  command_preview: string;
  stdout: string;
  stderr: string;
  error: string | null;
  files: GeneratedFileMeta[];
  validation_sheet?: string | null;
  contrast_rows?: ContrastRow[];
  parsed_json?: unknown;
}

interface BrowserSidecarStatus {
  configured: boolean;
  endpoint: string;
  connected: boolean;
  latency_ms: number | null;
  error: string | null;
  start_command: string;
}

interface ActionsPayload {
  skills_source: string | null;
  skills: DiscoveredSkillAction[];
  operations: OperationalActionItem[];
  workspace_data_files: Array<{ name: string; rel_path: string; ext: string; size_bytes: number }>;
  recent_runs: SkillRunRecord[];
  browser_sidecar?: BrowserSidecarStatus;
}

interface LlmProviderStatus {
  id: string;
  label: string;
  configured: boolean;
  model: string;
  endpoint: string;
  env_hint: string;
}

interface AiDraftResult {
  ok: boolean;
  status: string;
  mode: string;
  prompt: string;
  human_required_fields: string[];
  context_files_used: string[];
  saved_task_path: string | null;
  draft_text: string | null;
  draft_json: unknown;
  provider_used: string | null;
  model_used: string | null;
  duration_ms: number;
  error: string | null;
}

type StudioTab = "methodology" | "manuals" | "theming" | "security" | "operations" | "artifacts";

const DEFAULT_THEME = {
  nombre: "mi-marca",
  colores: {
    primario: "#1E5FA8",
    secundario: "#14406F",
    superficie: "#64748B",
    exito: "#15803D",
    advertencia: "#B45309",
    error: "#B91C1C",
    info: "#1D4ED8",
  },
  tipografia: {
    familia: "Inter, system-ui, sans-serif",
    tamano_base: "14px",
  },
  radio: "6px",
  modo_oscuro: {
    habilitado: true,
    selector: ".app-dark",
  },
};

const THEME_COLOR_HELP: Record<keyof typeof DEFAULT_THEME.colores, string> = {
  primario: "Color principal de la marca; se utiliza, por ejemplo, en botones primarios. Es obligatorio.",
  secundario: "Color complementario para la escala secundaria. Es opcional en el contrato del tema.",
  superficie: "Color base de la escala usada para fondos, bordes y texto. Es obligatorio.",
  exito: "Color semántico para indicar operaciones o estados exitosos.",
  advertencia: "Color semántico para avisos que requieren atención.",
  error: "Color semántico para errores o estados que requieren corrección.",
  info: "Color semántico para mensajes informativos.",
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function SkillsStudioPanel() {
  const searchParams = useSearchParams();
  const initialTabParam = searchParams.get("tab") as StudioTab | null;
  const initialSkillParam = searchParams.get("skill") || "";

  const [tab, setTab] = useState<StudioTab>(
    initialTabParam && ["methodology", "manuals", "theming", "security", "operations", "artifacts"].includes(initialTabParam)
      ? initialTabParam
      : "methodology"
  );
  const [catalog, setCatalog] = useState<ActionsPayload | null>(null);
  const [providers, setProviders] = useState<LlmProviderStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [runningKey, setRunningKey] = useState<string | null>(null);
  const [lastRun, setLastRun] = useState<SkillRunRecord | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Methodology state
  const [selectedMethSkill, setSelectedMethSkill] = useState<string>(initialSkillParam);
  const [selectedMethItem, setSelectedMethItem] = useState<string>("");
  const [methMarkdown, setMethMarkdown] = useState<string>("");
  const [methPayloadJson, setMethPayloadJson] = useState<string>("{}");
  const [methOutputName, setMethOutputName] = useState<string>("entregable");
  const [methFilter, setMethFilter] = useState<string>("");
  const [methContractNote, setMethContractNote] = useState<string | null>(null);
  const [pkgProject, setPkgProject] = useState<string>("");
  const [pkgOrg, setPkgOrg] = useState<string>("");

  // Manuals state
  const [manualPayloadJson, setManualPayloadJson] = useState<string>("{}");
  const [manualRulesMd, setManualRulesMd] = useState<string>("");
  const [manualOutputName, setManualOutputName] = useState<string>("Manual_Usuario");
  const [manualVerifyRepo, setManualVerifyRepo] = useState<boolean>(false);
  const [evFront, setEvFront] = useState<string>("");
  const [evBack, setEvBack] = useState<string>("");
  const [evBackExt, setEvBackExt] = useState<"java" | "py" | "ts">("ts");
  const [evBackRoot, setEvBackRoot] = useState<string>("resident-ui/src");
  const [captureBaseUrl, setCaptureBaseUrl] = useState<string>("http://host.docker.internal:4200");
  const [captureGuionJson, setCaptureGuionJson] = useState<string>("");
  const [captureSinSesion, setCaptureSinSesion] = useState<boolean>(true);

  // Theme studio state
  const [themeObj, setThemeObj] = useState(DEFAULT_THEME);
  const [allowLowContrast, setAllowLowContrast] = useState<boolean>(false);

  // Security & consolidation state
  const [auditFindingsJson, setAuditFindingsJson] = useState<string>("");
  const [auditFindingsPath, setAuditFindingsPath] = useState<string>("");
  const [auditPrevJson, setAuditPrevJson] = useState<string>("");
  const [auditCurrJson, setAuditCurrJson] = useState<string>("");
  const [sarifRepoLabel, setSarifRepoLabel] = useState<string>("proyecto");
  const [sarifPath, setSarifPath] = useState<string>("");
  const [sarifRaw, setSarifRaw] = useState<string>("");
  const [consolHallazgos, setConsolHallazgos] = useState<string>("");
  const [consolCatalogo, setConsolCatalogo] = useState<string>("");
  const [consolMatriz, setConsolMatriz] = useState<string>("");
  const [consolTitulo, setConsolTitulo] = useState<string>("SISTEMA");

  // Operations state
  const [opValues, setOpValues] = useState<Record<string, Record<string, unknown>>>({});

  // Phase 3 AI Draft state
  const [aiOpen, setAiOpen] = useState<boolean>(false);
  const [aiNotes, setAiNotes] = useState<string>("");
  const [aiModule, setAiModule] = useState<string>("");
  const [aiContextFiles, setAiContextFiles] = useState<string>("");
  const [aiIncludeAudit, setAiIncludeAudit] = useState<boolean>(true);
  const [aiSaveTask, setAiSaveTask] = useState<boolean>(false);
  const [aiSelectedProvider, setAiSelectedProvider] = useState<string>("");
  const [aiLoading, setAiLoading] = useState<boolean>(false);
  const [aiResult, setAiResult] = useState<AiDraftResult | null>(null);

  // Artifact file preview
  const [previewFile, setPreviewFile] = useState<{ name: string; content: string } | null>(null);

  const applyCatalogData = useCallback(
    (actData: ActionsPayload, provs: LlmProviderStatus[]) => {
      setCatalog(actData);
      setProviders(provs);

      const methSkills = (actData.skills || []).filter((s) => s.category === "methodology");
      if (methSkills.length > 0 && !selectedMethSkill) {
        const preferred =
          methSkills.find((s) => s.skill === initialSkillParam) ||
          methSkills.find((s) => s.kind === "methodology_json") ||
          methSkills[0];
        setSelectedMethSkill(preferred.skill);
        if (preferred.items.length > 0) {
          setSelectedMethItem(preferred.items[0].id);
          setMethOutputName(preferred.items[0].id);
        }
      }

      const defaults: Record<string, Record<string, unknown>> = {};
      for (const op of actData.operations || []) {
        defaults[op.id] = {};
        for (const inp of op.inputs) {
          defaults[op.id][inp.name] = inp.default ?? "";
        }
      }
      setOpValues((prev) => ({ ...defaults, ...prev }));
    },
    [initialSkillParam, selectedMethSkill]
  );

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setBannerError(null);
    try {
      const [actRes, aiRes] = await Promise.all([
        fetch("/api/skills/actions", { cache: "no-store" }),
        fetch("/api/skills/ai-draft", { cache: "no-store" }),
      ]);
      const actData = (await actRes.json()) as ActionsPayload;
      const aiData = (await aiRes.json()) as { providers?: LlmProviderStatus[] };
      applyCatalogData(actData, aiData.providers || []);
    } catch (err) {
      console.error("[SkillsStudioPanel] Failed loading catalog:", err);
      setBannerError("No se pudo cargar el catálogo de acciones ejecutables.");
    } finally {
      setLoading(false);
    }
  }, [applyCatalogData]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch("/api/skills/actions", { cache: "no-store" }).then((r) => r.json() as Promise<ActionsPayload>),
      fetch("/api/skills/ai-draft", { cache: "no-store" }).then(
        (r) => r.json() as Promise<{ providers?: LlmProviderStatus[] }>
      ),
    ])
      .then(([actData, aiData]) => {
        if (cancelled) return;
        applyCatalogData(actData, aiData.providers || []);
      })
      .catch((err) => {
        if (cancelled) return;
        console.error("[SkillsStudioPanel] Failed loading catalog:", err);
        setBannerError("No se pudo cargar el catálogo de acciones ejecutables.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [applyCatalogData]);

  const methodologySkills = useMemo(
    () => (catalog?.skills || []).filter((s) => s.category === "methodology"),
    [catalog]
  );
  const activeMethSkill = useMemo(
    () => methodologySkills.find((s) => s.skill === selectedMethSkill) || methodologySkills[0] || null,
    [methodologySkills, selectedMethSkill]
  );
  const manualSkill = useMemo(
    () => (catalog?.skills || []).find((s) => s.category === "manuals") || null,
    [catalog]
  );
  const themeSkill = useMemo(
    () => (catalog?.skills || []).find((s) => s.category === "theming") || null,
    [catalog]
  );
  const codeAuditSkill = useMemo(
    () => (catalog?.skills || []).find((s) => s.kind === "code_audit") || null,
    [catalog]
  );
  const consolidationSkill = useMemo(
    () => (catalog?.skills || []).find((s) => s.kind === "security_consolidation") || null,
    [catalog]
  );

  const loadContract = async (skill: string, item?: string | null) => {
    setBannerError(null);
    setMethContractNote(null);
    try {
      const qs = new URLSearchParams({ skill });
      if (item) qs.set("item", item);
      const res = await fetch(`/api/skills/schema?${qs.toString()}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setBannerError(data.error || "No se pudo cargar la plantilla o esquema.");
        return;
      }
      if (data.kind === "methodology_markdown") {
        setMethMarkdown(data.template_markdown || "");
        setMethOutputName(item || "entregable");
        setMethContractNote(`Plantilla cargada: ${item}`);
      } else if (data.kind === "methodology_json") {
        if (data.example_json) {
          setMethPayloadJson(JSON.stringify(data.example_json, null, 2));
          setMethContractNote(`Ejemplo y esquema cargados para ${item}. Revisa y sustituye con datos reales del proyecto.`);
        } else if (data.schema?.properties) {
          const skeleton: Record<string, unknown> = {};
          for (const key of Object.keys(data.schema.properties as Record<string, unknown>)) {
            skeleton[key] = "";
          }
          setMethPayloadJson(JSON.stringify(skeleton, null, 2));
          setMethContractNote(`Esqueleto generado desde el esquema JSON de ${item}.`);
        }
        setMethOutputName(item || "entregable");
      } else if (data.kind === "user_manual") {
        if (data.example_json) {
          setManualPayloadJson(JSON.stringify(data.example_json, null, 2));
        }
        if (data.example_rules_md) {
          setManualRulesMd(data.example_rules_md);
        }
        if (data.example_guion_json) {
          setCaptureGuionJson(JSON.stringify(data.example_guion_json, null, 2));
        }
      } else if (data.kind === "theme_tokens" && data.example_json) {
        setThemeObj({
          ...DEFAULT_THEME,
          ...data.example_json,
          colores: { ...DEFAULT_THEME.colores, ...(data.example_json.colores || {}) },
          tipografia: { ...DEFAULT_THEME.tipografia, ...(data.example_json.tipografia || {}) },
          modo_oscuro: { ...DEFAULT_THEME.modo_oscuro, ...(data.example_json.modo_oscuro || {}) },
        });
      }
    } catch (err) {
      console.error("[SkillsStudioPanel] Failed loading contract:", err);
      setBannerError("Error al consultar el contrato de la skill.");
    }
  };

  const runAction = async (
    kind: "skill" | "operation",
    actionId: string,
    skill?: string,
    params?: Record<string, unknown>
  ) => {
    const key = `${kind}:${skill || "op"}:${actionId}`;
    setRunningKey(key);
    setBannerError(null);
    try {
      const res = await fetch("/api/skills/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, skill, action_id: actionId, params: params || {} }),
      });
      const rec = (await res.json()) as SkillRunRecord;
      setLastRun(rec);
      // Refresh artifact history
      const actRes = await fetch("/api/skills/actions", { cache: "no-store" });
      if (actRes.ok) {
        setCatalog((await actRes.json()) as ActionsPayload);
      }
    } catch (err) {
      console.error("[SkillsStudioPanel] Execution error:", err);
      setBannerError("Error de comunicación al ejecutar la acción.");
    } finally {
      setRunningKey(null);
    }
  };

  const runPackage = async (skill: string) => {
    const key = `package:${skill}`;
    setRunningKey(key);
    setBannerError(null);
    try {
      const res = await fetch("/api/skills/package", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ skill, project_name: pkgProject.trim() || undefined, organizacion: pkgOrg.trim() || undefined }),
      });
      const rec = (await res.json()) as SkillRunRecord;
      setLastRun(rec);
      const actRes = await fetch("/api/skills/actions", { cache: "no-store" });
      if (actRes.ok) setCatalog((await actRes.json()) as ActionsPayload);
    } catch (err) {
      console.error("[SkillsStudioPanel] Package generation error:", err);
      setBannerError("Error de comunicación al generar el paquete completo.");
    } finally {
      setRunningKey(null);
    }
  };

  const triggerAiDraft = async (mode: "prompt" | "execute", targetSkill: string, targetItem: string | null) => {
    setAiLoading(true);
    setAiResult(null);
    setBannerError(null);
    try {
      const contextFiles = aiContextFiles
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await fetch("/api/skills/ai-draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          skill: targetSkill,
          item_id: targetItem,
          module_name: aiModule,
          user_notes: aiNotes,
          context_files: contextFiles,
          include_audit_summary: aiIncludeAudit,
          save_task: aiSaveTask,
          provider: aiSelectedProvider || undefined,
        }),
      });
      const data = (await res.json()) as AiDraftResult;
      setAiResult(data);
      if (data.ok && data.draft_text) {
        if (tab === "methodology") {
          if (activeMethSkill?.kind === "methodology_markdown") {
            setMethMarkdown(data.draft_text);
          } else {
            setMethPayloadJson(data.draft_json ? JSON.stringify(data.draft_json, null, 2) : data.draft_text);
          }
        } else if (tab === "manuals") {
          setManualPayloadJson(data.draft_json ? JSON.stringify(data.draft_json, null, 2) : data.draft_text);
        }
      }
    } catch (err) {
      console.error("[SkillsStudioPanel] AI draft failed:", err);
      setBannerError("Error al invocar el asistente de borrador IA.");
    } finally {
      setAiLoading(false);
    }
  };

  const copyText = (id: string, text: string) => {
    navigator.clipboard?.writeText(text).catch((err) => {
      console.error("[SkillsStudioPanel] Clipboard error:", err);
    });
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const filteredMethItems = useMemo(() => {
    const q = methFilter.trim().toLowerCase();
    return (activeMethSkill?.items || []).filter(
      (it) => !q || it.id.toLowerCase().includes(q) || it.label.toLowerCase().includes(q)
    );
  }, [activeMethSkill, methFilter]);

  const configuredProviders = providers.filter((p) => p.configured);

  const renderDependencyBadge = (act?: ManifestActionSpec) => {
    if (!act) return null;
    if (act.availability.ready) {
      return (
        <span className="px-2 py-0.5 rounded border border-green-800 bg-green-950/40 text-green-300 text-[10px] font-mono">
          LISTO
        </span>
      );
    }
    return (
      <span
        className="px-2 py-0.5 rounded border border-yellow-800 bg-yellow-950/40 text-yellow-200 text-[10px] font-mono"
        title={act.availability.install_hint || ""}
      >
        FALTA: {act.availability.missing.join(", ")}
      </span>
    );
  };

  const renderAiAssistantBox = (targetSkill: string, targetItem: string | null) => (
    <div className="bg-zinc-950 border border-indigo-900/60 rounded-lg p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-mono font-bold text-indigo-300">
            🤖 Asistente de Borrador IA (Fase 3 · La IA propone, tú apruebas)
          </span>
          <HelpTooltip
            title="Borrador Asistido por IA"
            text="Arma un encargo estructurado con el contrato real de la skill y archivos del repositorio. Si configuras un proveedor LLM (OpenAI/Ollama/Anthropic/Gemini), puede redactar el borrador directo en el editor para que lo revises antes de generar el .docx determinista."
          />
        </div>
        <button
          type="button"
          onClick={() => setAiOpen((v) => !v)}
          className="px-2.5 py-1 rounded bg-indigo-950/60 border border-indigo-700 text-indigo-200 text-[11px] font-mono hover:bg-indigo-900/60 cursor-pointer"
        >
          {aiOpen ? "Ocultar asistente" : "Abrir asistente IA"}
        </button>
      </div>

      {aiOpen && (
        <div className="space-y-3 pt-2 border-t border-zinc-800">
          <UsageGuide title="Cómo preparar el encargo y el borrador" steps={[
            "Módulo o alcance identifica qué se documenta; notas contiene objetivos, audiencia y restricciones.",
            "Archivos de contexto son rutas relativas separadas por coma. Incluye solo contenido autorizado: redactar con un proveedor externo puede enviarle ese contexto.",
            "Incluir auditoría agrega su resumen; guardar encargo escribe en .agent/tasks/. El selector elige un proveedor configurado.",
            "Armar encargo prepara texto para copiar; redactar invoca al proveedor y coloca el borrador en el editor. Revisa y valida el resultado antes de generar el documento.",
          ]} />
          <p className="text-xs text-amber-300">
            Redactar con un proveedor externo puede enviarle el contexto y las notas. Incluye solo información autorizada
            por la política del proyecto y revisa el resultado antes de usarlo.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
            <label className="space-y-1">
              <span className="text-zinc-400">Módulo o alcance</span>
              <input
                type="text"
                value={aiModule}
                onChange={(e) => setAiModule(e.target.value)}
                placeholder="Ej. Gestión de usuarios / Fase 1"
                className="w-full bg-zinc-900 border border-zinc-700 rounded px-2.5 py-1.5 text-zinc-100"
              />
            </label>
            <label className="space-y-1">
              <span className="text-zinc-400">Archivos de contexto (rutas relativas separadas por coma)</span>
              <input
                type="text"
                value={aiContextFiles}
                onChange={(e) => setAiContextFiles(e.target.value)}
                placeholder="README.md, .agent/SPECS.md"
                className="w-full bg-zinc-900 border border-zinc-700 rounded px-2.5 py-1.5 text-zinc-100"
              />
            </label>
          </div>

          <label className="block space-y-1 text-xs font-mono">
            <span className="text-zinc-400">Notas e instrucciones del responsable</span>
            <textarea
              rows={2}
              value={aiNotes}
              onChange={(e) => setAiNotes(e.target.value)}
              placeholder="Indica objetivos, audiencia, restricciones o decisiones humanas conocidas…"
              className="w-full bg-zinc-900 border border-zinc-700 rounded px-2.5 py-1.5 text-zinc-100"
            />
          </label>

          <div className="flex flex-wrap items-center gap-4 text-xs font-mono text-zinc-300">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={aiIncludeAudit}
                onChange={(e) => setAiIncludeAudit(e.target.checked)}
              />
              Incluir resumen real de Micro-Auditoría
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={aiSaveTask}
                onChange={(e) => setAiSaveTask(e.target.checked)}
              />
              Guardar encargo en .agent/tasks/
            </label>
            {configuredProviders.length > 0 && (
              <select
                value={aiSelectedProvider}
                onChange={(e) => setAiSelectedProvider(e.target.value)}
                aria-label="Proveedor LLM"
                className="bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-xs text-zinc-200"
              >
                <option value="">Proveedor automático ({configuredProviders[0].label})</option>
                {configuredProviders.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label} ({p.model})
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={aiLoading}
              onClick={() => void triggerAiDraft("prompt", targetSkill, targetItem)}
              className="px-3 py-1.5 rounded bg-zinc-800 hover:bg-zinc-700 border border-zinc-600 text-zinc-100 text-xs font-mono cursor-pointer disabled:opacity-50"
            >
              {aiLoading ? "Preparando…" : "📋 Armar encargo estructurado"}
            </button>
            <button
              type="button"
              disabled={aiLoading}
              onClick={() => void triggerAiDraft("execute", targetSkill, targetItem)}
              className="px-3 py-1.5 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-mono font-semibold cursor-pointer disabled:opacity-50"
            >
              {aiLoading ? "Generando borrador…" : "✨ Redactar borrador con LLM"}
            </button>
            <span className="text-[11px] font-mono text-zinc-400">
              {configuredProviders.length > 0
                ? `${configuredProviders.length} proveedor(es) LLM listo(s)`
                : "LLM no configurado en entorno (modo encargo listo para copiar a tu agente)"}
            </span>
          </div>

          {aiResult && (
            <div className="p-3 rounded border border-zinc-800 bg-zinc-900 space-y-2 text-xs font-mono">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className={aiResult.ok ? "text-green-300 font-bold" : "text-yellow-300 font-bold"}>
                  Estado: {aiResult.status}
                  {aiResult.provider_used ? ` · ${aiResult.provider_used} (${aiResult.model_used})` : ""}
                </span>
                <button
                  type="button"
                  onClick={() => copyText("ai-prompt", aiResult.prompt)}
                  className="px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px] cursor-pointer"
                >
                  {copiedId === "ai-prompt" ? "✓ Prompt copiado" : "📋 Copiar prompt completo"}
                </button>
              </div>
              {aiResult.error && <div className="text-yellow-200">{aiResult.error}</div>}
              {aiResult.saved_task_path && (
                <div className="text-cyan-300">Encargo guardado en: {aiResult.saved_task_path}</div>
              )}
              {aiResult.human_required_fields.length > 0 && (
                <div className="p-2 rounded bg-amber-950/30 border border-amber-800/60 text-amber-200">
                  <div className="font-bold mb-1">Campos de revisión/decisión humana (no se inventan):</div>
                  <div>{aiResult.human_required_fields.join(" · ")}</div>
                </div>
              )}
              <details>
                <summary className="cursor-pointer text-zinc-400 hover:text-zinc-200">
                  Ver encargo estructurado ({aiResult.prompt.length} caracteres)
                </summary>
                <pre className="mt-2 p-2 rounded bg-zinc-950 border border-zinc-800 text-[11px] text-zinc-300 overflow-x-auto max-h-60 whitespace-pre-wrap">
                  {aiResult.prompt}
                </pre>
              </details>
            </div>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-bold text-zinc-100">Acciones y Generadores de Skills</h1>
            <HelpTooltip
              title="Acciones y Generadores"
              text="Ejecuta skills deterministas y operaciones del framework directamente desde la interfaz: entregables de metodología (.docx), manuales de usuario, temas WCAG, auditorías Excel, mapa del codebase, validación de parches y borradores asistidos por IA."
            />
          </div>
          <p className="text-xs text-zinc-400 mt-0.5">
            Descubrimiento automático vía <code className="text-zinc-300">ui-action.json</code>: funciona con las skills genéricas de Resident Agent OS y con cualquier capa organizacional instalada.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadCatalog()}
          className="px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-mono text-zinc-200 cursor-pointer"
        >
          ↻ Recargar catálogo
        </button>
      </div>

      {bannerError && (
        <div className="p-3 rounded-lg border border-red-800 bg-red-950/40 text-xs font-mono text-red-200">
          {bannerError}
        </div>
      )}

      {/* Pestañas principales */}
      <div className="flex flex-wrap items-center gap-2 border-b border-zinc-800 pb-3">
        {(
          [
            { id: "methodology", label: `📄 Metodología (${methodologySkills.length})`, help: "Genera y verifica entregables a partir de las plantillas y datos disponibles." },
            { id: "manuals", label: `📖 Manuales (${manualSkill ? 1 : 0})`, help: "Prepara manuales con evidencia del proyecto, reglas revisadas y capturas opcionales." },
            { id: "theming", label: `🎨 Temas WCAG (${themeSkill ? 1 : 0})`, help: "Genera temas y comprueba el contraste de los colores configurados." },
            { id: "security", label: `🛡️ Seguridad y Excel (${(codeAuditSkill ? 1 : 0) + (consolidationSkill ? 1 : 0)})`, help: "Valida y consolida resultados de auditoría en reportes y hojas de cálculo." },
            { id: "operations", label: `⚙️ Operación (${catalog?.operations.length ?? 0})`, help: "Ejecuta utilidades locales del framework; consulta cada acción y sus efectos antes de usarla." },
            { id: "artifacts", label: `📦 Artefactos (${catalog?.recent_runs.length ?? 0})`, help: "Consulta las ejecuciones recientes y descarga sus archivos generados." },
          ] as Array<{ id: StudioTab; label: string; help: string }>
        ).map((item) => (
          <div key={item.id} className="inline-flex items-center gap-1">
            <button
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-mono font-semibold transition cursor-pointer ${
                tab === item.id
                  ? "bg-green-600 text-white"
                  : "bg-zinc-900 text-zinc-300 hover:bg-zinc-800 border border-zinc-800"
              }`}
            >
              {item.label}
            </button>
            <HelpTooltip title={item.label} text={item.help} />
          </div>
        ))}
      </div>

      {loading && !catalog ? (
        <div className="p-6 bg-zinc-900 border border-zinc-800 rounded-lg text-xs font-mono text-zinc-400">
          Descubriendo skills ejecutables y dependencias del entorno…
        </div>
      ) : (
        <>
          {/* ================= TAB 1: METODOLOGÍA ================= */}
          {tab === "methodology" && (
            <div className="space-y-4">
              {methodologySkills.length === 0 ? (
                <div className="p-5 bg-zinc-900 border border-zinc-800 rounded-lg text-xs font-mono text-zinc-400">
                  No se detectó ninguna skill de metodología con <code>ui-action.json</code> en <code>{catalog?.skills_source || "skills/"}</code>.
                </div>
              ) : (
                <>
                  {methodologySkills.length > 1 && (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-mono text-zinc-400">Motor de metodología:</span>
                      {methodologySkills.map((s) => (
                        <button
                          key={s.skill}
                          type="button"
                          onClick={() => {
                            setSelectedMethSkill(s.skill);
                            setSelectedMethItem(s.items[0]?.id || "");
                          }}
                          className={`px-2.5 py-1 rounded text-xs font-mono cursor-pointer ${
                            activeMethSkill?.skill === s.skill
                              ? "bg-cyan-700 text-white"
                              : "bg-zinc-900 border border-zinc-700 text-zinc-300 hover:bg-zinc-800"
                          }`}
                        >
                          {s.skill} ({s.items.length})
                        </button>
                      ))}
                    </div>
                  )}

                  {activeMethSkill && (
                    <div className="bg-zinc-900 border border-zinc-800 rounded-lg p-5 space-y-4">
                      <UsageGuide title="Requisitos y opciones de metodología" steps={[
                        "Paquete completo: indica proyecto y organización; genera borradores o esqueletos según el motor. Revisa pendientes y aplicabilidad antes de entregar.",
                        "Filtrar busca plantillas; Plantilla/Código selecciona el contrato; Nombre de salida identifica el archivo generado.",
                        "Carga la plantilla o ejemplo y sustitúyelo con evidencia real. Para Markdown, verifica la compuerta antes de generar el borrador o el final.",
                        "En los contratos JSON, completa el payload y valida antes de generar. Los archivos descargables aparecen en el resultado y en Artefactos.",
                      ]} />
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <h2 className="text-sm font-bold text-zinc-100">{activeMethSkill.title}</h2>
                          <p className="text-xs text-zinc-400 mt-0.5">{activeMethSkill.description}</p>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {activeMethSkill.actions.map((a) => (
                            <div key={a.id} className="inline-flex items-center gap-1.5 text-[11px] font-mono text-zinc-300">
                              <span>{a.id}:</span>
                              {renderDependencyBadge(a)}
                            </div>
                          ))}
                        </div>
                      </div>

                      <div className="rounded-lg border border-emerald-800/70 bg-emerald-950/20 p-4 space-y-3 text-xs font-mono">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-emerald-200">📦 Paquete completo del proyecto</span>
                          <HelpTooltip
                            title="Generar todo el conjunto"
                            text="Analiza el repositorio (stack, Dockerfile, CI, ADR, frontend) y genera de una vez todos los entregables que APLICAN al proyecto. Solo rellena lo derivable; firmas, decisiones y datos no derivables quedan como pendientes (nunca se inventan). Los .docx salen en modo BORRADOR con un índice y un ZIP descargable. Los entregables sin aplicabilidad (p. ej. runbook sin Dockerfile) se omiten con su motivo."
                          />
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          <label className="space-y-1">
                            <span className="text-zinc-400">Nombre del proyecto (vacío = ROS_PROJECT_ID o carpeta)</span>
                            <input
                              type="text"
                              value={pkgProject}
                              onChange={(e) => setPkgProject(e.target.value)}
                              className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5 text-zinc-100"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-zinc-400">Organización (membrete)</span>
                            <input
                              type="text"
                              value={pkgOrg}
                              onChange={(e) => setPkgOrg(e.target.value)}
                              className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5 text-zinc-100"
                            />
                          </label>
                        </div>
                        <button
                          type="button"
                          disabled={runningKey !== null}
                          onClick={() => void runPackage(activeMethSkill.skill)}
                          className="px-4 py-2 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold cursor-pointer disabled:opacity-50"
                        >
                          {runningKey === `package:${activeMethSkill.skill}`
                            ? "Generando paquete…"
                            : activeMethSkill.kind === "methodology_json"
                              ? "📦 Generar esqueletos de todo el conjunto (.json + ZIP)"
                              : "📦 Generar todo el conjunto aplicable (.docx borrador + ZIP)"}
                        </button>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs font-mono">
                        <label className="space-y-1">
                          <span className="text-zinc-400">Filtrar plantilla / artefacto</span>
                          <input
                            type="text"
                            value={methFilter}
                            onChange={(e) => setMethFilter(e.target.value)}
                            placeholder="Buscar código o nombre…"
                            className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5 text-zinc-100"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-zinc-400">Plantilla / Código ({filteredMethItems.length})</span>
                          <select
                            value={selectedMethItem}
                            onChange={(e) => setSelectedMethItem(e.target.value)}
                            className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5 text-zinc-100"
                          >
                            {filteredMethItems.map((it) => (
                              <option key={it.id} value={it.id}>
                                {it.id} — {it.label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="space-y-1">
                          <span className="text-zinc-400">Nombre archivo de salida</span>
                          <input
                            type="text"
                            value={methOutputName}
                            onChange={(e) => setMethOutputName(e.target.value)}
                            className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5 text-zinc-100"
                          />
                        </label>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void loadContract(activeMethSkill.skill, selectedMethItem)}
                          className="px-3 py-1.5 rounded bg-zinc-800 hover:bg-zinc-700 border border-zinc-600 text-xs font-mono text-zinc-100 cursor-pointer"
                        >
                          📂 Cargar plantilla / ejemplo
                        </button>
                        {methContractNote && (
                          <span className="text-xs font-mono text-cyan-300">{methContractNote}</span>
                        )}
                      </div>

                      {renderAiAssistantBox(activeMethSkill.skill, selectedMethItem || null)}

                      {activeMethSkill.kind === "methodology_markdown" ? (
                        <>
                          <label className="block space-y-1 text-xs font-mono">
                            <span className="text-zinc-400">Contenido Markdown del entregable</span>
                            <textarea
                              rows={14}
                              value={methMarkdown}
                              onChange={(e) => setMethMarkdown(e.target.value)}
                              placeholder="Pulsa «Cargar plantilla / ejemplo» o redacta/pega aquí el documento Markdown…"
                              className="w-full bg-zinc-950 border border-zinc-700 rounded p-3 text-xs text-zinc-100 font-mono"
                            />
                          </label>
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={runningKey !== null}
                              onClick={() =>
                                void runAction("skill", "verify_deliverable", activeMethSkill.skill, {
                                  markdown: methMarkdown,
                                  template_id: selectedMethItem,
                                })
                              }
                              className="px-3.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-600 text-xs font-mono text-zinc-100 cursor-pointer disabled:opacity-50"
                            >
                              ✓ Verificar compuerta
                            </button>
                            <button
                              type="button"
                              disabled={runningKey !== null}
                              onClick={() =>
                                void runAction("skill", "render_deliverable", activeMethSkill.skill, {
                                  markdown: methMarkdown,
                                  template_id: selectedMethItem,
                                  output_name: methOutputName,
                                  borrador: true,
                                })
                              }
                              className="px-3.5 py-2 rounded-lg bg-amber-700 hover:bg-amber-600 text-white text-xs font-mono font-semibold cursor-pointer disabled:opacity-50"
                            >
                              📝 Generar Borrador (.docx)
                            </button>
                            <button
                              type="button"
                              disabled={runningKey !== null}
                              onClick={() =>
                                void runAction("skill", "render_deliverable", activeMethSkill.skill, {
                                  markdown: methMarkdown,
                                  template_id: selectedMethItem,
                                  output_name: methOutputName,
                                  borrador: false,
                                })
                              }
                              className="px-3.5 py-2 rounded-lg bg-green-600 hover:bg-green-500 text-white text-xs font-mono font-semibold cursor-pointer disabled:opacity-50"
                            >
                              📄 Generar Entregable Final (.docx)
                            </button>
                          </div>
                        </>
                      ) : (
                        <>
                          <label className="block space-y-1 text-xs font-mono">
                            <span className="text-zinc-400">Payload JSON validado contra contrato ({selectedMethItem})</span>
                            <textarea
                              rows={14}
                              value={methPayloadJson}
                              onChange={(e) => setMethPayloadJson(e.target.value)}
                              className="w-full bg-zinc-950 border border-zinc-700 rounded p-3 text-xs text-zinc-100 font-mono"
                            />
                          </label>
                          <button
                            type="button"
                            disabled={runningKey !== null}
                            onClick={() =>
                              void runAction("skill", "render_deliverable_json", activeMethSkill.skill, {
                                code: selectedMethItem,
                                payload_json: methPayloadJson,
                                output_name: methOutputName,
                              })
                            }
                            className="px-4 py-2 rounded-lg bg-green-600 hover:bg-green-500 text-white text-xs font-mono font-semibold cursor-pointer disabled:opacity-50"
                          >
                            📄 Validar y Generar {selectedMethItem} (.docx + Hoja PQA)
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* ================= TAB 2: MANUALES ================= */}
          {tab === "manuals" && (
            <div className="space-y-4">
              {!manualSkill ? (
                <div className="p-5 bg-zinc-900 border border-zinc-800 rounded-lg text-xs font-mono text-zinc-400">
                  No se detectó ninguna skill de manuales de usuario con <code>ui-action.json</code>.
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="bg-zinc-900 border border-zinc-800 rounded-lg p-5 space-y-4">
                    <UsageGuide title="Requisitos y opciones del manual" steps={[
                      "Cargar ejemplo llena reglas, payload y guion ilustrativos: reemplázalos con datos reales antes de entregar.",
                      "Extraer evidencia requiere al menos una carpeta frontend o prefijos backend; la raíz backend es opcional y el lenguaje define la extensión.",
                      "Prepara y valida las reglas contrastadas; la casilla de rutas comprueba sus referencias en el repositorio. Completa el payload y nombre de salida.",
                      "Borrador genera una versión de trabajo; Manual Oficial usa reglas contrastadas y produce el documento y la hoja PQA. Sin reglas se genera un borrador.",
                      "Capturas requieren URL HTTP(S), guion JSON y sidecar disponible; sin sesión solo para páginas que no necesiten autenticación.",
                    ]} />
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <h2 className="text-sm font-bold text-zinc-100">{manualSkill.title}</h2>
                        <p className="text-xs text-zinc-400 mt-0.5">{manualSkill.description}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void loadContract(manualSkill.skill, manualSkill.items[0]?.id || null)}
                        className="px-3 py-1.5 rounded bg-zinc-800 hover:bg-zinc-700 border border-zinc-600 text-xs font-mono text-zinc-100 cursor-pointer"
                      >
                        📂 Cargar ejemplo completo
                      </button>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {manualSkill.actions.map((a) => (
                        <div key={a.id} className="inline-flex items-center gap-1.5 text-[11px] font-mono text-zinc-300 bg-zinc-950 px-2.5 py-1 rounded border border-zinc-800">
                          <span>{a.label}:</span>
                          {renderDependencyBadge(a)}
                        </div>
                      ))}
                    </div>

                    {/* Paso 1: Extraer evidencia */}
                    <div className="p-4 rounded-lg bg-zinc-950 border border-zinc-800 space-y-3">
                      <h3 className="text-xs font-mono font-bold text-cyan-300">
                        Paso 1 · Extraer evidencia del código real (evidencia.js)
                      </h3>
                      <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs font-mono">
                        <label className="space-y-1">
                          <span className="text-zinc-400">Carpeta frontend (--front)</span>
                          <input
                            type="text"
                            value={evFront}
                            onChange={(e) => setEvFront(e.target.value)}
                            placeholder="resident-ui/src/components"
                            className="w-full bg-zinc-900 border border-zinc-700 rounded px-2.5 py-1.5 text-zinc-100"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-zinc-400">Prefijos backend (--back)</span>
                          <input
                            type="text"
                            value={evBack}
                            onChange={(e) => setEvBack(e.target.value)}
                            placeholder="skillActions,agentData"
                            className="w-full bg-zinc-900 border border-zinc-700 rounded px-2.5 py-1.5 text-zinc-100"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-zinc-400">Raíz backend (--back-root)</span>
                          <input
                            type="text"
                            value={evBackRoot}
                            onChange={(e) => setEvBackRoot(e.target.value)}
                            className="w-full bg-zinc-900 border border-zinc-700 rounded px-2.5 py-1.5 text-zinc-100"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-zinc-400">Lenguaje backend</span>
                          <select
                            value={evBackExt}
                            onChange={(e) => setEvBackExt(e.target.value as "java" | "py" | "ts")}
                            className="w-full bg-zinc-900 border border-zinc-700 rounded px-2.5 py-1.5 text-zinc-100"
                          >
                            <option value="java">Java (Spring Boot)</option>
                            <option value="py">Python</option>
                            <option value="ts">TypeScript</option>
                          </select>
                        </label>
                      </div>
                      <button
                        type="button"
                        disabled={runningKey !== null}
                        onClick={() =>
                          void runAction("skill", "extract_evidence", manualSkill.skill, {
                            front: evFront,
                            back: evBack,
                            back_root: evBackRoot,
                            back_ext: evBackExt,
                          })
                        }
                        className="px-3 py-1.5 rounded bg-cyan-700 hover:bg-cyan-600 text-white text-xs font-mono font-semibold cursor-pointer disabled:opacity-50"
                      >
                        🔍 Extraer evidencia.md del repositorio
                      </button>
                    </div>

                    {renderAiAssistantBox(manualSkill.skill, manualSkill.ai_draft.default_code || "MANUAL-USUARIO")}

                    {/* Paso 2 y 3: Reglas + Payload */}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-mono font-bold text-zinc-200">
                            Paso 2 · Reglas contrastadas (reglas_contrastadas.md)
                          </span>
                          <label className="inline-flex items-center gap-1.5 text-[11px] font-mono text-zinc-400 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={manualVerifyRepo}
                              onChange={(e) => setManualVerifyRepo(e.target.checked)}
                            />
                            Verificar rutas en --repo
                          </label>
                        </div>
                        <textarea
                          rows={12}
                          value={manualRulesMd}
                          aria-label="Reglas contrastadas del manual"
                          onChange={(e) => setManualRulesMd(e.target.value)}
                          placeholder="Tabla de reglas RN-xx contrastadas contra el código…"
                          className="w-full bg-zinc-950 border border-zinc-700 rounded p-3 text-xs text-zinc-100 font-mono"
                        />
                        <button
                          type="button"
                          disabled={runningKey !== null}
                          onClick={() =>
                            void runAction("skill", "validate_rules", manualSkill.skill, {
                              rules_md: manualRulesMd,
                              verify_repo: manualVerifyRepo,
                            })
                          }
                          className="px-3 py-1.5 rounded bg-zinc-800 hover:bg-zinc-700 border border-zinc-600 text-xs font-mono text-zinc-100 cursor-pointer disabled:opacity-50"
                        >
                          ✓ Validar reglas contrastadas
                        </button>
                      </div>

                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-mono font-bold text-zinc-200">
                            Paso 3 · Payload JSON del Manual
                          </span>
                          <input
                            type="text"
                            value={manualOutputName}
                            onChange={(e) => setManualOutputName(e.target.value)}
                            aria-label="Nombre de salida del manual"
                            className="bg-zinc-950 border border-zinc-700 rounded px-2 py-1 text-xs font-mono text-zinc-200 w-44"
                          />
                        </div>
                        <textarea
                          rows={12}
                          value={manualPayloadJson}
                          aria-label="Payload JSON del manual"
                          onChange={(e) => setManualPayloadJson(e.target.value)}
                          placeholder='{"modulo": "...", ...}'
                          className="w-full bg-zinc-950 border border-zinc-700 rounded p-3 text-xs text-zinc-100 font-mono"
                        />
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={runningKey !== null}
                            onClick={() =>
                              void runAction("skill", "render_manual", manualSkill.skill, {
                                payload_json: manualPayloadJson,
                                output_name: manualOutputName,
                                borrador: true,
                              })
                            }
                            className="px-3.5 py-2 rounded-lg bg-amber-700 hover:bg-amber-600 text-white text-xs font-mono font-semibold cursor-pointer disabled:opacity-50"
                          >
                            📝 Generar Borrador (.docx)
                          </button>
                          <button
                            type="button"
                            disabled={runningKey !== null}
                            onClick={() =>
                              void runAction("skill", "render_manual", manualSkill.skill, {
                                payload_json: manualPayloadJson,
                                rules_md: manualRulesMd,
                                output_name: manualOutputName,
                                verify_repo: manualVerifyRepo,
                                borrador: false,
                              })
                            }
                            className="px-3.5 py-2 rounded-lg bg-green-600 hover:bg-green-500 text-white text-xs font-mono font-semibold cursor-pointer disabled:opacity-50"
                          >
                            📖 Generar Manual Oficial (.docx + Hoja PQA)
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Paso 4: Capturas reproducibles con sidecar Playwright opcional */}
                    <div className="p-4 rounded-lg bg-zinc-950 border border-zinc-800 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <h3 className="text-xs font-mono font-bold text-purple-300">
                            Paso 4 · Capturas reproducibles (capturar.js · Sidecar opcional agent-browser)
                          </h3>
                          <HelpTooltip
                            title="Sidecar opcional de capturas (Playwright)"
                            text="resident-ui se mantiene ligero sin Chromium integrado. Para tomar capturas headless desde la UI, levanta el sidecar opcional con: docker compose --profile screenshots up -d --build agent-browser. Nota: el login interactivo (--login) se sigue haciendo en tu equipo local."
                          />
                        </div>
                        {catalog?.browser_sidecar && (
                          <span
                            className={`px-2 py-0.5 rounded border text-[10px] font-mono ${
                              catalog.browser_sidecar.connected
                                ? "border-green-800 bg-green-950/40 text-green-300"
                                : "border-yellow-800 bg-yellow-950/40 text-yellow-200"
                            }`}
                            title={catalog.browser_sidecar.error || catalog.browser_sidecar.endpoint}
                          >
                            {catalog.browser_sidecar.connected
                              ? `SIDECAR ACTIVO (${catalog.browser_sidecar.latency_ms ?? 0}ms)`
                              : "SIDECAR APAGADO (opcional)"}
                          </span>
                        )}
                      </div>

                      {catalog?.browser_sidecar && !catalog.browser_sidecar.connected && (
                        <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded border border-zinc-800 bg-zinc-900 text-[11px] font-mono text-zinc-300">
                          <span>
                            Activa el sidecar opcional para capturas headless:{" "}
                            <code className="text-cyan-300">{catalog.browser_sidecar.start_command}</code>
                          </span>
                          <button
                            type="button"
                            onClick={() => copyText("sidecar-cmd", catalog.browser_sidecar!.start_command)}
                            className="px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
                          >
                            {copiedId === "sidecar-cmd" ? "✓ Copiado" : "Copiar comando"}
                          </button>
                        </div>
                      )}

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
                        <label className="space-y-1">
                          <span className="text-zinc-400">URL base objetivo (--url)</span>
                          <input
                            type="text"
                            value={captureBaseUrl}
                            onChange={(e) => setCaptureBaseUrl(e.target.value)}
                            placeholder="http://host.docker.internal:4200"
                            className="w-full bg-zinc-900 border border-zinc-700 rounded px-2.5 py-1.5 text-zinc-100"
                          />
                        </label>
                        <div className="flex items-end pb-1.5">
                          <label className="inline-flex items-center gap-2 text-zinc-300 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={captureSinSesion}
                              onChange={(e) => setCaptureSinSesion(e.target.checked)}
                            />
                            Sin archivo de sesión (--sin-sesion, apps públicas o con mocks)
                          </label>
                        </div>
                      </div>

                      <label className="block space-y-1 text-xs font-mono">
                        <span className="text-zinc-400">Guion de capturas (guion_capturas.json)</span>
                        <textarea
                          rows={5}
                          value={captureGuionJson}
                          onChange={(e) => setCaptureGuionJson(e.target.value)}
                          placeholder='{"base_url":"http://host.docker.internal:4200","sin_sesion":true,"escenas":[{"id":"01","ruta":"/","archivo":"01_inicio.png"}]}'
                          className="w-full bg-zinc-900 border border-zinc-700 rounded p-2.5 text-xs text-zinc-100 font-mono"
                        />
                      </label>

                      <button
                        type="button"
                        disabled={runningKey !== null}
                        onClick={() =>
                          void runAction("skill", "capture_screenshots", manualSkill.skill, {
                            guion_json: captureGuionJson,
                            base_url: captureBaseUrl,
                            sin_sesion: captureSinSesion,
                          })
                        }
                        className="px-3.5 py-1.5 rounded bg-purple-700 hover:bg-purple-600 text-white text-xs font-mono font-semibold cursor-pointer disabled:opacity-50"
                      >
                        📸 Tomar capturas reproducibles (.png)
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ================= TAB 3: ESTUDIO DE TEMAS (WCAG) ================= */}
          {tab === "theming" && (
            <div className="space-y-4">
              {!themeSkill ? (
                <div className="p-5 bg-zinc-900 border border-zinc-800 rounded-lg text-xs font-mono text-zinc-400">
                  No se detectó la skill <code>theming-tokens</code> con <code>ui-action.json</code>.
                </div>
              ) : (
                <div className="bg-zinc-900 border border-zinc-800 rounded-lg p-5 space-y-5">
                  <UsageGuide title="Cómo configurar y generar el tema" steps={[
                    "Los ejemplos cargan valores ilustrativos; reemplázalos por los del proyecto. Contraste bajo sirve para comprobar la validación.",
                    "Nombre usa kebab-case; familia es la tipografía CSS, radio define el borde y selector identifica el modo oscuro.",
                    "Cada color se puede elegir visualmente o escribir como hexadecimal. El generador produce archivos y verifica contraste; permitir contraste bajo no corrige la accesibilidad.",
                  ]} />
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="text-sm font-bold text-zinc-100">{themeSkill.title}</h2>
                      <p className="text-xs text-zinc-400 mt-0.5">{themeSkill.description}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => void loadContract(themeSkill.skill, "tema.ejemplo")}
                        className="px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 border border-zinc-600 text-xs font-mono text-zinc-200 cursor-pointer"
                      >
                        ✓ Ejemplo AA
                      </button>
                      <button
                        type="button"
                        onClick={() => void loadContract(themeSkill.skill, "tema.contraste-bajo")}
                        className="px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 border border-zinc-600 text-xs font-mono text-yellow-200 cursor-pointer"
                      >
                        ⚠ Ejemplo contraste bajo
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs font-mono">
                    <label className="space-y-1">
                      <span className="text-zinc-400">Nombre del tema (kebab-case)</span>
                      <input
                        type="text"
                        value={themeObj.nombre}
                        onChange={(e) => setThemeObj({ ...themeObj, nombre: e.target.value })}
                        className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5 text-zinc-100"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-zinc-400">Familia tipográfica</span>
                      <input
                        type="text"
                        value={themeObj.tipografia.familia}
                        onChange={(e) =>
                          setThemeObj({ ...themeObj, tipografia: { ...themeObj.tipografia, familia: e.target.value } })
                        }
                        className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5 text-zinc-100"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-zinc-400">Radio base</span>
                      <input
                        type="text"
                        value={themeObj.radio}
                        onChange={(e) => setThemeObj({ ...themeObj, radio: e.target.value })}
                        className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5 text-zinc-100"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-zinc-400">Selector modo oscuro</span>
                      <input
                        type="text"
                        value={themeObj.modo_oscuro.selector}
                        onChange={(e) =>
                          setThemeObj({
                            ...themeObj,
                            modo_oscuro: { ...themeObj.modo_oscuro, selector: e.target.value },
                          })
                        }
                        className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5 text-zinc-100"
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
                    {(Object.keys(themeObj.colores) as Array<keyof typeof themeObj.colores>).map((key) => (
                      <div
                        key={key}
                        className="bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 space-y-1.5 font-mono text-xs"
                      >
                        <div className="flex items-center gap-1">
                          <span className="text-zinc-400 capitalize">{key}</span>
                          <HelpTooltip title={`Color ${key}`} text={THEME_COLOR_HELP[key]} />
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            type="color"
                            aria-label={`Elegir color ${key}`}
                            value={themeObj.colores[key]}
                            onChange={(e) =>
                              setThemeObj({
                                ...themeObj,
                                colores: { ...themeObj.colores, [key]: e.target.value.toUpperCase() },
                              })
                            }
                            className="w-8 h-8 rounded border border-zinc-700 bg-transparent cursor-pointer"
                          />
                          <input
                            type="text"
                            aria-label={`Valor hexadecimal de ${key}`}
                            value={themeObj.colores[key]}
                            onChange={(e) =>
                              setThemeObj({
                                ...themeObj,
                                colores: { ...themeObj.colores, [key]: e.target.value },
                              })
                            }
                            className="w-full bg-zinc-900 border border-zinc-700 rounded px-1.5 py-1 text-[11px] text-zinc-100"
                          />
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-4">
                    <button
                      type="button"
                      disabled={runningKey !== null}
                      onClick={() =>
                        void runAction("skill", "generate_theme", themeSkill.skill, {
                          theme: themeObj,
                          allow_low_contrast: allowLowContrast,
                        })
                      }
                      className="px-4 py-2 rounded-lg bg-green-600 hover:bg-green-500 text-white text-xs font-mono font-semibold cursor-pointer disabled:opacity-50"
                    >
                      🎨 Generar Tema CSS + Tailwind + PrimeNG y Validar WCAG AA
                    </button>
                    <label className="inline-flex items-center gap-1.5 text-xs font-mono text-zinc-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={allowLowContrast}
                        onChange={(e) => setAllowLowContrast(e.target.checked)}
                      />
                      Generar archivos aunque falle contraste (--permitir-contraste)
                    </label>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ================= TAB 4: SEGURIDAD Y CONSOLIDACIÓN ================= */}
          {tab === "security" && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Auditoría de código */}
              <div className="bg-zinc-900 border border-zinc-800 rounded-lg p-5 space-y-4">
                <div>
                  <h2 className="text-sm font-bold text-zinc-100">
                    {codeAuditSkill?.title || "Auditoría de Código sin Escáner"}
                  </h2>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Valida <code>hallazgos.json</code>, genera <code>resumen.md</code> + <code>matriz.csv</code> con plazos SLA y compara corridas.
                  </p>
                  <p className="text-xs text-zinc-300 mt-2">
                    Requisito: una auditoría de código ya realizada y registrada en <code>hallazgos.json</code>.
                    Esta acción no analiza el código. Prepara el archivo con la skill <code>auditoria-codigo</code>;
                    consulta el formato y los ejemplos en <code>skills/auditoria-codigo/</code>.
                    Selecciona el archivo en <code>data/</code> o pega su contenido abajo.
                    Si proporcionas ambos, se usa el contenido pegado.
                  </p>
                </div>

                {catalog && catalog.workspace_data_files.length > 0 && (
                  <label className="block space-y-1 text-xs font-mono">
                    <span className="text-zinc-400">O elegir archivo existente en data/</span>
                    <select
                      value={auditFindingsPath}
                      onChange={(e) => setAuditFindingsPath(e.target.value)}
                      className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5 text-zinc-100"
                    >
                      <option value="">-- Usar JSON pegado abajo --</option>
                      {catalog.workspace_data_files
                        .filter((f) => f.ext === ".json")
                        .map((f) => (
                          <option key={f.rel_path} value={f.rel_path}>
                            data/{f.name} ({formatBytes(f.size_bytes)})
                          </option>
                        ))}
                    </select>
                  </label>
                )}

                <label className="block space-y-1 text-xs font-mono">
                  <span className="text-zinc-400">hallazgos.json (contenido directo)</span>
                  <textarea
                    rows={7}
                    value={auditFindingsJson}
                    onChange={(e) => setAuditFindingsJson(e.target.value)}
                    placeholder='{"proyecto": "...", "alcance": {...}, "hallazgos": [...]}'
                    className="w-full bg-zinc-950 border border-zinc-700 rounded p-2.5 text-xs text-zinc-100"
                  />
                </label>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={!codeAuditSkill || runningKey !== null}
                    onClick={() =>
                      void runAction("skill", "validate_findings", codeAuditSkill?.skill, {
                        findings_json: auditFindingsJson,
                        findings_path: auditFindingsPath,
                      })
                    }
                    className="px-3 py-1.5 rounded bg-zinc-800 hover:bg-zinc-700 border border-zinc-600 text-xs font-mono text-zinc-100 cursor-pointer disabled:opacity-50"
                  >
                    ✓ Validar hallazgos.json
                  </button>
                  <button
                    type="button"
                    disabled={!codeAuditSkill || runningKey !== null}
                    onClick={() =>
                      void runAction("skill", "summarize_findings", codeAuditSkill?.skill, {
                        findings_json: auditFindingsJson,
                        findings_path: auditFindingsPath,
                      })
                    }
                    className="px-3 py-1.5 rounded bg-green-600 hover:bg-green-500 text-white text-xs font-mono font-semibold cursor-pointer disabled:opacity-50"
                  >
                    📊 Generar Resumen + Matriz CSV
                  </button>
                </div>

                <details className="pt-2 border-t border-zinc-800 text-xs font-mono">
                  <summary className="cursor-pointer text-zinc-300 hover:text-white">
                    Comparar dos corridas (anterior vs actual)
                  </summary>
                  <div className="mt-3 space-y-2">
                    <p className="text-zinc-400">Requiere dos archivos de hallazgos de la misma auditoría: la corrida anterior y la actual. Pega el contenido de cada uno.</p>
                    <textarea
                      rows={3}
                      value={auditPrevJson}
                      onChange={(e) => setAuditPrevJson(e.target.value)}
                      aria-label="Hallazgos de la corrida anterior"
                      placeholder="JSON corrida anterior…"
                      className="w-full bg-zinc-950 border border-zinc-700 rounded p-2 text-zinc-100"
                    />
                    <textarea
                      rows={3}
                      value={auditCurrJson}
                      onChange={(e) => setAuditCurrJson(e.target.value)}
                      aria-label="Hallazgos de la corrida actual"
                      placeholder="JSON corrida actual…"
                      className="w-full bg-zinc-950 border border-zinc-700 rounded p-2 text-zinc-100"
                    />
                    <button
                      type="button"
                      disabled={!codeAuditSkill || runningKey !== null}
                      onClick={() =>
                        void runAction("skill", "compare_findings", codeAuditSkill?.skill, {
                          previous_json: auditPrevJson,
                          current_json: auditCurrJson,
                        })
                      }
                      className="px-3 py-1.5 rounded bg-cyan-700 hover:bg-cyan-600 text-white cursor-pointer disabled:opacity-50"
                    >
                      🔀 Comparar corridas
                    </button>
                  </div>
                </details>
              </div>

              {/* Consolidación de auditorías (SARIF -> Triage XLSX -> Matriz SLA XLSX) */}
              <div className="bg-zinc-900 border border-zinc-800 rounded-lg p-5 space-y-4">
                <div>
                  <h2 className="text-sm font-bold text-zinc-100">
                    {consolidationSkill?.title || "Consolidación de Auditorías de Seguridad"}
                  </h2>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Normaliza SARIF, construye Libro de Triage (<code>.xlsx</code>) y Matriz SLA con fórmulas.
                  </p>
                  <ol className="list-decimal pl-4 space-y-1 text-xs text-zinc-300 mt-2">
                    <li>Necesitas un reporte SARIF 2.1.0 de un escáner. Normalízalo y descarga <code>hallazgos_normalizados.json</code> del resultado.</li>
                    <li>Pega su contenido para generar el libro de triage; descarga también el <code>matriz.json</code> que produce.</li>
                    <li>Revisa las clasificaciones y responsables, y pega <code>matriz.json</code> para generar la matriz SLA. Los datos no se transfieren automáticamente entre pasos.</li>
                  </ol>
                  <p className="text-xs text-amber-300 mt-2">
                    El catálogo y los parámetros predeterminados son ejemplos, no decisiones ni responsables reales del proyecto.
                    Revisa <code>pendientes.json</code> y los parámetros antes de entregar.
                  </p>
                </div>

                {consolidationSkill && (
                  <div className="flex flex-wrap gap-1.5">
                    {consolidationSkill.actions.map((a) => (
                      <div key={a.id} className="inline-flex items-center gap-1 text-[10px] font-mono bg-zinc-950 px-2 py-0.5 rounded border border-zinc-800 text-zinc-300">
                        <span>{a.id}:</span>
                        {renderDependencyBadge(a)}
                      </div>
                    ))}
                  </div>
                )}

                <div className="space-y-2 p-3 rounded bg-zinc-950 border border-zinc-800 text-xs font-mono">
                  <div className="font-bold text-cyan-300">1. Normalizar SARIF 2.1.0</div>
                  <p className="text-zinc-400">Obligatorio: ruta al SARIF o su contenido JSON. Si proporcionas ambos, se usa el contenido pegado. El nombre identifica el repositorio en el resultado.</p>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={sarifRepoLabel}
                      onChange={(e) => setSarifRepoLabel(e.target.value)}
                      aria-label="Nombre del repositorio para SARIF"
                      placeholder="Nombre del repo"
                      className="bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-zinc-100"
                    />
                    <input
                      type="text"
                      value={sarifPath}
                      onChange={(e) => setSarifPath(e.target.value)}
                      aria-label="Ruta del archivo SARIF"
                      placeholder="Ruta relativa ej. data/semgrep.sarif"
                      className="bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-zinc-100"
                    />
                  </div>
                  <textarea
                    rows={3}
                    value={sarifRaw}
                    onChange={(e) => setSarifRaw(e.target.value)}
                    aria-label="Contenido JSON del reporte SARIF"
                    placeholder="O pega aquí el JSON SARIF…"
                    className="w-full bg-zinc-900 border border-zinc-700 rounded p-2 text-zinc-100"
                  />
                  <button
                    type="button"
                    disabled={!consolidationSkill || runningKey !== null}
                    onClick={() =>
                      void runAction("skill", "parse_sarif", consolidationSkill?.skill, {
                        repo_label: sarifRepoLabel,
                        sarif_path: sarifPath,
                        sarif_json: sarifRaw,
                      })
                    }
                    className="px-3 py-1.5 rounded bg-zinc-800 hover:bg-zinc-700 border border-zinc-600 text-zinc-100 cursor-pointer disabled:opacity-50"
                  >
                    📥 Normalizar SARIF → JSON
                  </button>
                </div>

                <div className="space-y-2 p-3 rounded bg-zinc-950 border border-zinc-800 text-xs font-mono">
                  <div className="font-bold text-green-300">2. Libro de Triage y Matriz SLA (.xlsx)</div>
                  <label className="block space-y-1">
                    <span className="text-zinc-300">Título del sistema</span>
                    <span className="block text-zinc-400">Identifica el sistema en el libro de triage; usa un nombre que puedas compartir en el reporte.</span>
                    <input
                      type="text"
                      value={consolTitulo}
                      onChange={(e) => setConsolTitulo(e.target.value)}
                      aria-label="Título del sistema"
                      className="block bg-zinc-900 border border-zinc-700 rounded px-2 py-0.5 text-zinc-100 w-full"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-zinc-300">Hallazgos normalizados JSON — obligatorio para el libro</span>
                    <span className="block text-zinc-400">Pega el contenido de <code>hallazgos_normalizados.json</code> generado en el paso 1.</span>
                    <textarea aria-label="Hallazgos normalizados JSON — obligatorio para el libro" rows={3} value={consolHallazgos} onChange={(e) => setConsolHallazgos(e.target.value)}
                      placeholder="Contenido de hallazgos_normalizados.json"
                      className="w-full bg-zinc-900 border border-zinc-700 rounded p-2 text-zinc-100" />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-zinc-300">Catálogo de causas raíz JSON — opcional para el libro</span>
                    <span className="block text-zinc-400">Vacío usa <code>catalogo_ejemplo.json</code>; el analista debe revisar sus decisiones para este proyecto.</span>
                    <textarea aria-label="Catálogo de causas raíz JSON — opcional para el libro" rows={2} value={consolCatalogo} onChange={(e) => setConsolCatalogo(e.target.value)}
                      placeholder="Contenido del catálogo del proyecto"
                      className="w-full bg-zinc-900 border border-zinc-700 rounded p-2 text-zinc-100" />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-zinc-300">matriz.json — obligatorio para la matriz SLA</span>
                    <span className="block text-zinc-400">Pega el contenido del <code>matriz.json</code> generado con el libro de triage, después de revisarlo.</span>
                    <textarea aria-label="matriz.json — obligatorio para la matriz SLA" rows={2} value={consolMatriz} onChange={(e) => setConsolMatriz(e.target.value)}
                      placeholder="Contenido de matriz.json"
                      className="w-full bg-zinc-900 border border-zinc-700 rounded p-2 text-zinc-100" />
                  </label>
                  <p className="text-zinc-400">La matriz SLA usa <code>assets/params_plantilla.json</code>; esta pantalla no permite cambiar esos parámetros. Para utilizar los del proyecto, ejecuta el generador indicado en la documentación de la skill.</p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={!consolidationSkill || runningKey !== null}
                      onClick={() =>
                        void runAction("skill", "triage_workbook", consolidationSkill?.skill, {
                          hallazgos_json: consolHallazgos,
                          catalogo_json: consolCatalogo,
                          titulo: consolTitulo,
                        })
                      }
                      className="px-3 py-1.5 rounded bg-green-600 hover:bg-green-500 text-white font-semibold cursor-pointer disabled:opacity-50"
                    >
                      📗 Generar Libro de Triage (.xlsx)
                    </button>
                    <button
                      type="button"
                      disabled={!consolidationSkill || runningKey !== null}
                      onClick={() =>
                        void runAction("skill", "matrix_xlsx", consolidationSkill?.skill, {
                          matriz_json: consolMatriz,
                        })
                      }
                      className="px-3 py-1.5 rounded bg-emerald-700 hover:bg-emerald-600 text-white font-semibold cursor-pointer disabled:opacity-50"
                    >
                      📊 Generar Matriz SLA (.xlsx)
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ================= TAB 5: OPERACIÓN DEL FRAMEWORK (FASE 2) ================= */}
          {tab === "operations" && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {(catalog?.operations || []).map((op) => {
                const vals = opValues[op.id] || {};
                const isRunning = runningKey === `operation:op:${op.id}`;
                return (
                  <div
                    key={op.id}
                    className="bg-zinc-900 border border-zinc-800 rounded-lg p-4 space-y-3 flex flex-col justify-between"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <h3 className="text-sm font-bold text-zinc-100">{op.title}</h3>
                          <HelpTooltip title={op.title} text={op.help} />
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded border text-[10px] font-mono ${
                            op.available
                              ? "border-green-800 bg-green-950/40 text-green-300"
                              : "border-zinc-700 bg-zinc-950 text-zinc-400"
                          }`}
                        >
                          {op.available ? "DISPONIBLE" : "NO DISPONIBLE"}
                        </span>
                      </div>
                      <p className="text-xs text-zinc-400 leading-relaxed">{op.description}</p>
                      {op.id === "sync_hosts" && (
                        <p className="text-xs text-amber-300">
                          Aplicar puede sobrescribir archivos existentes en .claude/. La comprobación enumera
                          archivos distintos; compara su contenido y aprueba la sincronización antes de aplicar todos los cambios.
                        </p>
                      )}
                      <div className="text-[10px] font-mono text-zinc-500">{op.script_rel}</div>

                      {op.inputs.length > 0 && (
                        <div className="space-y-2 pt-2 border-t border-zinc-800/80 text-xs font-mono">
                          {op.inputs.map((inp) => (
                            <div key={inp.name}>
                              {inp.type === "boolean" ? (
                                <label className="inline-flex items-center gap-2 text-zinc-300 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={Boolean(vals[inp.name])}
                                    onChange={(e) =>
                                      setOpValues((prev) => ({
                                        ...prev,
                                        [op.id]: { ...(prev[op.id] || {}), [inp.name]: e.target.checked },
                                      }))
                                    }
                                  />
                                  {inp.label}
                                </label>
                              ) : inp.type === "textarea" ? (
                                <label className="block space-y-1">
                                  <span className="text-zinc-400">{inp.label}</span>
                                  <textarea
                                    rows={4}
                                    value={String(vals[inp.name] ?? "")}
                                    placeholder={inp.placeholder}
                                    onChange={(e) =>
                                      setOpValues((prev) => ({
                                        ...prev,
                                        [op.id]: { ...(prev[op.id] || {}), [inp.name]: e.target.value },
                                      }))
                                    }
                                    className="w-full bg-zinc-950 border border-zinc-700 rounded p-2 text-zinc-100"
                                  />
                                </label>
                              ) : (
                                <label className="block space-y-1">
                                  <span className="text-zinc-400">{inp.label}</span>
                                  <input
                                    type={inp.type === "number" ? "number" : "text"}
                                    value={String(vals[inp.name] ?? "")}
                                    placeholder={inp.placeholder}
                                    onChange={(e) =>
                                      setOpValues((prev) => ({
                                        ...prev,
                                        [op.id]: {
                                          ...(prev[op.id] || {}),
                                          [inp.name]: inp.type === "number" ? Number(e.target.value) : e.target.value,
                                        },
                                      }))
                                    }
                                    className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5 text-zinc-100"
                                  />
                                </label>
                              )}
                              <div className="mt-1 flex items-center gap-1">
                                <span className="text-zinc-400">Ayuda</span>
                                <HelpTooltip title={inp.label} text={inp.help} />
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="pt-2 border-t border-zinc-800/70 flex items-center justify-between gap-2">
                      {!op.available && op.missing_reason ? (
                        <span className="text-[11px] font-mono text-yellow-300">{op.missing_reason}</span>
                      ) : (
                        <button
                          type="button"
                          disabled={!op.available || runningKey !== null}
                          onClick={() => void runAction("operation", op.id, undefined, vals)}
                          className="px-3.5 py-1.5 rounded bg-green-600 hover:bg-green-500 text-white text-xs font-mono font-semibold cursor-pointer disabled:opacity-50"
                        >
                          {isRunning ? "Ejecutando…" : "▶ Ejecutar ahora"}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* ================= TAB 6: HISTORIAL DE ARTEFACTOS ================= */}
          {tab === "artifacts" && (
            <div className="space-y-3">
              <UsageGuide title="Cómo revisar y descargar resultados" steps={[
                "Cada ejecución muestra estado, hora y duración; OK indica que el proceso terminó correctamente, no que un humano haya aprobado el contenido.",
                "Selecciona un archivo para descargarlo. Los resultados se guardan en data/generated/ y pueden contener información sensible.",
              ]} />
              {(catalog?.recent_runs || []).length === 0 ? (
                <div className="p-6 bg-zinc-900 border border-zinc-800 rounded-lg text-xs font-mono text-zinc-400">
                  Aún no hay artefactos generados en <code>data/generated/</code>. Ejecuta cualquier generador o acción para ver aquí sus archivos descargables.
                </div>
              ) : (
                (catalog?.recent_runs || []).map((run) => (
                  <div
                    key={run.run_id}
                    className="bg-zinc-900 border border-zinc-800 rounded-lg p-4 space-y-2 font-mono text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`px-2 py-0.5 rounded border text-[10px] font-bold ${
                            run.ok
                              ? "border-green-800 bg-green-950/40 text-green-300"
                              : "border-red-800 bg-red-950/40 text-red-300"
                          }`}
                        >
                          {run.ok ? "OK" : `EXIT ${run.exit_code}`}
                        </span>
                        <span className="font-bold text-zinc-100">{run.label}</span>
                        <span className="text-zinc-500">({run.skill})</span>
                      </div>
                      <span className="text-[11px] text-zinc-400">
                        {new Date(run.created_at).toLocaleString("es-MX")} · {run.duration_ms}ms
                      </span>
                    </div>
                    {run.files.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {run.files.map((f) => (
                          <a
                            key={f.rel_path}
                            href={f.download_url}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-zinc-950 border border-zinc-700 hover:border-green-500 text-cyan-300 hover:text-green-300 text-[11px]"
                          >
                            ⬇ {f.name} ({formatBytes(f.size_bytes)})
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
        </>
      )}

      {/* ================= PANEL DE RESULTADO DE LA ÚLTIMA EJECUCIÓN ================= */}
      {lastRun && (
        <div className="bg-zinc-900 border border-zinc-700 rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span
                className={`px-2.5 py-0.5 rounded border text-xs font-mono font-bold ${
                  lastRun.ok
                    ? "border-green-700 bg-green-950/50 text-green-300"
                    : "border-red-700 bg-red-950/50 text-red-200"
                }`}
              >
                {lastRun.ok ? "✓ COMPLETADO" : `✖ CÓDIGO ${lastRun.exit_code}`}
              </span>
              <h3 className="text-sm font-bold text-zinc-100">{lastRun.label}</h3>
              <span className="text-xs font-mono text-zinc-400">({lastRun.duration_ms}ms)</span>
            </div>
            <span className="text-[11px] font-mono text-zinc-400">{lastRun.command_preview}</span>
          </div>

          {lastRun.error && (
            <div className="p-3 rounded border border-red-800 bg-red-950/30 text-xs font-mono text-red-200 whitespace-pre-wrap">
              {lastRun.error}
            </div>
          )}

          {/* Archivos descargables */}
          {lastRun.files.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-mono text-zinc-400 uppercase">Artefactos generados (guardados en data/generated/)</div>
              <div className="flex flex-wrap gap-2">
                {lastRun.files.map((f) => (
                  <div key={f.rel_path} className="inline-flex items-center gap-1 bg-zinc-950 border border-zinc-700 rounded-lg px-2.5 py-1.5">
                    <a
                      href={f.download_url}
                      className="text-xs font-mono font-semibold text-green-300 hover:underline"
                    >
                      ⬇ {f.name}
                    </a>
                    <span className="text-[10px] font-mono text-zinc-500">({formatBytes(f.size_bytes)})</span>
                    {f.preview_text && (
                      <button
                        type="button"
                        onClick={() => setPreviewFile({ name: f.name, content: f.preview_text || "" })}
                        className="ml-1 px-1.5 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-[10px] font-mono text-zinc-200 cursor-pointer"
                      >
                        Ver
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Tabla de contraste WCAG si aplica */}
          {lastRun.contrast_rows && lastRun.contrast_rows.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-mono text-zinc-400 uppercase">Reporte de Contraste WCAG AA (4.5:1)</div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs font-mono border-collapse">
                  <thead>
                    <tr className="border-b border-zinc-800 text-zinc-400 text-left">
                      <th className="py-1.5 pr-3">Par</th>
                      <th className="py-1.5 pr-3">Texto</th>
                      <th className="py-1.5 pr-3">Fondo</th>
                      <th className="py-1.5 pr-3">Razón</th>
                      <th className="py-1.5">Estado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lastRun.contrast_rows.map((row, idx) => (
                      <tr key={idx} className="border-b border-zinc-800/50 text-zinc-200">
                        <td className="py-1.5 pr-3">{row.pair}</td>
                        <td className="py-1.5 pr-3">{row.fg}</td>
                        <td className="py-1.5 pr-3">{row.bg}</td>
                        <td className="py-1.5 pr-3 font-bold">{row.ratio}</td>
                        <td className="py-1.5">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] ${
                              row.status === "CUMPLE"
                                ? "bg-green-950 text-green-300 border border-green-800"
                                : row.status === "NO_CUMPLE"
                                  ? "bg-red-950 text-red-200 border border-red-800"
                                  : "bg-zinc-800 text-zinc-300"
                            }`}
                          >
                            {row.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Hoja de validación PQA */}
          {lastRun.validation_sheet && (
            <details open className="bg-zinc-950 border border-zinc-800 rounded p-3">
              <summary className="cursor-pointer text-xs font-mono font-bold text-cyan-300">
                Hoja de Validación PQA generada
              </summary>
              <pre className="mt-2 text-[11px] font-mono text-zinc-300 whitespace-pre-wrap max-h-64 overflow-y-auto">
                {lastRun.validation_sheet}
              </pre>
            </details>
          )}

          {/* Vista previa de archivo de texto seleccionado */}
          {previewFile && (
            <div className="bg-zinc-950 border border-cyan-900/60 rounded p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-mono font-bold text-cyan-300">Vista previa: {previewFile.name}</span>
                <button
                  type="button"
                  onClick={() => setPreviewFile(null)}
                  className="text-xs font-mono text-zinc-400 hover:text-zinc-200 cursor-pointer"
                >
                  ✕ Cerrar
                </button>
              </div>
              <pre className="text-[11px] font-mono text-zinc-200 whitespace-pre-wrap max-h-72 overflow-y-auto">
                {previewFile.content}
              </pre>
            </div>
          )}

          {/* Salida estándar */}
          {(lastRun.stdout || lastRun.stderr) && (
            <details open={!lastRun.ok || lastRun.files.length === 0}>
              <summary className="cursor-pointer text-xs font-mono text-zinc-400 hover:text-zinc-200">
                Salida de consola (stdout / stderr)
              </summary>
              <pre className="mt-2 p-3 rounded bg-zinc-950 border border-zinc-800 text-[11px] font-mono text-zinc-300 overflow-x-auto max-h-72 whitespace-pre-wrap">
                {[lastRun.stdout, lastRun.stderr].filter(Boolean).join("\n\n--- STDERR ---\n")}
              </pre>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
