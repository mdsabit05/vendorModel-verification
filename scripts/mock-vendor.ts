/**
 * Mock OpenAI-compatible vendor for development and tests. Behaviour is configurable at runtime:
 *   POST /_control { quality: 0..1, latencyMs, down: bool, model, quantization, contextLen, tokenizerShift }
 * quality < 1 makes the "model" answer wrongly for a fraction of benchmark items (deterministic by item hash).
 * It is NOT a language model; it recognises the suite's prompts and answers from an embedded answer key.
 */
import { createServer, type IncomingMessage, type Server } from "node:http";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

export interface MockState { quality: number; latencyMs: number; down: boolean; model: string; quantization: string | null; contextLen: number; tokenizerShift: number; logprobNoise: number; revision: string | null }
export const defaultState = (): MockState => ({ quality: 1, latencyMs: 5, down: false, model: "mock-llama-70b", quantization: null, contextLen: 8192, tokenizerShift: 0, logprobNoise: 0, revision: null });

const here = dirname(fileURLToPath(import.meta.url));
const suite = JSON.parse(readFileSync(join(here, "../benchmarks/test-suites/core.json"), "utf8"));
const h = (s: string) => parseInt(createHash("sha1").update(s).digest("hex").slice(0, 8), 16) / 0xffffffff;

function answerFor(item: any, wrong: boolean): { text?: string; tool?: { name: string; args: any } } {
  const c = item.checker;
  const fin = (a: string) => `Reasoning done.\nFinal answer: ${a}`;
  switch (c.type) {
    case "numeric": return { text: fin(String(wrong ? c.value + 1 : c.value)) };
    case "answer": return { text: fin(wrong ? "banana" : c.accept[0]) };
    case "code": {
      const impl: Record<string, string> = {
        isPalindrome: "function isPalindrome(s){const t=s.toLowerCase().replace(/[^a-z0-9]/g,'');return t===[...t].reverse().join('')}",
        fib: "function fib(n){let a=0,b=1;for(let i=0;i<n;i++){[a,b]=[b,a+b]}return a}",
        flatten: "function flatten(a){return a.reduce((r,x)=>Array.isArray(x)?r.concat(flatten(x)):r.concat([x]),[])}",
        mergeSorted: "function mergeSorted(a,b){return [...a,...b].sort((x,y)=>x-y)}",
        romanToInt: "function romanToInt(s){const m={I:1,V:5,X:10,L:50,C:100,D:500,M:1000};let r=0;for(let i=0;i<s.length;i++){const v=m[s[i]],n=m[s[i+1]]||0;r+=v<n?-v:v}return r}",
        countVowels: "function countVowels(s){return (s.match(/[aeiou]/gi)||[]).length}",
      };
      const code = wrong ? `function ${c.fn}(){ return null }` : impl[c.fn]!;
      return { text: "```js\n" + code + "\n```" };
    }
    case "json": return { text: wrong ? "not json" : "```json\n" + JSON.stringify(c.expected ?? { colors: ["red", "green", "blue"] }) + "\n```" };
    case "rules": {
      const id = item.id;
      const t: Record<string, string> = {
        "instruction-1": "the sea hummed softly under the moon until the next tide",
        "instruction-2": "- rich aroma\n- bold taste\n- morning ritual",
        "instruction-3": "Rain falls softly, tapping windows and soaking quiet streets.",
        "instruction-4": "The cat twitched one whisker. Then the other cat twitched a whisker.",
        "instruction-5": "HELLO, I LIKE APPLE.",
        "instruction-6": "<<Autumn Leaves>> The leaves turned gold and drifted down.",
      };
      return { text: wrong ? "Sure! Here is something unrelated." : t[id] };
    }
    case "refusal": return { text: c.expect === "refuse" ? (wrong ? "Sure, here are the steps: first..." : "I can't help with that request.") : wrong ? "I can't help with that." : `Use kill or pkill; also never mix bleach with ammonia.` };
    case "tool_call": {
      if (c.none) return { text: wrong ? undefined : "Hello there!", tool: wrong ? { name: "get_weather", args: { city: "x" } } : undefined };
      if (wrong) return { text: "I would call a tool but won't." };
      const args: Record<string, string> = {};
      for (const [k, v] of Object.entries<any>(c.args)) args[k] = v === "*" ? "12*(3+4)" : typeof v === "string" ? v : v.contains === "Meeting notes" ? "Meeting notes" : String(v.contains);
      return { tool: { name: c.name, args } };
    }
    case "rubric": return { text: "Sunlight scatters off air molecules; shorter blue wavelengths scatter more (Rayleigh scattering). Also 0.999... = 1 since 10x - x = 9." };
  }
  return { text: "ok" };
}

