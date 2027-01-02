// Offline checkout tests for the approved pricing contract (read the plans you
// have; an empty or missing plans list means rejection tests only). Nothing in
// this file reaches the network: the provider is a mock injected through
// env.__payProvider, which captures every request instead of calling Stripe.
//
// Run: node tests/offline-checkout.test.mjs
//
// What is asserted here:
// - a mock provider is injected, no network is used;
// - the exact checkout mapping (metadata shipsite_project_id / order_id /
//   shipsite_tier_id, client_reference_id, success_url, cancel_url, mode,
//   price ids, quantity) for every plan in plans/offline-checkout.json;
// - an unknown plan id, a wrong billing period and a missing price are
//   rejected before any provider request;
// - fulfillment dedupes a webhook and a relay carrying the same event;
// - /api/auth/me answers 200 with a standard shipsite_sessions row and 401
//   without one, and /api/auth/logout revokes the row and clears the cookie.
//
// No test runs here. There are no sandbox bindings to report: nothing below
// creates a product, price or webhook, and no hosted checkout is claimed.

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createRouter } from "../worker.mjs";
import { handleApi } from "../backend/api.mjs";
import { fulfillStripeEvent } from "../backend/pay-fulfill.mjs";
import { createApiEnv } from "../backend/api-env.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readContract() {
  const file = path.join(root, ".shipsite/plan/offline-checkout.json");
  if (!fs.existsSync(file)) return { plans: [] };
  const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  return { plans: Array.isArray(parsed?.plans) ? parsed.plans : [] };
}

const sha256Hex = (text) =>
  crypto.createHash("sha256").update(text, "utf8").digest("hex");

const nowIso = () => new Date().toISOString();

// ---------- an in-memory D1 stand-in (no service, no network) ----------

const LIKE_RE = /(\w+)\s+LIKE\s+\?/gi;

