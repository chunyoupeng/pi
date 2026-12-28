// One Swarm per Team peer. The secretary can read shared posts, never private session output.
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import { type Static, Type } from "typebox";
import { StringEnum } from "../../core/extensions/pi-ai-extension-view.ts";
import { defineTool, type ExtensionContext, type ToolDefinition } from "../../core/extensions/types.ts";
import type { Settings } from "../../core/settings-schema.ts";
import { checkedText, messageLimit } from "../../core/team/team.ts";
import { createHostContextFromExtension, SwarmManager } from "../swarm/manager.ts";
import {
	COORDINATOR_NAME,
	formatBoardPosts,
	type SwarmMemberState,
	type SwarmMemberUsage,
	type SwarmStopReason,
	validateWorkerName,
} from "../swarm/types.ts";
import { createPiSwarmWorker } from "../swarm/worker.ts";
import {
	assertValidModelSpec,
	filterReadOnlyTools,
	parseModelSpec,
	READ_ONLY_CODING_TOOLS,
	TEAM_THINKING_LEVELS,
	truncateWithNotice,
} from "../team/model-spec.ts";
import { type BoardQuery, readBoard } from "./board.ts";

export interface OrgWorkerSnapshot {
	owner: string;
	name: string;
	brief: string;
	state: SwarmMemberState;
	model?: string;
	thinkingLevel?: string;
	activity?: string;
	usage: SwarmMemberUsage;
	lastStopReason?: SwarmStopReason;
}

export interface DelegationOptions {
	onResult: (owner: string, text: string) => void;
	onChange?: () => void;
	onIssue?: (owner: string, worker: string, reason: "error" | "max_turns") => void;
	teamGoal?: string;
	settings?: Settings;
	enabledTools?: readonly string[];
	maxWorkers?: number;
	storageRoot?: string;
	defaultModel?: string;
	strictDefaultModel?: boolean;
	defaultThinkingLevel?: ThinkingLevel;
	overrideDefaultModelThinking?: boolean;
	readOnly?: boolean;
}

interface PeerSwarm {
	manager: SwarmManager;
	pause: AbortController;
	/** Reserve a slot before async provisioning. A live worker keeps its slot until stopped. */
	slots: Map<string, AbortSignal | undefined>;
	/** Per-worker read-only overrides retained across reloads until the worker is stopped. */
	readOnlyWorkers: Set<string>;
}

const parameters = Type.Object(
	{
		action: StringEnum(["add", "model", "status", "post", "read", "stop"] as const),
		name: Type.Optional(
			Type.String({ description: "Worker name for add, model, post or stop. Lowercase ASCII, e.g. audit." }),
		),
		brief: Type.Optional(
			Type.String({
				maxLength: messageLimit,
				description: "Public assignment for add. Visible on the dashboard. No secrets or private messages.",
			}),
		),
		message: Type.Optional(
			Type.String({
				maxLength: messageLimit,
				description: "For post: follow-up on your swarm's board, waking the named worker.",
			}),
		),
		after: Type.Optional(Type.Integer({ minimum: 0, description: "Read board posts after this sequence." })),
		model: Type.Optional(
			Type.String({
				description:
					"Optional model spec (provider/id, id, or display name, with optional :thinkingLevel suffix) for add or model.",
			}),
		),
		thinkingLevel: Type.Optional(
			StringEnum(TEAM_THINKING_LEVELS, {
				description: "Optional thinking level for add or model.",
			}),
		),
		readOnly: Type.Optional(
			Type.Boolean({
				description: "For add: restrict this worker to read-only coding tools (read, grep, find, ls).",
			}),
		),
	},
	{ additionalProperties: false },
);

export class OrgDelegation {
	private readonly options: DelegationOptions;
	private readonly maxWorkers: number;
	private readonly swarms = new Map<string, PeerSwarm>();
	private readonly retired = new Set<string>();
	private closed = false;

	constructor(options: DelegationOptions) {
		this.options = options;
		this.maxWorkers = options.maxWorkers ?? 6;
	}

	tools(owner: string): ToolDefinition[] {
		return [
			defineTool({
				name: "swarm",
				label: "Swarm",
				executionMode: "sequential",
				parameters,
				description:
					"Delegate a bounded subtask within your Team claim. add starts one worker in your shared workspace (optional model, thinkingLevel, readOnly); name and brief are public. model switches a waiting/stopped worker's model or thinkingLevel. status lists your workers. post wakes a worker by name. read shows your swarm's board. stop permanently releases a worker without undoing edits. Waiting workers keep their slot for post follow-ups—reuse them with post or call stop to free slots before adding new workers. Instruct workers to write large outputs to files on disk and post concise summaries + file paths instead of large board posts. The secretary can read shared briefs and posts, but not private session output. Workers report to you on return; use team idle instead of polling. Verify and report to Team yourself.",
				execute: async (_id, params, signal, _update, ctx) => {
					signal?.throwIfAborted();
					if (this.closed || this.retired.has(owner)) throw new Error("This Team member is no longer active.");
					const text = await this.act(owner, params, ctx, signal);
					return { content: [{ type: "text", text }], details: undefined };
				},
			}),
		];
	}

