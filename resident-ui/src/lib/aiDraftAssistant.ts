import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getSkillArtifactContract, resolveSafeInputPath } from "./skillActions.ts";

export type LlmProviderId = "openai_compatible" | "ollama" | "anthropic" | "gemini";

export interface LlmProviderStatus {
  id: LlmProviderId;
  label: string;
  configured: boolean;
  model: string;
  endpoint: string;
  env_hint: string;
}

export interface AiDraftRequest {
  mode: "prompt" | "execute";
  skill: string;
  item_id?: string | null;
  project_name?: string;
  module_name?: string;
  user_notes?: string;
  context_files?: string[];
  include_audit_summary?: boolean;
  save_task?: boolean;
  provider?: LlmProviderId;
  model?: string;
}

export interface AiDraftResponse {
  ok: boolean;
  status: "PROMPT_LISTO" | "BORRADOR_GENERADO" | "NO_CONFIGURADO" | "ERROR";
  mode: "prompt" | "execute";
  skill: string;
  item_id: string | null;
  output_format: "markdown" | "json";
  prompt: string;
  human_required_fields: string[];
  context_files_used: string[];
  saved_task_path: string | null;
  draft_text: string | null;
  draft_json: unknown;
  provider_used: LlmProviderId | null;
  model_used: string | null;
  duration_ms: number;
  error: string | null;
}

function readRoutingDefaultModel(agentDir: string, providerKey: string): string | null {
  const routingPath = path.join(agentDir, "model-routing.json");
  if (!fs.existsSync(routingPath)) return null;
  try {
    const data = JSON.parse(fs.readFileSync(routingPath, "utf-8")) as {
      default_tier?: string;
      tiers?: Record<string, { providers?: Record<string, string> }>;
    };
    const tier = data.default_tier || "balanced";
    const resolved = data.tiers?.[tier]?.providers?.[providerKey] || data.tiers?.fast?.providers?.[providerKey];
    return typeof resolved === "string" && resolved.trim() ? resolved.trim() : null;
  } catch (err) {
    console.error(`[aiDraftAssistant] Failed reading ${routingPath}:`, err);
    return null;
  }
}

export function inspectLlmProviders(agentDir: string): LlmProviderStatus[] {
  const openaiBase = (process.env.ROS_LLM_BASE_URL || process.env.OPENAI_BASE_URL || "").trim().replace(/\/$/, "");
  const openaiKey = (process.env.ROS_LLM_API_KEY || process.env.OPENAI_API_KEY || "").trim();
  const ollamaHost = (process.env.OLLAMA_HOST || "").trim().replace(/\/$/, "");
  const anthropicKey = (process.env.ANTHROPIC_API_KEY || "").trim();
  const geminiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();

  const openaiModel =
    (process.env.ROS_LLM_MODEL || process.env.OPENAI_MODEL || "").trim() ||
    readRoutingDefaultModel(agentDir, "codex") ||
    "gpt-4.1-mini";
  const ollamaModel =
    (process.env.OLLAMA_MODEL || "").trim() ||
    readRoutingDefaultModel(agentDir, "ollama") ||
    "qwen2.5-coder:14b";
  const anthropicModel =
    (process.env.ANTHROPIC_MODEL || "").trim() ||
    "claude-sonnet-4-20250514";
  const geminiModel =
    (process.env.GEMINI_MODEL || "").trim() ||
    "gemini-2.5-flash";

  return [
    {
      id: "openai_compatible",
      label: "OpenAI / Endpoint Compatible",
      configured: Boolean(openaiKey || openaiBase),
      model: openaiModel,
      endpoint: openaiBase ? `${openaiBase}/chat/completions` : "https://api.openai.com/v1/chat/completions",
      env_hint: "Define ROS_LLM_BASE_URL y/o OPENAI_API_KEY (opcional ROS_LLM_MODEL)",
    },
    {
      id: "ollama",
      label: "Ollama Local",
      configured: Boolean(ollamaHost),
      model: ollamaModel,
      endpoint: ollamaHost ? `${ollamaHost}/v1/chat/completions` : "http://127.0.0.1:11434/v1/chat/completions",
      env_hint: "Define OLLAMA_HOST (ej. http://host.docker.internal:11434) y OLLAMA_MODEL",
    },
    {
      id: "anthropic",
      label: "Anthropic Claude API",
      configured: Boolean(anthropicKey),
      model: anthropicModel,
      endpoint: "https://api.anthropic.com/v1/messages",
      env_hint: "Define ANTHROPIC_API_KEY (opcional ANTHROPIC_MODEL)",
    },
    {
      id: "gemini",
      label: "Google Gemini API",
      configured: Boolean(geminiKey),
      model: geminiModel,
      endpoint: `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent`,
      env_hint: "Define GEMINI_API_KEY (opcional GEMINI_MODEL)",
    },
  ];
}

