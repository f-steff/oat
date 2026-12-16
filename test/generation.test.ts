import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import {
  detectOpencodeGeneration,
  detectOpencodeGenerationAsync,
  resolveGeneration,
  resolveGenerationAsync,
} from "../src/generation.js";

test("resolveGeneration honours an explicit setting", () => {
  assert.equal(resolveGeneration("v1", "opencode"), "v1");
  assert.equal(resolveGeneration("v2", "opencode"), "v2");
});

test("detectOpencodeGeneration defaults to v1 for an unresolvable binary", () => {
  assert.equal(detectOpencodeGeneration("definitely-not-a-real-binary-xyz"), "v1");
});

test("resolveGenerationAsync honours an explicit setting", async () => {
  assert.equal(await resolveGenerationAsync("v1", "opencode"), "v1");
  assert.equal(await resolveGenerationAsync("v2", "opencode"), "v2");
});

test("detectOpencodeGenerationAsync defaults to v1 for an unresolvable binary", async () => {
  assert.equal(await detectOpencodeGenerationAsync("definitely-not-a-real-binary-xyz"), "v1");
});

test("detectOpencodeGenerationAsync parses a v2 binary", async (t) => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "oat-generation-"));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  const script = path.join(dir, process.platform === "win32" ? "opencode.cmd" : "opencode");
  if (process.platform === "win32") {
    await fs.promises.writeFile(script, "@echo opencode v2.5.1\r\n", "ascii");
  } else {
    await fs.promises.writeFile(script, '#!/bin/sh\necho "opencode v2.5.1"\n', { mode: 0o755 });
  }
  assert.equal(detectOpencodeGeneration(script), "v2");
  assert.equal(await detectOpencodeGenerationAsync(script), "v2");
});
