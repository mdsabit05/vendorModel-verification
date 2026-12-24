# Vendor Verification (ModelProof): Complete Project Guide
# Vendor Verification (ModelProof): Poori Project Guide

Each section is written twice: **English** first, then **Hinglish** (Hindi in English letters).
Har section do baar likha hai: pehle **English**, phir **Hinglish**.

---

## 1. The one-line pitch / Ek line mein project

**English:** A website that checks whether an AI model vendor really serves the model it claims to, with a focus on
detecting **quantization** (a silently compressed, lower-quality copy of the model).

**Hinglish:** Ye ek website hai jo check karti hai ki AI model bechne wala vendor sach mein wahi model de raha hai jo
woh bolta hai, ya chupke se **quantized** (compress kiya hua, kam quality wala) copy de raha hai.

---

## 2. The problem / Problem kya hai

**English**
- Open models (Llama, Qwen, Gemma, DeepSeek...) are sold by many vendors and aggregators (OpenRouter, etc.).
- A vendor can run the model in lower precision (FP8, INT4) to save money. Output gets slightly worse, but the model
  name stays the same. Users can't see this.
- An aggregator like OpenRouter can also route your request to **different providers** at different times, so the same
  model name may give different quality.
- This project gives evidence-based answers: "is this vendor's model really the same as the original?"

**Hinglish**
- Open models (Llama, Qwen, Gemma, DeepSeek...) kai vendors aur aggregators (OpenRouter) bechte hain.
- Vendor paisa bachane ke liye model ko kam precision (FP8, INT4) mein chala sakta hai. Output thoda kharab hota hai
  par model ka naam wahi rehta hai. User ko pata nahi chalta.
- OpenRouter jaise aggregator alag-alag time par **alag providers** ko request bhej sakte hain, isliye same model naam
  ki quality badal sakti hai.
- Ye project proof ke saath batata hai: "kya is vendor ka model asli model jaisa hi hai?"

---

## 3. Key words you must know / Zaroori shabd

| Term | English meaning | Hinglish |
|---|---|---|
| **Vendor** | Company that serves a model through an API | Model API dene wali company |
| **Model** | The AI model itself (e.g. Gemma 4 31B) | AI model (jaise Gemma 4 31B) |
| **Deployment** | One vendor serving one model at one endpoint (base URL + key + model id) | Ek vendor + ek model + ek endpoint ka combo |
| **Quantization** | Storing weights in fewer bits (BF16 to FP8/INT4) to save cost; slightly lowers quality | Weights ko kam bits mein rakhna; sasta par quality thodi kam |
| **Precision** | Number format of weights: BF16, FP16, FP8, INT8, INT4 | Weights ka number format |
| **Reference model** | Trusted copy of the same model used for comparison | Compare karne ke liye bharosemand asli copy |
| **Provider pin** | Force OpenRouter to use one provider only | OpenRouter ko ek hi provider use karne par majboor karna |
| **Probe** | One request sent to the vendor and its recorded response | Vendor ko bheji gayi ek request + uska jawab |
| **Evidence** | Everything recorded during a run (requests, responses, hashes) | Run ke dauran record hua sab kuch |
| **Run** | One complete verification of one deployment | Ek deployment ki ek poori verification |
| **Baseline** | A past run you approved as "good"; later runs compare to it | Pehle ka approved "achha" run |
| **Drift** | Change over time compared to earlier runs | Pehle ke runs se time ke saath badlav |
| **Verdict** | Final label: Consistent, Degraded, Inconsistent, etc. | Final result label |
| **LLM judge** | Another AI model that grades open-ended answers (optional) | Dusra AI jo open answers ko grade karta hai (optional) |
| **Hash / digest** | Fingerprint of data (SHA-256); changes if data changes | Data ki fingerprint; data badle to hash badal jata hai |

---

## 4. Architecture / System ka structure

```
 Browser (React app)
      |  /api/*  (same website address)
      v
 Cloudflare Worker (Hono API + queue consumer + cron)
   |        |            |
   |        |            +--> Cloudflare Queue  (verification jobs)
   |        +--> Backblaze B2 (report + evidence files)
   +--> Cloudflare D1 (SQLite database)
 Worker --> calls the vendor's API (OpenRouter etc.) during a run
```