export function extractHumanFieldsFromManifest(manifestYaml: string | null | undefined): string[] {
  if (!manifestYaml) return [];
  const found: string[] = [];
  const lines = manifestYaml.split(/\r?\n/);
  let currentId: string | null = null;
  for (const line of lines) {
    const idMatch = line.match(/^\s*-?\s*id\s*:\s*["']?([^"'\s#]+)["']?/);
    if (idMatch) {
      currentId = idMatch[1];
      continue;
    }
    const authMatch = line.match(/^\s*autoria\s*:\s*["']?(humano-declarado|humano)["']?/i);
    if (authMatch && currentId) {
      found.push(`${currentId} (${authMatch[1]})`);
      currentId = null;
    }
  }
  return [...new Set(found)];
}

function readSkillSummary(workspaceRoot: string, skillName: string): string {
  const candidates = [
    path.join(workspaceRoot, ".agents", "skills", skillName, "SKILL.md"),
    path.join(workspaceRoot, "skills", skillName, "SKILL.md"),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      const text = fs.readFileSync(p, "utf-8");
      return text.slice(0, 3500);
    }
  }
  return "";
}

function readOptionalAuditSummary(dataDir: string): string {
  const reportPath = path.join(dataDir, "micro-audit-report.json");
  if (!fs.existsSync(reportPath)) return "";
  try {
    const raw = JSON.parse(fs.readFileSync(reportPath, "utf-8")) as {
      generated_at?: string;
      summary?: Record<string, unknown>;
      standards_matrix?: Array<{ framework: string; control_id: string; status: string }>;
    };
    return JSON.stringify(
      {
        generated_at: raw.generated_at,
        summary: raw.summary,
        controls_no_cumple: (raw.standards_matrix || []).filter((c) => c.status === "NO_CUMPLE").slice(0, 15),
      },
      null,
      2
    );
  } catch (err) {
    console.error("[aiDraftAssistant] Failed reading micro-audit-report.json:", err);
    return "";
  }
}

export function buildStructuredDraftPrompt(
  workspaceRoot: string,
  agentDir: string,
  dataDir: string,
  req: AiDraftRequest
): {
  prompt: string;
  output_format: "markdown" | "json";
  human_required_fields: string[];
  context_files_used: string[];
  saved_task_path: string | null;
} {
  const skill = String(req.skill || "").trim();
  const itemId = req.item_id ? String(req.item_id).trim() : null;
  const contract = getSkillArtifactContract(workspaceRoot, skill, itemId);
  const outputFormat: "markdown" | "json" =
    contract.ok && contract.kind === "methodology_markdown" ? "markdown" : contract.ok ? "json" : "markdown";

  const humanFields = extractHumanFieldsFromManifest(contract.manifest_yaml);
  const contextBlocks: string[] = [];
  const usedFiles: string[] = [];

  for (const rel of Array.isArray(req.context_files) ? req.context_files.slice(0, 6) : []) {
    const resolved = resolveSafeInputPath([workspaceRoot, dataDir], String(rel));
    if (!resolved.ok) continue;
    try {
      const stat = fs.statSync(resolved.absPath);
      if (!stat.isFile() || stat.size > 60_000) continue;
      const content = fs.readFileSync(resolved.absPath, "utf-8").slice(0, 6000);
      const label = path.relative(workspaceRoot, resolved.absPath).split(path.sep).join("/");
      usedFiles.push(label);
      contextBlocks.push(`### Archivo de contexto: ${label}\n\`\`\`\n${content}\n\`\`\``);
    } catch (err) {
      console.error(`[aiDraftAssistant] Failed reading context file ${rel}:`, err);
    }
  }

  if (req.include_audit_summary) {
    const auditJson = readOptionalAuditSummary(dataDir);
    if (auditJson) {
      contextBlocks.push(`### Resumen real de Micro-Auditoría (data/micro-audit-report.json)\n\`\`\`json\n${auditJson}\n\`\`\``);
    }
  }

  const skillGuide = readSkillSummary(workspaceRoot, skill);

  const sections: string[] = [
    `# Encargo de borrador asistido por IA — Skill \`${skill}\``,
    "",
    "## Reglas obligatorias (NO negociables)",
    "1. **La IA propone, una persona decide:** NUNCA inventes firmas, nombres de aprobadores, fechas de sesión, decisiones ni montos. Déjalos vacíos o con marcador `«Pendiente de revisión humana»`.",
    "2. **Cero datos fabricados:** todo dato técnico debe salir del contexto real proporcionado; si un dato falta, decláralo pendiente.",
    "3. **Formato de salida estricto:** responde únicamente con el " +
      (outputFormat === "json"
        ? "JSON válido (`payload.json`) compatible con el esquema adjunto."
        : "documento Markdown listo para la compuerta de verificación."),
  ];

  if (humanFields.length > 0) {
    sections.push("", "## Campos de decisión/firma humana detectados en el manifiesto (NO inventar)", ...humanFields.map((f) => `- ${f}`));
  }

  sections.push(
    "",
    "## Parámetros del encargo",
    `- **Skill:** \`${skill}\``,
    `- **Artefacto / Plantilla:** \`${itemId || "general"}\``,
    `- **Proyecto:** ${req.project_name?.trim() || path.basename(workspaceRoot)}`,
    `- **Módulo / Alcance:** ${req.module_name?.trim() || "General"}`,
    req.user_notes?.trim() ? `- **Notas del responsable:**\n${req.user_notes.trim()}` : "- **Notas del responsable:** (sin notas adicionales)"
  );

  if (contract.ok && contract.template_markdown) {
    sections.push("", "## Plantilla Markdown base", "```markdown", contract.template_markdown.slice(0, 8000), "```");
  }
  if (contract.ok && contract.schema) {
    sections.push("", "## Esquema JSON requerido (contrato)", "```json", JSON.stringify(contract.schema, null, 2).slice(0, 8000), "```");
  }
  if (contract.ok && contract.manifest_yaml) {
    sections.push("", "## Manifiesto de campos y autoría", "```yaml", contract.manifest_yaml.slice(0, 6000), "```");
  }
  if (!contract.ok && skillGuide) {
    sections.push("", "## Instrucciones de la Skill", "```markdown", skillGuide, "```");
  }
  if (contextBlocks.length > 0) {
    sections.push("", "## Contexto real del repositorio", ...contextBlocks);
  }

  const prompt = sections.join("\n");
  let savedTaskPath: string | null = null;

  if (req.save_task) {
    try {
      const tasksDir = path.join(agentDir, "tasks");
      fs.mkdirSync(tasksDir, { recursive: true });
      const ts = new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);
      const safeSkill = skill.replace(/[^a-z0-9-]+/gi, "-");
      const safeItem = (itemId || "general").replace(/[^a-z0-9-]+/gi, "-");
      const fileName = `draft_${safeSkill}_${safeItem}_${ts}.md`;
      const absOut = path.join(tasksDir, fileName);
      fs.writeFileSync(absOut, prompt, "utf-8");
      savedTaskPath = path.relative(workspaceRoot, absOut).split(path.sep).join("/");
    } catch (err) {
      console.error("[aiDraftAssistant] Failed saving task file:", err);
    }
  }

  return {
    prompt,
    output_format: outputFormat,
    human_required_fields: humanFields,
    context_files_used: usedFiles,
    saved_task_path: savedTaskPath,
  };
}

