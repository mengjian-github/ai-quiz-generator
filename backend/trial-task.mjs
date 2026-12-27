// backend/trial-task.mjs — server-only trial_task settlement into shipsite_events.
// Never called from a browser path: /api/_site/events refuses the name.
//
// One row per logical job: id = "evs_" + first 16 lowercase hex of
// SHA-256 of UTF-8 JSON ["trial_task", projectId, stableJobId],
// INSERT OR IGNORE (replays of the same job settle once).
// Unknown facts stay null: cost_micros (no cost ledger yet), and any
// field the caller cannot prove from server evidence.

const encoder = new TextEncoder();

function toHex(bytes) {
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

export async function trialTaskEventId(projectId, jobId) {
  const data = JSON.stringify(["trial_task", String(projectId), String(jobId)]);
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(data));
  return "evs_" + toHex(new Uint8Array(digest).slice(0, 8));
}

/** True when an earlier settled trial_task row for this account already carried hit = 1. */
export async function accountHasTrialHit(env, projectId, accountId, excludeJobId) {
  const jobs = await env.DB.prepare(
    "SELECT id FROM ai_jobs WHERE account_id = ? AND id <> ? ORDER BY created_at DESC LIMIT 200",
  ).bind(accountId, excludeJobId).all();
  const rows = jobs.results ?? [];
  if (!rows.length) return false;
  const ids = [];
  for (const row of rows) ids.push(await trialTaskEventId(projectId, row.id));
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const found = await env.DB.prepare(
      `SELECT id FROM shipsite_events WHERE id IN (${chunk.map(() => "?").join(", ")})`,
    ).bind(...chunk).all();
    if ((found.results ?? []).length) return true;
  }
  return false;
}

/**
 * Settle one logical job. access comes from the entitlement actually reserved
 * at job creation (ai_jobs.access, packs included there); outcome is "ok"
 * only for a usable delivery, else "error"; hit = 1 on the account's first
 * settlement that reaches its allowance limit, else 0; covered_from is set
 * only from this policy's continuous measurement onward.
 * Returns true when this call inserted the row (first settlement).
 */
export async function settleTrialTask(env, {
  projectId, jobId, access, outcome, reason = null,
  costMicros = null, allowance = null, hit = 0, coveredFrom = null, occurredAt,
}) {
  const id = await trialTaskEventId(projectId, jobId);
  const props = {
    access: access ?? null,
    outcome: outcome === "ok" ? "ok" : "error",
    reason: reason ?? null,
    cost_micros: Number.isFinite(costMicros) ? Math.round(costMicros) : null,
    allowance: Number.isFinite(allowance) ? allowance : null,
    hit: hit ? 1 : 0,
    covered_from: coveredFrom ?? null,
  };
  const result = await env.DB.prepare(
    `INSERT OR IGNORE INTO shipsite_events(id, name, path, sid, props, created_at)
     VALUES (?, 'trial_task', '', NULL, ?, ?)`,
  ).bind(id, JSON.stringify(props), occurredAt).run();
  return (result.meta?.changes ?? 0) > 0;
}
