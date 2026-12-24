# Evidence format

Schema: `packages/validators/src/index.ts` (`evidenceArtifactSchema`). Files: `storage/evidence/<date>/<artifactId>.json`, canonical JSON (sorted keys).

```jsonc
{
  "schemaVersion": 1,
  "artifactId": "uuid",
  "createdAt": "ISO-8601",
  "engineVersion": "0.1.0",
  "plan": {                       // the fixed verification plan
    "suiteKey": "core", "suiteVersion": "1.0.0", "suiteDigest": "sha256",
    "methods": ["benchmark", "..."],
    "params": { "temperature": 0, "seed": null, "maxTokens": 1024, "samplesPerItem": 1, "...": "..." },
    "probeVersions": { "benchmark": "1.0.0", "...": "..." },
    "target": { "baseUrl": "...", "declaredModel": "...", "claimedRevision": null, "claimedPrecision": "BF16", "...": "..." },
    "reference": { "kind": "endpoint|snapshot|none", "repo": null, "revision": null, "snapshotDigest": null }
  },
  "planDigest": "sha256(canonical plan)",
  "configDigest": "sha256(suite, params, probe versions, target, reference)",
  "probes": [ ProbeRecord ],
  "artifactDigest": "sha256(canonical JSON of everything above)"
}
```

## ProbeRecord
`id, method, probe, probeVersion, itemId, category, role (target|reference|judge|meta), source (live|snapshot), startedAt, request{method,path,body}, response{status, headers(selected), body (raw)}, stream{ttftMs, chunkCount, chunkOffsetsMs}, text, usage, latencyMs, attempts, error{kind,message,status}, item (checker + ground truth), data (meta probes: history, catalogue, safetensors headers…)`.

Request headers (including `Authorization`) are **never** recorded. Streamed responses are reconstructed into a non-streaming-shaped body (`_reconstructedFromStream: true`) with timing alongside.

## Integrity
`verifyArtifact()` re-validates the schema, recomputes `artifactDigest` and `planDigest`. `GET /api/runs/:id/integrity` additionally checks the digest recorded in Postgres. Embedding vectors are not stored — only the computed cosine and the embedding model id (documented trade-off to keep artifacts small).

## Comparison
`compareArtifacts(baseline, current)` needs only two artifacts. Gate checks: suite key/version/digest, model identity, claimed revision, reference revision, request parameters, per-method probe versions, method sets, config digest. `blocking` issues remove the affected methods from comparison (`comparableMethods`); `warning` issues are reported.
