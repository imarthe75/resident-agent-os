import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { readGitlabPipeline } from "../src/lib/gitlabPipeline.ts";

test("GitLab requires an explicitly configured project and secure remote URL", async () => {
  assert.deepEqual(await readGitlabPipeline({}), { state: "not_configured" });
  assert.deepEqual(await readGitlabPipeline({ ROS_GITLAB_URL: "https://git.example" }), { state: "invalid_config" });
  assert.deepEqual(await readGitlabPipeline({
    ROS_GITLAB_URL: "http://git.example", ROS_GITLAB_PROJECT_ID: "12", ROS_GITLAB_TOKEN: "test-token",
  }), { state: "invalid_config" });
  assert.deepEqual(await readGitlabPipeline({
    ROS_GITLAB_URL: "http://localhost", ROS_GITLAB_PROJECT_ID: "12", ROS_GITLAB_TOKEN: "test-token",
  }), { state: "invalid_config" });
  assert.deepEqual(await readGitlabPipeline({
    ROS_GITLAB_URL: "http://127.0.0.1:99", ROS_GITLAB_PROJECT_ID: "12", ROS_GITLAB_TOKEN: "test-token\r\ninjected",
  }), { state: "invalid_config" });
});

test("reads actual GitLab-shaped responses and refuses redirects", async (t) => {
  let destinationCalls = 0;
  const destination = http.createServer((_req, res) => { destinationCalls++; res.end("[]"); });
  await new Promise<void>((resolve) => destination.listen(0, "127.0.0.1", resolve));
  t.after(() => destination.close());
  const destinationAddress = destination.address();
  assert.ok(destinationAddress && typeof destinationAddress !== "string");
  let mode = "pipeline";
  const server = http.createServer((req, res) => {
    assert.equal(req.url, "/git/api/v4/projects/12/pipelines?per_page=1");
    assert.equal(req.headers["private-token"], "test-token");
    if (mode === "redirect") {
      res.writeHead(302, { location: `http://127.0.0.1:${destinationAddress.port}/` }).end();
    } else if (mode === "error") {
      res.writeHead(403).end();
    } else if (mode === "empty") {
      res.end("[]");
    } else if (mode === "invalid_json") {
      res.end("sensitive-example-not-json");
    } else {
      res.end(JSON.stringify([{ id: 45, status: "failed", ref: "main", created_at: "2026-12-01T10:00:00Z" }]));
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const env = {
    ROS_GITLAB_URL: `http://127.0.0.1:${address.port}/git`,
    ROS_GITLAB_PROJECT_ID: "12",
    ROS_GITLAB_TOKEN: "test-token",
  };
  const result = await readGitlabPipeline(env);
  assert.equal(result.state, "available");
  if (result.state === "available") {
    assert.equal(result.id, 45);
    assert.equal(result.status, "failed");
    assert.equal(result.ref, "main");
    assert.equal(result.createdAt, "2026-12-01T10:00:00Z");
  }
  mode = "empty";
  const empty = await readGitlabPipeline(env);
  assert.equal(empty.state, "empty");
  if (empty.state === "empty") {
    assert.equal(empty.projectId, "12");
    assert.ok(Number.isFinite(Date.parse(empty.observedAt)));
  }
  mode = "invalid_json";
  const logged: string[] = [];
  const originalError = console.error;
  console.error = (...args: unknown[]) => logged.push(args.map(String).join(" "));
  try {
    assert.deepEqual(await readGitlabPipeline(env), { state: "unavailable" });
    assert.ok(logged.some((line) => line.includes("JSON válido")));
    assert.ok(logged.every((line) => !line.includes("sensitive-example-not-json")));
  } finally {
    console.error = originalError;
  }
  mode = "error";
  assert.deepEqual(await readGitlabPipeline(env), { state: "unavailable" });
  mode = "redirect";
  assert.deepEqual(await readGitlabPipeline(env), { state: "unavailable" });
  assert.equal(destinationCalls, 0);
});
