import { Suspense } from "react";
import SkillsStudioPanel from "@/components/SkillsStudioPanel";

export default function StudioPage() {
  return (
    <Suspense
      fallback={
        <div className="p-6 bg-zinc-900 border border-zinc-800 rounded-lg text-xs font-mono text-zinc-400">
          Cargando Acciones y Generadores…
        </div>
      }
    >
      <SkillsStudioPanel />
    </Suspense>
  );
}