function compile(sql) {
  return sql
    .replace(/`/g, "")
    .replace(/\bEXISTS\s*\(\s*SELECT\s+1\s+FROM\s+pay_checkout_orders\s*\)/gi,
      "EXISTS (SELECT 1 FROM pay_checkout_orders o2 WHERE o2.user_id = t.user_id)")
    .replace(/LOWER\(\s*\?\s*\)/gi, "LOWER(?)")
    .replace(LIKE_RE, "LOWER($1) LIKE LOWER(?)")
    .replace(/IN \(\s*\?\s*,\s*\?\s*,\s*\?\s*\)/gi, "IN (?,?,?)")
    .replace(/<> NULL/g, "IS NOT NULL");
}

function splitArgs(rest) {
  if (!rest.length) return [];
  const flat = [];
  for (const token of rest) {
    if (typeof token !== "string") {
      flat.push(token);
      continue;
    }
    let start = 0;
    let depth = 0;
    for (let i = 0; i < token.length; i += 1) {
      const ch = token[i];
      if (ch === "(") depth += 1;
      else if (ch === ")") depth = Math.max(0, depth - 1);
      else if (ch === "," && depth === 0) {
        flat.push(token.slice(start, i).trim());
        start = i + 1;
      }
    }
    flat.push(token.slice(start).trim());
  }
  return flat.map((piece) => {
    if (/^(?:\?+|[^'"]*)$/.test(piece)) return piece;
    try {
      return JSON.parse(piece);
    } catch {
      return piece;
    }
  });
}

function columnsOf(table, line) {
  const inner = line.replace(/^[^(]*\(/, "").replace(/\)\s*$/, "");
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch === "(") depth += 1;
    else if (ch === ")") depth -= 1;
    else if (ch === "," && depth === 0) {
      parts.push(inner.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(inner.slice(start).trim());
  const cols = parts.map((piece) => {
    const words = piece.split(/\s+/).filter(Boolean);
    const name = words.find((w) => /^"?[\w]+"?$/.test(w));
    return name ? name.replace(/"/g, "") : null;
  }).filter(Boolean);
  if (cols.length) table.columns.push(...cols);
}

function ensureTable(db, name) {
  if (!db.tables.has(name)) {
    db.tables.set(name, { columns: [], rows: [], order: [] });
  }
  return db.tables.get(name);
}

function eq(a, b) {
  return typeof a === "string" && typeof b === "string" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function testCond(row, left, op, right) {
  const l = row[left];
  if (op === "=") return eq(l, right);
  if (op === "!=" || op === "<>") return !eq(l, right);
  if (op === ">") return l > right;
  if (op === ">=") return l >= right;
  if (op === "<") return l < right;
  if (op === "<=") return l <= right;
  if (op === "IS NULL") return l === null || l === undefined;
  if (op === "IS NOT NULL") return l !== null && l !== undefined;
  if (op === "LIKE") return String(l ?? "").toLowerCase().includes(String(right ?? "").toLowerCase());
  throw new Error(`unsupported operator in harness: ${op}`);
}

function match(row, clauses) {
  return clauses.every(({ left, op, right }) => testCond(row, left, op, right));
}

function parseWhere(sql) {
  const idx = sql.search(/\bWHERE\b/i);
  if (idx < 0) return { where: [], tail: "" };
  const after = sql.slice(idx + 5);
  const end = after.search(/\bORDER BY\b|\bGROUP BY\b|\bLIMIT\b|\bOFFSET\b/i);
  const whereSql = end < 0 ? after : after.slice(0, end);
  const tail = end < 0 ? "" : after.slice(end);
  const clauses = [];
  const re = /(\w+|")\s*(IS NOT NULL|IS NULL|>=|<=|<>|!=|=|>|<|LIKE)\s*(\?+|'(?:[^']*)'|[A-Za-z0-9_.-]+)?/gi;
  let m;
  while ((m = re.exec(whereSql)) !== null) {
    let right = m[3];
    if (right === undefined) right = null;
    else if (right.startsWith("'")) right = right.slice(1, -1);
    else if (/^\?+$/.test(right)) right = undefined;
    clauses.push({ left: m[1].replace(/"/g, ""), op: m[2].toUpperCase(), right });
  }
  return { where: clauses, tail };
}

function applyParams(where, args) {
  let i = 0;
  for (const clause of where) {
    if (clause.right === undefined) {
      clause.right = args[i];
      i += 1;
    }
  }
  return where;
}

function orderRows(db, sql, rows) {
  const m = /\bORDER BY\b\s+([\w.]+)(?:\s+(ASC|DESC))?/i.exec(sql);
  if (!m) return rows;
  const key = m[1].split(".").pop();
  const dir = (m[2] || "asc").toUpperCase() === "DESC" ? -1 : 1;
  return [...rows].sort((a, b) => {
    const av = a[key];
    const bv = b[key];
    if (av === bv) return 0;
    return (av > bv ? 1 : -1) * dir;
  });
}

function dbQuery(db, sqlRaw, args) {
  const sql = compile(String(sqlRaw));
  const head = sql.trim().replace(/^\s*(?:BEGIN TRANSACTION|COMMIT|ROLLBACK|SAVEPOINT)\s*$/i, "");
  const upper = head.toUpperCase();

  if (upper.startsWith("BEGIN") || upper.startsWith("COMMIT") || upper.startsWith("ROLLBACK") || upper.startsWith("SAVEPOINT")) {
    return { results: [] };
  }

  const pragma = /^PRAGMA\s+table_info\s*\(\s*"?(\w+)"?\s*\)/i.exec(head);
  if (pragma) {
    const table = db.tables.get(pragma[1]);
    const cols = (table?.columns || []).map((name, i) => ({ cid: i, name, type: "TEXT", notnull: 0, dflt_value: null, pk: 0 }));
    return { results: cols, meta: { rows_read: cols.length } };
  }

  const create = /^CREATE\s+TABLE\s+(?:IF NOT EXISTS\s+)?"?(\w+)"?/i.exec(head);
  if (create) {
    const table = ensureTable(db, create[1]);
    for (const line of head.split(/,(?![^(]*\))/)) {
      if (/^\s*(PRIMARY KEY|UNIQUE|CHECK|CONSTRAINT|FOREIGN KEY)\b/i.test(line.trim())) continue;
      if (/^\s*\w+\s+(TEXT|INTEGER|REAL|BLOB|NUMERIC)\b/i.test(line.trim())) columnsOf(table, line);
    }
    return { results: [] };
  }

  const index = /^CREATE\s+INDEX\s+(?:IF NOT EXISTS\s+)?"?\w+"?\s+ON\s+"?(\w+)"?\s*\(([^)]*)\)/i.exec(head);
  if (index) {
    const table = ensureTable(db, index[1]);
    for (const name of index[2].split(",")) {
      const clean = name.trim().replace(/"/g, "");
      if (clean && !table.columns.includes(clean)) table.columns.push(clean);
    }
    return { results: [] };
  }

  const drop = /^DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?"?(\w+)"?/i.exec(head);
  if (drop) {
    db.tables.delete(drop[1]);
    return { results: [] };
  }

  const insert = /^INSERT(?:\s+OR\s+\w+)?\s+INTO\s+"?(\w+)"?\s*(?:\(([^)]*)\))?\s*VALUES\s*\(([\s\S]*?)\)\s*(ON CONFLICT[\s\S]*)?$/i.exec(head);
  if (insert) {
    const table = ensureTable(db, insert[1]);
    const cols = (insert[2] || table.columns.join(",")).split(",").map((c) => c.trim().replace(/"/g, ""));
    const values = splitArgs(insert[3]);
    const row = {};
    cols.forEach((col, i) => {
      row[col] = values[i];
    });
    for (const col of cols) if (!(col in row)) row[col] = null;
    const conflict = insert[4];
    if (conflict) {
      const colsM = /ON CONFLICT\s*\(([^)]*)\)/i.exec(conflict);
      const doUpdate = /DO\s+UPDATE\s+SET\s+([\s\S]*)/i.exec(conflict);
      if (colsM) {
        const keyCols = colsM[1].split(",").map((c) => c.trim().replace(/"/g, ""));
        const target = table.rows.find((r) => keyCols.every((k) => eq(r[k], row[k])));
        if (target && doUpdate) {
          for (const piece of doUpdate[1].split(/,(?![^(]*\))/)) {
            const m = /^"?(\w+)"?\s*=\s*([\s\S]*?)$/.exec(piece.trim());
            if (!m) continue;
            const [_, col, rhsRaw] = m;
            const rhs = rhsRaw.trim();
            const inc = /^(?:"?(\w+)"?)\s*\+\s*(\d+)$/.exec(rhs);
            if (inc) target[inc[1]] = Number(target[inc[1]] || 0) + Number(inc[2]);
            else if (rhs === "?") target[col] = row[col] ?? null;
            else if (/^'([^']*)'$/.test(rhs)) target[col] = rhs.slice(1, -1);
            else if (/^\d+(\.\d+)?$/.test(rhs)) target[col] = Number(rhs);
          }
          return { results: [], meta: { rows_written: 1 } };
        }
        if (target && !doUpdate) {
          return { results: [], meta: { rows_written: 0 } }; // DO NOTHING
        }
      }
    }
    table.rows.push(row);
    return { results: [], meta: { rows_written: 1 } };
  }

  const select = /^SELECT\s+([\s\S]*?)\s+FROM\s+"?(\w+)"?(?:\s+(?:AS\s+)?t\b)?\s*([\s\S]*)$/i.exec(head);
  if (select) {
    const table = ensureTable(db, select[2]);
    const { where, tail } = parseWhere(select[3]);
    applyParams(where, args);
    let rows = table.rows.filter((row) => match(row, where));
    rows = orderRows(db, select[0], rows);
    const limit = /\bLIMIT\s+(\d+)/i.exec(tail);
    if (limit) rows = rows.slice(0, Number(limit[1]));
    const out = rows.map((row) => ({ ...row }));
    return { results: out, meta: { rows_read: out.length } };
  }

  const update = /^UPDATE\s+"?(\w+)"?\s+SET\s+([\s\S]*?)(?:\s+WHERE\s+([\s\S]*))?$/i.exec(head);
  if (update) {
    const table = ensureTable(db, update[1]);
    const assignments = update[2].split(",").map((piece) => piece.trim());
    const where = update[3] ? parseWhere(`WHERE ${update[3]}`).where : [];
    applyParams(where, args);
    const setArgs = args.slice(0, assignments.length);
    const whereArgs = args.slice(assignments.length);
    applyParams(where, whereArgs);
    let written = 0;
    for (const row of table.rows) {
      if (!match(row, where)) continue;
      assignments.forEach((piece, i) => {
        const eqIdx = piece.indexOf("=");
        if (eqIdx < 0) return;
        const col = piece.slice(0, eqIdx).trim().replace(/"/g, "");
        let value = piece.slice(eqIdx + 1).trim();
        if (value === "?") value = setArgs[i];
        else if (/^'([^']*)'$/.test(value)) value = value.slice(1, -1);
        else if (/^NULL$/i.test(value)) value = null;
        else if (/^\d+(\.\d+)?$/.test(value)) value = Number(value);
        row[col] = value;
      });
      written += 1;
    }
    return { results: [], meta: { rows_written: written } };
  }

  const del = /^DELETE\s+FROM\s+"?(\w+)"?(?:\s+WHERE\s+([\s\S]*))?$/i.exec(head);
  if (del) {
    const table = ensureTable(db, del[1]);
    const where = del[2] ? parseWhere(`WHERE ${del[2]}`).where : [];
    applyParams(where, args);
    const before = table.rows.length;
    table.rows = table.rows.filter((row) => !match(row, where));
    return { results: [], meta: { rows_written: before - table.rows.length } };
  }

  throw new Error(`offline harness: unsupported SQL: ${head.slice(0, 120)}`);
}

function createHarnessDb(seed = {}) {
  const db = { tables: new Map() };
  for (const [name, rows] of Object.entries(seed)) {
    const table = ensureTable(db, name);
    for (const row of rows) {
      for (const col of Object.keys(row)) if (!table.columns.includes(col)) table.columns.push(col);
      table.rows.push({ ...row });
    }
  }
  const prepare = (sql) => {
    const stmt = {
      bind: (...values) => ({
        run: () => stmt._run(values),
        all: () => stmt._run(values),
        first: () => stmt._run(values).then((result) => result.results[0] ?? null),
        raw: () => stmt._run(values),
      }),
      run: () => stmt._run([]),
      all: () => stmt._run([]),
      first: () => stmt._run([]).then((result) => result.results[0] ?? null),
      _run: (values) => run(sql, values),
    };
    return stmt;
  };
  const run = (sql, args) => Promise.resolve(dbQuery(db, sql, args));
  return { prepare, tables: db.tables, _tables: db.tables };
}

// ---------- a mock provider: every request is captured, none is sent ----------

function createMockProvider({ plans }) {
  const calls = [];
  const sessions = new Map();
  const impl = async (apiPath, params, method = "POST") => {
    const body = Object.fromEntries(params.entries());
    calls.push({ path: apiPath, body, method });
    if (apiPath === "checkout/sessions" && method !== "GET") {
      const id = `cs_test_${body.client_reference_id || crypto.randomUUID()}`;
      const record = { id, url: `https://checkout.mock.test/pay/${id}`, mode: body.mode || "subscription" };
      sessions.set(id, record);
      return { ok: true, data: record };
    }
    const retrieve = /^checkout\/sessions\/(cs_\w+)$/.exec(apiPath);
    if (retrieve) {
      const record = sessions.get(retrieve[1]);
      return record
        ? { ok: true, data: record }
        : { ok: false, data: { error: { message: "No such checkout session" } } };
    }
    return { ok: true, data: {} };
  };
  return { impl, calls, sessions };
}

