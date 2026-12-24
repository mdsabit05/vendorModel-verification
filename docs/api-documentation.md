# API

Base: `/api`. All routes except `/api/auth/*`, `/api/health`, `/api/bootstrap` require the admin session cookie (Better Auth). Errors: `{ "error": string, "details"?: ... }`.

| Method & path | Purpose |
|---|---|
| `GET/POST /vendors`, `GET/PATCH /vendors/:id` | vendors (no delete: history is retained) |
| `GET/POST /models`, `GET/PATCH /models/:id`, `POST /models/:id/reference-snapshots` | models, reference checkpoint, capture approved snapshot (queued) |
| `GET/POST /deployments`, `GET/PATCH /deployments/:id` | deployments (API key write-only) |
| `POST /deployments/:id/verify` | enqueue run `{suiteKey?, methods?, params?}` → 202 run |
| `POST /deployments/:id/baseline` | `{runId}` approve baseline |
| `GET /runs`, `GET /runs/:id`, `GET /runs/:id/analysis/:method` | runs and analyses |
| `GET /runs/:id/probes?method&role&probe&ok&limit&offset`, `GET /evidence/probes/:recordId` | raw evidence |
| `GET /runs/:id/artifact`, `GET /runs/:id/integrity`, `GET /runs/:id/compare/:otherId` | artifact download, digest check, offline comparison |
| `GET /reports`, `GET /reports/:runId` | reports (markdown) |
| `GET /alerts?status&severity&type&deploymentId`, `POST /alerts/:id/acknowledge` | alerts |
| `GET/POST/PATCH/DELETE /notifications`, `POST /notifications/:id/test` | webhook configs |
| `GET /dashboard`, `GET /suites`, `GET /settings` | overview, suites, service status |

## Alert polling without a session
Set `ALERTS_API_TOKEN` (≥ 16 chars). `GET /api/alerts` then also accepts `Authorization: Bearer <token>` (read-only; no other route).

## Webhook
`POST` JSON, headers `x-vv-timestamp`, `x-vv-delivery`, and (if a secret is set) `x-vv-signature: sha256=<hex>` where hex = HMAC-SHA256(secret, `${timestamp}.${rawBody}`). Retried up to 3× on 5xx/429/network errors. Delivery results are stored on the alert.

```json
{
  "event": "alert.created", "alertId": "uuid", "type": "quality_degradation", "severity": "critical",
  "title": "Confirmed quality degradation", "change": "Accuracy fell 73.9 pts vs approved baseline …", "timestamp": "ISO",
  "vendor": {"id": "", "name": ""}, "model": {"id": "", "name": ""}, "deployment": {"id": "", "label": ""},
  "verificationRun": {"id": "", "verdict": "DEGRADED", "artifactDigest": "sha256"},
  "previous": {"accuracy": 1.0}, "current": {"accuracy": 0.26, "confirmations": []}, "evidence": ["probe-record-ids"]
}
```
Alert types: `quality_degradation`, `fingerprint_change`, `configuration_change`, `quantization_disclosure_change`, `performance_deterioration`, `endpoint_unavailable`. Duplicate open alerts of the same type for a deployment are suppressed for 24 h.
