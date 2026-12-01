import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { formatLocalDateTime, formatLocalTime } from "../src/lib/dateTime.ts";
import { readFrameworkVersion } from "../src/lib/agentData.ts";

test("formats UTC timestamps in the local timezone", () => {
  const previousTimezone = process.env.TZ;
  process.env.TZ = "America/Mexico_City";
  try {
    const formatted = formatLocalDateTime("2026-12-01T04:38:50.002Z");
    assert.match(formatted, /30\/11\/2026/);
    assert.match(formatted, /(22:38:50|10:38:50)/);
    assert.doesNotMatch(formatted, /2026-12-01T04:38:50/);
    assert.match(formatLocalTime("2026-12-01T04:38:50.002Z"), /22:38:50/);
    assert.equal(formatLocalTime("no es fecha"), "hora inválida");
  } finally {
    if (previousTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = previousTimezone;
  }
});

test("reads the installed framework version, not the project's VERSION", (t) => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "ros-version-"));
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }));
  fs.mkdirSync(path.join(workspace, "agent"));
  fs.writeFileSync(path.join(workspace, "agent", "version.py"), '__version__ = "1.0.14"\n');
  fs.writeFileSync(path.join(workspace, "VERSION"), "9.2.0\n");

  assert.equal(readFrameworkVersion(workspace), "1.0.14");
  fs.unlinkSync(path.join(workspace, "VERSION"));
  assert.equal(readFrameworkVersion(workspace), "1.0.14");
});

test("never treats a project VERSION as the framework version", () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "ros-version-missing-"));
  try {
    fs.writeFileSync(path.join(workspace, "VERSION"), "9.2.0\n");
    assert.equal(readFrameworkVersion(workspace), null);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});