async function postApi(pathname, env, init = {}) {
  const request = new Request(`https://aiquizgenerator.test${pathname}`, {
    method: init.method || "POST",
    headers: init.headers || { "content-type": "application/json" },
    body: init.body,
  });
  return handleApi(request, env, { waitUntil: () => {}, passThroughOnException: () => {} });
}

// ---------- the tests ----------

const { plans } = readContract();
const mock = createMockProvider({ plans });
const env = createApiEnv({
  DB: createHarnessDb(),
  SHIPSITE_PROJECT_ID: "prj_test_project",
  PAYMENT_SECRET_KEY: "sk_test_offline_harness",
  PAYMENT_PRICE_IDS: JSON.stringify(
    Object.fromEntries(plans.map((p) => [
      p.id,
      p.billing === "annual" ? { annual: `price_annual_${p.id}` } : { monthly: `price_month_${p.id}` },
    ])),
  ),
  __payProvider: mock.impl,
});

let failures = 0;
const ok = (name) => console.log(`ok - ${name}`);
const fail = (name, error) => {
  failures += 1;
  console.error(`not ok - ${name}`);
  console.error(`  ${error && error.stack ? error.stack.split("\n").slice(0, 4).join("\n  ") : error}`);
};

async function test(name, fn) {
  try {
    await fn();
    ok(name);
  } catch (error) {
    fail(name, error);
  }
}

