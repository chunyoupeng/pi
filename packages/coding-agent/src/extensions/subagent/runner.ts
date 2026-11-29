// Runs one subagent: a fresh in-process Agent with its own context, tools, and system prompt.
import { Agent, type ThinkingLevel } from "@earendil-works/pi-agent-core";
import type { Api, AssistantMessage, Model } from "@earendil-works/pi-ai";
import { convertToLlm } from "../../core/messages.ts";
import type { ModelRegistry } from "../../core/model-registry.ts";
import { buildSystemPrompt, type NormalizedBuildSystemPromptOptions } from "../../core/system-prompt.ts";
import { createToolDefinition, type ToolDef } from "../../core/tools/index.ts";
import { wrapToolDefinition } from "../../core/tools/tool-definition-wrapper.ts";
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
	promptContext: SubagentPromptContext | undefined;
	signal: AbortSignal;
	onToolUse: (activity: string) => void;
}

/** Run a subagent to the end of its task and return its final message as the report. */
export async function runSubagent(input: RunSubagentInput): Promise<SubagentOutcome> {
	if (input.signal.aborted) return { kind: "stopped" };

	const tools = input.definition.tools.map((name) => createToolDefinition(name, input.cwd));
	const agent = new Agent({
		initialState: {
			systemPrompt: buildSubagentSystemPrompt(input, tools),
			model: input.model,
			thinkingLevel: input.thinkingLevel,
			tools: tools.map((tool) => wrapToolDefinition(tool)),
			messages: [],
		},
		convertToLlm,
		streamFn: (model, context, options) => input.modelRegistry.streamSimple(model, context, options),
	});

	let lastAssistant: AssistantMessage | undefined;
	agent.subscribe((event) => {
		if (event.type === "tool_execution_start") {
			input.onToolUse(describeToolCall(event.toolName, event.args));
		} else if (event.type === "message_end" && event.message.role === "assistant") {
			lastAssistant = event.message;
		}
	});

	const abort = (): void => agent.abort();
	input.signal.addEventListener("abort", abort, { once: true });
	try {
		// Agent.prompt reports provider and loop failures as an error assistant message, never by rejecting.
		await agent.prompt(input.prompt);
	} finally {
		input.signal.removeEventListener("abort", abort);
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

function buildSubagentSystemPrompt(input: RunSubagentInput, tools: readonly ToolDef[]): string {
	const toolSnippets: Record<string, string> = {};
	const toolGuidelines: Record<string, string[]> = {};
	for (const tool of tools) {
		if (tool.promptSnippet) toolSnippets[tool.name] = tool.promptSnippet;
		if (tool.promptGuidelines) toolGuidelines[tool.name] = [...tool.promptGuidelines];
	}
	return buildSystemPrompt({
		cwd: input.cwd,
		selectedTools: tools.map((tool) => tool.name),
		toolSnippets,
		toolGuidelines,
		appendSystemPrompt: input.promptContext?.appendSystemPrompt,
		contextFiles: input.promptContext?.contextFiles,
		skills: input.promptContext?.skills,
		sections: { subagent: getSubagentPrompt(input.definition) },
	});
}

/** A short activity label for a tool call; `args` is model output whose fields differ per tool. */
function describeToolCall(toolName: string, args: Record<string, unknown>): string {
	const target = args.path ?? args.command ?? args.pattern;
	if (typeof target !== "string") return toolName;
	const compact = target.replace(/\s+/g, " ").trim();
	return `${toolName} ${compact.length > 60 ? `${compact.slice(0, 57)}...` : compact}`;
}