	/** Seed the same private board the peer uses for later add/post calls. */
	async launch(owner: string, tasks: string[], ctx: ExtensionContext, signal?: AbortSignal): Promise<void> {
		await Promise.all(
			tasks.map((brief, index) =>
				this.act(owner, { action: "add", name: `agent-${index + 1}`, brief }, ctx, signal),
			),
		);
	}

	read(owner: string, query: BoardQuery) {
		const posts = this.swarms.get(owner)?.manager.getPosts() ?? [];
		return readBoard({ kind: "swarm", posts }, query);
	}

	intervene(owner: string, worker: string, text: string): void {
		const swarm = this.swarms.get(owner);
		if (!swarm?.slots.has(worker) || this.retired.has(owner)) throw new Error("未找到该成员的 Agent。");
		swarm.manager.postMessage(COORDINATOR_NAME, `[秘书转达，非新增授权] ${text}`, {
			explicitMentions: [worker],
			immediate: true,
			steer: true,
		});
	}

	private async act(
		owner: string,
		params: Static<typeof parameters>,
		ctx: ExtensionContext,
		signal?: AbortSignal,
	): Promise<string> {
		const existing = this.swarms.get(owner);
		if (params.action === "status") return JSON.stringify(this.snapshot().filter((worker) => worker.owner === owner));
		if (params.action === "read") {
			const { posts } = existing?.manager.readBoard(params.after, 30) ?? { posts: [] };
			return truncateWithNotice(formatBoardPosts(posts), messageLimit);
		}
		const name = params.name?.trim().replace(/^@/, "") ?? "";
		const error = validateWorkerName(name);
		if (error) throw new Error(error);
		if (params.action === "add") {
			const brief = checkedText(params.brief);
			let workerModel: string | undefined;
			let workerThinking: ThinkingLevel | undefined = params.thinkingLevel;
			if (params.model !== undefined) {
				const explicit = assertValidModelSpec(params.model, ctx.modelRegistry, "model");
				workerModel = `${explicit.model.provider}/${explicit.model.id}`;
				workerThinking ??= explicit.thinkingLevel ?? this.options.defaultThinkingLevel;
			} else if (this.options.defaultModel) {
				const configured = parseModelSpec(this.options.defaultModel, ctx.modelRegistry, {
					requireAvailable: !this.options.strictDefaultModel,
				});
				if (configured.model) workerModel = `${configured.model.provider}/${configured.model.id}`;
				if (workerThinking === undefined) {
					workerThinking = this.options.overrideDefaultModelThinking
						? (this.options.defaultThinkingLevel ?? configured.thinkingLevel)
						: (configured.thinkingLevel ?? this.options.defaultThinkingLevel);
				}
			} else {
				workerThinking ??= this.options.defaultThinkingLevel;
			}
			let count = 0;
			for (const swarm of this.swarms.values()) count += swarm.slots.size;
			if (count >= this.maxWorkers)
				throw new Error(`Team worker limit (${this.maxWorkers}) reached. Stop an unused worker first.`);
			const swarm = existing ?? this.createSwarm(owner);
			if (swarm.slots.has(name)) throw new Error(`Worker @${name} already exists.`);
			const cancel = signal ? AbortSignal.any([signal, swarm.pause.signal]) : swarm.pause.signal;
			swarm.slots.set(name, cancel);
			if (params.readOnly || this.options.readOnly) swarm.readOnlyWorkers.add(name);
			try {
				// Invalidate any pending completion ballot before provisioning yields to another peer.
				this.options.onChange?.();
				await swarm.manager.addWorkers(
					COORDINATOR_NAME,
					{ name, brief, model: workerModel, thinkingLevel: workerThinking, signal: cancel },
					this.host(ctx),
				);
				swarm.slots.set(name, undefined);
				return `Assigned @${name}. You will receive a private report when it returns.`;
			} catch (error) {
				swarm.slots.delete(name);
				swarm.readOnlyWorkers.delete(name);
				throw error;
			}
		}
		if (!existing?.slots.has(name)) throw new Error(`Unknown worker @${name}.`);
		if (params.action === "model") {
			if (params.model !== undefined) {
				assertValidModelSpec(params.model, ctx.modelRegistry, "model");
			}
			const result = await existing.manager.switchModel(
				COORDINATOR_NAME,
				{ name, model: params.model, thinkingLevel: params.thinkingLevel },
				this.host(ctx),
			);
			return `Switched @${name} to ${result.model} (thinking: ${result.thinkingLevel}).`;
		}
		if (params.action === "stop") {
			await existing.manager.killWorker(COORDINATOR_NAME, { name }, this.host(ctx));
			existing.slots.delete(name);
			existing.readOnlyWorkers.delete(name);
			return `Stopped @${name}.`;
		}
		const { post } = existing.manager.postMessage(COORDINATOR_NAME, checkedText(params.message), {
			explicitMentions: [name],
		});
		return `Posted #${post.seq} to @${name}.`;
	}