**English**
- **Web app (`apps/web`)**: React + Vite + Tailwind. The pages the admin and viewers use.
- **API (`apps/api`)**: Hono (a small web framework). Login, vendors/models/deployments, runs, reports, public pages.
- **Engine (`engine`)**: the verification brain. It sends probes, scores them, builds reports. It does not know about
  databases, so it is easy to test.
- **Database**: Cloudflare D1 (SQLite). Local development uses a SQLite file `.data/vv.db`.
- **File storage**: Backblaze B2 (reports and evidence JSON files). Locally, the `storage/` folder.
- **Queue**: Cloudflare Queues online, Redis + BullMQ locally. A run takes minutes, so it runs in the background.
- **Cron**: every minute it starts monitoring runs that are due.
- It is a **pnpm monorepo**: many packages in one repository (`apps/`, `engine/`, `packages/`).

**Hinglish**
- **Web app (`apps/web`)**: React + Vite + Tailwind. Admin aur viewers jo pages dekhte hain.
- **API (`apps/api`)**: Hono (chhota web framework). Login, vendors/models/deployments, runs, reports, public pages.
- **Engine (`engine`)**: verification ka dimaag. Probes bhejta hai, score karta hai, report banata hai. Isko database ka
  pata nahi hota, isliye test karna aasan hai.
- **Database**: Cloudflare D1 (SQLite). Local mein `.data/vv.db` file.
- **File storage**: Backblaze B2 (report aur evidence JSON files). Local mein `storage/` folder.
- **Queue**: Online Cloudflare Queues, local mein Redis + BullMQ. Run kuch minute leta hai, isliye background mein chalta hai.
- **Cron**: har minute due monitoring runs shuru karta hai.
- Ye ek **pnpm monorepo** hai: ek repository mein kai packages (`apps/`, `engine/`, `packages/`).

### Folder map / Folder ka naksha

| Folder | What it holds / Kya hai |
|---|---|
| `apps/web` | React frontend |
| `apps/api` | API server (Node locally, Worker online) |
| `engine` | Verification engine (verifiers, checkers, report, stats) |
| `packages/database` | Table definitions (Drizzle), migrations, immutability triggers |
| `packages/validators` | Zod schemas (input checking) shared by API and engine |
| `packages/shared-types` | Shared types and text (method names, plain-language descriptions) |
| `packages/api-client` | Small client used by the web app |
| `benchmarks/test-suites/core.json` | The 48 test questions |
| `tests` | Automated tests (vitest), 39 tests |
| `docs` | Documents (this guide, Cloudflare deploy steps) |

---

## 5. How one verification works (step by step) / Ek verification kaise chalti hai

