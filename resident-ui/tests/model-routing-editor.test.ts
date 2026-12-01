import assert from "node:assert/strict";
import test from "node:test";
import { updateRoutingModel } from "../src/lib/modelRoutingEditor.ts";

test("updates only the chosen existing model and preserves the routing document", () => {
  const source = { default_tier: "fast", tiers: { fast: { providers: { claude: "haiku", gemini: "flash" } } }, agents: { planner: { tier: "fast" } } };
  const result = JSON.parse(updateRoutingModel(JSON.stringify(source), "fast", "claude", "haiku", "sonnet"));
  assert.deepEqual(result, { ...source, tiers: { fast: { providers: { claude: "sonnet", gemini: "flash" } } } });
});

test("rejects stale changes, unknown mappings and unsafe model identifiers", () => {
  const source = '{"tiers":{"fast":{"providers":{"claude":"haiku"}}}}';
  assert.throws(() => updateRoutingModel(source, "fast", "claude", "sonnet", "opus"), /cambió/);
  assert.throws(() => updateRoutingModel(source, "fast", "__proto__", "", "opus"), /inexistente/);
  assert.throws(() => updateRoutingModel(source, "fast", "claude", "haiku", "opus\nmodel: evil"), /inválido/);
});
