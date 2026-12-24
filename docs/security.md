# Security

- **Private by construction.** Every `/api` route requires a session; sign-up is rejected by a Better Auth database hook once any user exists (verified: second sign-up returns 403). Pages carry `noindex`.
- **Credentials.** Vendor/reference API keys and webhook secrets are AES-256-GCM encrypted (`CREDENTIAL_ENCRYPTION_KEY`, 32 bytes). API responses expose only `hasApiKey`/`hasSecret`. Authorization headers are not recorded in evidence. **Back up the encryption key** — losing it makes stored credentials unrecoverable; rotating it requires re-entering credentials.
- **Evidence immutability.** DB triggers block UPDATE/DELETE on evidence tables; artifact files are created with exclusive-write and digest-checked. A database superuser or filesystem owner can still tamper — the stored sha256 digests exist so tampering is *detectable* (`/runs/:id/integrity`), not impossible.
- **Code execution.** Coding benchmark answers are model output executed as JavaScript in a child process with `node --permission` (no fs, no child processes, no workers, no network), a 5 s timeout and a temp working directory. This is defence in depth, not a hardened sandbox: for untrusted models at scale run the worker in a container without network access.
- **Webhooks.** HMAC-signed with timestamp; URL is admin-supplied (SSRF is an admin-only concern, but keep the worker off sensitive networks).
- **Outbound requests.** The engine contacts: vendor endpoints, the optional reference endpoint, optional judge/embedding endpoints, and — only when a repo/weights URL is configured — `huggingface.co`. Prompts are fixed suite content; no user/project metadata is sent.
- **Transport.** Terminate TLS in front of the API/web in production and set `BETTER_AUTH_URL`/`WEB_ORIGIN` to the https origins (cookies become `Secure`). The Vite dev proxy keeps the session cookie same-origin.
- **Not implemented:** rate limiting on the login endpoint beyond Better Auth defaults, 2FA, audit log of admin actions.
