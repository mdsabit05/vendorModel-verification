import { afterEach, describe, expect, it, vi } from "vitest";
import { makeEndpoint, providerRouting } from "../engine/src/workers/runVerification";
import { chatProbe, messagesOf } from "../engine/src/transport/chat";

afterEach(() => vi.unstubAllGlobals());

function stubFetch() {
  const sent: any[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: any) => {
    sent.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ model: "m", provider: "Featherless", choices: [{ message: { role: "assistant", content: "ok" }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }), { status: 200, headers: { "content-type": "application/json" } });
  }));
  return sent;
}

describe("provider pin", () => {
  it("builds OpenRouter routing that forbids fallback, and nothing when unpinned", () => {
    expect(providerRouting("featherless/fp8")).toEqual({ provider: { only: ["featherless/fp8"], allow_fallbacks: false } });
    expect(providerRouting(null)).toBeUndefined();
    expect(providerRouting("")).toBeUndefined();
  });

  it("sends the pin on every chat request and records it in the evidence request", async () => {
    const sent = stubFetch();
    const ep = makeEndpoint("https://openrouter.ai/api/v1", "k", "google/gemma-4-31b-it", "target", 5000, false, "featherless/fp8");
    const rec = await chatProbe(ep.transport, { method: "integrity", probe: "identity", probeVersion: "1", role: "target" } as any, { model: ep.model, messages: messagesOf("hi"), max_tokens: 5 });
    expect(sent[0].provider).toEqual({ only: ["featherless/fp8"], allow_fallbacks: false });
    expect((rec.request as any).body.provider).toEqual({ only: ["featherless/fp8"], allow_fallbacks: false });
  });

  it("adds nothing when no pin is set", async () => {
    const sent = stubFetch();
    const ep = makeEndpoint("https://openrouter.ai/api/v1", "k", "m", "target", 5000);
    await chatProbe(ep.transport, { method: "integrity", probe: "identity", probeVersion: "1", role: "target" } as any, { model: "m", messages: messagesOf("hi") });
    expect(sent[0]).not.toHaveProperty("provider");
  });
});
