import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { readLogTail } from "../src/logger.js";

test("readLogTail reads only the last lines from the end of a large log", async (t) => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "oat-log-"));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "oat.log");
  const lines = Array.from({ length: 500 }, (_, index) => `line-${index}-${"x".repeat(50)}`);
  await fs.promises.writeFile(file, `${lines.join("\n")}\n`);

  // maxBytes is smaller than the file, so reading must start mid-file and drop the partial line.
  const tail = await readLogTail(file, 3, 200);
  assert.deepEqual(tail.split("\n"), lines.slice(-3));

  // Missing or empty files return an empty string.
  assert.equal(await readLogTail(path.join(dir, "missing.log")), "");
  await fs.promises.writeFile(file, "");
  assert.equal(await readLogTail(file), "");
});
