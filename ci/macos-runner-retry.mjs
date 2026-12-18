// Detect GitHub-hosted macOS jobs that were cancelled before acquiring a runner
// (runner_id 0, no steps executed, ~15 minute queue timeout), and re-run them
// automatically with a delay between attempts. After the retry budget is spent,
// publish a clear failing commit status instead of the opaque cancellation.
//
// Invoked by .github/workflows/macos-retry.yml on `workflow_run: completed`.

const API = process.env.GITHUB_API_URL ?? "https://api.github.com";
const REPO = process.env.GITHUB_REPOSITORY ?? "";
const TOKEN = process.env.GITHUB_TOKEN ?? "";
const RUN_ID = process.env.RUN_ID ?? "";
const HEAD_SHA = process.env.HEAD_SHA ?? "";
const RUN_URL = process.env.RUN_URL ?? "";
const EVENT_ATTEMPT = Number(process.env.RUN_ATTEMPT ?? 0);
const EVENT_CONCLUSION = process.env.RUN_CONCLUSION ?? "";

// Initial attempt + 8 automatic retries = 9 attempts total.
const MAX_RETRIES = positiveInt(process.env.MAX_MACOS_RETRIES, 8);
const RETRY_DELAY_SECONDS = positiveInt(process.env.RETRY_DELAY_SECONDS, 300);
// GitHub cancels a hosted-runner acquisition after ~15 minutes. Treat a
// cancelled macOS job that sat in the queue for at least 10 minutes as this
// failure (rather than a quick manual cancellation).
const MIN_QUEUE_MS = 10 * 60_000;

const STATUS_CONTEXT = "macOS runner availability";
const FINAL_DESCRIPTION = "No macOS instance available during the allotted build time";
const DESCRIPTION_LIMIT = 140;

function positiveInt(value, fallback) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function log(message) {
  console.log(`[macos-runner-retry] ${message}`);
}

async function api(method, path, body) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${TOKEN}`,
      "X-GitHub-Api-Version": "2022-11-28",
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${method} ${path} failed: ${response.status} ${text}`);
  }
  return text ? JSON.parse(text) : null;
}

function isMacosJob(job) {
  return Array.isArray(job.labels) && job.labels.some((label) => /^macos-/i.test(String(label)));
}

function isSuccessful(job) {
  return job.conclusion === "success" || job.conclusion === "skipped" || job.conclusion === "neutral";
}

function isUnacquiredMacosJob(job) {
  if (!isMacosJob(job) || job.conclusion !== "cancelled") return false;
  if (Number(job.runner_id ?? 0) !== 0) return false;
  if (job.runner_name) return false;
  if (Array.isArray(job.steps) && job.steps.length > 0) return false;
  const queuedAt = Date.parse(job.started_at ?? "");
  const cancelledAt = Date.parse(job.completed_at ?? "");
  if (!Number.isFinite(queuedAt) || !Number.isFinite(cancelledAt)) return false;
  return cancelledAt - queuedAt >= MIN_QUEUE_MS;
}

async function listAttemptJobs(runId, attempt) {
  const jobs = [];
  for (let page = 1; ; page += 1) {
    const data = await api(
      "GET",
      `/repos/${REPO}/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100&page=${page}`,
    );
    const pageJobs = Array.isArray(data?.jobs) ? data.jobs : [];
    jobs.push(...pageJobs);
    if (pageJobs.length < 100 || jobs.length >= Number(data?.total_count ?? jobs.length)) return jobs;
  }
}

async function latestStatus(headSha) {
  if (!headSha) return null;
  const statuses = await api("GET", `/repos/${REPO}/commits/${headSha}/statuses?per_page=100`);
  return (Array.isArray(statuses) ? statuses : []).find((status) => status.context === STATUS_CONTEXT) ?? null;
}

async function setStatus(headSha, state, description) {
  if (!headSha) return;
  await api("POST", `/repos/${REPO}/statuses/${headSha}`, {
    state,
    context: STATUS_CONTEXT,
    description: description.slice(0, DESCRIPTION_LIMIT),
    ...(RUN_URL ? { target_url: RUN_URL } : {}),
  });
}

function formatDelay(seconds) {
  if (seconds % 60 === 0) return `${seconds / 60}m`;
  return `${seconds}s`;
}

async function sleep(seconds) {
  await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
}