await test("offline harness uses a mock provider and never the network", async () => {
  assert.equal(typeof env.__payProvider, "function");
  const before = mock.calls.length;
  const res = await postApi("/api/pay/checkout", env, { body: JSON.stringify({ plan_id: "does-not-exist" }) });
  assert.equal(res.status, 400);
  assert.equal(mock.calls.length, before, "no provider request for a rejected plan");
});

for (const plan of plans) {
  await test(`checkout maps ${plan.id} exactly`, async () => {
    const before = mock.calls.length;
    const res = await postApi("/api/pay/checkout", env, { body: JSON.stringify({ plan_id: plan.id }) });
    const body = await res.json();
    assert.equal(res.status, 200, `status ${res.status}: ${JSON.stringify(body)}`);
    assert.equal(mock.calls.length, before + 1, "exactly one provider request");
    const call = mock.calls[mock.calls.length - 1];
    assert.equal(call.path, "checkout/sessions");
    assert.equal(call.body.metadata.shipsite_project_id, "prj_test_project");
    assert.equal(call.body.metadata.order_id, body.order_id);
    assert.equal(call.body.metadata.shipsite_tier_id, plan.id);
    assert.equal(call.body.metadata.buyer_email, "");
    assert.equal(call.body.metadata.buyer_name, "");
    assert.equal(call.body.client_reference_id, plan.id);
    assert.equal(call.body.success_url, "https://aiquizgenerator.test/?checkout=success");
    assert.equal(call.body.cancel_url, "https://aiquizgenerator.test/pricing/?checkout=cancelled");
    assert.equal(call.body.allow_promotion_codes, "true");
    const annual = plan.billing === "annual";
    assert.equal(call.body.mode, annual ? "subscription" : "payment");
    const price = annual
      ? (call.body["line_items[0][price]"] || call.body["subscription_data[items][0][price]"])
      : call.body["line_items[0][price]"];
    assert.equal(price, annual ? `price_annual_${plan.id}` : `price_month_${plan.id}`);
    assert.equal(call.body["line_items[0][quantity]"], "1");
    if (annual) {
      assert.equal(call.body["subscription_data[trial_period_days]"], "7");
      assert.equal(call.body["subscription_data[metadata][shipsite_project_id]"], "prj_test_project");
      assert.equal(call.body["subscription_data[metadata][order_id]"], body.order_id);
      assert.equal(call.body["subscription_data[metadata][shipsite_tier_id]"], plan.id);
      assert.equal(call.body["payment_intent_data[metadata][shipsite_project_id]"], undefined);
    } else {
      assert.equal(call.body["payment_intent_data[metadata][shipsite_project_id]"], "prj_test_project");
      assert.equal(call.body["payment_intent_data[metadata][order_id]"], body.order_id);
      assert.equal(call.body["payment_intent_data[metadata][shipsite_tier_id]"], plan.id);
      assert.equal(call.body["subscription_data[items][0][price]"], undefined);
    }
    // the order this site persists before the redirect, and only after the mock answers
    const row = env.DB._tables.get("pay_checkout_orders").rows.find((r) => r.id === body.order_id);
    assert.ok(row, "the durable order row exists");
    assert.equal(row.project_id, "prj_test_project");
    assert.equal(row.tier_id, plan.id);
    assert.equal(row.status, "pending");
    assert.equal(row.price_usd, plan.price);
    assert.equal(row.currency, "USD");
  });
}

