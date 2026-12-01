"use client";

import Editor, { loader } from "@monaco-editor/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import HelpTooltip from "@/components/HelpTooltip";
import UsageGuide from "@/components/UsageGuide";

// Cargar Monaco Editor 100% en local desde /vs (sin peticiones a CDNs externos)
loader.config({ paths: { vs: "/vs" } });

interface WorkspaceFileItem {
  path: string;
  folder: string;
  language: "markdown" | "json" | "yaml" | "plaintext";
  editable_by_policy: boolean;
  writable_on_disk: boolean;
  can_edit: boolean;
  edit_status_reason: string;
}

interface FileBackupMeta {
  backup_id: string;
  created_at: string;
  size_bytes: number;
}

interface CreatableFolderInfo {
  folder: string;
  label: string;
  default_ext: string;
  writable: boolean;
}

interface FileDetailPayload extends WorkspaceFileItem {
  content: string;
  backups: FileBackupMeta[];
}

export default function EditorPanel() {
  const [items, setItems] = useState<WorkspaceFileItem[]>([]);
  const [creatableFolders, setCreatableFolders] = useState<CreatableFolderInfo[]>([]);
  const [filter, setFilter] = useState<string>("");
  const [selected, setSelected] = useState<string>("");
  const [fileDetail, setFileDetail] = useState<FileDetailPayload | null>(null);
  const [draftContent, setDraftContent] = useState<string>("");
  const [editEnabled, setEditEnabled] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [showBackups, setShowBackups] = useState<boolean>(false);
  const [showCreate, setShowCreate] = useState<boolean>(false);
  const [newFolder, setNewFolder] = useState<string>("DECISIONS");
  const [newFilename, setNewFilename] = useState<string>("");
  const [newContent, setNewContent] = useState<string>("# Título del documento\n\n");
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const loadFileList = useCallback((preferredPath?: string) => {
    fetch("/api/files", { cache: "no-store" })
      .then((r) => r.json())
      .then((data: { files?: string[]; items?: WorkspaceFileItem[]; creatable_folders?: CreatableFolderInfo[] }) => {
        const list = Array.isArray(data.items)
          ? data.items
          : (data.files || []).map((p) => ({
              path: p,
              folder: p.split("/")[0] || "",
              language: (p.endsWith(".json") ? "json" : p.endsWith(".yml") || p.endsWith(".yaml") ? "yaml" : "markdown") as WorkspaceFileItem["language"],
              editable_by_policy: false,
              writable_on_disk: false,
              can_edit: false,
              edit_status_reason: "Solo lectura",
            }));
        setItems(list);
        setCreatableFolders(data.creatable_folders || []);
        if (preferredPath) {
          setSelected(preferredPath);
        } else if (list.length > 0) {
          setSelected((prev) => prev || list[0].path);
        }
      })
      .catch((err) => {
        console.error("[EditorPanel] failed to list files:", err);
        setFeedback({ ok: false, text: "No se pudieron listar los archivos del espacio de trabajo." });
      });
  }, []);

  useEffect(() => {
    loadFileList();
  }, [loadFileList]);

  useEffect(() => {
    if (!selected) return;
    let cancelled = false;
    fetch(`/api/files?path=${encodeURIComponent(selected)}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((data: Partial<FileDetailPayload> & { error?: string }) => {
        if (cancelled) return;
        if (typeof data.content === "string") {
          setFileDetail(data as FileDetailPayload);
          setDraftContent(data.content);
          setEditEnabled(false);
          setShowBackups(false);
          setFeedback(null);
        } else {
          setFeedback({ ok: false, text: data.error || "No se pudo leer el archivo." });
        }
      })
      .catch((err) => {
        console.error("[EditorPanel] failed to read file:", err);
        if (!cancelled) setFeedback({ ok: false, text: "Error de red leyendo el archivo." });
      });
    return () => {
      cancelled = true;
    };
  }, [selected]);

  const isDirty = fileDetail !== null && draftContent !== fileDetail.content;

  const handleSave = async () => {
    if (!fileDetail || !fileDetail.can_edit) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/files", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: fileDetail.path, content: draftContent }),
      });
      const out = await res.json();
      if (!res.ok || !out.ok) {
        setFeedback({ ok: false, text: out.error || `No se pudo guardar (HTTP ${res.status}).` });
        return;
      }
      setFileDetail((prev) =>
        prev
          ? {
              ...prev,
              content: draftContent,
              backups: Array.isArray(out.backups) ? out.backups : prev.backups,
            }
          : prev
      );
      setFeedback({
        ok: true,
        text: out.backup_id
          ? `Archivo guardado correctamente (respaldo automático: ${out.backup_id}).`
          : "Archivo guardado sin cambios previos que respaldar.",
      });
    } catch (err) {
      console.error("[EditorPanel] Failed saving file:", err);
      setFeedback({ ok: false, text: "Error de red guardando el archivo." });
    } finally {
      setSaving(false);
    }
  };

  const handleRestore = async (backupId: string) => {
    if (!fileDetail) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/files", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "restore", path: fileDetail.path, backup_id: backupId }),
      });
      const out = await res.json();
      if (!res.ok || !out.ok) {
        setFeedback({ ok: false, text: out.error || "No se pudo restaurar el respaldo." });
        return;
      }
      setFileDetail((prev) =>
        prev ? { ...prev, content: out.content, backups: out.backups || prev.backups } : prev
      );
      setDraftContent(out.content);
      setFeedback({ ok: true, text: `Respaldo ${backupId} restaurado correctamente.` });
    } catch (err) {
      console.error("[EditorPanel] Failed restoring backup:", err);
      setFeedback({ ok: false, text: "Error restaurando el respaldo." });
    } finally {
      setSaving(false);
    }
  };

  const handleCreate = async () => {
    if (!newFilename.trim()) {
      setFeedback({ ok: false, text: "Escribe un nombre de archivo (ej. 0009-mi-decision.md)." });
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/files", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create",
          folder: newFolder,
          filename: newFilename.trim(),
          content: newContent,
        }),
      });
      const out = await res.json();
      if (!res.ok || !out.ok) {
        setFeedback({ ok: false, text: out.error || "No se pudo crear el documento." });
        return;
      }
      setShowCreate(false);
      setNewFilename("");
      setFeedback({ ok: true, text: `Documento creado: ${out.path}` });
      loadFileList(out.path);
    } catch (err) {
      console.error("[EditorPanel] Failed creating file:", err);
      setFeedback({ ok: false, text: "Error de red creando el documento." });
    } finally {
      setSaving(false);
    }
  };

  const filteredItems = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return items.filter((it) => !q || it.path.toLowerCase().includes(q));
  }, [items, filter]);

  const editableCount = useMemo(() => items.filter((it) => it.can_edit).length, [items]);
  const writableFolders = useMemo(() => creatableFolders.filter((f) => f.writable), [creatableFolders]);

  const lang = fileDetail?.language || (selected.endsWith(".json") ? "json" : selected.endsWith(".yml") || selected.endsWith(".yaml") ? "yaml" : "markdown");

  return (
    <div className="space-y-4">
      <UsageGuide title="Cómo usar el editor y sus opciones" steps={[
        "Filtrar busca por ruta; selecciona un archivo para leerlo. EDITABLE indica que se puede desbloquear; LECTURA indica que no se puede modificar aquí.",
        "Nuevo crea un documento en una carpeta permitida: elige destino, nombre y contenido inicial. Cerrar cancela el formulario.",
        "Habilitar edición desbloquea el archivo seleccionado; Guardar valida y escribe los cambios, Descartar recupera el contenido cargado y Bloquear impide editar.",
        "Respaldos muestra versiones guardadas anteriormente; Restaurar reemplaza el contenido actual por la copia elegida.",
      ]} />
      {showCreate && (
        <div className="bg-zinc-900 border border-green-800/70 rounded-lg p-4 space-y-3 text-xs font-mono">
          <div className="flex items-center justify-between">
            <span className="font-bold text-green-300">+ Crear nuevo documento de gobierno</span>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="text-zinc-400 hover:text-zinc-200 cursor-pointer"
            >
              ✕ Cerrar
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-zinc-400">Carpeta destino</span>
              <select
                value={newFolder}
                onChange={(e) => setNewFolder(e.target.value)}
                className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5 text-zinc-100"
              >
                {creatableFolders.map((cf) => (
                  <option key={cf.folder} value={cf.folder} disabled={!cf.writable}>
                    {cf.label} {cf.writable ? "" : "(solo lectura)"}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-zinc-400">Nombre de archivo</span>
              <input
                type="text"
                value={newFilename}
                onChange={(e) => setNewFilename(e.target.value)}
                placeholder="0009-mi-decision.md"
                className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5 text-zinc-100"
              />
            </label>
          </div>
          <label className="block space-y-1">
            <span className="text-zinc-400">Contenido inicial</span>
            <textarea
              rows={4}
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              className="w-full bg-zinc-950 border border-zinc-700 rounded p-2 text-zinc-100"
            />
          </label>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleCreate()}
            className="px-3.5 py-1.5 rounded bg-green-600 hover:bg-green-500 text-white font-semibold cursor-pointer disabled:opacity-50"
          >
            Crear archivo
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4 h-full">
        {/* Lista de archivos con etiqueta explícita EDITABLE / SOLO LECTURA */}
        <div className="bg-zinc-900 border border-zinc-800 rounded-lg p-4 flex flex-col space-y-2 overflow-y-auto max-h-[640px]">
          <div className="flex items-center justify-between gap-2 pb-1 border-b border-zinc-800">
            <span className="text-xs font-mono font-bold text-zinc-300 uppercase">
              Archivos ({items.length})
            </span>
            <div className="flex items-center gap-1.5">
              {writableFolders.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setNewFolder(writableFolders[0].folder);
                    setShowCreate((v) => !v);
                  }}
                  className="px-2 py-0.5 rounded bg-green-700 hover:bg-green-600 text-white text-[10px] font-mono cursor-pointer"
                >
                  + Nuevo
                </button>
              )}
              <HelpTooltip
                title="Qué archivos pueden modificarse"
                text="Cada archivo indica explícitamente si es EDITABLE (configuración .agent/, reglas, cambios y ADRs con respaldo automático y validación JSON/secretos) o SOLO LECTURA (.agent/STATE.md gestionado por el agente o volúmenes :ro)."
              />
            </div>
          </div>

          <input
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filtrar archivo…"
            aria-label="Filtrar archivos del espacio"
            className="bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1 text-xs font-mono text-zinc-100 placeholder:text-zinc-500"
          />

          <div className="text-[10px] font-mono text-zinc-400">
            {editableCount} editable(s) · {items.length - editableCount} solo lectura
          </div>

          {filteredItems.length === 0 ? (
            <div className="text-xs font-mono text-zinc-400 p-2">
              No se encontraron archivos que coincidan con el filtro.
            </div>
          ) : (
            filteredItems.map((it) => (
              <button
                key={it.path}
                type="button"
                onClick={() => setSelected(it.path)}
                className={`shrink-0 flex items-center justify-between gap-2 text-left px-2.5 py-1.5 rounded text-xs font-mono cursor-pointer ${
                  selected === it.path
                    ? "bg-green-600 text-white font-semibold"
                    : "text-zinc-300 hover:bg-zinc-800 hover:text-white"
                }`}
                title={`${it.path} — ${it.edit_status_reason}`}
              >
                <span className="truncate">{it.path}</span>
                <span
                  className={`shrink-0 px-1.5 py-0.5 rounded text-[9px] font-bold border ${
                    it.can_edit
                      ? selected === it.path
                        ? "border-white/40 bg-white/15 text-white"
                        : "border-emerald-800 bg-emerald-950/50 text-emerald-300"
                      : selected === it.path
                        ? "border-white/30 bg-black/20 text-zinc-100"
                        : "border-zinc-700 bg-zinc-950 text-zinc-400"
                  }`}
                >
                  {it.can_edit ? "EDITABLE" : "LECTURA"}
                </span>
              </button>
            ))
          )}
        </div>

        {/* Panel Monaco */}
        <div className="md:col-span-3 bg-zinc-900 border border-zinc-800 rounded-lg overflow-hidden flex flex-col h-full shadow-lg">
          {/* Cabecera explícita de permisos de modificación */}
          <div className="bg-zinc-900 border-b border-zinc-800 px-4 py-2.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-xs font-mono font-bold text-zinc-100 truncate">
                  {selected || "Sin archivo seleccionado"}
                </span>
                {fileDetail && (
                  <span
                    className={`shrink-0 px-2 py-0.5 rounded border text-[10px] font-mono font-bold ${
                      fileDetail.can_edit
                        ? "border-emerald-700 bg-emerald-950/60 text-emerald-300"
                        : "border-amber-700 bg-amber-950/50 text-amber-200"
                    }`}
                  >
                    {fileDetail.can_edit ? "✎ PUEDE MODIFICARSE" : "🔒 SOLO LECTURA"}
                  </span>
                )}
                {isDirty && (
                  <span className="shrink-0 text-[10px] font-mono text-amber-300 font-bold">
                    ● Sin guardar
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <span className="text-[10px] bg-zinc-800 border border-zinc-700 px-2 py-0.5 rounded text-zinc-300 font-mono">
                  {lang}
                </span>
                {fileDetail?.can_edit && (
                  <>
                    <button
                      type="button"
                      onClick={() => setEditEnabled((v) => !v)}
                      className={`px-2.5 py-1 rounded text-xs font-mono font-semibold cursor-pointer ${
                        editEnabled
                          ? "bg-amber-700 hover:bg-amber-600 text-white"
                          : "bg-emerald-700 hover:bg-emerald-600 text-white"
                      }`}
                    >
                      {editEnabled ? "🔒 Bloquear edición" : "🔓 Habilitar edición"}
                    </button>
                    {editEnabled && (
                      <>
                        <button
                          type="button"
                          disabled={saving || !isDirty}
                          onClick={() => void handleSave()}
                          className="px-2.5 py-1 rounded bg-green-600 hover:bg-green-500 text-white text-xs font-mono font-semibold cursor-pointer disabled:opacity-40"
                        >
                          {saving ? "Guardando…" : "💾 Guardar"}
                        </button>
                        <button
                          type="button"
                          disabled={saving || !isDirty}
                          onClick={() => {
                            if (fileDetail) setDraftContent(fileDetail.content);
                            setFeedback(null);
                          }}
                          className="px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-mono cursor-pointer disabled:opacity-40"
                        >
                          ↺ Descartar
                        </button>
                      </>
                    )}
                    {fileDetail.backups.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowBackups((v) => !v)}
                        className="px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-200 text-xs font-mono cursor-pointer"
                      >
                        📜 Respaldos ({fileDetail.backups.length})
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* Banner explícito indicando si el archivo puede modificarse y por qué */}
            {fileDetail && (
              <div
                className={`px-3 py-1.5 rounded text-[11px] font-mono border ${
                  fileDetail.can_edit
                    ? "border-emerald-900/70 bg-emerald-950/25 text-emerald-200"
                    : "border-zinc-800 bg-zinc-950 text-zinc-400"
                }`}
              >
                {fileDetail.edit_status_reason}
                {fileDetail.can_edit && !editEnabled && " Pulsa «Habilitar edición» para desbloquear el editor."}
              </div>
            )}
          </div>

          {feedback && (
            <div
              className={`px-4 py-2 text-xs font-mono border-b ${
                feedback.ok
                  ? "border-green-800 bg-green-950/40 text-green-200"
                  : "border-red-800 bg-red-950/40 text-red-200"
              }`}
            >
              {feedback.text}
            </div>
          )}

          {showBackups && fileDetail && fileDetail.backups.length > 0 && (
            <div className="px-4 py-3 bg-zinc-950 border-b border-zinc-800 space-y-2 text-xs font-mono">
              <div className="text-zinc-300 font-bold">Respaldos automáticos en data/editor-backups/</div>
              <div className="flex flex-wrap gap-2">
                {fileDetail.backups.map((b) => (
                  <div
                    key={b.backup_id}
                    className="inline-flex items-center gap-2 px-2.5 py-1 rounded bg-zinc-900 border border-zinc-700 text-zinc-200"
                  >
                    <span>
                      {b.backup_id} ({new Date(b.created_at).toLocaleString("es-MX")})
                    </span>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleRestore(b.backup_id)}
                      className="px-2 py-0.5 rounded bg-cyan-700 hover:bg-cyan-600 text-white text-[10px] cursor-pointer"
                    >
                      Restaurar
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex-1 min-h-[480px]">
            <Editor
              height="100%"
              language={lang}
              value={draftContent}
              onChange={(val) => {
                if (editEnabled && typeof val === "string") {
                  setDraftContent(val);
                }
              }}
              theme="vs-dark"
              loading={
                <div className="p-4 text-xs font-mono text-zinc-400">
                  Cargando visor local de código…
                </div>
              }
              options={{
                readOnly: !(fileDetail?.can_edit && editEnabled),
                minimap: { enabled: false },
                fontSize: 13,
                lineNumbers: "on",
                padding: { top: 12 },
                automaticLayout: true,
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
