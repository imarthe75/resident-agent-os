/**
 * Verifies the contextual guides with a local Resident UI and Chromium.
 * BASE_URL=http://127.0.0.1:3000 node tests/e2e-usage-guides.mjs
 */
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const baseUrl = process.env.BASE_URL;
if (!baseUrl) throw new Error("Indica BASE_URL de una instancia de pruebas aislada.");

const origin = new URL(baseUrl).origin;
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  );
  await page.route("**/api/state", (route) => route.fulfill({
    json: {
      heuristics: [
        {
          id: "LOCAL_002",
          category: "local_first",
          priority: 3,
          action: "use_fallback_cache",
          description: "Graceful Degradation: If external service fails, continue with locally cached data.",
        },
        {
          id: "CUSTOM_001",
          category: "custom",
          priority: 1,
          action: "custom",
          description: "Custom English rule description.",
        },
      ],
      profile: {},
      events: [],
      summary: null,
      evaluation: null,
      services: { valkey: null, postgres: null },
    },
  }));
  const assertGuide = async (title) => {
    const summary = page.getByText(title, { exact: true });
    await summary.waitFor();
    await summary.focus();
    await page.keyboard.press("Enter");
    assert.ok(await summary.locator("..").locator("li").first().isVisible(), title);
    console.log(`PASS ${title}`);
  };

  for (const [route, title] of [
    ["/editor", "Cómo usar el editor y sus opciones"],
    ["/capabilities", "Cómo buscar y usar las capacidades"],
    ["/dashboard", "Opciones de telemetría"],
    ["/audit", "Cómo ejecutar y consultar la auditoría"],
    ["/gates", "Cómo usar los verificadores"],
    ["/fleet", "Cómo consultar el reporte de flota"],
    ["/specs", "Cómo consultar y editar especificaciones"],
    ["/settings", "Cómo modificar y comprobar la configuración"],
    ["/debug", "Cómo usar el diagnóstico"],
    ["/memory", "Cómo consultar la memoria"],
  ]) {
    await page.goto(`${origin}${route}`);
    await assertGuide(title);
    if (route === "/audit") {
      await page.getByText("¿Cómo ejecuto la Auditoría Local (Micro-Centinela)?").waitFor();
      assert.equal(await page.getByText("Hallazgos Totales", { exact: true }).count(), 0);
    }
    if (route === "/gates") {
      await page.getByText("¿Cómo genero el reporte de verificadores?").waitFor();
      assert.equal(await page.getByText("CUMPLE", { exact: true }).count(), 0);
    }
  }
  await page.route("**/api/verifiers", (route) => route.fulfill({
    json: {
      available: true, runner_available: true, generated_at: null, with_network: false,
      counts: { total: 1, cumple: 1, no_cumple: 0, no_evaluado: 0 },
      results: [{ verifier: "tests_isolated", status: "CUMPLE", method: "heuristic", detail: [], checked: 1 }],
      public_routes: { exists: false, path: "", entries: [] }, gates: [], command: "",
    },
  }));
  await page.goto(`${origin}/gates`);
  for (const [name, text] of [
    ["Compuertas y Verificadores", "solo se bloquea automáticamente"],
    ["Pruebas aisladas (tests_isolated)", "no ejecuta las pruebas"],
  ]) {
    await page.getByRole("main").getByRole("button", { name: `Ayuda sobre ${name}` }).click();
    await page.getByRole("tooltip").getByText(text).waitFor();
    await page.keyboard.press("Escape");
  }
  console.log("PASS límites de verificadores y bloqueo de entrega");
  await page.goto(`${origin}/studio`);
  for (const [tab, title] of [
    ["Metodología", "Requisitos y opciones de metodología"],
    ["Manuales", "Requisitos y opciones del manual"],
    ["Temas WCAG", "Cómo configurar y generar el tema"],
    ["Artefactos", "Cómo revisar y descargar resultados"],
  ]) {
    await page.getByRole("button", { name: new RegExp(tab) }).first().click();
    await assertGuide(title);
  }
  await page.getByRole("button", { name: /Temas WCAG/ }).first().click();
  for (const name of ["primario", "secundario", "superficie", "exito", "advertencia", "error", "info"]) {
    const help = page.getByRole("button", { name: `Ayuda sobre Color ${name}` });
    await help.focus();
    await page.keyboard.press("Enter");
    const tooltip = page.getByRole("tooltip");
    assert.ok((await tooltip.innerText()).length > name.length, name);
    await page.keyboard.press("Escape");
  }
  console.log("PASS ayuda por teclado para los siete colores del tema");
  await page.getByRole("button", { name: /Metodología/ }).first().click();
  await page.getByRole("button", { name: /Abrir asistente IA/ }).first().click();
  await page.getByText(/Redactar con un proveedor externo puede enviarle el contexto y las notas/).waitFor();
  console.log("PASS aviso de privacidad del asistente");
  await page.getByRole("button", { name: /Seguridad y Excel/i }).first().click();
  await page.getByText("Identifica el sistema en el libro de triage; usa un nombre que puedas compartir en el reporte.").waitFor();
  assert.ok(await page.getByLabel("Título del sistema", { exact: true }).isVisible());
  console.log("PASS ayuda del título del sistema");
  await page.getByRole("button", { name: /Operación/i }).first().click();
  await page.getByText(/Aplicar puede sobrescribir archivos existentes en \.claude\//).waitFor();
  console.log("PASS advertencia visible antes de sincronizar skills");
  await page.goto(`${origin}/roles`);
  await assertGuide("Cómo interpretar la evidencia por rol");
  await page.getByText("«Sin registros disponibles» o «NO EVALUADO» no significa que la comprobación haya pasado ni que el proyecto esté libre de riesgos.").waitFor();
  const selector = page.getByLabel("Vista de trabajo", { exact: true });
  await selector.waitFor();
  for (const [id, title] of [
    ["gestion", "Gestión del proyecto"],
    ["analisis", "Análisis funcional"],
    ["qa", "Pruebas y QA"],
    ["dba", "Datos y migraciones"],
    ["seguridad", "Seguridad"],
    ["operaciones", "Entrega y operación"],
    ["arquitectura", "Arquitectura"],
  ]) {
    await selector.selectOption(id);
    assert.ok(await page.getByRole("heading", { name: title, exact: true }).isVisible(), title);
    if (id === "operaciones") {
      await page.getByText("No configurado. No se consultó ningún servicio.", { exact: true }).waitFor();
    }
    console.log(`PASS vista ${title}`);
  }

  await page.route("**/api/routing", (route) => route.fulfill({
    json: {
      available: true,
      error: null,
      admin_token_required: true,
      default_tier: "balanced",
      agents: [],
      tiers: { balanced: { providers: { openai: "gpt-test" } } },
    },
  }));
  await page.goto(`${origin}/debug`);
  await assertGuide("Cómo editar el ruteo de modelos");
  await page.getByText(
    "Degradación gradual: si falla el servicio externo, continúa con los datos almacenados en la caché local.",
    { exact: true },
  ).waitFor();
  await page.getByText("Custom English rule description.", { exact: true }).waitFor();
  console.log("PASS traducción limitada a descripciones integradas sin modificar");
  await page.getByLabel("Modelo", { exact: true }).selectOption("__custom__");
  for (const [label, expected] of [
    ["Identificador exacto", "no se valida contra el servicio"],
    ["Token de administración", "Se envía en la solicitud"],
    ["Guardar modelo", "No prueba la conexión ni la disponibilidad del modelo"],
  ]) {
    await page.getByRole("button", { name: `Ayuda sobre ${label}` }).click();
    await page.getByRole("tooltip").getByText(expected).waitFor();
    console.log(`PASS ayuda contextual ${label}`);
  }

  await page.route("**/api/state", (route) => route.fulfill({
    json: { services: { valkey: { connected: true, host: "test", port: 6379 }, postgres: { connected: true } } },
  }));
  await page.route("**/api/memory*", (route) => route.fulfill({
    json: {
      valkey: { error: "Consulta fallida", keys: [{ key: "stale-key", status: "active" }], dbsize: null },
      postgres: { error: "Consulta fallida", memories: [{ id: "1", content: "stale-memory" }] },
    },
  }));
  await page.goto(`${origin}/memory`);
  await page.getByText("No se pudo consultar la memoria; su contenido es desconocido.").waitFor();
  await page.getByText("No se pudo consultar la caché; sus claves son desconocidas.").waitFor();
  await page.getByText(/claves totales: no disponible/).waitFor();
  assert.equal(await page.getByText("stale-key", { exact: true }).count(), 0);
  assert.equal(await page.getByText("stale-memory", { exact: true }).count(), 0);
  console.log("PASS memoria con errores no presenta datos antiguos ni totales inventados");
} finally {
  await browser.close();
}