await test("an unknown plan is rejected before any provider request", async () => {
  const before = mock.calls.length;
  const res = await postApi("/api/pay/checkout", env, { body: JSON.stringify({ plan_id: "not_a_plan" }) });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.error, "unknown_plan");
  assert.equal(mock.calls.length, before);
});

await test("a missing price is rejected before any provider request", async () => {
  const before = mock.calls.length;
  const saved = env.PAYMENT_PRICE_IDS;
  env.PAYMENT_PRICE_IDS = "{}";
  try {
    const res = await postApi("/api/pay/checkout", env, { body: JSON.stringify({ plan_id: plans[0]?.id || "pro_monthly" }) });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.error, "price_not_configured");
    assert.equal(mock.calls.length, before);
  } finally {
    env.PAYMENT_PRICE_IDS = saved;
  }
});

await test("a wrong billing period is rejected before any provider request", async () => {
  const before = mock.calls.length;
  const saved = env.PAYMENT_PRICE_IDS;
  env.PAYMENT_PRICE_IDS = JSON.stringify({ pro_monthly: { monthly: "price_month_pro_monthly", annual: "price_annual_pro_monthly" } });
  try {
    const res = await postApi("/api/pay/checkout", env, { body: JSON.stringify({ plan_id: "pro_monthly", billing: "annual" }) });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.error, "billing_period_not_available");
    assert.equal(mock.calls.length, before);
  } finally {
    env.PAYMENT_PRICE_IDS = saved;
  }
});

// ---------- fulfillment: one effect, one grant, whatever route carries it ----------

const session = (id, orderId, tierId, projectId = "prj_test_project") => ({
  id,
  metadata: { shipsite_project_id: projectId, order_id: orderId, shipsite_tier_id: tierId, buyer_email: "buyer@example.com" },
  payment_status: "paid",
  mode: "payment",
  customer: "cus_test",
  subscription: null,
});

