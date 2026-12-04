# Plan: espacios de trabajo por rol

## Objetivo
Facilitar el trabajo conjunto de gestión, análisis, QA, DBA, seguridad,
operaciones y arquitectura con evidencia verificable del proyecto.

## Principios de aceptación
- Mostrar la fuente y, cuando exista, la fecha de cada resultado. Una lectura
  estática, un hallazgo y una prueba ejecutada no son equivalentes.
- Sin dato, conexión o ejecución: indicar «no disponible» o «no evaluado».
  No calcular avance ni cumplimiento con denominadores inventados.
- Reutilizar verificadores, especificaciones y reportes existentes; no ejecutar
  auditorías o cambios automáticamente al abrir una pantalla.
- El selector organiza la presentación; no es autenticación ni control de
  acceso. En OIDC, el servidor valida rol y proyecto en cada API. Esta versión
  se limita a una instalación por proyecto; el aislamiento multi-tenant general
  no forma parte del alcance implementado.
- La base genérica vive en resident-agent-os; una integración específica de
  organización debe ir en su capa y no incorporar información de clientes.

## Fase 1: vistas de evidencia local
- [x] Presentar las siete vistas en una navegación accesible, con enlaces a las
  pantallas existentes y errores visibles por fuente.
- [x] Gestión y análisis: especificaciones registradas, estado y requisitos
  detectados; próximos pasos textuales de la bitácora, sin deducir avance,
  responsables ni fechas de entrega.
- [x] QA: resultado de trazabilidad y aislamiento, distinguidos de una
  ejecución; conteos del reporte local JUnit cuando está disponible.
- [x] DBA: verificadores de diccionario, claves y auditoría; advertir que
  inspeccionan archivos y no certifican una base viva.
- [x] Seguridad: hallazgos de auditoría local y verificadores pertinentes, con
  fecha y alcance del reporte.
- [x] Operaciones: reporte de dependencias, sin afirmar estado de despliegues
  ni pipelines no conectados.
- [x] Arquitectura: ADR y especificaciones detectados, con enlace a su vista.
- [x] Pruebas para datos disponibles, ausentes y fallos; lint, build y revisión
  visual. Actualizar el manual.

## Fase 2: evidencia de ejecución e integraciones
- [x] Definir como fuente inicial autorizada JUnit local y GitLab CI autenticado
  con credencial protegida por proyecto; entregar solo metadatos y conteos.
- [x] Preservar el identificador de proyecto/pipeline, commit, rama, estado,
  fechas de ejecución y recepción, huella del XML, caducidad y procedencia
  declarada. Rechazar proyectos distintos al `ROS_PROJECT_ID` de la instalación.
- [x] Implementar el endpoint de ingesta JUnit, con resumen XML seguro,
  límite de tamaño, idempotencia, retención de 90 días y auditoría fail-closed.
- [x] Mostrar ejecuciones recibidas en QA con sus límites y procedencia.
- [x] Mantener el conector separado, con pruebas aisladas y sin transmitir
  código o datos confidenciales a proveedores externos.
- [x] Entregar `scripts/send_ci_junit.py` para transmitir el reporte del job desde
  `after_script`, con HTTPS remoto obligatorio por omisión y soporte opt-in de HTTP
  solo para red interna (`--allow-internal-http` / `ROS_CI_ALLOW_INTERNAL_HTTP=1`
  y `ROS_GITLAB_ALLOW_HTTP=1` restringidos a loopback, RFC 1918 y dominios internos),
  sin redirecciones y sin imprimir XML ni credenciales.
- [ ] Verificar el recorrido contra un GitLab real con un token de proyecto de prueba.
  La credencial demuestra quién envió los datos; no verifica por sí sola los metadatos
  contra GitLab.
- [ ] (Fase futura) Definir con los equipos otras fuentes autorizadas de QA/CI,
  entregables, responsables y bloqueos, así como filtros/enlaces por requisito.

## Fase 3: colaboración y seguridad
- [x] Implementar autenticación OIDC Authorization Code + PKCE, validación
  criptográfica de ID token, sesión firmada y cierre de sesión (pospuesto/deshabilitado
  por omisión en `v1.0.20` para uso local por proyecto).
- [x] Aplicar permisos Viewer/Editor/Admin en el proxy de API y restringir la
  sesión al proyecto configurado; registrar mutaciones y fallar cerrado si la
  bitácora encadenada no está disponible.
- [x] Mantener el modo local limitado a loopback como modo operativo por omisión
  de `docker-compose.yml` (`ROS_AUTH_MODE=local`).
- [ ] (Fase futura) Configurar y validar OIDC contra Authentik cuando se habilite
  un despliegue compartido.
- [ ] (Fase futura) Completar aislamiento multi-tenant si se decide compartir una
  instancia entre varios proyectos; el alcance cerrado de `v1.0.20` es una
  instalación por proyecto.
- [x] Pantalla propia para decisiones, excepciones y aprobaciones humanas
  (`/approvals` y `/api/approvals`, bitácora append-only encadenada SHA-256 en
  `.agent/approvals.jsonl` versionable en Git, con rechazo de aprobadores IA/bot,
  vencimiento obligatorio en excepciones, exportación Markdown e integración en
  `/roles`).

