// Built-in subagents: the `agent` tool delegates a task to an isolated in-process background agent.
import { type Static, Type } from "typebox";
import {
	type AgentToolResult,
	defineTool,
	type ExtensionAPI,
	type ExtensionCommandContext,
	type ExtensionContext,
} from "../../core/extensions/types.ts";
import type { Theme } from "../../modes/interactive/theme/theme.ts";
import {
	DEFAULT_SUBAGENT,
	formatCatalog,
	loadSubagentCatalog,
	resolveSubagentModel,
	type SubagentCatalog,
	type SubagentDefinition,
	type SubagentModelChoice,
} from "./agents.ts";
import {
	renderAgentToolCall,
	renderAgentToolResult,
	renderSubagentFooterStatus,
	renderSubagentNotification,
	renderThemedRunList,
} from "./render.ts";
import { runSubagent, type SubagentPromptContext } from "./runner.ts";
import {
	formatBackgroundStart,
	formatNotification,
	formatRunList,
	SUBAGENT_NOTIFICATION_TYPE,
	SUBAGENT_STATUS_KEY,
	type SubagentNotificationDetails,
	type SubagentOutcome,
	type SubagentSnapshot,
	type SubagentToolDetails,
} from "./types.ts";

const NOTIFY_DEBOUNCE_MS = 250;

const AgentParams = Type.Object({
	description: Type.String({ description: "A short (3-5 word) description of the task." }),
	prompt: Type.String({
		description:
			"The task for the subagent. It starts with none of this conversation's context, so include everything it needs: the goal, relevant paths and facts you already know, constraints, and what to report back.",
	}),
	subagent_type: Type.Optional(
		Type.String({
			description: `Name of the subagent to run (default "${DEFAULT_SUBAGENT}"). The system prompt lists the available subagents.`,
		}),
	),
});

export type AgentToolInput = Static<typeof AgentParams>;

/** A run in progress or finished; `controller` stops it. */
interface SubagentRun extends SubagentSnapshot {
	controller: AbortController;
}

/** Access `ctx.ui.theme` when initialized; non-TUI test contexts leave the global theme proxy unset. */
function tryGetTheme(ctx: ExtensionContext): Theme | undefined {
	if (!ctx.hasUI) return undefined;
	try {
		const th = ctx.ui.theme;
		void th.fg;
		return th;
	} catch {
		return undefined;
	}
}

function toSnapshot(run: SubagentRun): SubagentSnapshot {
	const { controller: _controller, ...snapshot } = run;
	return snapshot;
}

function applyOutcome(run: SubagentRun, outcome: SubagentOutcome): void {
	run.status = outcome.kind;
	run.endedAt = Date.now();
	run.activity = undefined;
	if (outcome.kind === "completed") run.report = outcome.report;
	if (outcome.kind === "failed") run.error = outcome.error;
}

function toolResult(run: SubagentRun, text: string): AgentToolResult<SubagentToolDetails> {
	return { content: [{ type: "text", text }], details: { run: toSnapshot(run) } };
}

function notification(run: SubagentSnapshot) {
	return {
		customType: SUBAGENT_NOTIFICATION_TYPE,
		content: formatNotification(run),
		display: true,
		details: { run },
	};
}