const invoice = (id, orderId, tierId, projectId = "prj_test_project") => ({
  id,
  subscription: "sub_test",
  customer_email: "buyer@example.com",
  metadata: { shipsite_project_id: projectId, order_id: orderId, shipsite_tier_id: tierId },
});

function seedOrder(db, orderId, tierId, projectId = "prj_test_project") {
  db.tables.get("pay_checkout_orders").rows.push({
    id: orderId,
    project_id: projectId,
    user_id: null,
    email: "buyer@example.com",
    name: "Test Buyer",
    tier_id: tierId,
    price_usd: 29,
    currency: "USD",
    status: "pending",
    stripe_session_id: "cs_seed",
    livemode: false,
    created_at: nowIso(),
    updated_at: nowIso(),
  });
}

await test("the webhook and the relay fulfill the same order exactly once", async () => {
  const db = createHarnessDb({
    entitlement_grants: [],
    pay_checkout_orders: [],
    site_events: [],
  });
  const e = { ...env, DB: db };
  const orderId = "ord_test_fulfil";
  seedOrder(db, orderId, "pro_monthly");
  const event = {
    id: "evt_test_fulfil",
    type: "checkout.session.completed",
    livemode: false,
    data: { object: session("cs_test_fulfil", orderId, "pro_monthly") },
  };

  const first = await fulfillStripeEvent(event, e);
  assert.deepEqual(first, { received: true });
  const grants = db.tables.get("entitlement_grants").rows;
  assert.equal(grants.length, 1, "exactly one grant for one effect");
  assert.equal(grants[0].idempotency_key, "stripe:grant:prj_test_project:ord_test_fulfil");
  assert.equal(grants[0].project_id, "prj_test_project");
  assert.equal(grants[0].tier_id, "pro_monthly");
  assert.equal(grants[0].order_id, orderId);
  const orders = db.tables.get("pay_checkout_orders").rows;
  assert.equal(orders[0].status, "active");
  assert.ok(orders[0].plan_expires_at, "the paid plan's window is recorded");

  const second = await fulfillStripeEvent(event, e);
  assert.deepEqual(second, { received: true });
  assert.equal(db.tables.get("entitlement_grants").rows.length, 1, "a duplicate event grants nothing new");

  const third = await fulfillStripeEvent({
    id: "evt_test_fulfil_2",
    type: "invoice.payment_succeeded",
    livemode: false,
    data: { object: invoice("in_test_fulfil", orderId, "pro_monthly") },
  }, e);
  assert.deepEqual(third, { received: true });
  assert.equal(db.tables.get("entitlement_grants").rows.length, 1, "a second event for the same order grants nothing new");

  const completions = db.tables.get("site_events").rows.filter((r) => r.name === "checkout_completed");
  assert.equal(completions.length, 1, "one analytics completion for one fulfilled order");
  assert.equal(completions[0].order_id_digest, orderId);
  assert.equal(completions[0].amount_usd, 29);
  assert.equal(completions[0].provider, "stripe");
});

await test("an event for another project or an unknown order is never fulfilled", async () => {
  const db = createHarnessDb({ entitlement_grants: [], pay_checkout_orders: [], site_events: [] });
  const e = { ...env, DB: db };
  seedOrder(db, "ord_mine", "pro_monthly");

  const other = await fulfillStripeEvent({
    id: "evt_other_project",
    type: "checkout.session.completed",
    livemode: false,
    data: { object: session("cs_other", "ord_other", "pro_monthly", "prj_someone_else") },
  }, e);
  assert.equal(other, false, "another project's metadata is not fulfilled");
  assert.equal(db.tables.get("entitlement_grants").rows.length, 0);

  const unknown = await fulfillStripeEvent({
    id: "evt_unknown_order",
    type: "checkout.session.completed",
    livemode: false,
    data: { object: session("cs_unknown", "ord_never_saved", "pro_monthly") },
  }, e);
  assert.equal(unknown, false, "an order this site never persisted is left ungranted and unrecorded");
  assert.equal(db.tables.get("pay_checkout_orders").rows.length, 1, "no order row invented");
  assert.equal(db.tables.get("entitlement_grants").rows.length, 0);
  assert.equal(db.tables.get("site_events").rows.length, 0);
});

// ---------- session routes against a standard shipsite_sessions row ----------

const SESSION_COOKIE = "shipsite_session";
const HINT_COOKIE = "shipsite_session_hint";
const sessionToken = "offline-harness-session-token";
const sessionHash = sha256Hex(sessionToken);
const futureIso = new Date(Date.now() + 7 * 86400000).toISOString();

