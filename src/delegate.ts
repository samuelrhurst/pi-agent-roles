import { randomUUID } from "node:crypto";
import { type ExtensionAPI, type ExtensionContext, truncateHead } from "@earendil-works/pi-coding-agent";
import type { Profile } from "./profiles.ts";

// Public pi-subagents event contracts. Separately installed Pi packages need not
// be resolvable as Node dependencies of this extension.
const registerEvent = "pi-subagents:runtime-agent-register:v1";
const eventPrefix = "prompt-template:subagent:";
const timeoutMs = 5 * 60 * 1000;

type Identity = { requestId: string; ownerRunId: string; nodeId: string };
type Reply = Identity & { status: string; error?: string; result?: { kind: "text"; text: string } };
type Registration = { dispose(): void };

export function registerChild(pi: ExtensionAPI, name: string, profile: Profile, optional = false): Registration | undefined {
  if (profile.subagents?.length) throw new Error(`${name} can delegate, but the pi-subagents foreground API only runs leaves.`);
  const request: {
    version: 1;
    name: string;
    definition: Record<string, unknown>;
    result?: { ok: true; registration: Registration } | { ok: false; error: Error };
  } = {
    version: 1,
    name,
    definition: {
      description: profile.description ?? `Agent profile: ${name}`,
      systemPrompt: profile.systemPrompt ?? "Complete the delegated task and report the result to the parent agent.",
      systemPromptMode: profile.systemPrompt ? "replace" : "append",
      model: profile.model ?? "inherit",
      thinking: profile.thinkingLevel,
      ...(profile.tools && { tools: profile.tools }),
      ...(profile.skills && { skills: profile.skills, inheritSkills: false }),
      allowNestedSubagents: false,
      defaultAsync: false,
      defaultContext: "fresh",
    },
  };
  pi.events.emit(registerEvent, request);
  if (!request.result) {
    if (optional) return;
    throw new Error("Install and enable a compatible pi-subagents package to delegate agent profiles.");
  }
  if (!request.result.ok) throw request.result.error;
  return request.result.registration;
}

export async function runSubagent(
  pi: ExtensionAPI,
  name: string,
  profile: Profile,
  task: string,
  ctx: ExtensionContext,
  signal: AbortSignal | undefined,
): Promise<{ text: string; isError: boolean }> {
  signal?.throwIfAborted();
  const identity: Identity = {
    requestId: randomUUID(),
    ownerRunId: ctx.sessionManager.getSessionId(),
    nodeId: randomUUID(),
  };
  const thinking = profile.thinkingLevel ?? ctx.thinkingLevel;
  const response = await new Promise<Reply>((resolve, reject) => {
    const matches = (payload: unknown): payload is Identity => {
      const value = payload as Partial<Identity> | undefined;
      return value?.requestId === identity.requestId && value.ownerRunId === identity.ownerRunId && value.nodeId === identity.nodeId;
    };
    const stop = (message: string) => {
      cleanup();
      reject(new Error(message));
      pi.events.emit(`${eventPrefix}cancel`, identity);
    };
    const unsubscribeStarted = pi.events.on(`${eventPrefix}started`, (payload) => {
      if (matches(payload)) clearTimeout(ackTimer);
    });
    const unsubscribeReply = pi.events.on(`${eventPrefix}response`, (payload) => {
      if (matches(payload)) {
        cleanup();
        resolve(payload as Reply);
      }
    });
    const ackTimer = setTimeout(
      () => stop("pi-subagents did not acknowledge foreground delegation. Check that it is enabled and compatible."),
      3000,
    );
    const deadline = setTimeout(() => stop("Subagent timed out"), timeoutMs + 5000);
    const abort = () => stop("Subagent cancelled");
    function cleanup() {
      clearTimeout(ackTimer);
      clearTimeout(deadline);
      signal?.removeEventListener("abort", abort);
      unsubscribeStarted();
      unsubscribeReply();
    }
    signal?.addEventListener("abort", abort, { once: true });
    try {
      pi.events.emit(`${eventPrefix}request`, {
        ...identity,
        agent: name,
        task,
        cwd: ctx.cwd,
        context: "fresh",
        result: { kind: "text" },
        timeoutMs,
        artifacts: false,
        intercomBridge: { mode: "off" },
        ...(profile.model && { model: profile.model }),
        ...(thinking && { thinking }),
      });
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
  const isError = response.status !== "completed";
  const text = isError ? response.error || `Subagent ${response.status}` : response.result?.text || "(no text)";
  const result = truncateHead(text, { maxBytes: 32 * 1024, maxLines: 1000 });
  return { isError, text: result.truncated ? `${result.content}\n\n[Subagent output truncated]` : result.content };
}
