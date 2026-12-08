"use client";

import { useState } from "react";
import DebugPanel from "@/components/DebugPanel";
import SettingsPanel from "@/components/SettingsPanel";

export default function SettingsPage() {
  const [tab, setTab] = useState<"config" | "diagnostics">("config");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 border-b border-zinc-800 pb-3" role="tablist" aria-label="Secciones de configuración">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "config"}
          onClick={() => setTab("config")}
          className={`px-3.5 py-2 rounded-lg text-xs font-mono font-bold transition-colors cursor-pointer ${
            tab === "config"
              ? "bg-green-600 text-white"
              : "bg-zinc-900 text-zinc-300 hover:bg-zinc-800 border border-zinc-800"
          }`}
        >
          ⚙️ Configuración e Integraciones
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "diagnostics"}
          onClick={() => setTab("diagnostics")}
          className={`px-3.5 py-2 rounded-lg text-xs font-mono font-bold transition-colors cursor-pointer ${
            tab === "diagnostics"
              ? "bg-green-600 text-white"
              : "bg-zinc-900 text-zinc-300 hover:bg-zinc-800 border border-zinc-800"
          }`}
        >
          🔍 Diagnóstico y Salud del Entorno
        </button>
      </div>

      {tab === "config" ? <SettingsPanel /> : <DebugPanel />}
    </div>
  );
}
