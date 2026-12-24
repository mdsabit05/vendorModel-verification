import { sql } from "drizzle-orm";
import { sqliteTable as pgTable, text, integer, real, uniqueIndex, index } from "drizzle-orm/sqlite-core";

/* SQLite/D1 column helpers: ids are random UUID text, timestamps are epoch milliseconds, JSON is stored as text. */
const uuid = (name: string) => text(name);
const jsonb = (name: string) => text(name, { mode: "json" });
const boolean = (name: string) => integer(name, { mode: "boolean" });
const doublePrecision = (name: string) => real(name);
const bigint = (name: string, _o?: unknown) => integer(name);
const nowMs = sql`(unixepoch() * 1000)`;
const timestamp = (name: string, _o?: unknown) => integer(name, { mode: "timestamp_ms" });
const id = () => text("id").primaryKey().$defaultFn(() => crypto.randomUUID());
const createdAt = () => timestamp("created_at").notNull().default(nowMs);

/* ---------------- Better Auth (mapped to plural table names) ---------------- */
export const users = pgTable("users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  /** "admin" runs verifications and publishes reports; "viewer" can only read published reports. */
  role: text("role").notNull().default("viewer"),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at").notNull().default(nowMs),
});
export const sessions = pgTable("sessions", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(),
  expiresAt: timestamp("expires_at").notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at").notNull().default(nowMs),
});
export const accounts = pgTable("accounts", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at"),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
  scope: text("scope"),
  password: text("password"),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at").notNull().default(nowMs),
});
export const authVerifications = pgTable("auth_verifications", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at").notNull().default(nowMs),
});

/* ---------------- Domain ---------------- */
export const vendors = pgTable("vendors", {
  id: id(),
  name: text("name").notNull(),
  website: text("website"),
  notes: text("notes"),
  createdAt: createdAt(),
});

export const models = pgTable("models", {
  id: id(),
  name: text("name").notNull(),
  family: text("family"),
  referenceRepo: text("reference_repo"),
  referenceRevision: text("reference_revision"),
  referencePrecision: text("reference_precision"),
  referenceBaseUrl: text("reference_base_url"),
  referenceApiKeyEnc: text("reference_api_key_enc"),
  referenceModelId: text("reference_model_id"),
  /** OpenRouter-style provider slug (e.g. "deepinfra/fp8") that every reference request is pinned to. */
  referenceProviderPin: text("reference_provider_pin"),
  notes: text("notes"),
  createdAt: createdAt(),
});

export const deployments = pgTable("deployments", {
  id: id(),
  vendorId: uuid("vendor_id").notNull().references(() => vendors.id),
  modelId: uuid("model_id").notNull().references(() => models.id),
  label: text("label").notNull(),
  baseUrl: text("base_url").notNull(),
  apiKeyEnc: text("api_key_enc").notNull(),
  vendorModelId: text("vendor_model_id").notNull(),
  /** When the endpoint is an aggregator (OpenRouter), pin every request to this provider slug, e.g. "featherless/fp8". */
  providerPin: text("provider_pin"),
  claimedRevision: text("claimed_revision"),
  claimedPrecision: text("claimed_precision"),
  claimedQuantMethod: text("claimed_quant_method"),
  declaredContextWindow: integer("declared_context_window"),
  weightsUrl: text("weights_url"),
  runtimeConfigUrl: text("runtime_config_url"),
  declaredArtifactHashes: jsonb("declared_artifact_hashes"),
  pricing: jsonb("pricing"),
  planMethods: jsonb("plan_methods").$type<string[]>().notNull().default([]),
  planParams: jsonb("plan_params").$type<Record<string, unknown>>().notNull().default({}),
  monitoringEnabled: boolean("monitoring_enabled").notNull().default(false),
  monitoringIntervalMinutes: integer("monitoring_interval_minutes"),
  approvedBaselineRunId: uuid("approved_baseline_run_id"),
  lastScheduledAt: timestamp("last_scheduled_at"),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at").notNull().default(nowMs),
});

export const testSuites = pgTable(
  "test_suites",
  {
    id: id(),
    key: text("key").notNull(),
    version: text("version").notNull(),
    title: text("title").notNull(),
    digest: text("digest").notNull(),
    manifest: jsonb("manifest").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("test_suites_key_version").on(t.key, t.version)],
);

export const verificationRuns = pgTable(
  "verification_runs",
  {
    id: id(),
    deploymentId: uuid("deployment_id").notNull().references(() => deployments.id),
    suiteId: uuid("suite_id").references(() => testSuites.id),
    trigger: text("trigger").notNull().default("manual"),
    parentRunId: uuid("parent_run_id"),
    status: text("status").notNull().default("queued"),
    plan: jsonb("plan"),
    planDigest: text("plan_digest"),
    configDigest: text("config_digest"),
    artifactPath: text("artifact_path"),
    artifactDigest: text("artifact_digest"),
    verdict: text("verdict"),
    verdictDetail: jsonb("verdict_detail"),
    analysis: jsonb("analysis"),
    progress: jsonb("progress"),
    error: text("error"),
    queuedAt: timestamp("queued_at").notNull().default(nowMs),
    startedAt: timestamp("started_at"),
    finishedAt: timestamp("finished_at"),
  },
  (t) => [index("runs_deployment_idx").on(t.deploymentId, t.queuedAt)],
);

