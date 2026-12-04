import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  CI_EVIDENCE_RETENTION_DAYS,
  CiRunConflictError,
  isCiIngestTokenValid,
  readCiRuns,
  storeCiRun,
  summarizeJunitXml,
  validateCiRunInput,
} from "../src/lib/ciEvidence.ts";

const xml = `<?xml version="1.0"?>
<testsuites tests="3" failures="1" errors="0" skipped="1">
  <testsuite name="unit" tests="3" failures="1" errors="0" skipped="1">
    <testcase name="passes" />
    <testcase name="fails"><failure message="redacted" /></testcase>
    <testcase name="skips"><skipped /></testcase>
  </testsuite>
</testsuites>`;

function input(projectId = "group/project@main", junitXml = xml) {
  const started = Date.now() - 60_000;
  return {
    project_id: projectId,
    pipeline_id: "98765",
    commit_sha: "a".repeat(40),
    ref: "main",
    status: "success",
    created_at: new Date(started).toISOString(),
    finished_at: new Date(started + 30_000).toISOString(),
    junit_xml: junitXml,
  };
}

test("CI ingestion validates project provenance and authenticates tokens in constant time", () => {
  assert.equal(isCiIngestTokenValid("x".repeat(32), "x".repeat(32)), true);
  assert.equal(isCiIngestTokenValid("x".repeat(31), "x".repeat(32)), false);
  assert.equal(isCiIngestTokenValid(null, "x".repeat(32)), false);
  assert.equal(validateCiRunInput(input(), "group/project@main").pipelineId, "98765");
  assert.throws(() => validateCiRunInput(input("another/project"), "group/project@main"), /no coincide/);
  assert.throws(() => validateCiRunInput({ ...input(), pipeline_id: "../outside" }, "group/project@main"), /numérico/);
});

test("JUnit summary uses the secure parser and rejects external entities", () => {
  assert.deepEqual(summarizeJunitXml(xml), { total: 3, passed: 1, failed: 1, errors: 0, skipped: 1 });
  assert.throws(() => summarizeJunitXml("<!DOCTYPE x [<!ENTITY e SYSTEM 'file:///etc/passwd'>]><testsuite/>"), /declaraciones XML/);
  assert.throws(() => summarizeJunitXml("<testsuite tests='9'><testcase/></testsuite>"), /total declarado no coincide/);
});

test("CI run records are private, immutable, idempotent, and expire after retention", () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "resident-ci-test-"));
  const now = Date.now();
  try {
    const validated = validateCiRunInput(input(), "group/project@main");
    const counts = summarizeJunitXml(xml);
    const first = storeCiRun(dataDir, validated, counts, now);
    assert.equal(first.duplicate, false);
    assert.deepEqual(fs.statSync(path.join(dataDir, "ci-runs")).mode & 0o777, 0o700);
    const second = storeCiRun(dataDir, validated, counts, now + 1000);
    assert.equal(second.duplicate, true);
    assert.equal(second.run.received_at, first.run.received_at);
    assert.throws(() => storeCiRun(dataDir, {
      ...validated,
      junitXml: xml.replace("name=\"passes\"", "name=\"changed\""),
    }, counts, now + 2000), CiRunConflictError);
    assert.equal(readCiRuns(dataDir, validated.projectId, now).length, 1);
    assert.equal(readCiRuns(dataDir, validated.projectId, now + (CI_EVIDENCE_RETENTION_DAYS + 1) * 86_400_000).length, 0);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
