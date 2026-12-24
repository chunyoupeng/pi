import { join } from "node:path";
import { Agent } from "@earendil-works/pi-agent-core";
import { AgentSession, markRuntimeStreamFunction } from "../../core/agent-session.ts";
import { createExtensionRuntime } from "../../core/extensions/loader.ts";
import type { ExtensionCommandContext } from "../../core/extensions/types.ts";
import { convertToLlm } from "../../core/messages.ts";
import { SessionManager } from "../../core/session-manager.ts";
import { type Settings, SettingsManager } from "../../core/settings-manager.ts";
import type { Team } from "../../core/team/team.ts";
import { allToolNames } from "../../core/tools/index.ts";
import { constitution, teamTool } from "./tool.ts";

/** Snapshot the host's model and project context, never its private conversation or other extensions. */
export function memberFactory(ctx: ExtensionCommandContext, enabled: string[], settings: Settings) {
	const { cwd, model, modelRegistry, sessionManager } = ctx;
	if (!model) throw new Error("Select a model before starting Team.");
	const thinkingLevel = ctx.thinkingLevel ?? "off";
	const acp = model.api === "antigravity-acp";
	const options = ctx.getSystemPromptOptions();
	const tools: string[] = [...allToolNames].filter((name) => enabled.includes(name));
	tools.push("team");
	const sessions = sessionManager.getSessionFile()
		? join(sessionManager.getSessionDir(), "team", sessionManager.getSessionId())
		: undefined;
	return (name: string, team: Team) => {
		const history = sessions ? SessionManager.create(cwd, sessions) : SessionManager.inMemory(cwd);
		const settingsManager = SettingsManager.inMemory(settings);
		const retry = settingsManager.getProviderRetrySettings();
		const agent = new Agent({
			initialState: { model, thinkingLevel },
			maxRetryDelayMs: retry.maxRetryDelayMs,
			sessionId: history.getSessionId(),
			convertToLlm,
			streamFn: (selected, context, streamOptions) =>
				modelRegistry.streamSimple(selected, context, { ...retry, ...streamOptions }),
		});
		markRuntimeStreamFunction(agent.streamFunction, modelRegistry.runtime);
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
				getAppendSystemPrompt: () => [options.appendSystemPrompt ?? "", constitution(name)],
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
		});

		// Serialize wakes across prompt preflight, compaction and the tail of an aborted round.
		async function drain(): Promise<void> {
			busy = true;
			while (inbox.length) {
				const text = inbox.shift()!;
				cancelled = false;
				try {
					// ACP consumes only the pending MCP result on its first request after a sleep.
					if (acp && agent.state.messages.at(-1)?.role === "toolResult") {
						await agent.continue();
						if (cancelled) continue;
					}
					await session.prompt(text, { expandPromptTemplates: false });
					if (agent.state.errorMessage) throw new Error("Model request failed");
				} catch {
					if (cancelled) continue;
					team.post(name, "抱歉彭总，我这边刚刚会话出了点异常，@我一下我就马上重新接上。");
					if (!inbox.length) team.settled(name, true);
					continue;
				}
				if (!cancelled && !inbox.length) team.settled(name);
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
