// One worker = one transcript at a time: read → threads → model → compact session record.
import { parentPort } from 'node:worker_threads';
import path from 'node:path';
import { setByteListener, readClaudeSubagentUsage } from './adapters.mjs';
import { readSession } from './clients.mjs';
import { threadify } from './classify.mjs';
import { decide } from './decide.mjs';
import { steps } from './steps.mjs';
import { buildGoals } from './goals.mjs';
import { writeLanguage, writeReceipts, appendSignals, loadGoverned } from './store.mjs';
import { buildReceipt, receiptIdOf } from './receipt.mjs';
import { clientLabel, CLIENTS } from './clients.mjs';
import { extractSignals } from './precedent.mjs';
import { repoOf } from './workstreams.mjs';
import { sessionCost, eventsCost, tokensOf, spanCost } from './cost.mjs';
import { assignThreadIdentities } from './identity.mjs';

let acc = 0;
setByteListener((n) => { acc += n; if (acc > 8e6) { parentPort.postMessage({ progress: acc }); acc = 0; } });


parentPort.on('message', async ({ file, client }) => {
  acc = 0;
  try {
    const s = await readSession(file, client);
    // An unavailable native reader has not observed an empty source or a reset.
    if (s.available === false) { parentPort.postMessage({ ok: true, skip: true }); return; }
    const r = threadify(s);
    const id = s.id || path.basename(file).replace(/\.(gz|zst)$/, '').replace(/\.jsonl$/, '').slice(-36);
    const identity = await assignThreadIdentities({ file, client, id, events: s.ev, threads: r.threads, representation: s.format || client });
    if (identity.conflicts.length) throw new Error(`Thread identity conflicts for ${id}: ${JSON.stringify(identity.conflicts)}`);
    // Observe empty-source resets for identity allocation without storing an empty session.
    if (!s.ev.length) { parentPort.postMessage({ ok: true, skip: true }); return; }
    for (const t of r.threads) { t.id = identity.ids.get(t.id); t.home = identity.ids.get(t.home); t.parent = identity.ids.get(t.parent); t.source_id = s.ev[t.at]?.source_id; }
    // Language the record leaves out goes to a side file; goals are built from per-step facts and tags.
    const full = s.ev.map((e, i) => (e.full ? [i, e.full] : null)).filter(Boolean);
    const lang = { reasoning: s.reasoning || [], full };
    if (lang.reasoning.length || full.length) writeLanguage(id, lang);
    const st = steps(s, lang); const goals = buildGoals(s, r, st, { sessionId: id });
    // Estimated cost from the transcript's own token counts and list prices (src/cost.mjs).
    const ue = s.usageEvents || [];
    for (const t of r.threads) { const c = spanCost(ue, t.spans || [], s.model, client); if (c) t.cost = c; }
    for (const g of goals) { const c = spanCost(ue, g.spans || [], s.model, client); if (c) g.cost = c; }
    // One Agent Work Receipt per piece of work (src/receipt.mjs), and the judgments a person made along the way
    // (src/precedent.mjs), kept locally as precedent candidates and named by the receipt they happened in.
    try {
      const meta = { client, id, model: s.model, mode: s.mode, cwd: s.cwd, repo: repoOf(s.cwd), project: (s.cwd || '').split('/').filter(Boolean).slice(-1)[0] || null, label: clientLabel(client), start: s.start, end: s.end };
      const goalAt = new Map(); for (const g of goals) for (const [a, b] of g.spans || []) for (let i = a; i <= b; i++) goalAt.set(i, g);
      let signals = [];
      try {
        const contract = CLIENTS[client]?.contract; const harness = contract && contract !== 'other' ? contract : client;
        signals = extractSignals(s, { sessionId: id, harness, repo: meta.repo, receiptIdAt: (i) => (goalAt.get(i) ? receiptIdOf(meta, goalAt.get(i).root) : null) });
        appendSignals(signals);
      } catch {}
      const gov = loadGoverned();
      writeReceipts(id, goals.map((g) => { const rid = receiptIdOf(meta, g.root); return buildReceipt(meta, g, st, r.threads.find((t) => t.id === g.root), { governedBy: gov[rid] ?? gov[id] ?? s.governedBy, signals: signals.filter((x) => x.receiptId === rid).map((x) => x.signalId), threads: r.threads }); }));
    } catch {}
    // Subagents run under the session and are billed with it: their tokens count toward the session's cost.
    const sub = client === 'claude' ? await readClaudeSubagentUsage(file, s.sideUsage) : []; const subCost = sub.length ? eventsCost(sub, s.model, client) : 0;
    const subTokens = sub.reduce((a, u) => a + tokensOf(u, client), 0); const mainCost = s.usage ? sessionCost(s, client) : null;
    const tagCounts = {}; for (const x of st) if (x.tag) tagCounts[x.tag] = (tagCounts[x.tag] || 0) + 1;
    // Test, typecheck, lint and build runs, whenever they ran. Passed: finished without an error or failure text.
    const checkRuns = st.filter((x) => x.kind === 'tool' && ['test', 'typecheck', 'lint', 'build'].includes(x.action) && x.result !== 'pending');
    const checks = { attempted: checkRuns.length, passed: checkRuns.filter((x) => x.result === 'pass' || x.result === 'ok').length, failed: checkRuns.filter((x) => x.result === 'fail').length };
    const sess = {
      id, client, file,
      project: (s.cwd || '').split('/').filter(Boolean).slice(-1)[0] || '—', cwd: s.cwd, ...(s.branch ? { branch: s.branch } : {}), model: s.model, mode: s.mode,
      start: s.start, end: s.end, asks: s.ev.filter((e) => e.k === 'ask').length,
      tools: r.tools, errs: r.errs, denied: r.denied, compactions: r.compactions, steers: r.steers, walls: r.walls,
      lang: { reasoning: lang.reasoning.length, full: full.length }, tags: tagCounts, checks,
      ...(s.usage ? { usage: s.usage, tokens: tokensOf(s.usage, client) + subTokens, cost: mainCost == null || subCost == null ? null : +(mainCost + subCost).toFixed(4) } : {}), ...(sub.length ? { subagents: { messages: sub.length, tokens: subTokens, cost: subCost } } : {}), ...(s.interrupts ? { interrupts: s.interrupts } : {}),
      goals: goals.map((g) => ({ id: g.id, root: g.root, title: g.title, origin: g.origin, threads: g.threads, episodes: g.episodes.map((e) => e.kind), spans: g.spans, outcome: g.outcome, status: g.status, backtracks: g.backtracks, conf: g.conf, ...(g.cost ? { cost: g.cost } : {}), ...(g.checkedAfterChange != null ? { checkedAfterChange: g.checkedAfterChange } : {}), ...(g.jev ? { jev: g.jev, agree: g.agree, corroborated: g.corroborated, corroboration: g.corroboration } : {}) })),
      threads: r.threads.map((t) => decide({ id: t.id, at: t.at, source_id: t.source_id, origin: t.origin, kind: t.kind, title: t.title, ask: t.ask, notes: t.notes, moves: t.moves, backs: t.backs, status: t.status, claim: t.claim, subj: t.subj, errs: t.errs, home: t.home, parent: t.parent, t0: t.t0, t1: t.t1, spans: t.spans || [], feat: t.feat, ...(t.orgx_artifacts?.length ? { orgx_artifacts: t.orgx_artifacts } : {}), ...(t.cost ? { cost: t.cost } : {}) })),
    };
    parentPort.postMessage({ ok: true, sess });
  } catch (err) { parentPort.postMessage({ ok: false, error: String(err).slice(0, 200) }); }
});