**English**
1. Admin picks a deployment and clicks Verify (or Reverify).
2. The API creates a **run** row with status `queued` and puts a job on the queue.
3. The worker picks the job, loads the deployment (decrypts the vendor's API key), the test suite, history and reference.
4. The engine runs the selected **methods** (section 6), one by one. Every request and response is recorded as a probe.
5. It builds an **evidence artifact** (JSON of all probes + plan + hashes), analyses each method, computes the
   **verdict**, compares with the baseline, and writes a **report** (Markdown).
6. Files go to B2, rows go to the database in one atomic batch (probe results, evidence items, scores, snapshots, alerts).
7. Status becomes `completed`. Alerts may be created and sent to webhooks.

**Hinglish**
1. Admin ek deployment chunta hai aur Verify (ya Reverify) dabata hai.
2. API ek **run** row banati hai (status `queued`) aur queue mein job daal deti hai.
3. Worker job uthata hai, deployment load karta hai (vendor ki API key decrypt karta hai), test suite, history aur reference.
4. Engine chune hue **methods** (section 6) ek-ek karke chalata hai. Har request/response ek probe ke roop mein record hota hai.
5. Phir **evidence artifact** (saare probes + plan + hashes ka JSON) banta hai, har method ka analysis hota hai,
   **verdict** nikalta hai, baseline se compare hota hai, aur **report** (Markdown) likhi jaati hai.
6. Files B2 mein, rows database mein ek atomic batch mein jaati hain (probe results, evidence, scores, snapshots, alerts).
7. Status `completed` ho jata hai. Alerts ban sakte hain aur webhooks ko bheje jate hain.

---

## 6. The six verification methods / Chhe verification methods

### 6.1 Benchmark accuracy

**English:** Sends the **48 questions** and checks answers automatically.
- 8 categories: logic 7, knowledge 7, math 6, coding 6, instruction following 6, structured output (JSON) 6, safety 5,
  tool calling 5.
- Checker types: exact/contains answer, numeric with tolerance, JSON schema, rule checks (word counts etc.), refusal
  detection (safety), tool-call check, code execution (6 items; not scored online), rubric (2 items; need an LLM judge).
- Result is an accuracy with a **Wilson confidence interval** (a range, because 48 questions is a small sample).
- **Honest limit:** the questions are easy. This is a smoke test that catches broken or very weak models. It cannot
  detect quantization by itself.

**Hinglish:** **48 sawal** bhejta hai aur jawab automatically check karta hai. 8 categories hain. Checker alag-alag
type ke hain (exact answer, number, JSON, rules, refusal, tool call, code, rubric). Result accuracy ke saath
**Wilson confidence interval** deta hai (48 sawal chhota sample hai isliye range dete hain).
**Sach baat:** sawal aasan hain. Ye smoke test hai: kharab ya bahut kamzor model pakadta hai, par akele quantization
nahi pakad sakta.

### 6.2 Quantization evidence (the main goal / asli maqsad)

**English:** Collects evidence from several sources and gives an **evidence class**:
- **Declared precision vs behaviour:** you enter what the vendor claims (e.g. "fp8"). We check behaviour matches it.
- **Catalogue and runtime evidence:** the vendor's `/models` list and any runtime config URL are read for fields like
  `quantization`, `dtype`, `precision`.
- **Checkpoint inspection:** if the weights are on Hugging Face, we read tensor types (safetensors header), the model
  config, and the published **file hashes**. We also inspect the **reference repository** (the official model).
- **Behavioural fingerprint:** one-token probability test. We ask the vendor and the reference the same prompts and
  compare their next-token probabilities with **Jensen-Shannon divergence**. Larger = more different. Threshold 0.05.
- **Classes:** `VERIFIED` (weights + runtime agree), `VENDOR_DECLARED` (vendor says so, nothing confirms),
  `BEHAVIORALLY_SUSPECTED` (behaves differently from the reference although full precision is claimed), `UNKNOWN`.
- **Important limit:** behaviour alone never proves a specific precision. It is a suspicion, not a proof.

**Hinglish:** Kai jagah se evidence jama karta hai aur ek **evidence class** deta hai:
- **Declared precision vs behaviour:** vendor ne jo bola ("fp8") woh aap enter karte ho; check hota hai behaviour match karta hai ya nahi.
- **Catalogue aur runtime evidence:** vendor ki `/models` list aur runtime config URL se `quantization`, `dtype`, `precision` jaise fields padhe jaate hain.
- **Checkpoint inspection:** weights Hugging Face par hon to tensor types, config aur **file hashes** padhe jaate hain.
  **Reference repository** (asli model) bhi inspect hoti hai.
- **Behaviour fingerprint:** vendor aur reference ko same prompts bhejkar next-token probabilities ko
  **Jensen-Shannon divergence** se compare karte hain. Zyada = zyada alag. Threshold 0.05.
- **Classes:** `VERIFIED`, `VENDOR_DECLARED`, `BEHAVIORALLY_SUSPECTED`, `UNKNOWN`.
- **Limit:** sirf behaviour se exact precision sabit nahi hoti. Ye shak hai, saboot nahi.

### 6.3 Reference similarity

**English:** Compares the vendor's answers with the reference model's answers (same prompts): text similarity
(token Jaccard), optional embeddings cosine similarity, and agreement on answers. If the reference is a saved
**snapshot** (immutable capture), no live reference call is needed.

**Hinglish:** Vendor ke jawab reference model ke jawabon se compare hote hain (same prompts): text similarity
(token Jaccard), optional embeddings cosine, aur answers ka agreement. Reference ek saved **snapshot** ho sakta hai.

### 6.4 Inference performance

**English:** Measures speed and reliability: **time to first token (TTFT)**, **tokens per second**, **availability**
(how many requests succeeded), and **long-context recall** (hides facts inside long prompts and checks they are found).
Uses percentiles (p50 = typical).

**Hinglish:** Speed aur reliability naapta hai: **TTFT** (pehla word aane ka time), **tokens/second**, **availability**
(kitni requests safal) aur **long-context recall** (lambe prompt mein chhupe facts mil rahe hain ya nahi).

### 6.5 Drift detection

**English:** Compares this run with earlier runs and the approved baseline: accuracy trend, tokenizer fingerprint,
quantization disclosure fingerprint, deployment config, reasoning behaviour. Uses statistics such as **EWMA** and
**CUSUM** (methods that detect small, steady shifts). With no history the result is "Inconclusive".

**Hinglish:** Is run ko pehle ke runs aur baseline se compare karta hai: accuracy trend, tokenizer fingerprint,
quantization disclosure, deployment config. **EWMA** aur **CUSUM** jaise statistics chhote lagataar badlav pakadte hain.
History na ho to "Inconclusive".

### 6.6 Deployment integrity

**English:** Checks the endpoint is what it advertises: model listed in the catalogue, response `model` field,
context window, pricing, **served-by-pinned-provider** check, tokenizer behaviour, and a **snapshot** of the
catalogue entry compared with the previous one (volatile fields like leaderboard scores are ignored).

**Hinglish:** Check karta hai ki endpoint wahi hai jo woh bolta hai: catalogue mein model, response ka `model` field,
context window, pricing, **pinned provider se serve hua ya nahi**, tokenizer, aur pichle snapshot se comparison
(leaderboard jaise badalte fields ignore hote hain).

---

## 7. Verdicts / Final result labels

| Verdict | English | Hinglish |
|---|---|---|
| CONSISTENT | Matches the baseline and no inconsistencies | Baseline se match, koi gadbad nahi |
| DEGRADED | Quality dropped versus baseline | Baseline se quality gir gayi |
| INCONSISTENT | Deployment checks or disclosures contradict each other or earlier runs | Checks ek-dusre se ya pehle se match nahi karte |
| INCONCLUSIVE | Not enough to judge (no baseline / no reference) | Faisla karne ke liye data kam |
| UNREACHABLE | The vendor could not be reached | Vendor tak pahunch nahi paye |

**Public report labels (what viewers see):** Good, Quality has dropped, Issues found, Could not be tested,
**Tested, not yet compared** (the run is real, but there was nothing to compare against).

---

## 8. Tamper-proof evidence (why people can trust it) / Evidence badla nahi ja sakta

**English**
- Probe results, evidence items, quality scores, comparisons and snapshots are **append-only**: database triggers
  refuse UPDATE and DELETE.
- Every artifact has a **SHA-256 digest** over canonical JSON (sorted keys). Change one character and the hash changes.
  The integrity endpoint re-hashes the stored file and compares with the digest saved in the database.
- Only the admin's **delete run** action can remove data. It opens a guard flag (`vv_flags.allow_delete`) inside one
  atomic batch and closes it again, so it can never stay open.

**Hinglish**
- Probe results, evidence, scores, comparisons aur snapshots **append-only** hain: database triggers UPDATE aur DELETE
  rok dete hain.
- Har artifact ka **SHA-256 digest** hota hai. Ek akshar badle to hash badal jata hai. Integrity check file dobara hash
  karke database ke digest se milata hai.
- Sirf admin ka **delete run** data hata sakta hai. Woh ek atomic batch mein guard flag kholta hai aur band kar deta
  hai, isliye flag kabhi khula nahi rehta.

---

## 9. Users and security / Users aur security

**English**
- **Sign-up:** the first account becomes **admin**. Everyone after is a **viewer**. The role is set on the server;
  the browser can't choose it.
- **Admin:** vendors, models, deployments, runs, reports, publish/delete, alerts, settings.
- **Viewer:** only `/api/public/*`: a short summary of reports the admin has **published** (verdict, key numbers,
  concerns). No raw evidence, no full report.
- **Vendor API keys** are encrypted with **AES-256-GCM** (`CREDENTIAL_ENCRYPTION_KEY`) and never sent back to the browser.
- Login uses **better-auth** (email + password, sessions in cookies). Same-origin deployment, so no CORS problems.
- Secrets live in Cloudflare secrets / `.env`, never in the code.

**Hinglish**
- **Sign-up:** pehla account **admin** banta hai. Baaki sab **viewer**. Role server decide karta hai, browser nahi.
- **Admin:** vendors, models, deployments, runs, reports, publish/delete, alerts, settings.
- **Viewer:** sirf `/api/public/*`: admin ne jo reports **publish** ki hain unka chhota summary. Raw evidence ya poori report nahi.
- **Vendor API keys** **AES-256-GCM** se encrypt hoti hain aur browser ko wapas kabhi nahi bheji jaati.
- Login **better-auth** se (email + password, cookie session). Same address par hone ki wajah se CORS problem nahi.
- Secrets Cloudflare secrets / `.env` mein hain, code mein nahi.

---

## 10. Main screens / Mukhya pages

| Page | What it does / Kya karta hai |
|---|---|
| Dashboard | Counts, latest verdicts, accuracy trend, incidents |
| Quick verify | One form: vendor name, base URL, key, model, optional reference and provider pin |
| Vendors / Models / Deployments | Manage records; Models page has "Set reference model" |
| Verification / history | Start runs, see progress, past runs (whole row clickable) |
| Reports | Readable report with tabs, PDF export, Publish, Reverify, Delete |
| Evidence explorer | Browse every probe, request and response |
| Public view / Published | What viewers see: short summary cards |
| Alerts | Open alerts, acknowledge, webhook settings |
| Settings | Service status, AI judge/embedding status |

---

## 11. Technology and why / Technology aur kyun

| Tech | Why we used it / Kyun |
|---|---|
| TypeScript | Safer code; one language everywhere |
| pnpm workspaces | Many packages in one repo, shared code |
| React + Vite + Tailwind + TanStack Query | Fast UI, data fetching and caching |
| Hono | Tiny framework that runs on Node and Cloudflare Workers |
| Drizzle ORM | Typed database queries; same API for D1 and local SQLite |
| Cloudflare D1 | Free SQLite database inside Cloudflare |
| Backblaze B2 (S3 API) | Cheap file storage; `aws4fetch` signs requests |
| Cloudflare Queues + Cron | Background jobs and scheduled monitoring |
| better-auth | Ready-made secure login |
| Zod | Validate every input |
| vitest | Automated tests (39) |

---

## 12. Cloudflare port: what changed and why / Cloudflare par le jaane mein kya badla

**English**
- Postgres became **SQLite/D1**: columns changed (UUID to text, JSON to text, timestamps to milliseconds), triggers
  were rewritten, migrations regenerated.
- D1 has no interactive transactions, so multi-step saves became one **atomic batch**.
- D1 limits: 100 bound parameters per statement (inserts are chunked) and ~2 MB per row (huge probe records are stored
  shortened; the full record stays in the file).
- Files moved from disk to **B2**. The queue moved from Redis/BullMQ to **Cloudflare Queues**.
- Workers can't run model-written code, so the 6 coding questions are "not scored" online.
- Local development still works with Node + SQLite file + Redis.

**Hinglish**
- Postgres se **SQLite/D1** par gaye: columns badle, triggers dobara likhe, migrations dobara bane.
- D1 mein interactive transaction nahi hota, isliye multi-step save ek **atomic batch** ban gaya.
- D1 limits: ek statement mein 100 parameters (isliye inserts chhote tukdon mein) aur ~2 MB per row (bahut bade probe
  records chhote karke store hote hain; poora record file mein rehta hai).
- Files disk se **B2** par gayi. Queue Redis/BullMQ se **Cloudflare Queues** par gayi.
- Workers model ka likha code run nahi kar sakte, isliye 6 coding sawal online "not scored" hain.
- Local development ab bhi Node + SQLite file + Redis se chalta hai.

---

## 13. Current status and honest limits / Abhi ki halat aur sach

**English**
- Live at https://vendor-verification.mdsabit.workers.dev (sign-in, vendors, models work).
- A full verification run online fails on Cloudflare's **Free plan** (limit: 50 outgoing requests per job; a run needs
  100+). Fix: Workers Paid plan ($5/month) or run verifications locally.