/** The subagent extension: the `agent` tool, completion notifications, a footer count, and `/agents`. */
export default function subagentExtension(pi: ExtensionAPI): void {
	const runs = new Map<string, SubagentRun>();
	let nextSeq = 1;
	let disposed = false;
	let currentCtx: ExtensionContext | undefined;
	let promptContext: SubagentPromptContext | undefined;
	// Reloaded before every main-agent run, so edits to agent files apply from the next prompt.
	let catalog: SubagentCatalog | undefined;
	const getCatalog = (ctx: ExtensionContext): SubagentCatalog => {
		catalog ??= loadSubagentCatalog(ctx.cwd, ctx.isProjectTrusted());
		return catalog;
	};

	const refreshStatus = (): void => {
		if (!currentCtx) return;
		let running = 0;
		for (const run of runs.values()) if (run.status === "running") running++;
		const th = tryGetTheme(currentCtx);
		const text =
			running === 0 ? undefined : th ? renderSubagentFooterStatus(running, th) : `agents: ${running} running`;
		currentCtx.ui.setStatus(SUBAGENT_STATUS_KEY, text);
	};

	const pending: SubagentSnapshot[] = [];
	let turnActive = false;
	let wakeTimer: ReturnType<typeof setTimeout> | undefined;
	const flushPending = (): void => {
		wakeTimer = undefined;
		if (turnActive && currentCtx?.canLiveSteer?.() !== true) return;
		// Keep one renderable message per run. When idle, wake once; when steering live,
		// steer each report so every message stays ordered with live provider steers.
		const batch = pending.splice(0);
		if (batch.length === 0) return;
		const steering = turnActive || currentCtx?.isIdle() === false;
		for (const [index, snapshot] of batch.entries()) {
			pi.sendMessage(notification(snapshot), {
				triggerTurn: steering ? true : index === batch.length - 1,
				deliverAs: "steer",
			});
		}
	};
	const notify = (run: SubagentRun): void => {
		if (disposed) return;
		pending.push(toSnapshot(run));
		if (wakeTimer) return;
		wakeTimer = setTimeout(flushPending, NOTIFY_DEBOUNCE_MS);
	};

	const startRun = (
		params: AgentToolInput,
		definition: SubagentDefinition,
		choice: SubagentModelChoice,
		ctx: ExtensionContext,
	): { run: SubagentRun; done: Promise<void> } => {
		const run: SubagentRun = {
			id: `agent-${nextSeq++}`,
			type: definition.name,
			description: params.description,
			model: `${choice.model.provider}/${choice.model.id}`,
			warning: choice.warning,
			status: "running",
			toolUses: 0,
			startedAt: Date.now(),
			controller: new AbortController(),
		};
		runs.set(run.id, run);
		const done = runSubagent({
			definition,
			prompt: params.prompt,
			cwd: ctx.cwd,
			model: choice.model,
			thinkingLevel: choice.thinkingLevel,
			modelRegistry: ctx.modelRegistry,
			settings: pi.getSettings(),
			promptContext,
			signal: run.controller.signal,
			onToolUse: (activity) => {
				run.activity = activity;
				run.toolUses++;
			},
		}).then(
			(outcome) => applyOutcome(run, outcome),
			(err: unknown) =>
				applyOutcome(run, { kind: "failed", error: err instanceof Error ? err.message : String(err) }),
		);
		return { run, done };
	};

	pi.registerMessageRenderer<SubagentNotificationDetails>(SUBAGENT_NOTIFICATION_TYPE, renderSubagentNotification);

	pi.registerTool(
		defineTool<typeof AgentParams, SubagentToolDetails>({
			name: "agent",
			label: "Agent",
			description:
				"Delegate a task to a subagent with its own isolated context window. It always runs in the background: the call returns at once and a notification with the subagent's report arrives when it finishes. The subagent sees none of this conversation, only the prompt you write.",
			promptSnippet: "Delegate a task to an isolated background subagent",
			promptGuidelines: [
				"Use `agent` for broad searches or self-contained multi-step tasks whose intermediate output you do not need in your own context. Do simple lookups yourself; a subagent starts cold and has to rediscover context.",
				"Write the `agent` prompt as a full brief: the subagent sees none of this conversation. Launch independent subagents in the same response so they run in parallel.",
				"Subagents always run in the background and notify you when they finish; do not poll for them or predict their results. When a report arrives, tell the user what matters in it.",
			],
			parameters: AgentParams,
			executionMode: "parallel",
			renderCall: (args, theme) => renderAgentToolCall(args, theme),
			renderResult: (result, options, theme) => renderAgentToolResult(result, options, theme),
			execute: async (_toolCallId, params, _signal, _onUpdate, ctx) => {
				currentCtx = ctx;
				if (!ctx.model) throw new Error("No model is selected, so no subagent can run.");
				const { definitions } = getCatalog(ctx);
				const name = params.subagent_type ?? DEFAULT_SUBAGENT;
				const definition = definitions.get(name);
				if (!definition) {
					throw new Error(`Unknown subagent '${name}'. Available: ${[...definitions.keys()].join(", ")}`);
				}
				const choice = resolveSubagentModel(definition, ctx.model, ctx.thinkingLevel ?? "off", ctx.modelRegistry);
				const { run, done } = startRun(params, definition, choice, ctx);

				void done.then(() => {
					refreshStatus();
					notify(run);
				});
				refreshStatus();
				return toolResult(run, formatBackgroundStart(run));
			},
		}),
	);

	pi.registerCommand("agents", {
		description: "List subagents, or stop one: /agents [list], /agents stop <id>",
		getArgumentCompletions: (prefix) => {
			const parts = prefix.trimStart().split(/\s+/);
			if (parts.length <= 1 && !prefix.endsWith(" ")) {
				const matches = ["list", "stop"].filter((sub) => sub.startsWith(parts[0]?.toLowerCase() ?? ""));
				return matches.length > 0 ? matches.map((value) => ({ value, label: value })) : null;
			}
			if (parts[0]?.toLowerCase() !== "stop" || parts.length > 2) return null;
			const idPrefix = prefix.endsWith(" ") ? "" : (parts[1] ?? "");
			const matches = [...runs.values()].filter((run) => run.status === "running" && run.id.startsWith(idPrefix));
			return matches.length > 0
				? matches.map((run) => ({ value: `stop ${run.id}`, label: `${run.id} (${run.type}) - ${run.description}` }))
				: null;
		},
		handler: async (args, ctx) => {
			currentCtx = ctx;
			const [sub = "list", id] = args.trim().split(/\s+/).filter(Boolean);
			if (sub === "list") {
				showRunList(ctx, [...runs.values()].map(toSnapshot), getCatalog(ctx));
				return;
			}
			if (sub !== "stop" || !id) {
				ctx.ui.notify("Usage: /agents [list], /agents stop <id>", "warning");
				return;
			}
			const run = runs.get(id);
			if (!run) {
				ctx.ui.notify(`Subagent '${id}' not found`, "warning");
				return;
			}
			if (run.status !== "running") {
				ctx.ui.notify(`Subagent ${id} already ${run.status}`, "info");
				return;
			}
			run.controller.abort();
			ctx.ui.notify(`Stopping subagent ${id}`, "info");
		},
	});

	pi.on("before_agent_start", async (event, ctx) => {
		currentCtx = ctx;
		promptContext = event.systemPromptOptions;
		catalog = loadSubagentCatalog(ctx.cwd, ctx.isProjectTrusted());
		const types = [...catalog.definitions.values()].map(
			(definition) => `"${definition.name}": ${definition.description}`,
		);
		const { toolGuidelines } = event.systemPromptOptions;
		toolGuidelines.agent = [...(toolGuidelines.agent ?? []), `Subagent types for \`agent\`: ${types.join("; ")}`];
	});

	pi.on("session_start", async (_event, ctx) => {
		currentCtx = ctx;
		refreshStatus();
	});

	pi.on("turn_start", () => {
		turnActive = true;
	});

	pi.on("turn_end", (event) => {
		turnActive = false;
		clearTimeout(wakeTimer);
		wakeTimer = undefined;
		if (!pending.length) return;
		const reports = pending.splice(0).map((run) => ({ type: "custom_message" as const, ...notification(run) }));
		return {
			entries: [...event.entries, ...reports],
			continue: event.outcome === "completed",
		};
	});

	pi.on("session_shutdown", async () => {
		disposed = true;
		clearTimeout(wakeTimer);
		for (const run of runs.values()) run.controller.abort();
		currentCtx?.ui.setStatus(SUBAGENT_STATUS_KEY, undefined);
	});
}

function showRunList(ctx: ExtensionCommandContext, runs: readonly SubagentSnapshot[], catalog: SubagentCatalog): void {
	if (!ctx.hasUI) {
		console.log(`${formatRunList(runs)}\n\n${formatCatalog(catalog)}`);
		return;
	}
	const th = tryGetTheme(ctx);
	const list = th ? renderThemedRunList(runs, th) : formatRunList(runs);
	const types = th ? th.fg("dim", formatCatalog(catalog)) : formatCatalog(catalog);
	ctx.ui.notify(`${list}\n\n${types}`, "info");
}
