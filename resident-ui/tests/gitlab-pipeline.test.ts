import assert from "node:assert/strict";
import test from "node:test";
import { isInternalNetworkHost, readGitlabPipeline } from "../src/lib/gitlabPipeline.ts";

test("isInternalNetworkHost distinguishes RFC 1918 / internal hosts from public domains", () => {
  assert.equal(isInternalNetworkHost("127.0.0.1"), true);
  assert.equal(isInternalNetworkHost("localhost"), true);
  assert.equal(isInternalNetworkHost("10.4.3.10"), true);
  assert.equal(isInternalNetworkHost("192.168.1.20"), true);
  assert.equal(isInternalNetworkHost("172.20.0.5"), true);
  assert.equal(isInternalNetworkHost("gitlab.internal"), true);
  assert.equal(isInternalNetworkHost("gitlab"), true);
  assert.equal(isInternalNetworkHost("gitlab.example.com"), false);
  assert.equal(isInternalNetworkHost("8.8.8.8"), false);
});

test("readGitlabPipeline enforces HTTPS by default and limits ROS_GITLAB_ALLOW_HTTP to internal hosts", async () => {
  const withoutFlag = await readGitlabPipeline({
    ROS_GITLAB_URL: "http://10.4.3.10",
    ROS_GITLAB_PROJECT_ID: "42",
    ROS_GITLAB_TOKEN: "test-token",
  });
  assert.equal(withoutFlag.state, "invalid_config");

  const publicWithFlag = await readGitlabPipeline({
    ROS_GITLAB_URL: "http://gitlab.example.com",
    ROS_GITLAB_PROJECT_ID: "42",
    ROS_GITLAB_TOKEN: "test-token",
    ROS_GITLAB_ALLOW_HTTP: "1",
  });
  assert.equal(publicWithFlag.state, "invalid_config");
});