- The 48-question suite is easy, so it can't detect compression alone; the **reference comparison** does that.
- Quantization can be *suspected* from behaviour but never *proven* unless weights and runtime evidence are available.
- Free OpenRouter models usually don't publish weights, so their best class is `VENDOR_DECLARED` or
  `BEHAVIORALLY_SUSPECTED`.

**Hinglish**
- Live hai: https://vendor-verification.mdsabit.workers.dev (sign-in, vendors, models chalte hain).
- Online poora verification run Cloudflare ke **Free plan** par fail hota hai (limit: ek job mein 50 outgoing requests;
  run ko 100+ chahiye). Solution: Workers Paid plan ($5/month) ya verification local chalao.
- 48 sawal aasan hain, isliye akele compression nahi pakadte; yeh kaam **reference comparison** karta hai.
- Quantization ka behaviour se *shak* ho sakta hai, *saboot* tabhi jab weights aur runtime evidence mile.
- Free OpenRouter models aksar weights publish nahi karte, isliye unka best class `VENDOR_DECLARED` ya
  `BEHAVIORALLY_SUSPECTED` hota hai.

---

## 14. Interview questions and answers / Interview ke sawal-jawab

**Q1. What does your project do? / Project kya karta hai?**
It verifies whether a vendor serves the real model they advertise, mainly detecting quantization, using tests,
a trusted reference model, weight inspection and tamper-proof evidence.
*Hinglish:* Ye verify karta hai ki vendor asli model de raha hai ya nahi; test suite, reference model, weights
inspection aur tamper-proof evidence se quantization pakadta hai.