function sessionDb(expiresAt) {
  return createHarnessDb({
    shipsite_sessions: [{
      id: "sess_offline_test",
      token_hash: sessionHash,
      user_sub: "user_offline_test",
      user_email: "tester@example.com",
      expires_at: expiresAt,
    }],
    entitlement_grants: [],
    pay_checkout_orders: [],
    site_events: [],
  });
}

async function getMe(db, cookie) {
  const request = new Request("https://aiquizgenerator.test/api/auth/me", {
    headers: cookie ? { cookie } : {},
  });
  return router.handle(request, { DB: db, SHIPSITE_PROJECT_ID: "prj_test_project" }, {
    waitUntil: () => {},
    passThroughOnException: () => {},
  });
}

const router = createRouter({
  assetFetch: async () => null,
  notFound: async () => null,
  apiHandler: (request, env, ctx) => handleApi(request, env, ctx),
});

await test("/api/auth/me answers the standard session row with signedIn and a free plan", async () => {
  const res = await getMe(sessionDb(futureIso), `${SESSION_COOKIE}=${sessionToken}`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.signedIn, true);
  assert.equal(body.user.email, "tester@example.com");
  assert.equal(body.user.name, null);
  assert.equal(body.user.picture, null);
  assert.equal(body.plan, "free");
  assert.equal(body.subscription, false);
});

await test("/api/auth/me answers 401 without a session and with an expired one", async () => {
  const anonymous = await getMe(sessionDb(futureIso), null);
  assert.equal(anonymous.status, 401);
  assert.deepEqual(await anonymous.json(), { signedIn: false });

  const expired = await getMe(sessionDb(new Date(Date.now() - 60000).toISOString()), `${SESSION_COOKIE}=${sessionToken}`);
  assert.equal(expired.status, 401);
  assert.deepEqual(await expired.json(), { signedIn: false });
});

await test("/api/auth/logout revokes the row and clears the cookies", async () => {
  const db = sessionDb(futureIso);
  const res = await router.handle(new Request("https://aiquizgenerator.test/api/auth/logout", {
    method: "POST",
    headers: { cookie: `${SESSION_COOKIE}=${sessionToken}; ${HINT_COOKIE}=1` },
  }), { DB: db, SHIPSITE_PROJECT_ID: "prj_test_project" }, { waitUntil: () => {}, passThroughOnException: () => {} });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), "/");
  const setCookie = res.headers.get("set-cookie") || "";
  assert.ok(setCookie.includes(`${SESSION_COOKIE}=`), "the session cookie is cleared");
  assert.ok(setCookie.includes(`${HINT_COOKIE}=`), "the hint cookie is cleared");
  assert.equal(db.tables.get("shipsite_sessions").rows.length, 0, "the session row is deleted");

  const after = await getMe(db, `${SESSION_COOKIE}=${sessionToken}`);
  assert.equal(after.status, 401, "a revoked session no longer answers 200");
});

// ---------- end-to-end signed webhook: order -> callback -> receipt -> grant ----------
// The event is signed exactly as Stripe signs it (HMAC-SHA256 over
// "t=<ts>.<raw body>" with this endpoint's webhook secret) and posted to the
// router's /api/pay/webhook, so verifyStripeSignature runs on the real path.
// No network is used: the only writes are this harness's in-memory D1.

const WEBHOOK_SECRET = "whsec_offline_harness";
const webhookUtf8 = (value) => new TextEncoder().encode(value);

async function stripeSignatureHeader(secret, body, timestamp = Math.floor(Date.now() / 1000)) {
  const key = await crypto.subtle.importKey("raw", webhookUtf8(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = await crypto.subtle.sign("HMAC", key, webhookUtf8(`${timestamp}.${body}`));
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `t=${timestamp},v1=${hex}`;
}

async function postWebhook(db, body, header) {
  return router.handle(new Request("https://aiquizgenerator.test/api/pay/webhook", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(header ? { "stripe-signature": header } : {}),
    },
    body,
  }), { ...env, DB: db, STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET }, {
    waitUntil: () => {},
    passThroughOnException: () => {},
  });
}

// The four approved test tiers: Pro $3 for the first month then $9/month,
// Studio $29/month, and their annual counterparts. Amounts are not asserted
// here (the contract file is the price source of truth); the assertions are
// the receipt (order active), the grant's tier_id and the analytics record.
const WEBHOOK_TIERS = [
  { id: "pro", label: "入门 Pro（$3 首月，之后 $9/月）" },
  { id: "pro-annual", label: "Pro 年付" },
  { id: "studio", label: "Studio（$29/月）" },
  { id: "studio-annual", label: "Studio 年付" },
];