async function main() {
  if (!REPO || !TOKEN || !RUN_ID) {
    throw new Error("GITHUB_REPOSITORY, GITHUB_TOKEN and RUN_ID are required");
  }

  const run = await api("GET", `/repos/${REPO}/actions/runs/${RUN_ID}`);
  const attempt = EVENT_ATTEMPT || Number(run.run_attempt) || 1;
  const conclusion = EVENT_CONCLUSION || run.conclusion || "";
  const existing = await latestStatus(HEAD_SHA);

  if (conclusion === "success") {
    if (existing && existing.state !== "success") {
      await setStatus(HEAD_SHA, "success", `CI passed (attempt ${attempt}); macOS runner available`);
    }
    log(`CI run ${RUN_ID} succeeded (attempt ${attempt}); nothing to retry.`);
    return 0;
  }

  if (conclusion !== "failure") {
    if (existing && existing.state === "pending") {
      await setStatus(HEAD_SHA, "error", `CI run ${conclusion}; no automatic macOS retry performed`);
    }
    log(`CI run ${RUN_ID} concluded ${conclusion}; not an automatic-retry case.`);
    return 0;
  }

  // A newer attempt already started (e.g. a manual or concurrent retry): let
  // that attempt's completion event drive the next decision.
  if (Number(run.run_attempt) > attempt) {
    log(`Run is already on attempt ${run.run_attempt}; ignoring completed attempt ${attempt}.`);
    return 0;
  }

  const jobs = await listAttemptJobs(RUN_ID, attempt);
  const unacquired = jobs.filter(isUnacquiredMacosJob);
  const otherFailures = jobs.filter((job) => !isSuccessful(job) && !isUnacquiredMacosJob(job));

  if (unacquired.length === 0) {
    log("No macOS hosted-runner acquisition failure detected.");
    if (existing && existing.state === "pending") {
      await setStatus(HEAD_SHA, "failure", "CI failed for a non-macOS-runner reason; automatic retry stopped");
    }
    return 0;
  }

  const affected = unacquired.map((job) => job.name).join(", ");
  if (otherFailures.length > 0) {
    const others = otherFailures.map((job) => `${job.name}:${job.conclusion}`).join(", ");
    log(`macOS runner timeout on [${affected}], but other failures exist [${others}]; not retrying.`);
    if (existing && existing.state === "pending") {
      await setStatus(HEAD_SHA, "failure", "CI failed for other reasons too; macOS automatic retry stopped");
    }
    return 0;
  }

  if (attempt > MAX_RETRIES) {
    const description = `${FINAL_DESCRIPTION} (${attempt} attempts exhausted)`;
    await setStatus(HEAD_SHA, "failure", description);
    console.log(`::error title=${FINAL_DESCRIPTION}::${description}. Affected jobs: ${affected}. ${RUN_URL}`);
    log(`Retry budget exhausted after ${attempt} attempts (${MAX_RETRIES} retries).`);
    return 1;
  }

  const retryNumber = attempt;
  const delayText = formatDelay(RETRY_DELAY_SECONDS);
  log(`Detected macOS runner acquisition timeout on [${affected}].`);
  log(`Scheduling automatic retry ${retryNumber}/${MAX_RETRIES} in ${delayText} (next attempt: ${attempt + 1}).`);
  await setStatus(
    HEAD_SHA,
    "pending",
    `macOS runner unavailable; automatic retry ${retryNumber}/${MAX_RETRIES} in ${delayText}`,
  );

  await sleep(RETRY_DELAY_SECONDS);

  // Re-check before re-running so a manual/concurrent retry is never duplicated.
  const latest = await api("GET", `/repos/${REPO}/actions/runs/${RUN_ID}`);
  if (
    latest.status !== "completed" ||
    Number(latest.run_attempt) !== attempt ||
    latest.conclusion !== "failure"
  ) {
    log(
      `Run changed while waiting (status=${latest.status}, attempt=${latest.run_attempt}, conclusion=${latest.conclusion}); skipping retry.`,
    );
    return 0;
  }

  try {
    await api("POST", `/repos/${REPO}/actions/runs/${RUN_ID}/rerun-failed-jobs`, {});
  } catch (error) {
    await setStatus(HEAD_SHA, "failure", "Could not start automatic macOS retry (GitHub API error)");
    throw error;
  }
  log(`Triggered rerun-failed-jobs for run ${RUN_ID} (attempt ${attempt + 1}).`);
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    console.log(`::error title=macOS retry controller failed::${message}`);
    console.error(message);
    process.exit(1);
  });