export const probeResults = pgTable(
  "probe_results",
  {
    id: id(),
    runId: uuid("run_id").notNull().references(() => verificationRuns.id),
    recordId: text("record_id").notNull(),
    method: text("method").notNull(),
    probe: text("probe").notNull(),
    probeVersion: text("probe_version").notNull(),
    itemId: text("item_id"),
    role: text("role").notNull(),
    ok: boolean("ok").notNull(),
    latencyMs: doublePrecision("latency_ms"),
    record: jsonb("record").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("probe_run_idx").on(t.runId, t.method)],
);

export const evidenceItems = pgTable("evidence_items", {
  id: id(),
  runId: uuid("run_id").references(() => verificationRuns.id),
  kind: text("kind").notNull(), // artifact | report-md | report-json
  path: text("path").notNull(),
  sha256: text("sha256").notNull(),
  bytes: bigint("bytes", { mode: "number" }).notNull(),
  createdAt: createdAt(),
});

export const referenceSnapshots = pgTable("reference_snapshots", {
  id: id(),
  modelId: uuid("model_id").notNull().references(() => models.id),
  label: text("label").notNull(),
  referenceRevision: text("reference_revision"),
  suiteKey: text("suite_key").notNull(),
  probeVersions: jsonb("probe_versions").notNull(),
  records: jsonb("records").notNull(), // ProbeRecord[] with role=reference
  digest: text("digest").notNull(),
  approved: boolean("approved").notNull().default(true),
  createdAt: createdAt(),
});

export const qualityScores = pgTable(
  "quality_scores",
  {
    id: id(),
    runId: uuid("run_id").notNull().references(() => verificationRuns.id),
    deploymentId: uuid("deployment_id").notNull().references(() => deployments.id),
    method: text("method").notNull(),
    metric: text("metric").notNull(),
    value: doublePrecision("value").notNull(),
    ciLow: doublePrecision("ci_low"),
    ciHigh: doublePrecision("ci_high"),
    n: integer("n"),
    createdAt: createdAt(),
  },
  (t) => [index("qs_dep_metric_idx").on(t.deploymentId, t.metric, t.createdAt)],
);

export const comparisons = pgTable("comparisons", {
  id: id(),
  baselineRunId: uuid("baseline_run_id").notNull().references(() => verificationRuns.id),
  currentRunId: uuid("current_run_id").notNull().references(() => verificationRuns.id),
  compatible: boolean("compatible").notNull(),
  issues: jsonb("issues").notNull(),
  result: jsonb("result").notNull(),
  createdAt: createdAt(),
});

export const deploymentSnapshots = pgTable("deployment_snapshots", {
  id: id(),
  deploymentId: uuid("deployment_id").notNull().references(() => deployments.id),
  runId: uuid("run_id").references(() => verificationRuns.id),
  data: jsonb("data").notNull(),
  digest: text("digest").notNull(),
  createdAt: createdAt(),
});

export const alerts = pgTable(
  "alerts",
  {
    id: id(),
    deploymentId: uuid("deployment_id").notNull().references(() => deployments.id),
    runId: uuid("run_id").references(() => verificationRuns.id),
    type: text("type").notNull(),
    severity: text("severity").notNull(),
    title: text("title").notNull(),
    change: text("change").notNull(),
    previous: jsonb("previous"),
    current: jsonb("current"),
    evidence: jsonb("evidence").notNull().default([]),
    status: text("status").notNull().default("open"), // open | acknowledged
    deliveries: jsonb("deliveries").notNull().default([]),
    createdAt: createdAt(),
    acknowledgedAt: timestamp("acknowledged_at"),
  },
  (t) => [index("alerts_dep_idx").on(t.deploymentId, t.createdAt)],
);

export const notificationConfigs = pgTable("notification_configs", {
  id: id(),
  name: text("name").notNull(),
  kind: text("kind").notNull().default("webhook"),
  url: text("url").notNull(),
  secretEnc: text("secret_enc"),
  minSeverity: text("min_severity").notNull().default("medium"),
  alertTypes: jsonb("alert_types").$type<string[]>().notNull(),
  enabled: boolean("enabled").notNull().default(true),
  createdAt: createdAt(),
});

/* ---------------- Public reports ---------------- */
/** A report becomes visible to signed-in viewers only while a row exists here. Evidence tables stay untouched. */
export const publishedReports = pgTable("published_reports", {
  runId: text("run_id").primaryKey().references(() => verificationRuns.id),
  title: text("title"),
  note: text("note"),
  publishedBy: text("published_by").references(() => users.id),
  publishedAt: timestamp("published_at").notNull().default(nowMs),
});
