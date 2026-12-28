// Isolated sessions for in-process agents. Share the host's providers, not its tools or conversation.
import { Agent, type AgentOptions, type ThinkingLevel } from "@earendil-works/pi-agent-core";
import type { Api, Model } from "@earendil-works/pi-ai";
import { AgentSession, markRuntimeStreamFunction } from "./agent-session.ts";
import { createExtensionRuntime } from "./extensions/loader.ts";
import type { ToolDefinition } from "./extensions/types.ts";
import { convertToLlm } from "./messages.ts";
import type { ModelRegistry } from "./model-registry.ts";
import { SessionManager } from "./session-manager.ts";
import { type Settings, SettingsManager } from "./settings-manager.ts";
import type { BuildSystemPromptOptions } from "./system-prompt.ts";
import { getBranchSelection } from "./virtual-models.ts";

export interface ChildSessionOptions {
	cwd: string;
	model: Model<Api>;
	thinkingLevel: ThinkingLevel;
	modelRegistry: ModelRegistry;
	/** Built-in tools allowed for this role. Custom tools are enabled separately. */
	tools: readonly string[];
	customTools?: ToolDefinition[];
	/** A history owned by this child, including any explicit fork. Defaults to a fresh in-memory session. */
	sessionManager?: SessionManager;
	settings?: Settings;
	prompt?: Pick<BuildSystemPromptOptions, "customPrompt" | "appendSystemPrompt" | "skills" | "contextFiles">;
	finishTurn?: AgentOptions["finishTurn"];
}

/** Create a child with an explicit tool allowlist and no extension or resource discovery. The caller disposes it. */
export function createChildSession(options: ChildSessionOptions): AgentSession {
	const { cwd, model, thinkingLevel, modelRegistry, prompt, customTools = [] } = options;
	const sessionManager = options.sessionManager ?? SessionManager.inMemory(cwd);
	const settingsManager = SettingsManager.inMemory(options.settings);
	const retry = settingsManager.getProviderRetrySettings();
	const agent = new Agent({
		initialState: { model, thinkingLevel },
		sessionId: sessionManager.getSessionId(),
		convertToLlm,
		streamFn: (selected, context, streamOptions) =>
			modelRegistry.streamSimple(selected, context, { ...retry, ...streamOptions }),
		maxRetryDelayMs: retry.maxRetryDelayMs,
		finishTurn: options.finishTurn,
	});
	markRuntimeStreamFunction(agent.streamFunction, modelRegistry.runtime);

	// A fork may select a different model from its parent. Record the child's selection for resume.
	const branch = sessionManager.getBranch();
	const previous = getBranchSelection(branch, (provider, id) => modelRegistry.find(provider, id));
	if (previous?.provider !== model.provider || previous.modelId !== model.id) {
		sessionManager.appendModelChange(model.provider, model.id);
	}
	if (branch.findLast((entry) => entry.type === "thinking_level_change")?.thinkingLevel !== thinkingLevel) {
		sessionManager.appendThinkingLevelChange(thinkingLevel);
	}

	const tools = [...options.tools, ...customTools.map((tool) => tool.name)];
	const session = new AgentSession({
		agent,
		cwd,
		modelRuntime: modelRegistry.runtime,
		sessionManager,
		settingsManager,
		initialActiveToolNames: tools,
		allowedToolNames: tools,
		customTools,
		resourceLoader: {
			getExtensions: () => ({ extensions: [], errors: [], runtime: createExtensionRuntime() }),
			getSkills: () => ({ skills: prompt?.skills ?? [], diagnostics: [] }),
			getPrompts: () => ({ prompts: [], diagnostics: [] }),
			getThemes: () => ({ themes: [], diagnostics: [] }),
			getAgentsFiles: () => ({ agentsFiles: prompt?.contextFiles ?? [] }),
			getSystemPrompt: () => prompt?.customPrompt,
			getSystemPromptSource: () => undefined,
			getAppendSystemPrompt: () => (prompt?.appendSystemPrompt ? [prompt.appendSystemPrompt] : []),
			getAppendSystemPromptSources: () => [],
			extendResources: () => {},
			reload: async () => {},
		},
	});
	if (branch.length) session.refreshContext();
	return session;
}