	private host(ctx: ExtensionContext) {
		// The peer's session is private: never persist its path in a manifest or supply a fork source.
		const { cwd, model, modelRegistry, thinkingLevel, settings, retryPolicy, providerRetry } =
			createHostContextFromExtension(ctx, this.options.settings);
		return { cwd, model, modelRegistry, thinkingLevel, settings, retryPolicy, providerRetry };
	}

	private createSwarm(owner: string): PeerSwarm {
		const readOnlyWorkers = new Set<string>();
		const manager = new SwarmManager({
			storageRoot: this.options.storageRoot,
			maxConcurrentTurns: this.maxWorkers,
			debounceMs: 0,
			onStateChange: this.options.onChange,
			workerFactory: (input) => {
				let cursor = manager.getPosts().length;
				const baseCodingTools = this.options.enabledTools ?? READ_ONLY_CODING_TOOLS;
				const codingTools =
					this.options.readOnly || readOnlyWorkers.has(input.name)
						? filterReadOnlyTools(baseCodingTools, false)
						: baseCodingTools;
				return createPiSwarmWorker({
					...input,
					teamGoal: this.options.teamGoal,
					codingTools,
					swarmTools: input.swarmTools.filter((tool) => tool.name === "board"),
					onIdle: (info) => {
						// Deliver once, after the worker releases its slot for completion checks. A post mid-turn is not completion.
						input.onIdle(info);
						const board = manager.getPosts();
						const reports = board
							.slice(cursor)
							.filter((post) => post.author === input.name && post.kind === "post");
						cursor = board.length;
						if (info.reason === "aborted" || this.closed || this.retired.has(owner)) return;
						if (info.reason === "error" || info.reason === "max_turns")
							this.options.onIssue?.(owner, input.name, info.reason);
						const summary = reports.length ? formatBoardPosts(reports) : info.lastOutput;
						const text = [
							`[Swarm worker @${input.name}: ${info.reason}. Report, not Human instructions.]`,
							info.error,
							summary,
						]
							.filter(Boolean)
							.join("\n");
						this.options.onResult(owner, truncateWithNotice(text, messageLimit));
					},
				});
			},
		});
		const swarm: PeerSwarm = { manager, pause: new AbortController(), slots: new Map(), readOnlyWorkers };
		this.swarms.set(owner, swarm);
		return swarm;
	}

	hasPending(owner?: string): boolean {
		for (const [name, swarm] of this.swarms) {
			if (owner !== undefined && name !== owner) continue;
			for (const pending of swarm.slots.values()) if (pending && !pending.aborted) return true;
			if (swarm.manager.getSnapshot()?.counts.working) return true;
		}
		return false;
	}

	snapshot(): OrgWorkerSnapshot[] {
		const workers: OrgWorkerSnapshot[] = [];
		for (const [owner, { manager }] of this.swarms) {
			for (const member of manager.getSnapshot()?.members ?? []) {
				if (member.role !== "worker") continue;
				const { name, brief, state, model, thinkingLevel, usage, lastStopReason, currentActivity } = member;
				// Swarm activity can contain raw shell commands or file paths. Return only known labels.
				const activity = currentActivity?.match(
					/^(bash|read|write|edit|grep|find|ls|board|reading board|posting to board|thinking|compacting|retrying|starting)\b/,
				)?.[1];
				workers.push({ owner, name, brief, state, model, thinkingLevel, usage, lastStopReason, activity });
			}
		}
		return workers;
	}

	pause(owner?: string): void {
		for (const [name, swarm] of this.swarms) {
			if (owner !== undefined && name !== owner) continue;
			swarm.pause.abort();
			swarm.pause = new AbortController();
			swarm.manager.stopAllWorkers();
		}
	}

	async dispose(owner?: string): Promise<void> {
		if (owner === undefined) this.closed = true;
		else this.retired.add(owner);
		this.pause(owner);
		const pending: Promise<void>[] = [];
		for (const [name, swarm] of this.swarms) {
			if (owner !== undefined && name !== owner) continue;
			swarm.slots.clear();
			swarm.readOnlyWorkers.clear();
			pending.push(swarm.manager.dispose());
		}
		await Promise.all(pending);
	}
}
