"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import HelpTooltip from "@/components/HelpTooltip";
import { useAgentStore } from "@/store/agentStore";

const NAV_ITEMS = [
  {
    name: "👥 Espacios por Rol",
    path: "/roles",
    helpTitle: "Espacios por Rol",
    helpText:
      "Consulta evidencia existente para gestión, análisis, QA, datos, seguridad, operaciones y arquitectura. El selector de rol no restringe el acceso.",
  },
  {
    name: "✓ Aprobaciones y Decisiones",
    path: "/approvals",
    helpTitle: "Aprobaciones y Decisiones Humanas",
    helpText:
      "Registra decisiones técnicas, excepciones de riesgo con vencimiento y aprobaciones humanas en .agent/approvals.jsonl (append-only, encadenado SHA-256 y versionable en Git).",
  },
  {
    name: "🤖 Núcleo del Agente",
    path: "/dashboard",
    helpTitle: "Núcleo del Agente",
    helpText:
      "Tablero principal: muestra las métricas y eventos disponibles. SIN_DATOS significa que no hay evidencia suficiente, no que todo esté correcto.",
  },
  {
    name: "🛰 Monitor de Flota",
    path: "/fleet",
    helpTitle: "Monitor de Flota",
    helpText:
      "Consulta los proyectos incluidos en el reporte de flota disponible y sus verificaciones. Un proyecto que no aparece no necesariamente fue revisado.",
  },
  {
    name: "🛡️ Compuertas y Verificadores",
    path: "/gates",
    helpTitle: "Compuertas y Verificadores",
    helpText:
      "Ejecuta y revisa las comprobaciones automáticas del código (UUIDs, seguridad, sin TODOs, observabilidad), las rutas públicas justificadas, las compuertas de etapa y la salud de dependencias.",
  },
  {
    name: "🔎 Auditoría Local",
    path: "/audit",
    helpTitle: "Auditoría Local (Micro-Centinela)",
    helpText:
      "Indica qué módulo, archivo y línea incumple estándares de Seguridad, Desarrollo/BD, Accesibilidad WCAG, Documentación y Manuales, CMMI v3.0, ISO 27001 y Estándares CASMARTS (si el kit está instalado).",
  },
  {
    name: "⚡ Acciones y Generadores",
    path: "/studio",
    helpTitle: "Acciones y Generadores de Skills",
    helpText:
      "Ejecuta skills y operaciones reales desde la interfaz: entregables de metodología (.docx), manuales de usuario, temas WCAG, auditorías Excel, mapa del codebase, validación de parches y borradores asistidos por IA.",
  },
  {
    name: "📚 Catálogo de Capacidades",
    path: "/capabilities",
    helpTitle: "Catálogo de Capacidades",
    helpText:
      "Explora y busca las Skills instaladas, los comandos slash (/spec, /review, /audit…) y las reglas automáticas por carpeta que conoce el agente en este proyecto.",
  },
  {
    name: "📝 Archivos del Espacio",
    path: "/editor",
    helpTitle: "Archivos del Espacio",
    helpText:
      "Inspecciona y modifica directamente los documentos permitidos (.agent/, rules/, changes/ y DECISIONS/) con indicador explícito de EDITABLE / SOLO LECTURA, respaldo automático y validación JSON/secretos.",
  },
  {
    name: "📜 Especificaciones",
    path: "/specs",
    helpTitle: "Especificaciones (SPECS.md)",
    helpText:
      "Contratos que describen qué debe construir el agente antes de tocar código. Aquí puedes revisar su estado (APROBADO o borrador) y editar .agent/SPECS.md de forma segura.",
  },
  {
    name: "🧠 Memoria Semántica",
    path: "/memory",
    helpTitle: "Memoria Semántica",
    helpText:
      "Muestra lo que el agente recuerda: su caché rápida temporal (Valkey) y sus recuerdos o lecciones guardadas a largo plazo (PostgreSQL + pgvector) filtrables por proyecto.",
  },
  {
    name: "🔍 Depuración y Reglas",
    path: "/debug",
    helpTitle: "Depuración y Reglas",
    helpText:
      "Diagnóstico técnico: comprueba si los servicios están listos (/api/health/ready), lista los errores recientes, evalúa los límites de alerta y muestra las reglas heurísticas activas.",
  },
  {
    name: "⚙️ Configuración",
    path: "/settings",
    helpTitle: "Configuración del Entorno e Integraciones",
    helpText:
      "Configura en caliente URL/token de Centinela, API keys de proveedores LLM (cifradas AES-256-GCM), endpoint de Playwright y telemetría OTLP, con pruebas de conexión en vivo.",
  },
];