**Q2. How do you detect quantization? / Quantization kaise pakadte ho?**
Four signals: declared precision, catalogue/runtime metadata, checkpoint inspection (tensor dtypes, hashes), and a
behavioural fingerprint (JS divergence of next-token probabilities against a reference). Only inspection plus runtime
evidence gives `VERIFIED`; behaviour alone gives `BEHAVIORALLY_SUSPECTED`.
*Hinglish:* Chaar signals: declared precision, metadata, checkpoint inspection, aur reference ke saath behaviour
fingerprint (JS divergence). Sirf inspection + runtime se `VERIFIED`; akele behaviour se sirf "suspected".

**Q3. What is Jensen-Shannon divergence? / JS divergence kya hai?**
A symmetric distance between two probability distributions (0 = identical). We compare the vendor's and the
reference's next-token probabilities for the same prompt.
*Hinglish:* Do probability distributions ke beech ka symmetric doori-maap (0 = bilkul same). Hum same prompt par
vendor aur reference ke next-token probabilities compare karte hain.

**Q4. Why a confidence interval (Wilson)? / Confidence interval kyun?**
With 48 questions, 95% could be luck. The interval shows the range the true accuracy likely lies in.
*Hinglish:* 48 sawal mein 95% sirf kismat bhi ho sakti hai. Interval batata hai asli accuracy kis range mein hogi.