## Estado
Las fases 1–3 tienen implementación local para las siete vistas, autenticación
OIDC, autorización por rol/proyecto, auditoría de mutaciones e ingesta JUnit.
La integración real queda pendiente de credenciales/claims del IdP y de un job
GitLab del proyecto consumidor; no debe declararse habilitada en producción
hasta validar ambos recorridos.
Alcance operativo recomendado mientras se obtienen esas credenciales: una
instalación por proyecto; Authentik como IdP previsto, todavía no configurado ni
validado; JUnit como evidencia CI inicial. Las decisiones y aprobaciones siguen
siendo humanas en los sistemas actuales: esta UI aún no ofrece una pantalla para
editarlas. Estos supuestos no sustituyen la validación real.
El reporte JUnit local muestra la fecha de modificación del archivo, no una
fecha de ejecución verificada. Las ejecuciones CI recibidas tienen metadatos
autenticados por token, pero no se verifican independientemente contra GitLab ni
identifican responsables. Operaciones puede consultar bajo demanda el último
pipeline de un proyecto GitLab configurado.
El 1-dic-2026 se comprobó sin credenciales que las dos instancias GitLab
configuradas usan HTTP y rechazan conexiones al puerto HTTPS 443. El conector
no envía tokens por HTTP a destinos remotos: requiere una URL HTTPS válida.

El 4-dic-2026, la suite de Resident UI ejecutó 52 pruebas: 51 pasaron y una se
omitió porque la skill de organización no está en este workspace. También
pasaron `npm run lint` y `npm run build` (Next.js 16.4.6; 17/17 páginas
estáticas), en una copia desechable del repositorio con dependencias instaladas.
El emisor JUnit pasó 3/3 pruebas Python. No se modificaron artefactos de build
del repositorio. La consulta de pipeline y la ingesta siguen sin validación
contra una instancia GitLab real; OIDC tampoco se ha probado con el IdP real.
Estas comprobaciones locales no habilitan ni despliegan el servicio.
En memoria, una consulta fallida no muestra resultados anteriores como actuales
ni presenta el número de claves devueltas como el total de la base; esto se
comprobó en Chromium con respuestas simuladas.

## Ayuda contextual
- [x] Explicar las pestañas de `/studio`, cada operación y sus parámetros.
- [x] Explicar el selector de rol y el editor de ruteo.
- [x] Añadir guías a metodología, manuales, temas, asistente de redacción,
  editor de archivos, catálogo de capacidades, filtros de telemetría,
  auditoría, verificadores, flota, especificaciones, configuración, diagnóstico
  y memoria.
- [x] Revisar cada campo y acción de las demás pestañas y pantallas; añadir
  ayuda específica donde falte y comprobarla con teclado y navegador.
- [x] Advertir en la sincronización que aplicar puede sobrescribir archivos y
  que la comprobación enumera diferencias sin mostrar su contenido.
- [x] Aclarar que la auditoría local señala posibles hallazgos y no certifica
  el cumplimiento.
- [x] Añadir ayuda por color al editor de temas y advertir del envío de contexto
  al redactar con proveedores externos. Precisar los límites de los
  verificadores y del guardado de especificaciones.
- [x] Informar «NO EVALUADO» si no hay prompts que validar y rechazar fechas
  de revisión que no existen en el calendario.
- [x] Mostrar en español las descripciones heurísticas integradas intactas,
  sin reemplazar textos personalizados; comprobado en Chromium.

La revisión cubrió las pantallas y pestañas enumeradas en
`resident-ui/tests/e2e-usage-guides.mjs`: cada flujo ofrece una guía contextual
o ayuda junto al control; las operaciones dinámicas muestran la ayuda del
manifiesto. La E2E comprueba apertura de guías por teclado y tooltips
representativos. No afirma que se haya hecho una interacción manual con cada
control individual.

El constructor del kit utiliza la etiqueta de la base, no el árbol de trabajo.

## Comparación de skills existentes
- [x] Inventariar y comparar archivos de skills sin modificarlos; declarar la
  revisión de contenido y estándares como manual.
- [x] Preparar la inclusión obligatoria del comparador en el kit para la próxima
  etiqueta de Resident y comprobar la extracción desde una etiqueta temporal.
- El comparador está distribuido en Resident `v1.0.15` y en el kit basado en
  esa etiqueta; `v1.0.14` no lo contiene.

## Comentarios SQL
- Los comentarios de las tablas de memoria y de las tablas principales de
  auditoría se comprobaron en PostgreSQL desechable con pgvector.
- Las particiones mensuales reciben los comentarios al crearse. El instalador
  actualiza las particiones identificadas de una instalación con la huella
  anterior, preservando comentarios existentes; ante otras diferencias rechaza
  esa actualización acotada. Instalación limpia, actualización y partición
  futura probadas en PostgreSQL 18 y 19 desechables.
- No se ha aplicado a una base existente ni se ha probado la conversión de
  bitácoras antiguas sin particionar. La identificación de particiones combina
  esquema, nombre, propietario y trigger, pero no demuestra su procedencia.
