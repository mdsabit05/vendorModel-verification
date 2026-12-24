import type { EvidenceClass, Finding } from "@vv/shared-types";
import { digestOf } from "../../core/canonical";
import { newId } from "../../core/ids";
import { byMethod, isOk, type CollectCtx, type MethodAnalysis, type ProbeRecord, type Verifier } from "../../core/types";
import { PROBE_VERSION, collectOneToken, compareOneToken, type Side } from "../../probes";
import { toRecord } from "../../transport/chat";
import {
  canonTags, fetchRepoConfig, fetchRepoTree, hashRemote, parseRepo, precisionFromInspection, readSafetensorsHeader, tagsAgree,
} from "./inspect";

export const QUANTIZATION_VERSION = PROBE_VERSION;
/** Mean first-token JS divergence above which behavior is called "measurably different" from the reference. */
export const BEHAVIOR_DIVERGENCE_THRESHOLD = 0.05;

const meta = (ctx: CollectCtx, probe: string, data: unknown, error: string | null = null): ProbeRecord => ({
  id: newId(), method: "quantization", probe, probeVersion: QUANTIZATION_VERSION, role: "meta", source: "live", startedAt: new Date().toISOString(),
  request: null, response: null, latencyMs: null, attempts: 1, error: error ? { kind: "inspect", message: error } : null, data,
});

export async function collectQuantizationSide(side: Side) {
  await collectOneToken(side);
}