**Q5. Why is the evidence "append-only"? / Append-only kyun?**
So a result can't be edited after the fact. Triggers block UPDATE/DELETE, and SHA-256 digests expose any change to
stored files.
*Hinglish:* Taaki result baad mein badla na ja sake. Triggers edit/delete rokte hain aur SHA-256 file ka badlav pakad leta hai.

**Q6. Why a reference model, and why the same model? / Reference same model kyun?**
Quantization is a difference between the *same* model at different precision. A different model would measure model
difference, not compression.
*Hinglish:* Quantization *same* model ke alag precision ka fark hai. Alag model se compare karoge to model ka fark
naapoge, compression ka nahi.

**Q7. What is provider pinning? / Provider pin kya hai?**
On OpenRouter, requests can be routed to any provider. Pinning sends `provider: {only: [...], allow_fallbacks: false}`,
so the result belongs to the named vendor. We also verify the response's `provider` field.
*Hinglish:* OpenRouter request kisi bhi provider ko bhej sakta hai. Pin karne se sirf naam wala provider use hota hai,
aur hum response ke `provider` field se confirm bhi karte hain.

**Q8. Why do you need an LLM judge? / LLM judge kyun?**
Only for open-ended answers that rules can't grade (2 of 48 questions). It's optional; without it those 2 are unscored.
*Hinglish:* Sirf open-ended jawabon ke liye jo rules se grade nahi hote (48 mein se 2). Optional hai.

