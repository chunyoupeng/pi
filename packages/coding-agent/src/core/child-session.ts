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
	onProviderStreamEvent?: AgentOptions["onProviderStreamEvent"];
}

export interface AcpStreamObserverCallbacks {
	/** Local Pi tool names bridged via MCP; matching ACP tool notifications are skipped to avoid duplicates. */
	bridgedTools?: ReadonlySet<string>;
	/** Called when a remote native tool starts or updates its summary (`isUpdate` is true on in-place refinement). */
	onToolStart?: (toolCallId: string, summary: string, isUpdate: boolean) => void;
	/** Called when a remote native tool finishes (`activeCount` is the remaining in-flight remote tool count). */
	onToolEnd?: (toolCallId: string, summary: string, activeCount: number) => void;
	/** Called when ACP reports a completed internal step via `usage_update`. */
	onStepUsage?: (used: number, size: number) => void;
}

export interface AcpStreamObserver {
	onProviderStreamEvent: NonNullable<AgentOptions["onProviderStreamEvent"]>;
	reset(): void;
}

interface TrackedRemoteTool {
	title?: string;
	kind?: string;
	status?: string;
	rawInput?: Record<string, unknown>;
	locationPath?: string;
	bridged: boolean;
	started: boolean;
	lastSummary?: string;
}

function asWireRecord(value: unknown): Record<string, unknown> | undefined {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined;
}

function isBridgedLocalTool(
	title: string | undefined,
	meta: unknown,
	bridgedTools: ReadonlySet<string> | undefined,
): boolean {
	const mcp = asWireRecord(asWireRecord(meta)?.mcp);
	if (mcp?.server === "local") return true;
	if (!title || !bridgedTools?.size) return false;
	const match = /^(?:Running |Run )?(?:(?:mcp_)?local_)?(\S+?)\??$/u.exec(title);
	const rawName = match?.[1];
	if (!rawName) return false;
	const stripped = rawName.startsWith("mcp_") ? rawName.slice(4) : rawName;
	return bridgedTools.has(rawName) || bridgedTools.has(stripped);
}

function firstNonEmptyString(...values: unknown[]): string | undefined {
	for (const value of values) {
		if (typeof value === "string") {
			const trimmed = value.replace(/\s+/g, " ").trim();
			if (trimmed) return trimmed;
		}
	}
	return undefined;
}

function summarizeRemoteTool(tool: TrackedRemoteTool): string {
	const input = tool.rawInput;
	if (tool.kind === "execute") {
		const cmd = firstNonEmptyString(input?.CommandLine, input?.command, input?.command_line);
		if (cmd) return `bash: ${cmd.length > 48 ? `${cmd.slice(0, 45)}...` : cmd}`;
	}
	if (tool.kind === "read" || tool.kind === "edit") {
		const target = firstNonEmptyString(input?.Path, input?.path, input?.file_path, tool.locationPath);
		if (target) return `${tool.kind}: ${target}`;
	}
	const title = firstNonEmptyString(tool.title);
	if (title) return title.length > 60 ? `${title.slice(0, 57)}...` : title;
	return tool.kind ?? "tool";
}

/** Observe raw ACP `SessionNotification` stream events for child sessions whose provider executes tools remotely. */
export function createAcpStreamObserver(callbacks: AcpStreamObserverCallbacks): AcpStreamObserver {
	const calls = new Map<string, TrackedRemoteTool>();
	const activeIds = new Set<string>();

	return {
		reset(): void {
			calls.clear();
			activeIds.clear();
		},
		onProviderStreamEvent(data: unknown): void {
			// Trust boundary: raw provider wire payload from onProviderStreamEvent.
			const envelope = asWireRecord(data);
			const update = asWireRecord(envelope?.update);
			if (!update || typeof update.sessionUpdate !== "string") return;

			if (update.sessionUpdate === "usage_update") {
				if (
					typeof update.used === "number" &&
					Number.isSafeInteger(update.used) &&
					update.used >= 0 &&
					typeof update.size === "number" &&
					Number.isSafeInteger(update.size) &&
					update.size > 0
				) {
					callbacks.onStepUsage?.(update.used, update.size);
				}
				return;
			}

			if (update.sessionUpdate !== "tool_call" && update.sessionUpdate !== "tool_call_update") return;
			const toolCallId = typeof update.toolCallId === "string" && update.toolCallId ? update.toolCallId : undefined;
			if (!toolCallId) return;

			const previous = update.sessionUpdate === "tool_call" ? undefined : calls.get(toolCallId);
			const locations = Array.isArray(update.locations) ? update.locations : undefined;
			const firstLocationPath = locations ? firstNonEmptyString(asWireRecord(locations[0])?.path) : undefined;
			const rawInput = asWireRecord(update.rawInput);
			const title = typeof update.title === "string" ? update.title : previous?.title;
			const kind = typeof update.kind === "string" ? update.kind : previous?.kind;
			const status = typeof update.status === "string" ? update.status : previous?.status;
			const bridged =
				(previous?.bridged ?? false) || isBridgedLocalTool(title, update._meta, callbacks.bridgedTools);

			const current: TrackedRemoteTool = {
				title,
				kind,
				status,
				rawInput: rawInput ?? previous?.rawInput,
				locationPath: firstLocationPath ?? previous?.locationPath,
				bridged,
				started: previous?.started ?? false,
				lastSummary: previous?.lastSummary,
			};
			calls.set(toolCallId, current);
			if (current.bridged) return;

			const summary = summarizeRemoteTool(current);
			const finished = status === "completed" || status === "failed";
			if (!finished) {
				activeIds.add(toolCallId);
				if (!current.started) {
					current.started = true;
					current.lastSummary = summary;
					callbacks.onToolStart?.(toolCallId, summary, false);
				} else if (summary !== current.lastSummary) {
					current.lastSummary = summary;
					callbacks.onToolStart?.(toolCallId, summary, true);
				}
				return;
			}

			if (!current.started) {
				current.started = true;
				current.lastSummary = summary;
				callbacks.onToolStart?.(toolCallId, summary, false);
			} else if (summary !== current.lastSummary) {
				current.lastSummary = summary;
				callbacks.onToolStart?.(toolCallId, summary, true);
			}
			activeIds.delete(toolCallId);
			calls.delete(toolCallId);
			callbacks.onToolEnd?.(toolCallId, summary, activeIds.size);
		},
	};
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
		onProviderStreamEvent: options.onProviderStreamEvent,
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
