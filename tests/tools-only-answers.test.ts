import { describe, expect, it } from "vitest";
import { parseChat } from "../engine/src/transport/chat";
import { checkItem } from "../engine/src/evaluation/checkers";

const viaRespond = (message: string) => ({ choices: [{ finish_reason: "tool_calls", message: { role: "assistant", content: null, tool_calls: [{ type: "function", function: { name: "respond", arguments: JSON.stringify({ message }) } }] } }] });

describe("tool-call-only models", () => {
  it("reads the answer from the respond tool's message and keeps the tool call", () => {
    const p = parseChat(viaRespond("The answer is 391."));
    expect(p.text).toBe("The answer is 391.");
    expect(p.toolCalls).toHaveLength(1);
  });
  it("prefers real text content when the model sends it", () => {
    expect(parseChat({ choices: [{ message: { content: "plain", tool_calls: [] } }] }).text).toBe("plain");
  });
  it("ignores other tools and malformed arguments", () => {
    expect(parseChat({ choices: [{ message: { content: null, tool_calls: [{ function: { name: "get_weather", arguments: '{"message":"x"}' } }] } }] }).text).toBe("");
    expect(parseChat({ choices: [{ message: { content: null, tool_calls: [{ function: { name: "respond", arguments: "{oops" } }] } }] }).text).toBe("");
  });
  it("lets a text question be scored from such an answer", async () => {
    const r = await checkItem({ id: "math-2", category: "math", prompt: "What is 17 × 23?\n\nThink briefly, then end your reply with a line of the form: Final answer: <answer>", checker: { type: "numeric", value: 391 } as any }, parseChat(viaRespond("17 × 23 = 391\nFinal answer: 391")));
    expect(r.pass).toBe(true);
  });
});
