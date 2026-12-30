// Runs one subagent in a fresh, in-memory session with its own context, tools, and system prompt.
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import type { Api, AssistantMessage, Model } from "@earendil-works/pi-ai";
import { createAcpStreamObserver, createChildSession } from "../../core/child-session.ts";
import type { ModelRegistry } from "../../core/model-registry.ts";
import type { Settings } from "../../core/settings-manager.ts";
import type { NormalizedBuildSystemPromptOptions } from "../../core/system-prompt.ts";
import { getSubagentPrompt, type SubagentDefinition } from "./agents.ts";
import type { SubagentOutcome } from "./types.ts";

/** The parts of the main agent's prompt a subagent inherits: user addendum, project instructions, skills. */
export type SubagentPromptContext = Pick<
	NormalizedBuildSystemPromptOptions,
	"appendSystemPrompt" | "contextFiles" | "skills"
>;

export interface RunSubagentInput {
	definition: SubagentDefinition;
	prompt: string;
	cwd: string;
	model: Model<Api>;
	thinkingLevel: ThinkingLevel;
	modelRegistry: ModelRegistry;
	settings: Settings;
	promptContext: SubagentPromptContext | undefined;
	signal: AbortSignal;
	onToolUse: (activity: string) => void;
}

/** Run a subagent to the end of its task and return its final message as the report. */
export async function runSubagent(input: RunSubagentInput): Promise<SubagentOutcome> {
	if (input.signal.aborted) return { kind: "stopped" };

	const remoteObserver = createAcpStreamObserver({
		bridgedTools: new Set(input.definition.tools),
		onToolStart: (_id, summary, isUpdate) => {
			if (!isUpdate && !input.signal.aborted) input.onToolUse(summary);
		},
	});

	const session = createChildSession({
		cwd: input.cwd,
		model: input.model,
		thinkingLevel: input.thinkingLevel,
		modelRegistry: input.modelRegistry,
		tools: input.definition.tools,
		// One-shot tasks report failures immediately unless the host explicitly enables retries.
		settings: { ...input.settings, retry: { enabled: false, ...input.settings.retry } },
		onProviderStreamEvent: remoteObserver.onProviderStreamEvent,
		prompt: {
			appendSystemPrompt: [
				input.promptContext?.appendSystemPrompt,
				`<subagent>\n${getSubagentPrompt(input.definition)}\n</subagent>`,
			]
				.filter(Boolean)
				.join("\n\n"),
			contextFiles: input.promptContext?.contextFiles,
			skills: input.promptContext?.skills,
		},
	});

	let lastAssistant: AssistantMessage | undefined;
	session.subscribe((event) => {
		if (event.type === "agent_start" && input.signal.aborted) {
			// Stop can arrive during prompt preflight, before the run is abortable.
			session.agent.abort();
		} else if (event.type === "tool_execution_start") {
			input.onToolUse(describeToolCall(event.toolName, event.args));
		} else if (event.type === "message_end" && event.message.role === "assistant") {
			lastAssistant = event.message;
		}
	});

	const abort = (): void => void session.abort();
	input.signal.addEventListener("abort", abort, { once: true });
	try {
		await session.prompt(input.prompt, { expandPromptTemplates: false });
	} catch (error) {
		if (input.signal.aborted) return { kind: "stopped" };
		return { kind: "failed", error: error instanceof Error ? error.message : String(error) };
	} finally {
		input.signal.removeEventListener("abort", abort);
		session.dispose();
	}

	if (input.signal.aborted || lastAssistant?.stopReason === "aborted") return { kind: "stopped" };
	if (!lastAssistant) return { kind: "failed", error: "The subagent produced no response" };
	if (lastAssistant.stopReason === "error") {
		return { kind: "failed", error: lastAssistant.errorMessage ?? "Provider request failed" };
	}
	const report = lastAssistant.content
		.filter((part) => part.type === "text")
		.map((part) => part.text)
		.join("\n")
		.trim();
	return { kind: "completed", report: report || "(The subagent finished without a final message.)" };
}

/** A short activity label for a tool call; `args` is model output whose fields differ per tool. */
function describeToolCall(toolName: string, args: Record<string, unknown>): string {
	const target = args.path ?? args.command ?? args.pattern;
	if (typeof target !== "string") return toolName;
	const compact = target.replace(/\s+/g, " ").trim();
	return `${toolName} ${compact.length > 60 ? `${compact.slice(0, 57)}...` : compact}`;
}
