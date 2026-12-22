import { join } from "node:path";
import { Agent } from "@earendil-works/pi-agent-core";
import type { ExtensionCommandContext } from "../../core/extensions/types.ts";
import { convertToLlm } from "../../core/messages.ts";
import { SessionManager } from "../../core/session-manager.ts";
import { buildSystemPrompt } from "../../core/system-prompt.ts";
import type { Team } from "../../core/team/team.ts";
import { allToolNames, createTool } from "../../core/tools/index.ts";
import { wrapToolDefinition } from "../../core/tools/tool-definition-wrapper.ts";
import { constitution, teamTool } from "./tool.ts";

/** Snapshot the host's model and project context, never its private conversation or other extensions. */
export function memberFactory(ctx: ExtensionCommandContext, enabled: string[]) {
	const { cwd, model, modelRegistry, sessionManager } = ctx;
	if (!model) throw new Error("Select a model before starting Team.");
	const thinkingLevel = ctx.thinkingLevel ?? "off";
	const acp = model.api === "antigravity-acp";
	const options = ctx.getSystemPromptOptions();
	const codingTools = [...allToolNames].filter((name) => enabled.includes(name));
	const sessions = sessionManager.getSessionFile()
		? join(sessionManager.getSessionDir(), "team", sessionManager.getSessionId())
		: undefined;
	return (name: string, team: Team) => {
		const history = sessions ? SessionManager.create(cwd, sessions) : SessionManager.inMemory(cwd);
		history.appendModelChange(model.provider, model.id);
		history.appendThinkingLevelChange(thinkingLevel);
		const tools = [...codingTools.map((tool) => createTool(tool, cwd)), wrapToolDefinition(teamTool({ name, team }))];
		const systemPrompt = buildSystemPrompt({
			...options,
			selectedTools: tools.map((tool) => tool.name),
			sections: { ...options.sections, team: constitution(name) },
		});
		const agent = new Agent({
			initialState: { systemPrompt, model, thinkingLevel, tools },
			sessionId: history.getSessionId(),
			convertToLlm,
			streamFn: (selected, context, streamOptions) => modelRegistry.streamSimple(selected, context, streamOptions),
		});
		let stopped = false;
		const unsubscribe = agent.subscribe((event) => {
			if (
				event.type === "message_end" &&
				(event.message.role === "assistant" || event.message.role === "user" || event.message.role === "toolResult")
			) {
				history.appendMessage(event.message);
			} else if (event.type === "tool_execution_start") {
				team.activity(name, event.toolName);
			} else if (event.type === "tool_execution_end") {
				team.activity(name);
			}
		});
		async function run(text: string): Promise<void> {
			try {
				// ACP resumes a pending MCP call with only its result. A board notification in that
				// same request would be counted as delivered but never reach the model.
				if (acp && agent.state.messages.at(-1)?.role === "toolResult") {
					agent.followUp({ role: "user", content: text, timestamp: Date.now() });
					await agent.continue();
				} else {
					await agent.prompt(text);
				}
				if (agent.state.errorMessage) throw new Error("Model request failed");
				if (!stopped) team.settled(name);
			} catch {
				if (stopped) return;
				team.post(name, "My session encountered an error. Mention me to retry.");
				team.settled(name, true);
			}
		}
		return {
			deliver(text: string) {
				if (!agent.state.isStreaming) return void run(text);
				const message = { role: "user" as const, content: text, timestamp: Date.now() };
				if (acp) agent.followUp(message);
				else agent.steer(message);
			},
			stop() {
				stopped = true;
				unsubscribe();
				agent.clearAllQueues();
				agent.abort();
			},
		};
	};
}
