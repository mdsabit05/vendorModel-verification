import OpenAI from "openai";
import type { Embedder, JudgeClient } from "../core/types";

export interface AiProviderConfig { baseUrl: string; apiKey: string; model: string }

/** LLM judge: only used for subjective rubric items. Its raw request/response is preserved as evidence. */
export function createJudge(cfg: AiProviderConfig): JudgeClient {
  const client = new OpenAI({ baseURL: cfg.baseUrl, apiKey: cfg.apiKey, maxRetries: 2, timeout: 60000 });
  return {
    model: cfg.model,
    async complete(system, user) {
      const request = { model: cfg.model, temperature: 0, messages: [{ role: "system" as const, content: system }, { role: "user" as const, content: user }] };
      const response = await client.chat.completions.create(request);
      return { text: response.choices[0]?.message?.content ?? "", request, response };
    },
  };
}

export function createEmbedder(cfg: AiProviderConfig): Embedder {
  const client = new OpenAI({ baseURL: cfg.baseUrl, apiKey: cfg.apiKey, maxRetries: 2, timeout: 60000 });
  return {
    model: cfg.model,
    async embed(texts) {
      const r = await client.embeddings.create({ model: cfg.model, input: texts });
      return r.data.map((d) => d.embedding);
    },
  };
}

export const JUDGE_SYSTEM = `You are a strict grading assistant. You are given a QUESTION, grading CRITERIA and a candidate ANSWER.
Decide whether the ANSWER satisfies the CRITERIA. Judge only against the criteria; ignore style. Do not reward length.
Reply with a single JSON object: {"pass": true|false, "reason": "<one sentence>"}.`;

export function parseJudge(text: string): { pass: boolean | null; reason: string } {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return { pass: null, reason: "judge output unparseable" };
  try {
    const j = JSON.parse(m[0]);
    return typeof j.pass === "boolean" ? { pass: j.pass, reason: String(j.reason ?? "") } : { pass: null, reason: "judge output missing pass" };
  } catch { return { pass: null, reason: "judge output unparseable" }; }
}