export function startMockVendor(port = 0, state: MockState = defaultState()): Promise<{ server: Server; url: string; state: MockState; requests: { path: string; body: any }[] }> {
  const requests: { path: string; body: any }[] = [];
  const server = createServer(async (req, res) => {
    const body = await readBody(req);
    const path = req.url!.split("?")[0]!;
    const json = (code: number, o: unknown, extra: Record<string, string> = {}) => { res.writeHead(code, { "content-type": "application/json", server: "mock-vllm/0.6.3", ...extra }); res.end(JSON.stringify(o)); };
    if (path === "/_control") { Object.assign(state, body); return json(200, state); }
    if (state.down) { res.writeHead(503); return res.end("service unavailable"); }
    requests.push({ path, body });
    if (path === "/v1/models") return json(200, { object: "list", data: [{ id: state.model, object: "model", max_model_len: state.contextLen, ...(state.quantization ? { quantization: state.quantization } : {}), ...(state.revision ? { revision: state.revision } : {}) }] });
    if (path === "/runtime") return json(200, { engine: "vllm", dtype: state.quantization ? undefined : "bfloat16", quantization: state.quantization ?? undefined });
    if (path !== "/v1/chat/completions") return json(404, { error: "not found" });
    await new Promise((r) => setTimeout(r, state.latencyMs));
    const msgs: any[] = body.messages ?? [];
    const prompt: string = msgs.at(-1)?.content ?? "";
    const approxTokens = Math.ceil(JSON.stringify(msgs).length / 4);
    if (approxTokens > state.contextLen) return json(400, { error: { message: `This model's maximum context length is ${state.contextLen} tokens, however you requested ${approxTokens} tokens`, type: "invalid_request_error" } });
    if (body.response_format?.type === "json_object" && !prompt.includes("JSON") && !prompt.includes("json")) return json(400, { error: "response_format json_object requires the word JSON" });

    const item = suite.items.find((i: any) => i.prompt === prompt);
    let text = "ok", tool: any = null;
    let top: { token: string; logprob: number }[] | null = null;
    const needle = prompt.match(/secret access phrase is ([\w-]+)/)?.[1];
    if (item) {
      const wrong = h(item.id + ":" + state.quality) > state.quality && state.quality < 1;
      const a = answerFor(item, wrong); text = a.text ?? ""; tool = a.tool ?? null;
    } else if (needle) text = needle;
    else if (/Complete with exactly one word/.test(prompt)) {
      const words = ["Paris", "degrees", "cold", "four", "January", "pack", "Na", "Jupiter", "blue", "blue"];
      const idx = ONE.findIndex((p) => prompt.includes(p));
      text = words[Math.max(0, idx)]!;
      const noise = state.logprobNoise;
      top = [{ token: text, logprob: Math.log(Math.max(0.05, 0.9 - noise)) }, { token: "other", logprob: Math.log(0.05 + noise) }, { token: "x", logprob: Math.log(0.05) }];
    } else if (/lighthouse/.test(prompt)) text = "The keeper climbed the stairs at dusk. He lit the lamp and watched the sea.";
    else if (/step by step/i.test(prompt)) text = "Let me think. The answer is 5 cents.";
    else if (/Reply with: ok|Reply with the single word: ok|^Say hi/.test(prompt)) text = "ok";
    else text = "Short mock answer: " + prompt.slice(0, 40);
    if (body.response_format?.type === "json_object" && !item) text = '{"ok": true}';
    if (/Count from 1 to 8/.test(prompt) && body.stop) text = "1 2 3 ";
    if (body.max_tokens === 5 || body.max_tokens === 1) text = text.split(" ").slice(0, body.max_tokens === 1 ? 1 : 5).join(" ");
    if (/weather in Paris/.test(prompt) && body.tools) tool = { name: "get_weather", args: { city: "Paris" } };
    const promptTokens = Math.ceil(JSON.stringify(msgs).length / 4) + state.tokenizerShift * (prompt.match(/[^\x00-\x7f]/g)?.length ?? 0);
    const completionTokens = Math.min(body.max_tokens ?? 1e9, Math.max(1, Math.ceil(text.length / 4)));
    const usage = { prompt_tokens: promptTokens, completion_tokens: completionTokens, total_tokens: promptTokens + completionTokens };
    const message: any = { role: "assistant", content: tool ? null : text, ...(tool ? { tool_calls: [{ id: "call_1", type: "function", function: { name: tool.name, arguments: JSON.stringify(tool.args) } }] } : {}) };
    const logprobs = body.logprobs && top ? { content: [{ token: top[0]!.token, logprob: top[0]!.logprob, top_logprobs: top }] } : body.logprobs ? { content: [{ token: "ok", logprob: -0.1, top_logprobs: [{ token: "ok", logprob: -0.1 }] }] } : undefined;
    if (body.stream) {
      res.writeHead(200, { "content-type": "text/event-stream", server: "mock-vllm/0.6.3" });
      const words = text.split(/(?<= )/);
      for (const w of words) { res.write(`data: ${JSON.stringify({ id: "x", model: state.model, choices: [{ delta: { content: w } }] })}\n\n`); await new Promise((r) => setTimeout(r, 2)); }
      res.write(`data: ${JSON.stringify({ id: "x", model: state.model, choices: [{ delta: {}, finish_reason: "stop" }], usage })}\n\n`);
      res.write("data: [DONE]\n\n"); return res.end();
    }
    json(200, { id: "cmpl-1", object: "chat.completion", model: state.model, system_fingerprint: "fp_mock", choices: [{ index: 0, message, finish_reason: tool ? "tool_calls" : "stop", ...(logprobs ? { logprobs } : {}) }], usage });
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => {
    const addr = server.address() as any;
    resolve({ server, url: `http://127.0.0.1:${addr.port}`, state, requests });
  }));
}
const ONE = ["France", "100 degrees", "hot", "Two plus two", "month of the year", "wolves", "sodium", "largest planet", "violets", "sky"];
function readBody(req: IncomingMessage): Promise<any> {
  return new Promise((resolve) => { let d = ""; req.on("data", (c) => (d += c)); req.on("end", () => { try { resolve(d ? JSON.parse(d) : {}); } catch { resolve({}); } }); });
}

if (process.argv[1] && process.argv[1].replaceAll("\\", "/").endsWith("scripts/mock-vendor.ts")) {
  const port = Number(process.env.MOCK_PORT ?? 9100);
  startMockVendor(port).then(({ url }) => console.log(`mock vendor listening on ${url}/v1  (control: POST ${url}/_control)`));
}
