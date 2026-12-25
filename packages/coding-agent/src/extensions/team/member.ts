import { join } from "node:path";
import { Agent, type ThinkingLevel } from "@earendil-works/pi-agent-core";
import type { Api, Model } from "@earendil-works/pi-ai";
import { AgentSession, markRuntimeStreamFunction } from "../../core/agent-session.ts";
import { createExtensionRuntime } from "../../core/extensions/loader.ts";
import type { ExtensionCommandContext } from "../../core/extensions/types.ts";
import { convertToLlm } from "../../core/messages.ts";
import type { ModelRegistry } from "../../core/model-registry.ts";
import { SessionManager } from "../../core/session-manager.ts";
import { type Settings, SettingsManager } from "../../core/settings-manager.ts";
import type { Team } from "../../core/team/team.ts";
import { allToolNames } from "../../core/tools/index.ts";
import { constitution, teamTool } from "./tool.ts";

const thinkingLevels = new Set<ThinkingLevel>(["off", "minimal", "low", "medium", "high", "xhigh"]);

interface ResolvedPeerModel {
	model: Model<Api>;
	thinkingLevel: ThinkingLevel;
}

function findModelBySpec(spec: string, modelRegistry: ModelRegistry): Model<Api> | undefined {
	const slash = spec.indexOf("/");
	if (slash !== -1) {
		const exact = modelRegistry.find(spec.slice(0, slash), spec.slice(slash + 1));
		if (exact) return exact;
	}
	const lower = spec.toLowerCase();
	const candidates = [...modelRegistry.getAvailable(), ...modelRegistry.getAll()];
	return (
		candidates.find((m) => m.id.toLowerCase() === lower || `${m.provider}/${m.id}`.toLowerCase() === lower) ??
		candidates.find((m) => m.name.toLowerCase() === lower)
	);
}

function resolveModelPool(
	specs: readonly string[] | undefined,
	modelRegistry: ModelRegistry,
	fallbackModel: Model<Api>,
	fallbackThinking: ThinkingLevel,
): ResolvedPeerModel[] {
	if (!specs?.length) return [{ model: fallbackModel, thinkingLevel: fallbackThinking }];
	const pool: ResolvedPeerModel[] = [];
	for (const raw of specs) {
		const trimmed = raw.trim();
		if (!trimmed) continue;
		const direct = findModelBySpec(trimmed, modelRegistry);
		if (direct) {
			pool.push({ model: direct, thinkingLevel: fallbackThinking });
			continue;
		}
		const colon = trimmed.lastIndexOf(":");
		if (colon > 0) {
			const suffix = trimmed.slice(colon + 1).toLowerCase() as ThinkingLevel;
			if (thinkingLevels.has(suffix)) {
				const base = trimmed.slice(0, colon).trim();
				const baseModel = base ? findModelBySpec(base, modelRegistry) : undefined;
				if (baseModel) pool.push({ model: baseModel, thinkingLevel: suffix });
			}
		}
	}
	return pool.length ? pool : [{ model: fallbackModel, thinkingLevel: fallbackThinking }];
}

