import { join } from "node:path";
import { Agent, type ThinkingLevel } from "@earendil-works/pi-agent-core";
import type { Api, Model } from "@earendil-works/pi-ai";
import { AgentSession, markRuntimeStreamFunction } from "../../core/agent-session.ts";
import { createExtensionRuntime } from "../../core/extensions/loader.ts";
import type { ExtensionContext } from "../../core/extensions/types.ts";
import { convertToLlm } from "../../core/messages.ts";
import type { ModelRegistry } from "../../core/model-registry.ts";
import { SessionManager } from "../../core/session-manager.ts";
import { type Settings, SettingsManager } from "../../core/settings-manager.ts";
import type { BuildSystemPromptOptions } from "../../core/system-prompt.ts";
import type { Priority } from "../../core/team/mail.ts";
import type { BoardEntry, Team } from "../../core/team/team.ts";
import { allToolNames } from "../../core/tools/index.ts";
import { constitution, teamTool } from "./tool.ts";

const silenceMs = 120_000;

interface Delivery {
	text: string;
	entry: BoardEntry;
	priority: Priority;
}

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
export function memberFactory(
	ctx: ExtensionContext,
	enabled: string[],
	settings: Settings,
	options: BuildSystemPromptOptions,
) {
	const { cwd, model, modelRegistry, sessionManager } = ctx;
	if (!model) throw new Error("Select a model before starting Team.");
	const defaultThinking = ctx.thinkingLevel ?? "off";
	const modelPool = resolveModelPool(settings.team?.models, modelRegistry, model, defaultThinking);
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
		team.trace({ event: "member", name, sessionId: history.getSessionId() });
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
		const inbox: Delivery[] = [];
		function notice(item: Delivery): string | undefined {
			const { entry, priority, text } = item;
			const needed = team.needsNotice(name, entry);
			team.trace({ event: needed ? "notified" : "skipped", name, seq: entry.seq, priority });
			return needed ? text : undefined;
		}

		// A tool boundary is also a safe place to reach busy ACP peers without a second prompt.
		function takeNotices(): string | undefined {
			const notices: string[] = [];
			for (let i = 0; i < inbox.length && notices.length < 12; ) {
				if (
					inbox[i].entry.kind !== "direct" &&
					inbox[i].entry.kind !== "announcement" &&
					inbox[i].entry.kind !== "mention"
				) {
					i++;
					continue;
				}
				const text = notice(inbox.splice(i, 1)[0]);
				if (text) notices.push(text);
			}
			return notices.length ? notices.join("\n") : undefined;
		}

		function nextPrompt(): string | undefined {
			if (recovering)
				return "模型响应长时间无进展，已中断一次。先核对现有结果、未读指令与私信；不要重复执行副作用不明确的操作，必要时请示。";
			if (
				inbox[0]?.entry.kind === "direct" ||
				inbox[0]?.entry.kind === "announcement" ||
				inbox[0]?.entry.kind === "mention"
			)
				return takeNotices();
			const item = inbox.shift();
			return item && notice(item);
		}

		const session = new AgentSession({
			agent,
			cwd,
			modelRuntime: modelRegistry.runtime,
			sessionManager: history,
			settingsManager,
			initialActiveToolNames: tools,
			allowedToolNames: tools,
			customTools: [teamTool({ name, team, takeNotices })],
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
		let watchdog: NodeJS.Timeout | undefined;
		let interrupted = false;
		let recovering = false;
		let inTool = 0;
		function watch() {
			clearTimeout(watchdog);
			if (cancelled || stopped || inTool > 0 || !agent.state.isStreaming) return;
			watchdog = setTimeout(() => {
				if (cancelled || stopped || !team.running || !agent.state.isStreaming || inTool) return;
				team.stalled(name);
				interrupted = true;
				agent.abort();
			}, silenceMs);
			watchdog.unref();
		}
		session.subscribe((event) => {
			if (cancelled) {
				// A pause during prompt preflight precedes AgentSession's abortable run.
				if (event.type === "agent_start") agent.abort();
				return;
			}
			if (event.type === "tool_execution_start") inTool++;
			if (event.type === "tool_execution_end") inTool = Math.max(0, inTool - 1);
			if (event.type === "agent_end" || event.type === "auto_retry_start") clearTimeout(watchdog);
			else if (!interrupted) {
				team.progress(name);
				watch();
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
			while (inbox.length || (!cancelled && (recovering || agent.hasQueuedMessages()))) {
				cancelled = false;
				interrupted = false;
				try {
					if (inbox.length || recovering) {
						// A pending ACP tool result consumes a continuation, not the next notification.
						if (acp && agent.state.messages.at(-1)?.role === "toolResult") {
							await agent.continue();
							if (cancelled) continue;
						}
						if (!interrupted) {
							const text = nextPrompt();
							if (text) await session.prompt(text, { expandPromptTemplates: false });
						}
					} else {
						await agent.continue();
					}
					if (agent.state.errorMessage) throw new Error(agent.state.errorMessage);
				} catch (error) {
					if (cancelled) continue;
					if (!interrupted) {
						const detail = error instanceof Error ? error.message : String(error);
						team.reportError(name, detail);
						if (!inbox.length && !agent.hasQueuedMessages()) team.settled(name, true);
						recovering = false;
						continue;
					}
				} finally {
					clearTimeout(watchdog);
				}
				if (cancelled) continue;
				if (interrupted && !recovering) {
					team.trace({ event: "retry", name, since: Date.now() - silenceMs });
					recovering = true;
					continue;
				}
				recovering = false;
				if (interrupted) team.reportError(name, "连续两次模型响应无进展，已停止自动恢复");
				if (!inbox.length && !agent.hasQueuedMessages()) team.settled(name, interrupted);
			}
			busy = false;
			if (stopped) session.dispose();
		}
		function pause() {
			cancelled = true;
			clearTimeout(watchdog);
			inTool = 0;
			recovering = false;
			for (const { entry, priority } of inbox) team.trace({ event: "skipped", name, seq: entry.seq, priority });
			inbox.length = 0;
			session.clearQueue();
			void session.abort();
		}
		return {
			deliver(text: string, entry: BoardEntry, priority: Priority) {
				if (!acp && priority === "urgent" && !cancelled && agent.state.isStreaming && session.isStreaming) {
					agent.steer({ role: "user", content: text, timestamp: Date.now() });
					team.trace({ event: "notified", name, seq: entry.seq, priority });
					return;
				}
				const firstNormal = priority === "urgent" ? inbox.findIndex((item) => item.priority === "normal") : -1;
				inbox.splice(firstNormal < 0 ? inbox.length : firstNormal, 0, { text, entry, priority });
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