const webhookSession = (orderId, tierId) => ({
  id: `cs_test_${tierId.replace(/-/g, "_")}`,
  metadata: {
    shipsite_project_id: "prj_test_project",
    order_id: orderId,
    shipsite_tier_id: tierId,
    buyer_email: "buyer@example.com",
  },
  payment_status: "paid",
  mode: "payment",
});

for (const tier of WEBHOOK_TIERS) {
  await test(`signed webhook fulfills ${tier.id}: order active, receipt recorded, grant issued`, async () => {
    const db = createHarnessDb({ entitlement_grants: [], pay_checkout_orders: [], site_events: [] });
    const orderId = `ord_${tier.id.replace(/-/g, "_")}`;
    seedOrder(db, orderId, tier.id);
    const body = JSON.stringify({
      id: `evt_offline_${tier.id.replace(/-/g, "_")}`,
      type: "checkout.session.completed",
      livemode: false,
      data: { object: webhookSession(orderId, tier.id) },
    });
    const header = await stripeSignatureHeader(WEBHOOK_SECRET, body);

    const res = await postWebhook(db, body, header);
    assert.equal(res.status, 200, `webhook status ${res.status}`);
    assert.deepEqual(await res.json(), { received: true }, "acknowledged only after the writes commit");

    // /orders receipt: the site's own order row is the fulfillment record.
    const order = db.tables.get("pay_checkout_orders").rows.find((r) => r.id === orderId);
    assert.ok(order, "the persisted order exists");
    assert.equal(order.status, "active", "the receipt shows the fulfilled order");
    assert.ok(order.plan_expires_at, "the paid plan's window is recorded");

    // entitlement: exactly one grant for this order, with the right tier.
    const grants = db.tables.get("entitlement_grants").rows;
    assert.equal(grants.length, 1, "exactly one grant for the fulfilled order");
    assert.equal(grants[0].tier_id, tier.id, `the grant is the ${tier.id} tier`);
    assert.equal(grants[0].idempotency_key, `stripe:grant:prj_test_project:${orderId}`);
    assert.equal(grants[0].customer_email, "buyer@example.com");

    // the fulfillment receipt is also recorded for Studio attribution
    const completions = db.tables.get("site_events").rows.filter((r) => r.name === "checkout_completed");
    assert.equal(completions.length, 1, "one checkout_completed record");
    assert.equal(completions[0].order_id_digest, orderId);
    assert.equal(completions[0].provider, "stripe");
  });
}

await test("a wrongly signed webhook is refused and grants nothing", async () => {
  const db = createHarnessDb({ entitlement_grants: [], pay_checkout_orders: [], site_events: [] });
  seedOrder(db, "ord_bad_sig", "studio");
  const body = JSON.stringify({
    id: "evt_offline_bad_sig",
    type: "checkout.session.completed",
    livemode: false,
    data: { object: webhookSession("ord_bad_sig", "studio") },
  });
  const forged = await stripeSignatureHeader("whsec_wrong_secret", body);

  const res = await postWebhook(db, body, forged);
  assert.equal(res.status, 400, "a wrong signature is refused");
  assert.deepEqual(await res.json(), { received: false, error: "invalid_signature" });

  const order = db.tables.get("pay_checkout_orders").rows.find((r) => r.id === "ord_bad_sig");
  assert.equal(order.status, "pending", "the order is untouched");
  assert.equal(db.tables.get("entitlement_grants").rows.length, 0, "no entitlement for an unverified event");
  assert.equal(db.tables.get("site_events").rows.length, 0, "no receipt event for an unverified event");
});

await test("a webhook with no signature header is refused and grants nothing", async () => {
  const db = createHarnessDb({ entitlement_grants: [], pay_checkout_orders: [], site_events: [] });
  seedOrder(db, "ord_no_sig", "pro");
  const body = JSON.stringify({
    id: "evt_offline_no_sig",
    type: "checkout.session.completed",
    livemode: false,
    data: { object: webhookSession("ord_no_sig", "pro") },
  });

  const res = await postWebhook(db, body, null);
  assert.equal(res.status, 400);
  assert.equal(db.tables.get("entitlement_grants").rows.length, 0);
  assert.equal(db.tables.get("pay_checkout_orders").rows.find((r) => r.id === "ord_no_sig").status, "pending");
});

if (failures) {
  console.error(`\n${failures} offline checkout test(s) failed`);
  process.exit(1);
}
console.log(`\nall offline checkout tests passed (${plans.length} plan(s) in the contract)`);
