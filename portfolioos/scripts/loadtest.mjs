#!/usr/bin/env node
/**
 * Dependency-free load test. Ramps concurrent "virtual users", each looping over read-heavy
 * endpoints with a real bearer token, and reports p50/p95/p99 latency, error rate and RPS per step.
 *
 *   BASE_URL=http://localhost:3020 TOKEN=<access token> node scripts/loadtest.mjs
 *
 * Options (env): STEPS="25,100,250,500,1000"  STEP_SECONDS=30  THINK_MS=500  PATHS="/api/a,/api/b"
 *
 * NEVER point this at production or at real third parties. It sends only authenticated GETs to
 * your own API, but 1000 users of load against prod is exactly the outage it exists to prevent.
 */
const BASE = (process.env.BASE_URL ?? 'http://localhost:3020').replace(/\/$/, '');
const TOKEN = process.env.TOKEN;
if (!TOKEN) { console.error('Set TOKEN to a valid access token.'); process.exit(1); }
if (!/localhost|127\.0\.0\.1|staging|\.test/.test(BASE) && process.env.I_KNOW_THIS_IS_NOT_PROD !== '1') {
  console.error(`Refusing ${BASE}: not obviously local/staging. Set I_KNOW_THIS_IS_NOT_PROD=1 to override.`);
  process.exit(1);
}
const STEPS = (process.env.STEPS ?? '25,100,250,500,1000').split(',').map(Number);
const STEP_MS = Number(process.env.STEP_SECONDS ?? 30) * 1000;
const THINK = Number(process.env.THINK_MS ?? 500);
const PATHS = (process.env.PATHS ??
  '/api/portfolios,/api/dashboard/summary,/api/holdings,/api/transactions?limit=50,/api/alerts').split(',');

const pct = (a, p) => (a.length ? a[Math.min(a.length - 1, Math.floor((p / 100) * a.length))] : 0);

async function runStep(users) {
  const lat = []; let errors = 0; let total = 0; const codes = {};
  const end = Date.now() + STEP_MS;
  async function vu(i) {
    await new Promise((r) => setTimeout(r, Math.random() * 2000)); // spread the ramp
    let n = i;
    // Real users arrive from many IPs; the pre-auth rate limiter keys on IP, so give each virtual
    // user its own (works against a local API, which trusts one proxy hop).
    const ip = `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${(i & 255) || 1}`;
    while (Date.now() < end) {
      const path = PATHS[n++ % PATHS.length];
      const t0 = performance.now();
      try {
        const res = await fetch(BASE + path, { headers: { Authorization: `Bearer ${TOKEN}`, 'X-Forwarded-For': ip } });
        await res.arrayBuffer();
        lat.push(performance.now() - t0); total++;
        codes[res.status] = (codes[res.status] ?? 0) + 1;
        if (res.status >= 500) errors++;
      } catch { errors++; total++; codes.network = (codes.network ?? 0) + 1; }
      await new Promise((r) => setTimeout(r, THINK * (0.5 + Math.random())));
    }
  }
  await Promise.all(Array.from({ length: users }, (_, i) => vu(i)));
  lat.sort((a, b) => a - b);
  return { users, rps: (total / (STEP_MS / 1000)).toFixed(1), p50: pct(lat, 50).toFixed(0), p95: pct(lat, 95).toFixed(0), p99: pct(lat, 99).toFixed(0), errPct: ((errors / Math.max(1, total)) * 100).toFixed(2), codes };
}

console.log(`target ${BASE}, ${PATHS.length} paths, ${STEP_MS / 1000}s per step`);
for (const u of STEPS) {
  const r = await runStep(u);
  console.log(JSON.stringify(r));
  if (Number(r.errPct) > 5) { console.log('error rate > 5%, stopping ramp'); break; }
}
