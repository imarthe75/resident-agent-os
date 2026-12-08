"use client";

import { Suspense, useState } from "react";
import CapabilitiesPanel from "@/components/CapabilitiesPanel";
import SkillsStudioPanel from "@/components/SkillsStudioPanel";

export default function StudioPage() {
  const [tab, setTab] = useState<"actions" | "capabilities">("actions");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 border-b border-zinc-800 pb-3" role="tablist" aria-label="Secciones de estudio y capacidades">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "actions"}
          onClick={() => setTab("actions")}
          className={`px-3.5 py-2 rounded-lg text-xs font-mono font-bold transition-colors cursor-pointer ${
            tab === "actions"
              ? "bg-green-600 text-white"
              : "bg-zinc-900 text-zinc-300 hover:bg-zinc-800 border border-zinc-800"
          }`}
        >
          ⚡ Acciones y Generadores
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "capabilities"}
          onClick={() => setTab("capabilities")}
          className={`px-3.5 py-2 rounded-lg text-xs font-mono font-bold transition-colors cursor-pointer ${
            tab === "capabilities"
              ? "bg-green-600 text-white"
              : "bg-zinc-900 text-zinc-300 hover:bg-zinc-800 border border-zinc-800"
          }`}
        >
          📚 Catálogo de Capacidades
        </button>
      </div>

      {tab === "actions" ? (
        <Suspense
          fallback={
            <div className="p-6 bg-zinc-900 border border-zinc-800 rounded-lg text-xs font-mono text-zinc-400">
              Cargando Acciones y Generadores…
            </div>
          }
        >
          <SkillsStudioPanel />
        </Suspense>
      ) : (
        <CapabilitiesPanel />
      )}
    </div>
  );
}
