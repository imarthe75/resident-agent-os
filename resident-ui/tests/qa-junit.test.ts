import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { readJUnitReport } from "../src/lib/qaJUnit.ts";

test("reports actual JUnit cases without exposing their output", (t) => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "ros-junit-"));
  t.after(() => fs.rmSync(data, { recursive: true, force: true }));
  assert.deepEqual(readJUnitReport(data), { available: false });
  fs.mkdirSync(path.join(data, "qa"));
  fs.writeFileSync(path.join(data, "qa", "junit.xml"), `<testsuites tests="4"><testsuite>
    <testcase name="ok" /><testcase name="fail"><failure>detail</failure></testcase>
    <testcase name="error"><error /></testcase><testcase name="skip"><skipped /></testcase>
  </testsuite></testsuites>`);
  fs.utimesSync(path.join(data, "qa", "junit.xml"), 1700000000, 1700000000);
  const report = readJUnitReport(data);
  assert.equal(report.file_modified_at && Date.parse(report.file_modified_at), 1700000000000);
  const { file_modified_at: modifiedAt, ...counts } = report;
  assert.ok(modifiedAt);
  assert.deepEqual(counts, { available: true, total: 4, passed: 1, failed: 1, errors: 1, skipped: 1 });
});

test("rejects incomplete, malicious and outside-directory reports", (t) => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "ros-junit-"));
  t.after(() => fs.rmSync(data, { recursive: true, force: true }));
  fs.mkdirSync(path.join(data, "qa"));
  const report = path.join(data, "qa", "junit.xml");
  fs.writeFileSync(report, '<testsuite tests="3"><testcase /></testsuite>');
  assert.throws(() => readJUnitReport(data), /total declarado/);
  fs.writeFileSync(report, '<!DOCTYPE testsuite><testsuite />');
  assert.throws(() => readJUnitReport(data), /declaraciones XML/);
  fs.unlinkSync(report);
  fs.symlinkSync("/etc/passwd", report);
  assert.throws(() => readJUnitReport(data), /directorio de datos/);
});
