"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { formatLocalDateTime } from "@/lib/dateTime";
import type { RoleView } from "@/lib/roleEvidence";
import HelpTooltip from "@/components/HelpTooltip";
import UsageGuide from "@/components/UsageGuide";

export default function RoleEvidencePanel() {
  const [views, setViews] = useState<RoleView[] | null>(null);
  const [selected, setSelected] = useState("gestion");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/role-evidence", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const payload: { views: RoleView[] } = await response.json();
        setViews(payload.views);
      } catch (err) {
        if (controller.signal.aborted) return;
        console.error("[RoleEvidencePanel] Failed to load evidence:", err);
        setError("No se pudo cargar la evidencia. Revisa el servidor e inténtalo de nuevo.");
      }
    }
    void load();
    return () => controller.abort();
  }, []);

  const view = views?.find((item) => item.id === selected);
  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-xl font-bold">Espacios de trabajo por rol</h1>
        <p className="text-sm text-zinc-400 mt-1">
          Evidencia disponible en este proyecto. El selector organiza la vista; los permisos de acceso
          se aplican por separado en la sesión y en las API.
        </p>
        <UsageGuide title="Cómo interpretar la evidencia por rol" steps={[
          "Elige una vista para ordenar la evidencia relevante; no cambia permisos ni ejecuta auditorías.",
          "Cada sección indica su archivo fuente, fecha si está disponible y los límites de lo que ese dato demuestra.",
          "«Sin registros disponibles» o «NO EVALUADO» no significa que la comprobación haya pasado ni que el proyecto esté libre de riesgos.",
          "Usa «Abrir vista detallada» para consultar el reporte o documento fuente en su pantalla correspondiente.",
        ]} />
      </header>
      {error && <p role="alert" className="text-red-300">{error}</p>}
      {!views && !error && <p role="status" className="text-zinc-400">Cargando evidencia…</p>}
      {views && (
        <>
          <div className="flex items-center gap-2"><label htmlFor="role-view" className="text-sm text-zinc-300">Vista de trabajo</label><HelpTooltip title="Vista de trabajo" text="Selecciona la evidencia relevante para cada función. La autorización se aplica por separado en la sesión y en las API." /></div>
          <select id="role-view" aria-label="Vista de trabajo" value={selected} onChange={(event) => setSelected(event.target.value)} className="bg-zinc-900 border border-zinc-600 rounded p-2 text-sm text-white">
            {views.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select>
          {view && (
            <section aria-labelledby="role-title" className="space-y-4">
              <h2 id="role-title" className="text-lg font-semibold">{view.title}</h2>
              <p className="text-sm text-zinc-400">{view.description}</p>
              {view.sections.map((section) => (
                <article key={section.title} className="border border-zinc-700 bg-zinc-900 rounded-lg p-4 space-y-3">
                  <h3 className="font-semibold">{section.title}</h3>
                  <p className="text-xs text-zinc-400">Fuente: {section.source} · {section.generatedAt ? `Fecha de referencia: ${formatLocalDateTime(section.generatedAt)}` : "Sin fecha de referencia"}</p>
                  <p className="text-sm text-zinc-300">{section.notice}</p>
                  {section.items.length ? (
                    <ul className="space-y-2">
                      {section.items.map((item, index) => <li key={`${item.label}-${index}`} className="text-sm border-t border-zinc-800 pt-2"><strong>{item.label}</strong><p className="text-zinc-400 break-words">{item.detail}</p></li>)}
                    </ul>
                  ) : <p className="text-sm text-zinc-400">Sin registros disponibles en esta fuente.</p>}
                  {section.href && <Link href={section.href} className="inline-block text-sm text-green-300 underline">Abrir vista detallada</Link>}
                </article>
              ))}
            </section>
          )}
        </>
      )}
    </div>
  );
}
