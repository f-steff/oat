import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import { fetchIdentity } from "../src/control.js";

const CLI = fileURLToPath(new URL("../src/cli.js", import.meta.url));

/** Find a free loopback TCP port by binding to port 0. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

test("daemon listens before a slow opencode generation probe finishes", async (t) => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "oat-startup-"));
  // A fake opencode whose `--version` takes ~4s (below the 5s probe timeout).
  const fakeBin = path.join(dir, process.platform === "win32" ? "opencode.cmd" : "opencode");
  if (process.platform === "win32") {
    await fs.promises.writeFile(fakeBin, "@ping -n 5 127.0.0.1 >nul & echo opencode v2.5.1\r\n", "ascii");
  } else {
    await fs.promises.writeFile(fakeBin, '#!/bin/sh\nsleep 4\necho "opencode v2.5.1"\n', { mode: 0o755 });
  }

  const port = await freePort();
  const stateDir = path.join(dir, "state");
  const child = spawn(process.execPath, [CLI, "serve"], {
    env: {
      ...process.env,
      OAT_PORT: String(port),
      OAT_STATE_DIR: stateDir,
      OAT_LOG_FILE: path.join(stateDir, "oat.log"),
      OAT_ANCHOR: "0",
      OAT_LAUNCH_TERMINAL: "0",
      OAT_BACKEND_VERSION: "auto",
      OPENCODE_BIN: fakeBin,
    },
    stdio: "ignore",
    windowsHide: true,
  });
  let exited = false;
  const exitedPromise = new Promise<void>((resolve) => {
    child.once("exit", () => {
      exited = true;
      resolve();
    });
  });
  t.after(async () => {
    if (!exited) {
      child.kill();
      await Promise.race([
        exitedPromise,
        new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 2_000);
          timer.unref();
        }),
      ]);
    }
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  });

  const started = Date.now();
  let identity = null;
  while (Date.now() - started < 3_000 && !exited) {
    identity = await fetchIdentity(`http://127.0.0.1:${port}`, 250);
    if (identity?.oat) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const elapsed = Date.now() - started;
  assert.ok(identity?.oat, `daemon did not listen within 3s (elapsed ${elapsed}ms)`);
});