**Q9. How are secrets protected? / Secrets kaise safe hain?**
Vendor keys are AES-256-GCM encrypted in the database; the key is a Cloudflare secret; keys never go to the browser.
*Hinglish:* Vendor keys database mein AES-256-GCM se encrypted hain; encryption key Cloudflare secret hai; browser ko nahi jaati.

**Q10. How do roles work? / Roles kaise?**
First account = admin, the rest viewers. Role assigned server-side in a database hook. Viewers can only call public
endpoints that return a short summary.
*Hinglish:* Pehla account admin, baaki viewers. Role server ke database hook mein set hota hai. Viewers sirf public endpoints
chala sakte hain jo chhota summary dete hain.

**Q11. Why did you move from Postgres to D1? What was hard? / D1 kyun, mushkil kya thi?**
To run everything on Cloudflare. Hard parts: no interactive transactions (used atomic batches), 100-parameter limit
(chunked inserts), 2 MB rows (shortened records), rewriting triggers and raw SQL.
*Hinglish:* Sab kuch Cloudflare par chalane ke liye. Mushkil: transactions nahi (atomic batch), 100 parameter limit
(chunking), 2 MB row limit, triggers aur raw SQL dobara likhna.

**Q12. What are the limitations? / Limitations?**
Easy question set, behaviour can't prove precision, coding items not scored on Workers, Free plan can't finish a run.
Next steps: harder suite, test 2–3 real vendors against references, upgrade plan.
*Hinglish:* Aasan sawal, behaviour se precision sabit nahi, Workers par coding items not scored, Free plan par run poora
nahi hota. Aage: kathin suite, 2–3 real vendors test, plan upgrade.

**Q13. How did you test it? / Testing kaise?**
39 automated vitest tests (checkers, statistics, report text, provider pin, public summary, end-to-end with a mock
vendor), plus a local end-to-end run on SQLite.
*Hinglish:* 39 automated tests (checkers, statistics, report, provider pin, public summary, mock vendor ke saath e2e),
aur SQLite par local end-to-end run.

**Q14. What would you improve? / Aage kya sudharoge?**
A harder, larger test suite; per-vendor trend charts; split long runs into steps so they fit any plan; an automatic
"tool-calling-only model" detection.
*Hinglish:* Kathin aur bada test suite; vendor-wise trend charts; lambe runs ko steps mein todna; tool-calling-only model ki
auto detection.

---

## 15. How to run and deploy / Chalane aur deploy karne ka tareeka

**Local / Local mein**
```
pnpm install
docker compose up -d      # Redis only
pnpm db:migrate           # creates .data/vv.db + triggers
pnpm dev:api              # http://localhost:8787
pnpm dev:worker           # job worker + scheduler
pnpm dev:web              # http://localhost:5173
pnpm exec vitest run --no-file-parallelism   # tests
```

**Cloudflare:** see `docs/cloudflare.md` (D1, Queue, B2, secrets, `wrangler deploy`).

---

## 16. 60-second story for the interview / 60 second ki kahani

**English:** "Vendors often serve compressed versions of open models. I built a verification platform that tests a
vendor's endpoint with a 48-question suite, compares its behaviour to a trusted reference model using
Jensen-Shannon divergence, inspects weights and hashes when available, and checks the deployment's integrity and
drift over time. Every result is stored as tamper-evident, append-only evidence with SHA-256 digests. Admins run and
publish verifications; viewers see a short public summary. It runs fully on Cloudflare: Workers, D1, Queues, with B2
for files. Limits: behaviour gives suspicion not proof, and the easy suite can't catch compression alone."

**Hinglish:** "Vendors aksar open models ke compress kiye hue versions dete hain. Maine ek verification platform banaya
jo vendor ke endpoint ko 48 sawalon se test karta hai, behaviour ko trusted reference model se Jensen-Shannon
divergence se compare karta hai, weights aur hashes inspect karta hai jab available ho, aur deployment ki integrity
aur drift check karta hai. Har result tamper-evident, append-only evidence ke roop mein SHA-256 digest ke saath store
hota hai. Admin verify aur publish karta hai; viewers ko chhota public summary dikhta hai. Poora Cloudflare par chalta
hai: Workers, D1, Queues, aur files ke liye B2. Limits: behaviour se shak hota hai saboot nahi, aur aasan suite akele
compression nahi pakad sakta."
