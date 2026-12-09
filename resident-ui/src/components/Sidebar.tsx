"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import HelpTooltip from "@/components/HelpTooltip";
import { useAgentStore } from "@/store/agentStore";

interface NavItem {
  name: string;
  path: string;
  helpTitle: string;
  helpText: string;
}

const PRIMARY_NAV_ITEMS: NavItem[] = [
  {
    name: "👥 Espacios por Rol",
    path: "/roles",
    helpTitle: "Espacios por Rol",
    helpText:
      "Consulta evidencia existente para gestión, análisis, QA, datos, seguridad, operaciones y arquitectura.",
  },
  {
    name: "🔎 Auditoría Local",
    path: "/audit",
    helpTitle: "Auditoría Local (Micro-Centinela)",
    helpText:
      "Indica qué módulo, archivo y línea incumple estándares de Seguridad, Desarrollo/BD, Accesibilidad WCAG, Documentación y Manuales, CMMI v3.0, ISO 27001 y la metodología de entrega del proyecto.",
  },
  {
    name: "⚡ Acciones y Generadores",
    path: "/studio",
    helpTitle: "Acciones, Generadores y Catálogo",
    helpText:
      "Ejecuta skills reales desde la interfaz (entregables .docx, manuales de usuario, temas WCAG, auditorías Excel) y consulta el catálogo de capacidades instaladas.",
  },
  {
    name: "✓ Aprobaciones y Decisiones",
    path: "/approvals",
    helpTitle: "Aprobaciones y Decisiones Humanas",
    helpText:
      "Registra decisiones técnicas, excepciones de riesgo con vencimiento y aprobaciones humanas en .agent/approvals.jsonl (append-only, encadenado SHA-256 y versionable en Git).",
  },
  {
    name: "📜 Especificaciones",
    path: "/specs",
    helpTitle: "Especificaciones (SPECS.md)",
    helpText:
      "Contratos que describen qué debe construir el agente antes de tocar código. Revisa su estado (APROBADO o borrador) y edita .agent/SPECS.md de forma segura.",
  },
  {
    name: "🧠 Memoria del Proyecto",
    path: "/memory",
    helpTitle: "Memoria del Proyecto",
    helpText:
      "Guarda y busca lecciones, decisiones y resúmenes de sesión en PostgreSQL (Full-Text Search en español siempre activo sin LLM/Ollama, más pgvector opcional y caché Valkey).",
  },
];

const ADVANCED_NAV_ITEMS: NavItem[] = [
  {
    name: "🛡️ Compuertas y Verificadores",
    path: "/gates",
    helpTitle: "Compuertas y Verificadores",
    helpText:
      "Comprobaciones automáticas detalladas del repositorio, rutas públicas justificadas, compuertas de etapa y salud de dependencias.",
  },
  {
    name: "📚 Catálogo de Capacidades",
    path: "/capabilities",
    helpTitle: "Catálogo de Capacidades",
    helpText:
      "Referencia de Skills instaladas, comandos slash (/spec, /review, /audit…) y reglas automáticas por carpeta (también disponible dentro de Acciones y Generadores).",
  },
  {
    name: "📝 Archivos del Espacio",
    path: "/editor",
    helpTitle: "Archivos del Espacio",
    helpText:
      "Inspecciona y modifica documentos permitidos (.agent/, rules/, changes/ y DECISIONS/) desde el navegador cuando no usas tu IDE.",
  },
  {
    name: "🤖 Núcleo del Agente",
    path: "/dashboard",
    helpTitle: "Núcleo del Agente (Telemetría interna)",
    helpText:
      "Métricas internas del ciclo cognitivo y eventos de telemetría del agente. Útil para depurar el rendimiento del propio agente.",
  },
  {
    name: "🛰 Monitor de Flota",
    path: "/fleet",
    helpTitle: "Monitor de Flota (Multi-proyecto)",
    helpText:
      "Vista agregada cuando operas un Hub con múltiples repositorios registrados mediante ros fleet.",
  },
];

const SETTINGS_NAV_ITEM: NavItem = {
  name: "⚙️ Configuración y Diagnóstico",
  path: "/settings",
  helpTitle: "Configuración e Integraciones + Diagnóstico",
  helpText:
    "Configura Centinela, GitLab, llaves LLM (cifradas AES-256-GCM) y consulta el diagnóstico del entorno (/api/health/ready, errores recientes y heurísticas).",
};

export default function Sidebar() {
  const pathname = usePathname();
  const { services, frameworkVersion } = useAgentStore();
  const [role, setRole] = useState<"viewer" | "editor" | "admin" | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);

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

  const canSee = (item: NavItem) => {
    if (item.path === "/settings" || item.path === "/studio") return role === "admin";
    if (item.path === "/editor" || item.path === "/specs") return role === "editor" || role === "admin";
    return role !== null;
  };

  const visiblePrimary = PRIMARY_NAV_ITEMS.filter(canSee);
  const visibleAdvanced = ADVANCED_NAV_ITEMS.filter(canSee);
  const showSettings = canSee(SETTINGS_NAV_ITEM);
  const isAdvancedRoute = visibleAdvanced.some((item) => pathname === item.path);
  const isAdvancedExpanded = advancedOpen || isAdvancedRoute;

  const renderNavItem = (item: NavItem, compact = false) => {
    const isActive = pathname === item.path || (item.path === "/settings" && pathname === "/debug");
    return (
      <div
        key={item.path}
        className={`rounded-lg transition-all duration-200 flex items-center justify-between pr-2 ${
          isActive
            ? "bg-green-600 text-white font-bold shadow-md shadow-green-900/30"
            : "text-zinc-300 hover:text-white hover:bg-zinc-800"
        }`}
      >
        <Link href={item.path} className={`flex-1 ${compact ? "px-3 py-2 text-xs" : "p-2.5 text-sm"} font-medium truncate`}>
          {item.name}
        </Link>
        <HelpTooltip title={item.helpTitle} text={item.helpText} />
      </div>
    );
  };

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
      <div className="space-y-5">
        <div>
          <h2 className="text-xl font-black tracking-wider text-green-400">RESIDENT AGENT OS</h2>
          <p className="text-xs text-zinc-400 font-mono mt-1">
            {frameworkVersion ? `v${frameworkVersion}` : "versión no disponible"} · Control de Proyecto
          </p>
        </div>
        <nav aria-label="Navegación principal" className="space-y-1">
          {visiblePrimary.map((item) => renderNavItem(item))}

          {visibleAdvanced.length > 0 && (
            <div className="pt-3 mt-3 border-t border-zinc-800 space-y-1">
              <button
                type="button"
                onClick={() => setAdvancedOpen((prev) => !prev)}
                aria-expanded={isAdvancedExpanded}
                className="w-full flex items-center justify-between px-2.5 py-2 text-xs font-mono uppercase tracking-wider text-zinc-400 hover:text-zinc-200 rounded-lg hover:bg-zinc-800/60 cursor-pointer"
              >
                <span>🔧 Herramientas avanzadas ({visibleAdvanced.length})</span>
                <span>{isAdvancedExpanded ? "▾" : "▸"}</span>
              </button>
              {isAdvancedExpanded && (
                <div className="space-y-1 pl-1">
                  {visibleAdvanced.map((item) => renderNavItem(item, true))}
                </div>
              )}
            </div>
          )}

          {showSettings && (
            <div className="pt-3 mt-3 border-t border-zinc-800">
              {renderNavItem(SETTINGS_NAV_ITEM)}
            </div>
          )}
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
