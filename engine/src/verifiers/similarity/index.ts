import type { Finding } from "@vv/shared-types";
import { digestOf } from "../../core/canonical";
import { newId } from "../../core/ids";
import { cosine, mean, tokenJaccard } from "../../core/stats";
import { byMethod, isOk, type CollectCtx, type MethodAnalysis, type ProbeRecord, type Verifier } from "../../core/types";
import {
  PROBE_VERSION, collectDeterminism, collectGenerations, collectOneToken, collectReasoning, collectTokenizer,
  compareOneToken, determinismStats, pickRole, reasoningStats, tokenAccounting, tokenizerVector, type Side,
} from "../../probes";

export const SIMILARITY_VERSION = PROBE_VERSION;
const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** Runs every similarity probe against one side. Also used to capture reference snapshots. */
export async function collectSimilaritySide(side: Side) {
  await collectGenerations(side);
  await collectOneToken(side);
  await collectTokenizer(side);
  await collectDeterminism(side);
  await collectReasoning(side);
}

export const similarityVerifier: Verifier = {
  method: "similarity",
  version: SIMILARITY_VERSION,
  async collect(ctx: CollectCtx) {
    const mk = (role: "target" | "reference", ep: { transport: any; model: string }): Side => ({
      transport: ep.transport, model: ep.model, role, method: "similarity", plan: ctx.plan, record: ctx.record,
    });
    ctx.progress("similarity: probing target");
    await collectSimilaritySide(mk("target", ctx.target));
    if (ctx.reference) {
      ctx.progress("similarity: probing live reference");
      await collectSimilaritySide(mk("reference", ctx.reference));
    } else if (ctx.referenceSnapshot) {
      for (const r of ctx.referenceSnapshot.filter((x) => x.method === "similarity")) ctx.record({ ...r, id: newId(), source: "snapshot" });
    }
    // semantic similarity of generation pairs (embedding cosine); fallback is lexical and labelled as such
    const T = pickRole(ctx.records.filter((r) => r.method === "similarity"), "generation", "target");
    const R = pickRole(ctx.records.filter((r) => r.method === "similarity"), "generation", "reference");
    const pairs = T.map((t) => ({ t, r: R.find((x) => x.itemId === t.itemId) })).filter((p) => p.r && isOk(p.t) && isOk(p.r!));
    if (pairs.length) {
      const base = { method: "similarity" as const, probe: "semantic", probeVersion: SIMILARITY_VERSION, role: "meta" as const, source: "live" as const, startedAt: new Date().toISOString(), request: null, response: null, latencyMs: null, attempts: 1 };
      try {
        if (!ctx.embedder) throw new Error("no embedder configured");
        const vecs = await ctx.embedder.embed(pairs.flatMap((p) => [p.t.text ?? "", p.r!.text ?? ""]));
        const sims = pairs.map((p, i) => ({ itemId: p.t.itemId, cosine: cosine(vecs[2 * i]!, vecs[2 * i + 1]!) }));
        ctx.record({ ...base, id: newId(), error: null, data: { measure: "embedding-cosine", model: ctx.embedder.model, sims } });
      } catch (e: any) {
        ctx.record({ ...base, id: newId(), error: null, data: { measure: "lexical-jaccard", reason: String(e?.message ?? e), sims: pairs.map((p) => ({ itemId: p.t.itemId, cosine: tokenJaccard(p.t.text ?? "", p.r!.text ?? "") })) } });
      }
    }
  },

  analyze(all, plan): MethodAnalysis {
    const recs = byMethod(all, "similarity");
    const findings: Finding[] = [];
    const targets = recs.filter((r) => r.role === "target");
    if (!targets.length) return { method: "similarity", version: SIMILARITY_VERSION, status: "skipped", summary: "No similarity evidence collected.", metrics: {}, findings };
    if (targets.every((r) => !isOk(r))) return { method: "similarity", version: SIMILARITY_VERSION, status: "unreachable", summary: "All similarity probes failed.", metrics: {}, findings };

    const hasRef = recs.some((r) => r.role === "reference" && isOk(r));
    const refSource = recs.some((r) => r.role === "reference" && r.source === "snapshot") ? "snapshot" : hasRef ? "live-endpoint" : "none";
    const metrics: Record<string, any> = { referenceSource: refSource };

    // determinism & token accounting need no reference
    const dT = determinismStats(recs, "target"), dR = determinismStats(recs, "reference");
    metrics.determinism = { target: dT, reference: dR };
    const acct = tokenAccounting(recs, "target");
    metrics.tokenAccounting = acct;
    if (acct.issues.length) findings.push({ id: "similarity.token-accounting", severity: "medium", title: "Token accounting inconsistencies", detail: `${acct.issues.length} of ${acct.checked} responses report usage that is internally inconsistent. First: ${acct.issues[0]!.issue}`, evidenceRefs: acct.issues.slice(0, 5).map((i) => i.recordId) });
    if (dT && dR && dT.distinct > dR.distinct && dT.distinct > 1)
      findings.push({ id: "similarity.determinism", severity: "low", title: "Target is less deterministic than reference", detail: `At temperature 0, target produced ${dT.distinct} distinct outputs in ${dT.runs} runs (reference: ${dR.distinct}).`, evidenceRefs: pickRole(recs, "determinism", "target").map((r) => r.id) });

    const rs = reasoningStats(recs, "target");
    metrics.reasoning = { target: rs, reference: reasoningStats(recs, "reference") };

    const tv = tokenizerVector(recs, "target");
    const fingerprints: Record<string, string> = {};
    if (tv) fingerprints.tokenizer = digestOf(tv);

    if (!hasRef) {
      findings.push({ id: "similarity.no-reference", severity: "info", title: "No reference evidence", detail: "No live reference endpoint or approved reference snapshot is available, so reference comparison was not performed. Determinism and token accounting were still assessed.", evidenceRefs: [] });
      return { method: "similarity", version: SIMILARITY_VERSION, status: "insufficient", summary: "No reference available; only reference-free checks were run.", metrics, findings, fingerprints };
    }

    // exact comparison
    const T = pickRole(recs, "generation", "target"), R = pickRole(recs, "generation", "reference");
    const pairs = T.map((t) => ({ t, r: R.find((x) => x.itemId === t.itemId) })).filter((p) => p.r && isOk(p.t) && isOk(p.r!));
    const exact = pairs.filter((p) => p.t.text === p.r!.text).length;
    const normExact = pairs.filter((p) => norm(p.t.text ?? "") === norm(p.r!.text ?? "")).length;
    metrics.exact = { pairs: pairs.length, exactMatch: pairs.length ? exact / pairs.length : null, normalizedMatch: pairs.length ? normExact / pairs.length : null };

    // semantic
    const sem = recs.find((r) => r.probe === "semantic")?.data as any;
    if (sem?.sims?.length) metrics.semantic = { measure: sem.measure, model: sem.model ?? null, mean: mean(sem.sims.map((s: any) => s.cosine)), min: Math.min(...sem.sims.map((s: any) => s.cosine)), n: sem.sims.length };
    if (sem?.measure === "lexical-jaccard") findings.push({ id: "similarity.semantic-fallback", severity: "info", title: "Semantic similarity used lexical fallback", detail: "No embedding model configured; token-overlap (Jaccard) was used instead and is a weaker proxy.", evidenceRefs: [] });

    // token distribution
    const ot = compareOneToken(recs);
    metrics.oneToken = ot;
    if (!ot.logprobsAvailable && ot.pairs) findings.push({ id: "similarity.no-logprobs", severity: "info", title: "Logprobs unavailable", detail: "Vendor or reference did not return logprobs; only top-1 token agreement could be compared.", evidenceRefs: [] });
    if (ot.meanJs !== null && ot.meanJs > 0.1) findings.push({ id: "similarity.token-divergence", severity: ot.meanJs > 0.3 ? "high" : "medium", title: "First-token distribution diverges from reference", detail: `Mean Jensen-Shannon divergence ${ot.meanJs.toFixed(3)} over ${ot.pairs} prompts (max ${ot.maxJs!.toFixed(3)}). This is a behavioral difference, not proof of lower quality or a specific precision.`, evidenceRefs: ot.rows.slice(0, 5).map((r) => r.itemId) });

    // tokenizer
    const rv = tokenizerVector(recs, "reference");
    if (tv && rv) {
      const mism = tv.map((v, i) => (v !== rv[i] ? i : -1)).filter((i) => i >= 0);
      metrics.tokenizer = { compared: tv.length, mismatches: mism.length, targetVector: tv, referenceVector: rv };
      if (mism.length) findings.push({ id: "similarity.tokenizer", severity: "high", title: "Tokenizer fingerprint differs from reference", detail: `${mism.length}/${tv.length} stress strings tokenize to a different length. Target may use a different tokenizer, vocabulary or special-token handling.`, evidenceRefs: pickRole(recs, "tokenizer", "target").filter((_, i) => mism.includes(i)).map((r) => r.id) });
    } else metrics.tokenizer = { compared: 0, mismatches: null };

    // reasoning
    const rr = metrics.reasoning.reference;
    if (rs && rr && rs.reasoningShare !== rr.reasoningShare)
      findings.push({ id: "similarity.reasoning", severity: "medium", title: "Reasoning behavior differs from reference", detail: `Reasoning trace present in ${(rs.reasoningShare * 100).toFixed(0)}% of target responses vs ${(rr.reasoningShare * 100).toFixed(0)}% for reference.`, evidenceRefs: [] });
    if (rs) fingerprints.reasoning = digestOf({ share: Math.round(rs.reasoningShare * 4) / 4 });
    if (ot.pairs) fingerprints.onetoken = digestOf(ot.rows.map((r) => r.targetTop));

    findings.push({ id: "similarity.caveat", severity: "info", title: "Interpretation", detail: "Similarity is not correctness: different but correct answers lower similarity without implying degradation.", evidenceRefs: [] });
    const parts = [
      metrics.exact.exactMatch != null && `exact match ${(metrics.exact.exactMatch * 100).toFixed(0)}%`,
      metrics.semantic && `semantic ${metrics.semantic.mean.toFixed(3)}`,
      ot.meanJs != null && `first-token JS ${ot.meanJs.toFixed(3)}`,
      metrics.tokenizer.mismatches != null && `tokenizer mismatches ${metrics.tokenizer.mismatches}/${metrics.tokenizer.compared}`,
    ].filter(Boolean);
    return { method: "similarity", version: SIMILARITY_VERSION, status: "ok", summary: `vs ${refSource} reference: ${parts.join(", ")}.`, metrics, findings, fingerprints };
  },
};
