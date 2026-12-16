import { execFile, execFileSync } from "node:child_process";

import type { BackendKind } from "./types.js";

/** Configured generation: an explicit override or `"auto"` (detect from the binary). */
export type GenerationSetting = BackendKind | "auto";

/** Parse `opencode --version` output; returns null when unrecognized. */
function parseGeneration(out: string): BackendKind | null {
  const text = out.trim();
  if (/opencode\s+v?2\./i.test(text) || /^v?2\./.test(text)) return "v2";
  if (/^\d+\.\d+/.test(text)) return "v1";
  return null;
}

/** On Windows a bare name or `.cmd`/`.bat` shim may need a shell to execute. */
function needsShellFallback(command: string): boolean {
  return process.platform === "win32" && (!/[\\/]/.test(command) || /\.(cmd|bat)$/i.test(command));
}

/**
 * Detect which opencode generation a binary is by asking for its version.
 * v1 prints a bare `1.18.32`; v2 prints `opencode v2.0.15`. Defaults to `"v1"`.
 */
export function detectOpencodeGeneration(command: string): BackendKind {
  const run = (shell: boolean): string | null => {
    try {
      return execFileSync(command, ["--version"], { encoding: "utf8", timeout: 5_000, windowsHide: true, shell });
    } catch {
      return null;
    }
  };
  const out = run(false) ?? (needsShellFallback(command) ? run(true) : null);
  // Unresolvable binary: assume v1 (the historical default).
  return (out ? parseGeneration(out) : null) ?? "v1";
}

/** Async variant of {@link detectOpencodeGeneration} that never blocks the event loop. */
export async function detectOpencodeGenerationAsync(command: string): Promise<BackendKind> {
  const run = (shell: boolean): Promise<string | null> =>
    new Promise((resolve) => {
      try {
        execFile(command, ["--version"], { encoding: "utf8", timeout: 5_000, windowsHide: true, shell }, (error, stdout) => {
          resolve(error ? null : stdout);
        });
      } catch {
        resolve(null);
      }
    });
  const first = await run(false);
  const out = first ?? (needsShellFallback(command) ? await run(true) : null);
  // Unresolvable binary: assume v1 (the historical default).
  return (out ? parseGeneration(out) : null) ?? "v1";
}

/** Resolve the generation to use: an explicit `v1`/`v2`, else detect from the binary. */
export function resolveGeneration(configured: GenerationSetting, command: string): BackendKind {
  return configured === "auto" ? detectOpencodeGeneration(command) : configured;
}

/** Async variant of {@link resolveGeneration} for startup paths. */
export async function resolveGenerationAsync(configured: GenerationSetting, command: string): Promise<BackendKind> {
  return configured === "auto" ? await detectOpencodeGenerationAsync(command) : configured;
}
