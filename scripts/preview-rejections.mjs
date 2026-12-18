// Run from repo root with Node 22.13+: node scripts/preview-rejections.mjs
// No remote DB, credentials, provider IDs or hosted checkout. Empty fixture only.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import worker from '../worker.mjs';

const read = path => readFileSync(path, 'utf8');
const fixture = JSON.parse(read('.shipsite/plan/offline-checkout.json'));
assert.equal(fixture.offlineOnly, true);
assert.deepEqual(fixture.plans ?? [], [], 'New fixtures require a reviewed provider mapping test');
assert.deepEqual([...fixture.reject].sort(), ['missing_price','unknown_plan','wrong_interval']);
const contract = JSON.parse(read('.shipsite/plan/pricing.md').split('```json')[1].split('```')[0]);
const db = new DatabaseSync(':memory:');
for (const file of readdirSync('migrations').filter(f => f.endsWith('.sql')).sort()) db.exec(read(`migrations/${file}`));
const rows = db.prepare('SELECT id,billing_period,price_cents,intro_price_cents,currency FROM plans WHERE id != ? ORDER BY id').all('free');
const expected = contract.tiers.filter(t => t.price_usd > 0).map(t => [t.id,t.billing_period,t.price_usd*100,t.intro_offer ? t.intro_offer.price_usd*100 : null,'USD']).sort();
assert.equal(expected.length, 4);
assert.deepEqual(rows.map(row => Object.values(row)), expected);
console.table(rows);

// Only adapt D1's statement interface; run the real queries and migration constraints.
const DB = { prepare(sql) {
  const stmt = db.prepare(sql);
  return {
    args: [], bind(...args) { this.args = args; return this; },
    first() { return stmt.get(...this.args) ?? null; },
    all() { return { results: stmt.all(...this.args) }; },
    run() { return { meta: stmt.run(...this.args), success: true }; }
  };
}};
const token = randomUUID();
const now = new Date().toISOString();
db.prepare('INSERT INTO users VALUES (?,?,?,?,?,?)').run('u','local','sample@example.invalid','Sample',now,now);
db.prepare('INSERT INTO sessions VALUES (?,?,?,?)').run(createHash('sha256').update(token).digest('hex'),'u',new Date(Date.now()+60000).toISOString(),now);
const env = { DB, SHIPSITE_ENVIRONMENT: 'preview' };
const calls = [];
const original = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  calls.push(new Request(url, init));
  throw new TypeError('Offline: provider request forbidden');
};
const origin = 'https://preview.invalid';
const key = randomUUID();
let client = '192.0.2.1';
async function probe(path, status, signedIn = true, body) {
  const request = new Request(origin + '/api/' + path, {
    method: body ? 'POST' : 'GET', body,
    headers: { origin, 'cf-connecting-ip': client, 'content-type': 'application/json', 'Idempotency-Key': key,
      ...(signedIn ? { cookie: `aq_session=${token}` } : {}) }
  });
  const res = await worker.fetch(request, env, {});
  assert.equal(res.status, status, `${path}: ${res.status} expected ${status}`);
  return res;
}
try {
  const checkout = 'pay/checkout?plan=';
  await probe(checkout + 'unknown', 400);
  await probe(checkout + 'free', 400);
  // Simulate a paid row with no usable price, not just the legitimate free tier.
  db.exec('SAVEPOINT missing_price');
  try {
    db.prepare('UPDATE plans SET price_cents=0 WHERE id=?').run(rows[0].id);
    const missing = await probe(checkout + rows[0].id, 400);
    assert.equal((await missing.json()).error, 'invalid_plan');
  } finally {
    db.exec('ROLLBACK TO missing_price; RELEASE missing_price');
  }
  const entry = await probe(checkout + rows[0].id, 302, false);
  assert.equal(new URL(entry.headers.get('location')).searchParams.get('next'), '/api/' + checkout + rows[0].id);
  for (const row of rows) {
    const wrong = row.billing_period === 'month' ? 'year' : 'month';
    const path = checkout + row.id + '&interval=';
    const rejected = await probe(path + wrong, 400);
    assert.equal((await rejected.json()).error, 'wrong_interval');
  }
  client = '192.0.2.2';
  for (const row of rows) {
    const unavailable = await probe(checkout + row.id + '&interval=' + row.billing_period, 503);
    assert.equal((await unavailable.json()).error, 'payment_not_connected');
  }
  // Lose both responses at the client boundary. No real checkout is permitted.
  client = '192.0.2.3';
  const interrupted = async () => {
    const response = await probe(checkout + 'pro', 503);
    await response.body.cancel();
    throw new TypeError('connection lost');
  };
  await Promise.all([assert.rejects(interrupted(), /connection lost/), assert.rejects(interrupted(), /connection lost/)]);
  await probe('pay/status', 404);
  // Explicit negative replay probe, not an automatic client retry.
  await probe(checkout + 'pro', 503);
  await probe('pay/webhook', 503, false, '{}');
  await probe('ai/quiz', 401, false, '{}');
  await probe('ai/quiz', 403, true, '{}');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM orders').get().n, 0);
  assert.equal(calls.length, 0);
  console.log('Closed paths only: no orders or provider requests. Status absent; no positive checkout or delivery coverage.');
} finally {
  globalThis.fetch = original;
  db.close();
}
