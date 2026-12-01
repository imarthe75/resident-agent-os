interface BuiltInDescription {
  source: string;
  spanish: string;
}

const BUILT_IN_DESCRIPTIONS: Record<string, BuiltInDescription> = {
  ECC_001: {
    source: "ECC Loop Limit: Stop after 3 failed attempts. Query memory.lessons for patterns before redesigning.",
    spanish: "Límite del bucle ECC: detente después de 3 intentos fallidos. Consulta memory.lessons para buscar patrones antes de rediseñar.",
  },
  LOCAL_001: {
    source: "Data Sovereignty: Prefer local service over external API (no cloud APIs for core operations).",
    spanish: "Soberanía de datos: prefiere un servicio local antes que una API externa (sin APIs en la nube para operaciones centrales).",
  },
  LOCAL_002: {
    source: "Graceful Degradation: If external service fails, continue with locally cached data.",
    spanish: "Degradación gradual: si falla el servicio externo, continúa con los datos almacenados en la caché local.",
  },
  CACHE_001: {
    source: "Semantic Cache: Check Valkey before expensive computation or LLM call (<5ms threshold).",
    spanish: "Caché semántica: consulta Valkey antes de un cálculo costoso o una llamada a un LLM (umbral de <5 ms).",
  },
  MEMORY_001: {
    source: "Long-term Memory: Store lessons learned to pgvector for future reference (importance-scored).",
    spanish: "Memoria a largo plazo: guarda las lecciones aprendidas en pgvector para consultarlas después, con una puntuación de importancia.",
  },
  SPEC_001: {
    source: "Contract-First: Reject code changes unless a valid spec contract exists in SPECS.md.",
    spanish: "Primero el contrato: rechaza cambios de código si no existe un contrato de especificación válido en SPECS.md.",
  },
  SPEC_002: {
    source: "Architecture Decision: Auto-create ADR when introducing new dependencies or altering infrastructure.",
    spanish: "Decisión de arquitectura: crea automáticamente un ADR al introducir dependencias nuevas o modificar la infraestructura.",
  },
  COGNITIVE_001: {
    source: "Cognitive Load: Proactively summarize file contents instead of reading massive files (Sweller theory).",
    spanish: "Carga cognitiva: resume de forma preventiva el contenido en vez de leer archivos enormes (teoría de Sweller).",
  },
  COGNITIVE_002: {
    source: "Context Efficiency: Reuse cached reasoning for identical queries within 5-minute window.",
    spanish: "Eficiencia de contexto: reutiliza el razonamiento en caché para consultas idénticas durante una ventana de 5 minutos.",
  },
  USABILITY_001: {
    source: "Nielsen H1: Ensure real-time visibility of system state with loaders, progress indicators.",
    spanish: "Nielsen H1: mantén visible el estado del sistema en tiempo real mediante indicadores de carga y progreso.",
  },
  USABILITY_002: {
    source: "Nielsen H2: Use familiar metaphors (file cabinets, dossiers) matching user's mental model.",
    spanish: "Nielsen H2: usa metáforas conocidas (archiveros, expedientes) que coincidan con el modelo mental de la persona usuaria.",
  },
  USABILITY_003: {
    source: "Nielsen H3: Provide cancel buttons and undo flows for user control and freedom.",
    spanish: "Nielsen H3: ofrece botones para cancelar y flujos para deshacer, de modo que la persona usuaria conserve el control.",
  },
  USABILITY_004: {
    source: "Nielsen H4: Enforce consistency and standards (use Civika design system, Outfit/Inter fonts).",
    spanish: "Nielsen H4: mantén la coherencia y los estándares (usa el sistema de diseño Civika y las tipografías Outfit/Inter).",
  },
  USABILITY_005: {
    source: "Nielsen H5: Validate user input early (file type, format) and disable invalid operations dynamically.",
    spanish: "Nielsen H5: valida pronto los datos ingresados (tipo y formato de archivo) y desactiva dinámicamente las operaciones no válidas.",
  },
  USABILITY_006: {
    source: "Nielsen H6: Show visual preview side-by-side with extracted metadata (recognition over recall).",
    spanish: "Nielsen H6: muestra una vista previa junto con los metadatos extraídos (reconocer en vez de recordar).",
  },
  USABILITY_007: {
    source: "Nielsen H7: Provide keyboard shortcuts and autocomplete for expert user efficiency.",
    spanish: "Nielsen H7: ofrece atajos de teclado y autocompletado para facilitar el trabajo eficiente de personas expertas.",
  },
  USABILITY_008: {
    source: "Nielsen H8: Keep dashboards clean with focused widgets, exclude unnecessary visual clutter.",
    spanish: "Nielsen H8: mantén los tableros despejados, con widgets enfocados y sin elementos visuales innecesarios.",
  },
  USABILITY_009: {
    source: "Nielsen H9: Show friendly error messages with explicit correction steps (not just 'Error 500').",
    spanish: "Nielsen H9: muestra mensajes de error claros y pasos concretos para corregirlos (no solo «Error 500»).",
  },
  USABILITY_010: {
    source: "Nielsen H10: Integrate help and documentation into the workflow (tooltips, guided tours).",
    spanish: "Nielsen H10: integra la ayuda y la documentación en el flujo de trabajo (consejos emergentes y recorridos guiados).",
  },
  ALGORITHM_001: {
    source: "Fast Heuristics: Use scoring rules and semantic proximity instead of heavy AI models for quick decisions.",
    spanish: "Heurísticas rápidas: usa reglas de puntuación y proximidad semántica en vez de modelos de IA pesados para tomar decisiones rápidas.",
  },
  ERROR_HYGIENE_001: {
    source: "Error Hygiene: Extract full error logs and compare semantically with pgvector lessons before retry.",
    spanish: "Higiene de errores: extrae los registros completos del error y compáralos semánticamente con las lecciones de pgvector antes de reintentar.",
  },
  DESIGN_DEBT_001: {
    source: "Code Quality: Mark over-engineering patterns for Ponytail audit (unused wrappers, premature abstractions).",
    spanish: "Calidad del código: marca patrones de sobreingeniería para la auditoría Ponytail (wrappers sin uso y abstracciones prematuras).",
  },
  DECISION_001: {
    source: "Typed decision: when the decision backend says a person is probably needed (P >= threshold), stop and ask instead of acting.",
    spanish: "Decisión tipada: si el motor de decisiones indica que probablemente se necesita a una persona (P ≥ el umbral), detente y pregunta en vez de actuar.",
  },
};

/** Translates only an unchanged built-in description; custom text is returned verbatim. */
export function localizeHeuristicDescription(id: string, description: string): string {
  const builtIn = BUILT_IN_DESCRIPTIONS[id];
  return builtIn?.source === description ? builtIn.spanish : description;
}
