import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { localizeHeuristicDescription } from "../src/lib/heuristicsLocalization.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const rules = JSON.parse(fs.readFileSync(path.join(root, ".agent/heuristics.json"), "utf8")).rules;

test("every unchanged built-in heuristic description is translated", () => {
  assert.equal(rules.length, 23);
  for (const rule of rules) {
    const translated = localizeHeuristicDescription(rule.id, rule.description);
    assert.notEqual(translated, rule.description, `${rule.id} should have a Spanish description`);
  }
});

test("customized descriptions and unknown rule IDs remain unchanged", () => {
  const original = rules.find((rule: { id: string }) => rule.id === "LOCAL_002");
  assert.equal(
    localizeHeuristicDescription(original.id, "Descripción personalizada por el proyecto."),
    "Descripción personalizada por el proyecto.",
  );
  assert.equal(
    localizeHeuristicDescription("CUSTOM_001", "Custom English rule description."),
    "Custom English rule description.",
  );
});
