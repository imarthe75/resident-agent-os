import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { formatLocalDateTime } from "../src/lib/dateTime.ts";
import { readFrameworkVersion } from "../src/lib/agentData.ts";

test("formats UTC timestamps in the local timezone", () => {
  const previousTimezone = process.env.TZ;
  process.env.TZ = "America/Mexico_City";
  try {
    const formatted = formatLocalDateTime("2026-12-01T04:38:50.002Z");
    assert.match(formatted, /30\/11\/2026/);
    assert.match(formatted, /(22:38:50|10:38:50)/);
    assert.doesNotMatch(formatted, /2026-12-01T04:38:50/);
  } finally {
    if (previousTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = previousTimezone;
  }
});

test("reads the framework version from the canonical VERSION file", (t) => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "ros-version-"));
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }));
  fs.writeFileSync(path.join(workspace, "VERSION"), "1.0.14\n");

  assert.equal(readFrameworkVersion(workspace), "1.0.14");
});

test("reports no framework version when VERSION is missing", () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "ros-version-missing-"));
  try {
    assert.equal(readFrameworkVersion(workspace), null);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});
