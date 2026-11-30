"use client";

import Console from "@/components/Console";
import EditorPanel from "@/components/EditorPanel";
import HelpTooltip from "@/components/HelpTooltip";
import LiveTrace from "@/components/LiveTrace";

export default function EditorPage() {
  return (
    <div className="space-y-5 flex flex-col h-full">
      <div>
        <div className="flex items-center gap-2">
          <h1 className="text-lg font-bold text-zinc-100">Archivos del Espacio</h1>
          <HelpTooltip
            title="Archivos del Espacio (Edición segura + Solo lectura explícito)"
            text="Inspecciona y modifica directamente documentos de gobierno (.agent/, rules/, changes/ y DECISIONS/) usando Monaco Editor local. Cada archivo indica explícitamente si PUEDE MODIFICARSE o es SOLO LECTURA, exige desbloqueo manual, valida JSON/secretos y crea respaldo automático antes de guardar."
          />
        </div>
        <p className="text-xs text-zinc-400 mt-0.5">
          Consulta y edita de forma segura reglas, configuración del agente, especificaciones y ADRs; los archivos protegidos se muestran explícitamente como solo lectura.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 flex-1">
        <div className="lg:col-span-2">
          <EditorPanel />
        </div>
        <div>
          <LiveTrace />
        </div>
      </div>

      <div className="w-full">
        <Console />
      </div>
    </div>
  );
}
