import { create } from "zustand";
import type {
  HeuristicRule,
  HookSavingsRow,
  PhaseTraceItem,
  PostgresMemoryRow,
  SessionHistoryRow,
  SessionSummaryRow,
  SpecEntry,
  TelemetryEvent,
} from "@/lib/agentData";

export interface ServiceStatus {
  connected: boolean;
  host: string;
  port: number;
  database?: string;
  latency_ms: number | null;
  error: string | null;
}

export interface TelemetrySummary {
  total_events: number;
  sessions: number;
  measured_runs: number;
  errors: number;
  error_rate: number | null;
  abstentions: number;
  abstention_rate: number | null;
  latency_avg_ms: number | null;
  latency_p95_ms: number | null;
  total_tokens_in: number;
  total_tokens_out: number;
  total_cost_usd: number;
  cost_per_run_usd: number | null;
  chars_saved_by_hooks: number;
  tokens_saved_by_hooks_est: number;
  hook_savings?: {
    available: boolean;
    total_events: number;
    chars_saved: number;
    tokens_saved_est: number;
    tokens_raw_est: number;
    tokens_filtered_est: number;
    by_hook: HookSavingsRow[];
  };
  sessions_history?: SessionHistoryRow[];
  last_event_at: string | null;
  phase_trace: PhaseTraceItem[];
}

export interface ThresholdCheck {
  status: string;
  measured: number | null;
  threshold: number | null;
}

export interface ThresholdEvaluation {
  status: "OK" | "ALERTA" | "SIN_DATOS" | string;
  breaches: string[];
  checks: Record<string, ThresholdCheck>;
}

export interface FleetVerifierDetail {
  verifier: string;
  status: string;
  method: string;
  checked: number;
  detail: string[];
}

export interface FleetOutdatedDep {
  file: string | null;
  name: string;
  current: string | null;
  target: string | null;
  lag: string | null;
  deprecated: boolean;
}

export interface FleetRepoRow {
  name: string;
  path: string;
  drift: boolean;
  drift_status?: string;
  drift_reason?: string | null;
  framework_version: string | null;
  expected_version: string | null;
  missing_files: number;
  modified_files: number;
  missing_paths?: string[];
  modified_paths?: string[];
  verifiers: {
    cumple: number;
    no_cumple: number;
    no_evaluado: number;
    failed_names: string[];
    results?: FleetVerifierDetail[];
  };
  outdated_dependencies: number | null;
  outdated_details?: FleetOutdatedDep[];
  telemetry: {
    total_events: number;
    measured_runs?: number;
    errors: number;
    latency_p95_ms: number | null;
    total_cost_usd: number;
    chars_saved_by_hooks?: number;
    tokens_saved_by_hooks_est: number;
    threshold_status: string;
    breaches: string[];
  };
}

export interface FleetReport {
  available: boolean;
  generated_at: string | null;
  source: string | null;
  totals: Record<string, number> | null;
  repos: FleetRepoRow[];
  message?: string;
}

export interface ReadinessDependency {
  ok: boolean;
  path?: string;
  host?: string;
  port?: number;
  database?: string;
  latency_ms?: number | null;
  error?: string | null;
}

export interface ReadinessProbe {
  status: string;
  service: string;
  timestamp: string;
  dependencies: {
    agent_dir: ReadinessDependency;
    valkey: ReadinessDependency;
    postgres: ReadinessDependency;
  };
}

export interface AgentStoreState {
  loading: boolean;
  error: string | null;
  lastSyncAt: string | null;
  frameworkVersion: string | null;
  sseConnected: boolean;
  agentDir: string;
  machineState: Record<string, unknown> | null;
  specs: SpecEntry[];
  specsMarkdown: string;
  heuristics: HeuristicRule[];
  profile: Record<string, unknown>;
  events: TelemetryEvent[];
  summary: TelemetrySummary | null;
  evaluation: ThresholdEvaluation | null;
  services: {
    valkey: ServiceStatus | null;
    postgres: ServiceStatus | null;
  };
  readiness: ReadinessProbe | null;
  memoryProject: string;
  availableProjects: string[];
  valkeyKeys: Array<{ key: string; status: string }>;
  valkeyDbSize: number | null;
  memories: PostgresMemoryRow[];
  sessionSummaries: SessionSummaryRow[];
  memoryError: { valkey: string | null; postgres: string | null };
  fleet: FleetReport | null;

  fetchState: () => Promise<void>;
  fetchMemory: (projectId?: string, query?: string) => Promise<void>;
  fetchFleet: () => Promise<void>;
  fetchReadiness: () => Promise<void>;
  refreshAll: () => Promise<void>;
  appendLiveEvent: (ev: TelemetryEvent) => void;
  setSseConnected: (connected: boolean) => void;
  setMemoryProject: (project: string) => void;
  saveSpecsMarkdown: (markdown: string) => Promise<{ ok: boolean; error?: string }>;
}

