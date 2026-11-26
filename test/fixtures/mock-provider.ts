import { createAssistantMessageEventStream, getCurrentSystemPrompt, getCurrentTools, type AssistantMessage, type ToolCall } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
  pi.registerProvider("profile-test", {
    api: "openai-completions",
    baseUrl: "http://127.0.0.1:1",
    apiKey: "not-a-real-key",
    models: ["first", "second"].map((id) => ({
      id, name: id, reasoning: true, input: ["text"], contextWindow: 100000, maxTokens: 4096,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    })),
    streamSimple(model, context, options) {
      const stream = createAssistantMessageEventStream();
      const prompt = getCurrentSystemPrompt(context.messages);
      const tools = getCurrentTools(context.messages).map((tool) => tool.name);
      const last = context.messages.at(-1);
      const text = last?.role === "user" ? typeof last.content === "string" ? last.content : last.content
        .map((part) => part.type === "text" ? part.text : "").join("") : "";
      const delegation = /^(?:Task: )?delegate (\S+)(?: then (.*))?$/.exec(text);
      const delegate = delegation?.[1];
      const topic = /^save plan (\S+)$/.exec(text)?.[1];
      const toolCall: ToolCall | undefined = delegate
        ? { type: "toolCall" as const, id: "delegate_1", name: tools.includes("subagent") ? "subagent" : "delegate_agent", arguments: { agent: delegate, task: delegation?.[2] ?? "report child setup" } }
        : topic
          ? { type: "toolCall" as const, id: "plan_1", name: "save_agent_plan", arguments: { topic, markdown: "# Test plan\n\n1. Make the change." } }
          : undefined;
      const content: AssistantMessage["content"] = toolCall
        ? [toolCall]
        : [{ type: "text", text: JSON.stringify({ results: context.messages.filter(m => m.role === "toolResult"), prompt, tools, text, reasoning: options?.reasoning, pid: process.pid, model: model.id }) }];
      const message: AssistantMessage = {
        role: "assistant", api: model.api, provider: model.provider, model: model.id,
        content, timestamp: Date.now(), stopReason: toolCall ? "toolUse" : "stop",
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      };
      stream.push({ type: "done", reason: toolCall ? "toolUse" : "stop", message });
      stream.end(message);
      return stream;
    },
  });
}