function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:json|markdown|md)?\s*\r?\n([\s\S]*?)\r?\n```\s*$/i);
  return match ? match[1].trim() : trimmed;
}

function recordAiTelemetry(
  agentDir: string,
  skill: string,
  provider: string,
  model: string,
  outcome: string,
  durationMs: number
): void {
  try {
    const telDir = path.join(agentDir, "telemetry");
    fs.mkdirSync(telDir, { recursive: true });
    const event = {
      timestamp: new Date().toISOString(),
      service: "resident-ui",
      source: "ai_draft",
      level: outcome === "success" ? "INFO" : "WARN",
      session_id: `ui-draft-${crypto.randomBytes(3).toString("hex")}`,
      event: "ai_draft_generate",
      phase: "execute",
      skill,
      outcome,
      duration_ms: durationMs,
      detail: { provider, model },
    };
    fs.appendFileSync(path.join(telDir, "events.jsonl"), `${JSON.stringify(event)}\n`, "utf-8");
  } catch (err) {
    console.error("[aiDraftAssistant] Failed writing telemetry:", err);
  }
}

export async function executeAiDraft(
  workspaceRoot: string,
  agentDir: string,
  dataDir: string,
  req: AiDraftRequest
): Promise<AiDraftResponse> {
  const started = Date.now();
  const skill = String(req.skill || "").trim();
  const itemId = req.item_id ? String(req.item_id).trim() : null;

  const built = buildStructuredDraftPrompt(workspaceRoot, agentDir, dataDir, req);

  if (req.mode === "prompt") {
    return {
      ok: true,
      status: "PROMPT_LISTO",
      mode: "prompt",
      skill,
      item_id: itemId,
      output_format: built.output_format,
      prompt: built.prompt,
      human_required_fields: built.human_required_fields,
      context_files_used: built.context_files_used,
      saved_task_path: built.saved_task_path,
      draft_text: null,
      draft_json: null,
      provider_used: null,
      model_used: null,
      duration_ms: Date.now() - started,
      error: null,
    };
  }

  const providers = inspectLlmProviders(agentDir);
  const chosen = req.provider
    ? providers.find((p) => p.id === req.provider && p.configured)
    : providers.find((p) => p.configured);

  if (!chosen) {
    return {
      ok: false,
      status: "NO_CONFIGURADO",
      mode: "execute",
      skill,
      item_id: itemId,
      output_format: built.output_format,
      prompt: built.prompt,
      human_required_fields: built.human_required_fields,
      context_files_used: built.context_files_used,
      saved_task_path: built.saved_task_path,
      draft_text: null,
      draft_json: null,
      provider_used: null,
      model_used: null,
      duration_ms: Date.now() - started,
      error:
        "No hay ningún proveedor LLM configurado en las variables de entorno del contenedor (OPENAI_API_KEY / ROS_LLM_BASE_URL, OLLAMA_HOST, ANTHROPIC_API_KEY o GEMINI_API_KEY). Puedes copiar el encargo estructurado y ejecutarlo directamente en tu agente local.",
    };
  }

  const model = (req.model || "").trim() || chosen.model;
  const systemMsg =
    "Eres un asistente técnico de ingeniería de software bajo Resident Agent OS. " +
    "La IA propone y una persona decide: jamás inventes firmas, aprobaciones, fechas de sesión, montos ni evidencia inexistente.";

  try {
    let rawOutput = "";

    if (chosen.id === "openai_compatible" || chosen.id === "ollama") {
      const apiKey = (process.env.ROS_LLM_API_KEY || process.env.OPENAI_API_KEY || "").trim();
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (apiKey && chosen.id === "openai_compatible") {
        headers.Authorization = `Bearer ${apiKey}`;
      }
      const res = await fetch(chosen.endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model,
          temperature: 0.2,
          messages: [
            { role: "system", content: systemMsg },
            { role: "user", content: built.prompt },
          ],
        }),
        signal: AbortSignal.timeout(90_000),
      });
      if (!res.ok) {
        const bodyErr = (await res.text()).slice(0, 400);
        throw new Error(`HTTP ${res.status} desde ${chosen.label}: ${bodyErr}`);
      }
      const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      rawOutput = data.choices?.[0]?.message?.content || "";
    } else if (chosen.id === "anthropic") {
      const res = await fetch(chosen.endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": (process.env.ANTHROPIC_API_KEY || "").trim(),
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model,
          max_tokens: 4096,
          temperature: 0.2,
          system: systemMsg,
          messages: [{ role: "user", content: built.prompt }],
        }),
        signal: AbortSignal.timeout(90_000),
      });
      if (!res.ok) {
        const bodyErr = (await res.text()).slice(0, 400);
        throw new Error(`HTTP ${res.status} desde Anthropic: ${bodyErr}`);
      }
      const data = (await res.json()) as { content?: Array<{ type?: string; text?: string }> };
      rawOutput = (data.content || [])
        .filter((c) => c.type === "text" && c.text)
        .map((c) => c.text)
        .join("\n");
    } else if (chosen.id === "gemini") {
      const key = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemMsg }] },
          contents: [{ role: "user", parts: [{ text: built.prompt }] }],
          generationConfig: { temperature: 0.2 },
        }),
        signal: AbortSignal.timeout(90_000),
      });
      if (!res.ok) {
        const bodyErr = (await res.text()).slice(0, 400);
        throw new Error(`HTTP ${res.status} desde Gemini: ${bodyErr}`);
      }
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      rawOutput = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("\n");
    }

    const cleaned = stripCodeFences(rawOutput);
    let parsedJson: unknown = null;
    if (built.output_format === "json") {
      try {
        parsedJson = JSON.parse(cleaned);
      } catch (parseErr) {
        console.error("[aiDraftAssistant] LLM returned non-JSON for JSON contract:", parseErr);
      }
    }

    const durationMs = Date.now() - started;
    recordAiTelemetry(agentDir, skill, chosen.id, model, "success", durationMs);

    return {
      ok: true,
      status: "BORRADOR_GENERADO",
      mode: "execute",
      skill,
      item_id: itemId,
      output_format: built.output_format,
      prompt: built.prompt,
      human_required_fields: built.human_required_fields,
      context_files_used: built.context_files_used,
      saved_task_path: built.saved_task_path,
      draft_text: cleaned,
      draft_json: parsedJson,
      provider_used: chosen.id,
      model_used: model,
      duration_ms: durationMs,
      error: null,
    };
  } catch (err) {
    const durationMs = Date.now() - started;
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[aiDraftAssistant] Failed executing LLM draft:", err);
    recordAiTelemetry(agentDir, skill, chosen.id, model, "error", durationMs);
    return {
      ok: false,
      status: "ERROR",
      mode: "execute",
      skill,
      item_id: itemId,
      output_format: built.output_format,
      prompt: built.prompt,
      human_required_fields: built.human_required_fields,
      context_files_used: built.context_files_used,
      saved_task_path: built.saved_task_path,
      draft_text: null,
      draft_json: null,
      provider_used: chosen.id,
      model_used: model,
      duration_ms: durationMs,
      error: msg,
    };
  }
}