export const useAgentStore = create<AgentStoreState>((set, get) => ({
  loading: true,
  error: null,
  lastSyncAt: null,
  frameworkVersion: null,
  sseConnected: false,
  agentDir: "",
  machineState: null,
  specs: [],
  specsMarkdown: "",
  heuristics: [],
  profile: {},
  events: [],
  summary: null,
  evaluation: null,
  services: { valkey: null, postgres: null },
  readiness: null,
  memoryProject: "",
  availableProjects: [],
  valkeyKeys: [],
  valkeyDbSize: null,
  memories: [],
  sessionSummaries: [],
  memoryError: { valkey: null, postgres: null },
  fleet: null,

  fetchState: async () => {
    try {
      const res = await fetch("/api/state", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      set({
        loading: false,
        error: null,
        lastSyncAt: data.timestamp || new Date().toISOString(),
        frameworkVersion: typeof data.frameworkVersion === "string" ? data.frameworkVersion : null,
        agentDir: data.agentDir || "",
        machineState: data.machineState || null,
        specs: Array.isArray(data.specs) ? data.specs : [],
        specsMarkdown: typeof data.specsMarkdown === "string" ? data.specsMarkdown : "",
        heuristics: Array.isArray(data.heuristics) ? data.heuristics : [],
        profile: data.profile || {},
        events: Array.isArray(data.events) ? data.events : [],
        summary: data.summary || null,
        evaluation: data.evaluation || null,
        services: {
          valkey: data.services?.valkey || null,
          postgres: data.services?.postgres || null,
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("[agentStore] fetchState failed:", err);
      set({ loading: false, error: `Error consultando /api/state: ${message}` });
    }
  },

  fetchMemory: async (projectId?: string, query?: string) => {
    const project = projectId !== undefined ? projectId : get().memoryProject;
    const trimmed = project.trim();
    const trimmedQuery = (query ?? "").trim();
    const params = new URLSearchParams();
    if (trimmed) params.set("project", trimmed);
    if (trimmedQuery) params.set("q", trimmedQuery);
    const qs = params.toString() ? `?${params.toString()}` : "";
    try {
      const res = await fetch(`/api/memory${qs}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      set({
        valkeyKeys: Array.isArray(data.valkey?.keys) ? data.valkey.keys : [],
        valkeyDbSize: typeof data.valkey?.dbsize === "number" ? data.valkey.dbsize : null,
        availableProjects: Array.isArray(data.postgres?.projects) ? data.postgres.projects : get().availableProjects,
        memories: Array.isArray(data.postgres?.memories) ? data.postgres.memories : [],
        sessionSummaries: Array.isArray(data.postgres?.summaries) ? data.postgres.summaries : [],
        memoryError: {
          valkey: data.valkey?.error || null,
          postgres: data.postgres?.error || null,
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("[agentStore] fetchMemory failed:", err);
      set({ memoryError: { valkey: message, postgres: message } });
    }
  },

  fetchReadiness: async () => {
    try {
      const res = await fetch("/api/health/ready", { cache: "no-store" });
      const data = await res.json();
      set({ readiness: data });
    } catch (err) {
      console.error("[agentStore] fetchReadiness failed:", err);
    }
  },

  fetchFleet: async () => {
    try {
      const res = await fetch("/api/fleet", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      set({ fleet: data });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("[agentStore] fetchFleet failed:", err);
      set({
        fleet: {
          available: false,
          generated_at: null,
          source: null,
          totals: null,
          repos: [],
          message: `Error consultando /api/fleet: ${message}`,
        },
      });
    }
  },

  refreshAll: async () => {
    await Promise.all([get().fetchState(), get().fetchMemory(), get().fetchFleet(), get().fetchReadiness()]);
  },

  appendLiveEvent: (ev) =>
    set((state) => ({
      events: [...state.events.slice(-199), ev],
      lastSyncAt: new Date().toISOString(),
    })),

  setSseConnected: (sseConnected) => set({ sseConnected }),

  setMemoryProject: (memoryProject) => set({ memoryProject }),

  saveSpecsMarkdown: async (markdown: string) => {
    try {
      const res = await fetch("/api/specs", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ markdown }),
      });
      const data = await res.json();
      if (!res.ok) {
        return { ok: false, error: data.error || `HTTP ${res.status}` };
      }
      set({ specsMarkdown: markdown, specs: Array.isArray(data.specs) ? data.specs : get().specs });
      return { ok: true };
    } catch (err) {
      console.error("[agentStore] saveSpecsMarkdown failed:", err);
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
}));
