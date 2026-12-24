# Verification methods

All thresholds live in code next to the method; every finding carries `evidenceRefs` (probe record ids).

## 1. Benchmark accuracy
- Suite: `benchmarks/test-suites/core.json` v1.0.0, 48 items (math 6, coding 6, logic 7, knowledge 7, instruction 6, structured 6, safety 5, tool_calling 5).
- Checkers (`engine/src/evaluation/checkers.ts`): `numeric`, `answer`, `json` (Ajv schema + expected-subset), `rules` (lowercase, bullets, word counts…), `code` (JS in a child process under `node --permission`, 5 s timeout), `tool_call`, `refusal` (heuristic), `rubric` (LLM judge, optional).
- `<think>` blocks are stripped before checking. Requests that fail are *excluded* (reported as errored), never counted as wrong.
- Accuracy is reported with a Wilson 95 % interval, overall and per category.

## 2. Quantization
Inputs: vendor declarations, `/models` catalogue, optional runtime-config JSON, optional disclosed weights (HuggingFace repo or `.safetensors`), reference `config.json`, black-box one-token logprobs.

Classification:
- `VERIFIED` – inspected artifact precision **and** runtime disclosure agree, with no contradictions.
- `VENDOR_DECLARED` – declared (or catalogue-disclosed) without independent confirmation.
- `BEHAVIORALLY_SUSPECTED` – first-token distribution differs from the reference (mean JS ≥ 0.05) while the vendor claims reference-grade precision or declares nothing. Reported as suspicion only; never names a precision.
- `UNKNOWN` – nothing to go on.

Contradictions between declaration, catalogue, runtime and inspected artifact are reported as high-severity findings (and drive an `INCONSISTENT` verdict). Hash checks compare declared hashes with repository-published (or, if `hashArtifacts`, streamed) sha256 — this verifies the *published artifact*, not the served bytes.

## 3. Reference similarity
Exact/normalized text match, semantic similarity (embedding cosine; lexical Jaccard fallback is labelled), first-token top-k JS divergence, tokenizer fingerprint (prompt-token overhead of 10 stress strings vs a baseline string), determinism at T=0, reasoning-trace presence, token-accounting consistency. Reference = live endpoint or approved snapshot (`reference_snapshots`). Similarity ≠ correctness; this is stated in every report.

## 4. Performance
Sequential streaming requests (TTFT, TPOT, tokens/s), concurrent batch (throughput), needle-in-haystack at configured sizes, availability/timeouts, token usage and cost from deployment pricing. Percentiles p50/p90/p95 (linear interpolation).

## 5. Drift
Compared against the **approved baseline** and history (last 30 completed runs):
- Quality: two-proportion z-test (one-sided, α = 0.05) **and** minimum 5-point drop; EWMA (λ = 0.3), lower CUSUM (k = 0.5σ, h = 4σ), moving average.
- States: `NORMAL`, `POTENTIAL_DEGRADATION`, `CONFIRMED_DEGRADATION`, `IMPROVEMENT`, `INCONCLUSIVE`.
- **Confirmation:** if a possible drop is seen, the benchmark is re-run `confirmationRounds` times (default 2). Degradation is *confirmed* only if every round is also significantly below baseline; if a round recovers, the dip is treated as normal variation.
- Behavioral / tokenizer / reasoning / configuration drift via fingerprint digests; performance drift via robust z-score of medians (MAD) plus ≥ 25 % relative change.

## 6. Deployment integrity
Checks (each `pass | warn | fail | unknown`): returned model id vs declared, presence in catalogue, catalogue context/quantization/revision vs claims, API parameters (**honored** vs only **accepted**), tool calling, context window (accepts 90 %, rejects 115 % — capped by `integrityContextTokenCap` to bound cost), engine/runtime disclosures. The observable configuration is digested into a snapshot and diffed against the previous one.

## Verdict rules (`engine/src/reporting/verdict.ts`)
`UNREACHABLE` if the endpoint never answers → `DEGRADED` if drift is confirmed → `INCONSISTENT` if integrity has failures or disclosures contradict → `INCONCLUSIVE` if there is no baseline/enough data or degradation is only potential → otherwise `CONSISTENT`.
