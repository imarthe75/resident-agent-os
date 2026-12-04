export type PipelineEvidence =
  | { state: "not_configured" | "invalid_config" | "unavailable" }
  | { state: "empty"; observedAt: string; projectId: string }
  | { state: "available"; observedAt: string; projectId: string; id: number; status: string; ref: string; createdAt: string };

/** Read the latest pipeline only from an explicitly configured GitLab project. */
export async function readGitlabPipeline(env: NodeJS.ProcessEnv = process.env): Promise<PipelineEvidence> {
  const rawUrl = env.ROS_GITLAB_URL?.trim();
  const projectId = env.ROS_GITLAB_PROJECT_ID?.trim();
  const token = env.ROS_GITLAB_TOKEN?.trim();
  if (!rawUrl && !projectId && !token) return { state: "not_configured" };
  if (!rawUrl || !projectId || !token || !/^[1-9]\d*$/.test(projectId) ||
      !/^[\x21-\x7e]{1,512}$/.test(token)) return { state: "invalid_config" };

  let base: URL;
  try {
    base = new URL(rawUrl);
  } catch {
    return { state: "invalid_config" };
  }
  const loopback = base.hostname === "127.0.0.1" || base.hostname === "[::1]";
  if ((base.protocol !== "https:" && !(loopback && base.protocol === "http:")) ||
      base.username || base.password || base.search || base.hash) return { state: "invalid_config" };

  const endpoint = new URL(`${base.pathname.replace(/\/+$/, "")}/api/v4/projects/${projectId}/pipelines?per_page=1`, base.origin);
  try {
    const response = await fetch(endpoint, {
      headers: { "PRIVATE-TOKEN": token },
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok || !response.body) {
      console.error(`[gitlab-ci] GitLab devolvió HTTP ${response.status}`);
      return { state: "unavailable" };
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 128 * 1024) {
        await reader.cancel();
        console.error("[gitlab-ci] Respuesta demasiado grande");
        return { state: "unavailable" };
      }
      chunks.push(value);
    }
    let payload: unknown;
    try {
      payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      console.error("[gitlab-ci] La respuesta no contiene JSON válido");
      return { state: "unavailable" };
    }
    if (!Array.isArray(payload) || payload.length > 1) throw new Error("Respuesta de pipelines inválida");
    if (payload.length === 0) return { state: "empty", observedAt: new Date().toISOString(), projectId };
    const item: unknown = payload[0];
    if (!item || typeof item !== "object") throw new Error("Pipeline inválido");
    const { id, status, ref, created_at: createdAt } = item as Record<string, unknown>;
    if (!Number.isSafeInteger(id) || Number(id) <= 0 ||
        typeof status !== "string" || !/^[a-z_]{1,40}$/.test(status) ||
        typeof ref !== "string" || ref.length === 0 || ref.length > 256 ||
        typeof createdAt !== "string" || !Number.isFinite(Date.parse(createdAt))) {
      throw new Error("Campos de pipeline inválidos");
    }
    return { state: "available", observedAt: new Date().toISOString(), projectId, id: Number(id), status, ref, createdAt };
  } catch (error) {
    console.error("[gitlab-ci] No se pudo consultar la fuente:", error);
    return { state: "unavailable" };
  }
}