/** Snapshot the host's model and project context, never its private conversation or other extensions. */
export function memberFactory(ctx: ExtensionCommandContext, enabled: string[], settings: Settings) {
	const { cwd, model, modelRegistry, sessionManager } = ctx;
	if (!model) throw new Error("Select a model before starting Team.");
	const defaultThinking = ctx.thinkingLevel ?? "off";
	const modelPool = resolveModelPool(settings.team?.models, modelRegistry, model, defaultThinking);
	const options = ctx.getSystemPromptOptions();
	const tools: string[] = [...allToolNames].filter((name) => enabled.includes(name));
	tools.push("team");
	const sessions = sessionManager.getSessionFile()
		? join(sessionManager.getSessionDir(), "team", sessionManager.getSessionId())
		: undefined;
	let created = 0;

	return (name: string, team: Team) => {
		const assigned = modelPool[created % modelPool.length];
		created++;
		const peerModel = assigned.model;
		const peerThinking = assigned.thinkingLevel;
		const acp = peerModel.api === "antigravity-acp";
		team.setMemberProfile(name, {
			model: `${peerModel.provider}/${peerModel.id}`,
			thinkingLevel: peerThinking,
		});

		const history = sessions ? SessionManager.create(cwd, sessions) : SessionManager.inMemory(cwd);
		const settingsManager = SettingsManager.inMemory(settings);
		const retry = settingsManager.getProviderRetrySettings();
		const agent = new Agent({
			initialState: { model: peerModel, thinkingLevel: peerThinking },
			maxRetryDelayMs: retry.maxRetryDelayMs,
			sessionId: history.getSessionId(),
			convertToLlm,
			streamFn: (selected, context, streamOptions) =>
				modelRegistry.streamSimple(selected, context, { ...retry, ...streamOptions }),
		});
		markRuntimeStreamFunction(agent.streamFunction, modelRegistry.runtime);
		const promptText = constitution(name, {
			humanAuthor: team.humanAuthor,
			founders: team.founders,
			style: settings.team?.style,
		});
		const session = new AgentSession({
			agent,
			cwd,
			modelRuntime: modelRegistry.runtime,
			sessionManager: history,
			settingsManager,
			initialActiveToolNames: tools,
			allowedToolNames: tools,
			customTools: [teamTool({ name, team })],
			resourceLoader: {
				getExtensions: () => ({ extensions: [], errors: [], runtime: createExtensionRuntime() }),
				getSkills: () => ({ skills: options.skills ?? [], diagnostics: [] }),
				getPrompts: () => ({ prompts: [], diagnostics: [] }),
				getThemes: () => ({ themes: [], diagnostics: [] }),
				getAgentsFiles: () => ({ agentsFiles: options.contextFiles ?? [] }),
				getSystemPrompt: () => options.customPrompt,
				getSystemPromptSource: () => undefined,
				getAppendSystemPrompt: () => [options.appendSystemPrompt ?? "", promptText],
				getAppendSystemPromptSources: () => [],
				extendResources: () => {},
				reload: async () => {},
			},
		});
		let stopped = false;
		let cancelled = false;
		let busy = false;
		const inbox: string[] = [];
		session.subscribe((event) => {
			if (cancelled) {
				// A pause during prompt preflight precedes AgentSession's abortable run.
				if (event.type === "agent_start") agent.abort();
				return;
			}
			if (event.type === "message_start" && event.message.role === "user") team.wake(name);
			else if (event.type === "tool_execution_start") team.activity(name, event.toolName);
			else if (event.type === "auto_retry_start") team.activity(name, `retry ${event.attempt}/${event.maxAttempts}`);
			else if (event.type === "tool_execution_end" || event.type === "auto_retry_end") team.activity(name);
			else if (
				event.type === "message_end" &&
				event.message.role === "assistant" &&
				event.message.stopReason !== "aborted"
			) {
				const usage = event.message.usage;
				team.recordTurn(name, {
					inputTokens: usage.input + usage.cacheRead + usage.cacheWrite,
					outputTokens: usage.output,
					cost: usage.cost.total,
				});
			}
		});

		// Serialize wakes across prompt preflight, compaction and the tail of an aborted round.
		async function drain(): Promise<void> {
			busy = true;
			while (inbox.length || (!cancelled && agent.hasQueuedMessages())) {
				const text = inbox.shift();
				cancelled = false;
				try {
					if (text !== undefined) {
						// ACP consumes only the pending MCP result on its first request after a sleep.
						if (acp && agent.state.messages.at(-1)?.role === "toolResult") {
							await agent.continue();
							if (cancelled) continue;
						}
						await session.prompt(text, { expandPromptTemplates: false });
					} else {
						await agent.continue();
					}
					if (agent.state.errorMessage) throw new Error(agent.state.errorMessage);
				} catch (error) {
					if (cancelled) continue;
					const detail = error instanceof Error ? error.message : String(error);
					team.reportError(name, detail);
					if (!inbox.length && !agent.hasQueuedMessages()) team.settled(name, true);
					continue;
				}
				if (!cancelled && !inbox.length && !agent.hasQueuedMessages()) team.settled(name);
			}
			busy = false;
			if (stopped) session.dispose();
		}
		function pause() {
			cancelled = true;
			inbox.length = 0;
			session.clearQueue();
			void session.abort();
		}
		return {
			deliver(text: string) {
				if (!cancelled && agent.state.isStreaming && session.isStreaming) {
					const message = { role: "user" as const, content: text, timestamp: Date.now() };
					if (acp) agent.followUp(message);
					else agent.steer(message);
					return;
				}
				inbox.push(text);
				if (!busy) void drain();
			},
			pause,
			stop() {
				stopped = true;
				pause();
				if (!busy) session.dispose();
			},
		};
	};
}