export default function Sidebar() {
  const pathname = usePathname();
  const { services, frameworkVersion } = useAgentStore();
  const [role, setRole] = useState<"viewer" | "editor" | "admin" | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/auth/session", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return;
        const payload = await response.json() as { identity?: { role?: string } };
        if (payload.identity?.role === "viewer" || payload.identity?.role === "editor" || payload.identity?.role === "admin") {
          setRole(payload.identity.role);
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) console.error("[Sidebar] No se pudo consultar la sesión:", error);
      });
    return () => controller.abort();
  }, []);

  const visibleItems = NAV_ITEMS.filter((item) => {
    if (item.path === "/settings" || item.path === "/studio") return role === "admin";
    if (item.path === "/editor" || item.path === "/specs") return role === "editor" || role === "admin";
    return role !== null;
  });

  const renderService = (label: string, svc: typeof services.valkey) => {
    if (!svc) return <div className="text-zinc-400">{label}: comprobando…</div>;
    return (
      <div className={svc.connected ? "text-green-400" : "text-red-400"} title={svc.error || ""}>
        {label}: {svc.connected ? `activo (${svc.port})` : `desconectado (${svc.port})`}
      </div>
    );
  };

  return (
    <aside className="w-68 bg-zinc-900 border-r border-zinc-800 p-5 flex flex-col justify-between h-full shrink-0 overflow-y-auto">
      <div className="space-y-6">
        <div>
          <h2 className="text-xl font-black tracking-wider text-green-400">RESIDENT AGENT OS</h2>
          <p className="text-xs text-zinc-400 font-mono mt-1">
            {frameworkVersion ? `v${frameworkVersion}` : "versión no disponible"} · Observabilidad y Control
          </p>
        </div>
        <nav aria-label="Navegación principal" className="space-y-1">
          {visibleItems.map((item) => {
            const isActive = pathname === item.path;
            return (
              <div
                key={item.path}
                className={`rounded-lg transition-all duration-200 flex items-center justify-between pr-2 ${
                  isActive
                    ? "bg-green-600 text-white font-bold shadow-md shadow-green-900/30"
                    : "text-zinc-300 hover:text-white hover:bg-zinc-800"
                }`}
              >
                <Link href={item.path} className="flex-1 p-3 text-sm font-medium truncate">
                  {item.name}
                </Link>
                <HelpTooltip title={item.helpTitle} text={item.helpText} />
              </div>
            );
          })}
        </nav>
      </div>
      <div className="bg-zinc-950 p-4 rounded-lg border border-zinc-800 text-xs font-mono space-y-1.5">
        <div className="flex items-center justify-between text-zinc-300">
          <span>Entorno: Local Soberano</span>
          <HelpTooltip
            title="Entorno Local Soberano"
            text="Esta interfaz consulta los servicios configurados. Algunos proveedores o integraciones pueden ser externos: revisa la configuración y las políticas de datos antes de enviar información. Verde indica conexión; rojo indica que falló la comprobación."
            preferSide="top"
          />
        </div>
        {renderService("Valkey", services.valkey)}
        {renderService("PostgreSQL", services.postgres)}
      </div>
    </aside>
  );
}
