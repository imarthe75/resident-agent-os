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
- Todas las vistas están disponibles para cualquier usuario de la instalación
  local individual. El selector organiza la presentación; no es autenticación
  ni control de acceso. El uso compartido requiere autenticación y autorización
  apropiadas, incluida la protección de las API, y queda fuera de este alcance.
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
- [ ] Definir con los equipos fuentes autorizadas de ejecuciones QA y CI,
  entregables, responsables y bloqueos; preservar identificadores,
  procedencia, hora, permisos y caducidad.
- [ ] Implementar conectores por separado, con pruebas reales y sin transmitir
  código o datos confidenciales a proveedores no autorizados.
- [ ] Añadir detalle, filtros y enlaces por requisito solo donde existan
  relaciones verificadas. No inferir cobertura por la mera presencia de archivos.

## Fase 3: colaboración y seguridad
- [ ] Definir autenticación, permisos por rol y proyecto, auditoría de acciones
  y protección del acceso a la API antes de habilitar uso compartido o escritura.
- [ ] Diseñar la edición de decisiones, responsables, excepciones y aprobaciones
  con autorización y trazabilidad humana; no delegar aprobación al agente.

## Estado
Las vistas locales de fase 1 están implementadas, con errores visibles por
fuente. La navegación y las siete vistas se revisaron en Chromium con un
proyecto temporal; no se verificaron con datos de proyectos reales. Fases 2 y
3 dependen de fuentes y decisiones aún no definidas.
El reporte JUnit local muestra la fecha de modificación del archivo, no una
fecha de ejecución verificada. No está vinculado a CI ni identifica responsables.
Operaciones puede consultar bajo demanda el último pipeline de un proyecto
GitLab configurado; no cubre QA, responsables ni entregables. La lectura no
está verificada contra una instancia real y no añade autorización a la UI.
El 1-dic-2026 se comprobó sin credenciales que las dos instancias GitLab
configuradas usan HTTP y rechazan conexiones al puerto HTTPS 443. El conector
no envía tokens por HTTP a destinos remotos: requiere una URL HTTPS válida.

La suite aislada de Resident ejecutó 240 pruebas Python (15 omitidas, incluida
la integración SQL que se ejecutó por separado). En la última verificación, la
suite de interfaz ejecutó 43 pruebas: 42 pasaron y una se omitió por ausencia de
la skill de organización; incluyó el lector JUnit con su dependencia instalada
en un contenedor desechable. También pasaron lint, build y la E2E de guías
contextuales en Chromium. La consulta GitLab sigue sin validación contra una
instancia real.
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