export const quantizationVerifier: Verifier = {
  method: "quantization",
  version: QUANTIZATION_VERSION,
  async collect(ctx) {
    const { transport } = ctx.target;
    const t = ctx.plan.params.requestTimeoutMs;
    ctx.progress("quantization: metadata");
    ctx.record(toRecord({ method: "quantization", probe: "catalogue", probeVersion: QUANTIZATION_VERSION, role: "target" }, { method: "GET", path: "/models" }, await transport.request({ path: "/models", retries: 1, timeoutMs: t }), new Date().toISOString()));
    if (ctx.deployment.runtimeConfigUrl)
      ctx.record(toRecord({ method: "quantization", probe: "runtime-config", probeVersion: QUANTIZATION_VERSION, role: "target" }, { method: "GET", path: ctx.deployment.runtimeConfigUrl }, await transport.request({ path: "", absoluteUrl: ctx.deployment.runtimeConfigUrl, retries: 1, timeoutMs: t }), new Date().toISOString()));

    // Reference checkpoint config (public metadata of the approved checkpoint)
    if (ctx.deployment.referenceRepo) {
      try { ctx.record(meta(ctx, "reference-config", { repo: ctx.deployment.referenceRepo, revision: ctx.deployment.referenceRevision, config: await fetchRepoConfig(ctx.deployment.referenceRepo, ctx.deployment.referenceRevision) })); }
      catch (e: any) { ctx.record(meta(ctx, "reference-config", { repo: ctx.deployment.referenceRepo }, String(e?.message ?? e))); }
    }

    // Official checkpoint inspection: precision + published file hashes of the reference repository
    if (ctx.deployment.referenceRepo) {
      ctx.progress("quantization: inspecting reference checkpoint");
      try {
        const rev = ctx.deployment.referenceRevision ?? null;
        const [config, tree] = await Promise.all([fetchRepoConfig(ctx.deployment.referenceRepo, rev).catch(() => null), fetchRepoTree(ctx.deployment.referenceRepo, rev)]);
        const summaries = [];
        for (const f of tree.filter((x) => x.path.endsWith(".safetensors")).slice(0, 3)) summaries.push(await readSafetensorsHeader(`https://huggingface.co/${ctx.deployment.referenceRepo}/resolve/${rev ?? "main"}/${f.path}`, f.path));
        const hashes: Record<string, { published: string | null }> = {};
        for (const f of tree.filter((x) => x.path.endsWith(".safetensors") || x.path.endsWith(".gguf"))) hashes[f.path] = { published: f.sha256 };
        ctx.record(meta(ctx, "reference-inspection", { repo: ctx.deployment.referenceRepo, revision: rev, config, safetensors: summaries, hashes }));
      } catch (e: any) { ctx.record(meta(ctx, "reference-inspection", { repo: ctx.deployment.referenceRepo }, String(e?.message ?? e))); }
    }

    if (ctx.deployment.declaredArtifactHashes) ctx.record(meta(ctx, "declared-hashes", { hashes: ctx.deployment.declaredArtifactHashes }));

    // Inspectable weights (only if the vendor discloses a repository / file we can read)
    const wu = ctx.deployment.weightsUrl;
    if (wu) {
      ctx.progress("quantization: inspecting disclosed weights");
      const repo = parseRepo(wu);
      try {
        if (repo) {
          const [config, tree] = await Promise.all([fetchRepoConfig(repo.repo, repo.revision).catch(() => null), fetchRepoTree(repo.repo, repo.revision)]);
          const st = tree.filter((f) => f.path.endsWith(".safetensors")).slice(0, 3);
          const summaries = [];
          for (const f of st) summaries.push(await readSafetensorsHeader(`https://huggingface.co/${repo.repo}/resolve/${repo.revision ?? "main"}/${f.path}`, f.path));
          const hashes: Record<string, { published: string | null; computed?: string }> = {};
          for (const f of tree.filter((x) => x.path.endsWith(".safetensors") || x.path.endsWith(".gguf") || x.path === "config.json")) {
            hashes[f.path] = { published: f.sha256 };
            if (ctx.plan.params.hashArtifacts && f.sha256) hashes[f.path]!.computed = await hashRemote(`https://huggingface.co/${repo.repo}/resolve/${repo.revision ?? "main"}/${f.path}`);
          }
          ctx.record(meta(ctx, "weights-inspection", { kind: "hf-repo", repo: repo.repo, revision: repo.revision, config, safetensors: summaries, files: tree.map((f) => f.path).slice(0, 200), hashes, ggufNames: tree.filter((f) => f.path.endsWith(".gguf")).map((f) => f.path) }));
        } else if (wu.endsWith(".safetensors")) {
          ctx.record(meta(ctx, "weights-inspection", { kind: "direct-safetensors", safetensors: [await readSafetensorsHeader(wu, wu.split("/").pop()!)], config: null, hashes: {} }));
        } else ctx.record(meta(ctx, "weights-inspection", { kind: "unsupported", url: wu }, "weightsUrl is neither a HuggingFace repo nor a .safetensors file; cannot inspect"));
      } catch (e: any) { ctx.record(meta(ctx, "weights-inspection", { url: wu }, String(e?.message ?? e))); }
    }

    // Behavioural fingerprint (black-box, lowest evidence tier)
    ctx.progress("quantization: behavioral fingerprint");
    await collectQuantizationSide({ transport, model: ctx.target.model, role: "target", method: "quantization", plan: ctx.plan, record: ctx.record });
    if (ctx.reference) await collectQuantizationSide({ transport: ctx.reference.transport, model: ctx.reference.model, role: "reference", method: "quantization", plan: ctx.plan, record: ctx.record });
    else if (ctx.referenceSnapshot) for (const r of ctx.referenceSnapshot.filter((x) => x.method === "quantization")) ctx.record({ ...r, id: newId(), source: "snapshot" });
  },

  analyze(all, plan): MethodAnalysis {
    const recs = byMethod(all, "quantization");
    const findings: Finding[] = [];
    if (!recs.length) return { method: "quantization", version: QUANTIZATION_VERSION, status: "skipped", summary: "No quantization evidence collected.", metrics: {}, findings };
    const one = (p: string) => recs.find((r) => r.probe === p);

    // 1. vendor declarations
    const declaredText = [plan.target.claimedPrecision, plan.target.claimedQuantMethod].filter(Boolean).join(" ");
    const declared = canonTags(declaredText);

    // 2. catalogue / runtime disclosures (vendor-controlled but machine-readable)
    const cat = one("catalogue");
    let entry: Record<string, any> | null = null;
    if (cat && isOk(cat)) {
      const list: any[] = (cat.response!.body as any)?.data ?? [];
      entry = list.find((m) => m?.id === plan.target.declaredModel) ?? null;
    }
    const rtRec = one("runtime-config");
    const runtimeDoc = rtRec && isOk(rtRec) ? (rtRec.response!.body as Record<string, any>) : null;
    const runtimeVals = [runtimeDoc?.quantization, runtimeDoc?.dtype, runtimeDoc?.precision, runtimeDoc?.quantization_config?.quant_method].filter(Boolean);
    const runtimeTags = canonTags(runtimeVals.join(" "));
    const catalogueTags = canonTags([entry?.quantization, entry?.dtype, entry?.precision].filter(Boolean).join(" "));

    // 3. inspected weights
    const wi = one("weights-inspection");
    const wd = wi && !wi.error ? (wi.data as any) : null;
    const inspected = wd ? precisionFromInspection(wd.config, wd.safetensors ?? []) : null;
    if (wi?.error) findings.push({ id: "quantization.inspection-failed", severity: "info", title: "Weight inspection not possible", detail: wi.error.message, evidenceRefs: [wi.id] });

    // 4. artifact hashes (published artifact, NOT proof of what is served)
    const hashChecks: { file: string; status: "match" | "mismatch" | "unverifiable"; detail: string }[] = [];
    const declaredHashes = (one("declared-hashes")?.data as any)?.hashes ?? null;
    if (wd?.hashes && declaredHashes) {
      for (const [file, want] of Object.entries<string>(declaredHashes)) {
        const h = wd.hashes[file];
        if (!h) hashChecks.push({ file, status: "unverifiable", detail: "file not found in inspected repository" });
        else if (h.computed) hashChecks.push({ file, status: h.computed === want ? "match" : "mismatch", detail: `computed sha256 ${h.computed.slice(0, 12)}… vs declared ${want.slice(0, 12)}…` });
        else if (h.published) hashChecks.push({ file, status: h.published === want ? "match" : "mismatch", detail: `repository-published sha256 ${h.published.slice(0, 12)}… vs declared ${want.slice(0, 12)}…` });
        else hashChecks.push({ file, status: "unverifiable", detail: "no published hash" });
      }
      hashChecks.filter((h) => h.status === "mismatch").forEach((h) => findings.push({ id: `quantization.hash.${h.file}`, severity: "high", title: `Artifact hash mismatch: ${h.file}`, detail: h.detail, evidenceRefs: wi ? [wi.id] : [] }));
    }

    // 5. reference checkpoint
    const rc = one("reference-config");
    const ri = one("reference-inspection");
    const rid = ri && !ri.error ? (ri.data as any) : null;
    const refInspected = rid ? precisionFromInspection(rid.config, rid.safetensors ?? []) : null;
    const refTags = new Set<string>([...canonTags(plan.reference?.repo ? `${(rc?.data as any)?.config?.torch_dtype ?? ""}` : ""), ...(refInspected?.tags ?? [])]);

    // 6. behavioral fingerprint vs reference
    const ot = compareOneToken(recs);
    const behaviorKnown = ot.pairs > 0 && ot.meanJs !== null;
    const diverges = behaviorKnown && ot.meanJs! >= BEHAVIOR_DIVERGENCE_THRESHOLD;

    // ---- classification (never claims a specific precision from black-box data) ----
    const contradictions: string[] = [];
    if (declared.size && inspected?.tags.size && !tagsAgree(declared, inspected.tags)) contradictions.push(`Declared ${[...declared].join("/")} but inspected artifact looks like ${[...inspected.tags].join("/")}.`);
    if (declared.size && runtimeTags.size && !tagsAgree(declared, runtimeTags)) contradictions.push(`Declared ${[...declared].join("/")} but runtime disclosure says ${[...runtimeTags].join("/")}.`);
    if (declared.size && catalogueTags.size && !tagsAgree(declared, catalogueTags)) contradictions.push(`Declared ${[...declared].join("/")} but catalogue says ${[...catalogueTags].join("/")}.`);
    if (inspected?.tags.size && runtimeTags.size && !tagsAgree(inspected.tags, runtimeTags)) contradictions.push(`Inspected artifact (${[...inspected.tags].join("/")}) disagrees with runtime disclosure (${[...runtimeTags].join("/")}).`);

    let cls: EvidenceClass = "UNKNOWN";
    const rationale: string[] = [];
    if (inspected?.tags.size && runtimeTags.size && tagsAgree(inspected.tags, runtimeTags) && !contradictions.length) {
      cls = "VERIFIED"; rationale.push("Inspectable weights and runtime disclosure agree" + (declared.size ? " with the vendor declaration." : "."));
      rationale.push("Note: this verifies the disclosed artifact and runtime document; it cannot cryptographically prove the live endpoint serves exactly these bytes.");
    } else if (declared.size || catalogueTags.size) {
      cls = "VENDOR_DECLARED"; rationale.push("Precision/quantization is stated by the vendor" + (inspected?.tags.size ? " (artifact inspected, but no runtime evidence confirms it is what is served)." : " with no independent confirmation."));
    }
    const claimsReferenceEquivalent = !declared.size || [...declared].every((t) => ["BF16", "FP16"].includes(t));
    if (diverges && (cls === "UNKNOWN" || claimsReferenceEquivalent) && cls !== "VERIFIED") {
      cls = "BEHAVIORALLY_SUSPECTED";
      rationale.push(`First-token behavior differs measurably from the reference (mean JS ${ot.meanJs!.toFixed(3)} ≥ ${BEHAVIOR_DIVERGENCE_THRESHOLD}) although ${declared.size ? "the vendor claims reference-grade precision" : "no precision is declared"}. This is statistical suspicion only: it is also consistent with a different engine, kernel, sampling stack or revision, and does not identify a specific precision.`);
    } else if (diverges) rationale.push(`Behavior differs from reference (mean JS ${ot.meanJs!.toFixed(3)}), which is consistent with — but not proof of — the declared lower-precision deployment.`);
    if (!behaviorKnown) rationale.push("No reference evidence available for a behavioral comparison.");
    contradictions.forEach((c) => findings.push({ id: `quantization.contradiction.${digestOf(c).slice(0, 6)}`, severity: "high", title: "Quantization disclosures contradict each other", detail: c, evidenceRefs: [...(wi ? [wi.id] : []), ...(rtRec ? [rtRec.id] : []), ...(cat ? [cat.id] : [])] }));
    if (diverges) findings.push({ id: "quantization.behavior", severity: "medium", title: "Behavioral divergence from reference", detail: `Mean first-token JS ${ot.meanJs!.toFixed(3)} (max ${ot.maxJs!.toFixed(3)}) over ${ot.pairs} prompts. Poor benchmark scores and behavioral divergence do not prove quantization.`, evidenceRefs: ot.rows.slice(0, 5).map((r) => r.itemId) });
    findings.push({ id: "quantization.limits", severity: "info", title: "Evidence limits", detail: "Black-box output cannot establish exact weight precision. Only inspectable weights plus trusted runtime evidence reach VERIFIED.", evidenceRefs: [] });

    const disclosure = { declared: { precision: plan.target.claimedPrecision, method: plan.target.claimedQuantMethod }, catalogue: [...catalogueTags], runtime: [...runtimeTags], inspected: inspected ? [...inspected.tags] : null };
    return {
      method: "quantization", version: QUANTIZATION_VERSION, status: "ok", evidenceClass: cls,
      summary: `${cls.replace("_", " ")}${declared.size ? ` · declared ${declaredText}` : " · nothing declared"}${inspected?.tags.size ? ` · inspected ${[...inspected.tags].join("/")}` : ""}.`,
      metrics: {
        evidenceClass: cls, rationale, declared: declaredText || null, disclosure, inspectedBasis: inspected?.basis ?? [], runtimeEvidence: runtimeDoc ? Object.fromEntries(Object.entries(runtimeDoc).slice(0, 12)) : null,
        referenceInspectedBasis: refInspected?.basis ?? [], referenceFileHashes: rid?.hashes ? Object.fromEntries(Object.entries<any>(rid.hashes).map(([k, v]) => [k, v.published])) : null, referenceCheckpointDtype: (rc?.data as any)?.config?.torch_dtype ?? null, referenceTags: [...refTags],
        hashChecks, behavior: { pairs: ot.pairs, meanJs: ot.meanJs, maxJs: ot.maxJs, top1Agreement: ot.top1Agreement, threshold: BEHAVIOR_DIVERGENCE_THRESHOLD, diverges }, contradictions,
      },
      findings,
      fingerprints: { quantDisclosure: digestOf(disclosure) },
    };
  },
};
