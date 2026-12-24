# Architecture

```
 web (React) ──/api──▶ api (Hono) ──enqueue──▶ Redis/BullMQ ──▶ worker
                         │                                        │
                         ▼                                        ▼
                    PostgreSQL ◀────────── persist ─────── engine.runVerification()
                  (append-only evidence)                    ├─ collect  (network; raw ProbeRecords)
                                                            ├─ artifact (immutable JSON + sha256) ─▶ storage/evidence
                                                            └─ analyze  (pure functions of the artifact)
```

## Key decisions

1. **Collection and analysis are separate.** `Verifier.collect()` is the only code that touches a vendor; `Verifier.analyze(records, plan)` is pure. Because every record embeds its checker/ground truth (`item`), any artifact can be re-scored and compared with no live API.
2. **The engine has no database.** `engine/` takes plain inputs and returns evidence + analyses; `apps/api/src/services/runs.ts` is the only place that persists. This keeps the engine testable against a mock vendor.
3. **Six verifiers are independent.** They share only reusable probes (`engine/src/probes`) and the transport. Drift runs last because it may trigger confirmation rounds of the benchmark.
4. **Evidence is append-only at three levels:** artifact files are written with `wx` (never overwritten) and carry a content digest; Postgres triggers reject `UPDATE`/`DELETE` on `probe_results`, `evidence_items`, `quality_scores`, `comparisons`, `deployment_snapshots`, `reference_snapshots`; suites are registered per `(key, version)` and a changed digest without a version bump is refused.
5. **Plan digest.** The verification plan (suite digest, probe versions, sampling parameters, non-secret deployment config, reference identity) is canonicalised and hashed before the first request. The comparison engine uses it, plus individual checks, to gate comparisons.
6. **Credentials** are AES-256-GCM encrypted at rest, decrypted only inside the worker/webhook sender, and never serialised to the browser (`hasApiKey` booleans only).

## Run lifecycle

`POST /api/deployments/:id/verify` → `verification_runs(queued)` → BullMQ job → worker `executeRun`:
load deployment/reference/history → **preflight** (3 attempts; a dead endpoint short-circuits to `UNREACHABLE` rather than burning timeouts) → collectors in order `benchmark, integrity, quantization, similarity, performance, drift` → artifact written → analyses → verdict → comparison with baseline artifact → persisted in one transaction → alerts created → webhooks dispatched.

A scheduler job ticks every 60 s and starts runs for deployments with monitoring enabled (no overlapping runs per deployment).

## Ideas adopted from the reference projects (re-implemented, not copied)

- **Token-Verifier:** separate collection/comparison; self-contained artifacts; reusable probes (onetoken, tokenizer, determinism, think-effort, token accounting); shared transport; plan digest; raw evidence preserved.
- **llmverify:** layered evidence (metadata → capability → behavioral → statistical), versioned reference snapshots, cost-awareness (preflight, context-probe caps). Likelihood-ratio/Bayesian evidence-family weighting is **not** implemented; verdicts are rule-based and explainable instead.
