import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentTool, ThinkingLevel } from "@earendil-works/pi-agent-core";
import {
	type Api,
	type AssistantMessage,
	getCurrentTools,
	type Model,
	type RetryPolicy,
	type Usage,
} from "@earendil-works/pi-ai";
import { createAcpStreamObserver, createChildSession } from "../../core/child-session.ts";
import type { ModelRegistry } from "../../core/model-registry.ts";
import {
	CURRENT_SESSION_VERSION,
	type FileEntry,
	type SessionHeader,
	SessionManager,
} from "../../core/session-manager.ts";
import type { Settings } from "../../core/settings-manager.ts";
import type { ToolName } from "../../core/tools/index.ts";
import { createToolDefinitionFromAgentTool } from "../../core/tools/tool-definition-wrapper.ts";
import {
	addUsage,
	COORDINATOR_NAME,
	createEmptyUsage,
	DEFAULT_MAX_TURNS_PER_WAKEUP,
	type SwarmMemberUsage,
	type SwarmStopReason,
	type SwarmTranscriptItem,
	type SwarmWorkerIdleInfo,
	type SwarmWorkspaceMode,
} from "./types.ts";

const WORKER_CODING_TOOLS: readonly ToolName[] = ["read", "bash", "edit", "write", "grep", "find", "ls"];
const MAX_TRANSCRIPT_ITEMS = 80;

export interface SwarmWorkerProviderRetryOptions {
	timeoutMs?: number;
	maxRetries?: number;
	maxRetryDelayMs?: number;
}

export interface SwarmForkSource {
	sessionFile?: string;
	entries?: readonly FileEntry[];
}

export interface SwarmWorkerHandle {
	readonly name: string;
	readonly sessionFile: string | undefined;
	isRunning(): boolean;
	deliver(text: string, options?: { steer?: boolean }): Promise<void>;
	setModel(model: Model<Api>, thinkingLevel?: ThinkingLevel): Promise<void> | void;
	abort(): void;
	dispose(): void;
	getTranscript(): readonly SwarmTranscriptItem[];
	getUsage(): SwarmMemberUsage;
	getCurrentActivity(): string | undefined;
}

export interface SwarmWorkerFactoryInput {
	name: string;
	addedBy: string;
	cwd: string;
	workspace: SwarmWorkspaceMode;
	gitBranch?: string;
	brief: string;
	model: Model<Api>;
	thinkingLevel: ThinkingLevel;
	modelRegistry: ModelRegistry;
	sessionsDir: string;
	existingSessionFile?: string;
	forkSource?: SwarmForkSource;
	initialUsage?: SwarmMemberUsage;
	swarmTools: AgentTool[];
	/** Public Team brief, never the owner's private conversation. */
	teamGoal?: string;
	/** Restrict the worker's built-in tools to those enabled by its owner. */
	codingTools?: readonly string[];
	settings?: Settings;
	maxTurnsPerWakeup?: number;
	retryPolicy?: RetryPolicy;
	providerRetry?: SwarmWorkerProviderRetryOptions;
	onActivityChange: (activity: string | undefined) => void;
	onUsageChange: (usage: SwarmMemberUsage) => void;
	onIdle: (info: SwarmWorkerIdleInfo) => void;
}

export type SwarmWorkerFactory = (input: SwarmWorkerFactoryInput) => Promise<SwarmWorkerHandle> | SwarmWorkerHandle;

function buildWorkerSystemPrompt(input: SwarmWorkerFactoryInput): string {
	const lines = [
		`You are swarm worker "@${input.name}" in a multi-agent Pi swarm.`,
		`You were added by @${input.addedBy}.`,
		`Working directory: ${input.cwd}`,
		`Workspace mode: ${input.workspace}${input.gitBranch ? ` (git branch: ${input.gitBranch})` : ""}`,
		"",
		"How the swarm message board works:",
		"- All swarm members coordinate on a shared public message board using @mentions.",
		'- Use `board` (`action: "post"`) to post progress, handoffs, questions, or blockers to the board. Tag recipients with @name (for example `@coordinator`, `@' +
			input.addedBy +
			"`, or `@all`).",
		'- Use `board` (`action: "read"`) if you need to review earlier board history.',
	];
	if (input.teamGoal)
		lines.push("", "Respect the Team goal and constraints below. Work only on your assigned slice:", input.teamGoal);
	if (input.swarmTools.some((tool) => tool.name === "swarm")) {
		lines.push(
			"- Use `swarm` to check `status`, list `models`, add helpers (`add`), switch your or your helpers' `model`, or `kill` helpers you added.",
		);
	}
	lines.push(
		"",
		"Working rules:",
		'- When you finish your assigned task or hit a blocker, post a concise summary with `board` (`action: "post"`) mentioning @' +
			input.addedBy +
			(input.addedBy !== COORDINATOR_NAME ? ` (and @${COORDINATOR_NAME} when relevant)` : "") +
			", then end your turn so you return to the idle `waiting` state.",
		"- Never post empty acknowledgements, thank-yous, or 'got it' replies.",
		"- Verify your edits by running relevant checks/tests before declaring completion.",
	);
	if (input.workspace === "share" || input.workspace === "branch") {
		lines.push(
			`- Because you work in an isolated ${input.workspace} workspace on branch '${input.gitBranch ?? "HEAD"}', commit your verified changes on that branch and include the branch name and verification output in your board update so @${COORDINATOR_NAME} can review and land your work before killing this worker.`,
		);
	} else {
		lines.push(
			"- You share the host working directory (`inherit`). Only read/verify or edit files explicitly assigned to you so you do not collide with other workers.",
		);
	}
	return lines.join("\n");
}

function summarizeToolActivity(toolName: string, args: unknown): string {
	if (!args || typeof args !== "object") return toolName;
	const rec = args as Record<string, unknown>;
	if (toolName === "bash" && typeof rec.command === "string") {
		const cmd = rec.command.replace(/\s+/g, " ").trim();
		return `bash: ${cmd.length > 48 ? `${cmd.slice(0, 45)}...` : cmd}`;
	}
	if ((toolName === "read" || toolName === "edit" || toolName === "write") && typeof rec.path === "string") {
		return `${toolName}: ${rec.path}`;
	}
	if (toolName === "board") {
		return rec.action === "read" ? "reading board" : "posting to board";
	}
	if (toolName === "swarm" && typeof rec.action === "string") return `swarm ${rec.action}`;
	return toolName;
}

function extractAssistantText(message: AssistantMessage): string {
	return message.content
		.filter((part): part is { type: "text"; text: string } => part.type === "text")
		.map((part) => part.text)
		.join("\n")
		.trim();
}

/** Read the tail of a persisted worker session JSONL file for `swarm inspect` when a worker is not loaded in memory. */
export function readSessionTranscriptTail(sessionFile: string | undefined, limit = 20): SwarmTranscriptItem[] {
	if (!sessionFile || !existsSync(sessionFile)) return [];
	try {
		const raw = readFileSync(sessionFile, "utf-8");
		const items: SwarmTranscriptItem[] = [];
		for (const line of raw.split("\n")) {
			const trimmed = line.trim();
			if (!trimmed) continue;
			let entry: Record<string, unknown>;
			try {
				entry = JSON.parse(trimmed) as Record<string, unknown>;
			} catch {
				continue;
			}
			if (entry.type !== "message" || !entry.message || typeof entry.message !== "object") continue;
			const msg = entry.message as Record<string, unknown>;
			const ts = typeof msg.timestamp === "number" ? msg.timestamp : Date.now();
			const role = msg.role;
			if (role === "user") {
				const content = msg.content;
				const text =
					typeof content === "string"
						? content
						: Array.isArray(content)
							? content
									.filter(
										(p): p is { type: string; text: string } =>
											typeof p === "object" && p !== null && (p as { type?: unknown }).type === "text",
									)
									.map((p) => p.text)
									.join("\n")
							: "";
				const compact = text.trim();
				if (compact) {
					items.push({
						timestamp: ts,
						kind: "prompt",
						summary: compact.length > 240 ? `${compact.slice(0, 237)}...` : compact,
					});
				}
			} else if (role === "assistant") {
				const content = Array.isArray(msg.content) ? (msg.content as Array<Record<string, unknown>>) : [];
				const texts: string[] = [];
				for (const part of content) {
					if (part.type === "text" && typeof part.text === "string" && part.text.trim()) {
						texts.push(part.text.trim());
					} else if (part.type === "toolCall" && typeof part.name === "string") {
						items.push({
							timestamp: ts,
							kind: "tool",
							summary: summarizeToolActivity(part.name, part.arguments),
						});
					}
				}
				const joined = texts.join("\n").trim();
				if (joined) {
					items.push({
						timestamp: ts,
						kind: "text",
						summary: joined.length > 400 ? `${joined.slice(0, 397)}...` : joined,
					});
				}
				if (msg.stopReason === "error" && typeof msg.errorMessage === "string") {
					items.push({ timestamp: ts, kind: "error", summary: msg.errorMessage });
				}
			}
		}
		return limit > 0 && items.length > limit ? items.slice(-limit) : items;
	} catch {
		return [];
	}
}

function createSeededSessionFile(sessionsDir: string, cwd: string, entries: readonly FileEntry[]): SessionManager {
	mkdirSync(sessionsDir, { recursive: true });
	const timestamp = new Date().toISOString();
	const id = `swarm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
	const fileTimestamp = timestamp.replace(/[:.]/g, "-");
	const sessionFile = join(sessionsDir, `${fileTimestamp}_${id}.jsonl`);
	const header: SessionHeader = {
		type: "session",
		version: CURRENT_SESSION_VERSION,
		id,
		timestamp,
		cwd,
	};
	const fd = openSync(sessionFile, "wx");
	try {
		writeFileSync(fd, `${JSON.stringify(header)}\n`);
		for (const entry of entries) {
			if (entry.type !== "session") {
				writeFileSync(fd, `${JSON.stringify(entry)}\n`);
			}
		}
	} finally {
		closeSync(fd);
	}
	return SessionManager.open(sessionFile, sessionsDir, cwd);
}

function initWorkerSessionManager(input: SwarmWorkerFactoryInput): SessionManager {
	mkdirSync(input.sessionsDir, { recursive: true });
	if (input.existingSessionFile && existsSync(input.existingSessionFile)) {
		return SessionManager.open(input.existingSessionFile, input.sessionsDir, input.cwd);
	}
	if (input.forkSource?.sessionFile && existsSync(input.forkSource.sessionFile)) {
		return SessionManager.forkFrom(input.forkSource.sessionFile, input.cwd, input.sessionsDir);
	}
	if (input.forkSource?.entries && input.forkSource.entries.length > 0) {
		return createSeededSessionFile(input.sessionsDir, input.cwd, input.forkSource.entries);
	}
	return SessionManager.create(input.cwd, input.sessionsDir);
}

export function createPiSwarmWorker(input: SwarmWorkerFactoryInput): SwarmWorkerHandle {
	const sessionManager = initWorkerSessionManager(input);
	const maxTurns = input.maxTurnsPerWakeup ?? DEFAULT_MAX_TURNS_PER_WAKEUP;
	let turnsThisWakeup = 0;
	let hitMaxTurns = false;
	let wasAborted = false;
	let wakeupActive = false;
	const afterAbort: string[] = [];
	let disposed = false;
	let lastAssistantText: string | undefined;
	let lastRunError: string | undefined;
	let usage = input.initialUsage ? { ...input.initialUsage } : createEmptyUsage();
	let inFlightUsage: SwarmMemberUsage | undefined;
	let remoteStepsThisTurn = 0;
	let pendingStepUsageEmit = false;
	let streamedTextThisMessage = false;
	let currentActivity: string | undefined;
	const transcript: SwarmTranscriptItem[] = [];
	const remoteTranscriptItems = new Map<string, SwarmTranscriptItem>();

	const pushTranscript = (kind: SwarmTranscriptItem["kind"], summary: string): SwarmTranscriptItem | undefined => {
		const trimmed = summary.trim();
		if (!trimmed) return undefined;
		const item: SwarmTranscriptItem = { timestamp: Date.now(), kind, summary: trimmed };
		transcript.push(item);
		if (transcript.length > MAX_TRANSCRIPT_ITEMS) {
			transcript.splice(0, transcript.length - MAX_TRANSCRIPT_ITEMS);
		}
		return item;
	};

	const setActivity = (next: string | undefined): void => {
		if (currentActivity === next) return;
		currentActivity = next;
		input.onActivityChange(next);
	};

	const getEffectiveUsage = (): SwarmMemberUsage => (inFlightUsage ? addUsage(usage, inFlightUsage) : { ...usage });

	const resetInFlightState = (): void => {
		inFlightUsage = undefined;
		remoteStepsThisTurn = 0;
		pendingStepUsageEmit = false;
		streamedTextThisMessage = false;
		remoteTranscriptItems.clear();
		remoteObserver.reset();
	};

	function recordUsage(delta: Usage, turns: number): void {
		usage = addUsage(usage, {
			turns,
			input: delta.input,
			output: delta.output,
			cacheRead: delta.cacheRead,
			cacheWrite: delta.cacheWrite,
			cost: delta.cost.total,
		});
		input.onUsageChange(usage);
	}

	const allowedCodingTools = WORKER_CODING_TOOLS.filter(
		(name) => !input.codingTools || input.codingTools.includes(name),
	);
	const remoteObserver = createAcpStreamObserver({
		bridgedTools: new Set([...allowedCodingTools, ...input.swarmTools.map((tool) => tool.name)]),
		onToolStart: (toolCallId, summary, isUpdate) => {
			if (wasAborted || disposed) return;
			setActivity(summary);
			if (isUpdate) {
				const existing = remoteTranscriptItems.get(toolCallId);
				if (existing) {
					existing.summary = summary;
					return;
				}
			}
			const item = pushTranscript("tool", summary);
			if (item) remoteTranscriptItems.set(toolCallId, item);
		},
		onToolEnd: (toolCallId, _summary, activeCount) => {
			remoteTranscriptItems.delete(toolCallId);
			if (wasAborted || disposed) return;
			if (activeCount === 0) setActivity("thinking...");
		},
		onStepUsage: () => {
			if (wasAborted || disposed) return;
			remoteStepsThisTurn += 1;
			pendingStepUsageEmit = true;
			inFlightUsage = {
				...(inFlightUsage ?? createEmptyUsage()),
				turns: remoteStepsThisTurn,
			};
			input.onUsageChange(getEffectiveUsage());
		},
	});

	const session = createChildSession({
		cwd: input.cwd,
		model: input.model,
		thinkingLevel: input.thinkingLevel,
		modelRegistry: input.modelRegistry,
		sessionManager,
		settings: {
			...input.settings,
			retry: {
				...input.settings?.retry,
				...input.retryPolicy,
				provider: input.providerRetry ?? input.settings?.retry?.provider,
			},
		},
		tools: allowedCodingTools,
		customTools: input.swarmTools.map(createToolDefinitionFromAgentTool),
		prompt: { customPrompt: buildWorkerSystemPrompt(input) },
		onProviderStreamEvent: remoteObserver.onProviderStreamEvent,
		finishTurn: () => {
			if (turnsThisWakeup < maxTurns) return undefined;
			hitMaxTurns = true;
			return { action: "end" };
		},
	});

	// A fork inherits the conversation, not the previous worker's or coordinator's
	// system instructions. Keep the full history on disk, including compaction checkpoints.
	if (session.messages.some((message) => message.role === "system")) {
		const transform = session.agent.transformContext;
		session.agent.transformContext = async (messages, signal) => {
			const context = transform ? await transform(messages, signal) : messages;
			return [
				{ role: "system", content: session.systemPrompt, toolsAdded: getCurrentTools(context), timestamp: 0 },
				...context.filter((message) => message.role !== "system"),
			];
		};
	}

	session.subscribe((event) => {
		// Abort can race the asynchronous prompt/auth preflight, before a run exists.
		if (wasAborted || disposed) {
			if (event.type === "agent_start" || event.type === "compaction_start") void session.abort();
			if (disposed || event.type !== "message_end") return;
		}
		switch (event.type) {
			case "turn_start":
				turnsThisWakeup++;
				resetInFlightState();
				setActivity("thinking...");
				break;
			case "message_update": {
				if (event.message.role !== "assistant") break;
				const stepUsage = event.message.usage;
				if (
					stepUsage.input > 0 ||
					stepUsage.output > 0 ||
					stepUsage.cacheRead > 0 ||
					stepUsage.cacheWrite > 0 ||
					stepUsage.cost.total > 0
				) {
					const nextUsage: SwarmMemberUsage = {
						turns: remoteStepsThisTurn,
						input: stepUsage.input,
						output: stepUsage.output,
						cacheRead: stepUsage.cacheRead,
						cacheWrite: stepUsage.cacheWrite,
						cost: stepUsage.cost.total,
					};
					const changed =
						!inFlightUsage ||
						inFlightUsage.turns !== nextUsage.turns ||
						inFlightUsage.input !== nextUsage.input ||
						inFlightUsage.output !== nextUsage.output ||
						inFlightUsage.cacheRead !== nextUsage.cacheRead ||
						inFlightUsage.cacheWrite !== nextUsage.cacheWrite ||
						inFlightUsage.cost !== nextUsage.cost;
					if (changed) {
						inFlightUsage = nextUsage;
						if (pendingStepUsageEmit) {
							pendingStepUsageEmit = false;
							input.onUsageChange(getEffectiveUsage());
						}
					}
				}
				if (event.assistantMessageEvent.type === "text_end") {
					const chunk = event.assistantMessageEvent.content.trim();
					if (chunk) {
						streamedTextThisMessage = true;
						lastAssistantText = chunk.length > 300 ? `${chunk.slice(0, 297)}...` : chunk;
						pushTranscript("text", chunk.length > 400 ? `${chunk.slice(0, 397)}...` : chunk);
					}
				}
				break;
			}
			case "tool_execution_start": {
				const summary = summarizeToolActivity(event.toolName, event.args);
				setActivity(summary);
				pushTranscript("tool", summary);
				break;
			}
			case "tool_execution_end":
				setActivity("thinking...");
				break;
			case "message_end": {
				const assistant = event.message;
				if (assistant.role !== "assistant") break;
				const completedSteps = Math.max(1, remoteStepsThisTurn);
				const hadStreamedText = streamedTextThisMessage;
				resetInFlightState();
				const text = extractAssistantText(assistant);
				if (text) {
					lastAssistantText = text.length > 300 ? `${text.slice(0, 297)}...` : text;
					if (!hadStreamedText) {
						pushTranscript("text", text.length > 400 ? `${text.slice(0, 397)}...` : text);
					}
				}
				if (assistant.stopReason === "error") {
					lastRunError = assistant.errorMessage ?? "Provider request failed";
					pushTranscript("error", lastRunError);
				} else if (assistant.stopReason === "aborted") {
					wasAborted = true;
				} else {
					lastRunError = undefined;
				}
				recordUsage(assistant.usage, completedSteps);
				break;
			}
			case "auto_retry_start": {
				refundTurn();
				const seconds = Math.round(event.delayMs / 100) / 10;
				setActivity(`retrying ${event.attempt}/${event.maxAttempts} in ${seconds}s...`);
				pushTranscript(
					"text",
					`Retrying (${event.attempt}/${event.maxAttempts}) in ${seconds}s: ${event.errorMessage}`,
				);
				break;
			}
			case "compaction_start":
				setActivity("compacting...");
				break;
			case "compaction_end":
				if (event.result?.usage) recordUsage(event.result.usage, 0);
				if (event.result && event.willRetry) refundTurn();
				if (event.errorMessage) {
					pushTranscript("error", event.errorMessage);
					if (event.reason === "overflow") lastRunError = event.errorMessage;
				}
				break;
			case "agent_end":
				// Otherwise AgentSession would start another run for undelivered board messages
				// after finishTurn ends this one. Leave them queued for the next wakeup.
				if (hitMaxTurns && session.pendingMessageCount && !event.willRetry) void session.abort();
				break;
		}
	});

	function refundTurn(): void {
		turnsThisWakeup = Math.max(0, turnsThisWakeup - 1);
		hitMaxTurns = false;
		lastRunError = undefined;
	}

	async function runWakeup(initialText: string): Promise<void> {
		wakeupActive = true;
		turnsThisWakeup = 0;
		hitMaxTurns = false;
		wasAborted = false;
		lastAssistantText = undefined;
		lastRunError = undefined;
		setActivity("starting...");
		try {
			await session.prompt(initialText, { expandPromptTemplates: false });
		} catch (err) {
			lastRunError = err instanceof Error ? err.message : String(err);
			pushTranscript("error", lastRunError);
		}
		const hadInFlightUsage = inFlightUsage !== undefined;
		resetInFlightState();
		if (hadInFlightUsage) input.onUsageChange(usage);
		// Clear running state before onIdle so a pool can synchronously deliver its next task.
		wakeupActive = false;
		if (disposed) {
			session.dispose();
			return;
		}
		// A pause clears the session queues, but an immediate resume can arrive while
		// the aborted request unwinds. A stale idle notification would cancel that wakeup.
		if (afterAbort.length) {
			void runWakeup(afterAbort.splice(0).join("\n\n"));
			return;
		}
		const error = wasAborted ? undefined : lastRunError;
		const reason: SwarmStopReason = error ? "error" : wasAborted ? "aborted" : hitMaxTurns ? "max_turns" : "idle";
		setActivity(undefined);
		input.onIdle({ reason, turnsUsed: turnsThisWakeup, maxTurns, lastOutput: lastAssistantText, error });
	}

	function abort(): void {
		wasAborted = true;
		afterAbort.length = 0;
		session.clearQueue();
		void session.abort();
	}

	return {
		name: input.name,
		get sessionFile() {
			return session.sessionFile;
		},
		isRunning: () => wakeupActive,
		async deliver(text, options) {
			if (disposed) return;
			pushTranscript("prompt", text.length > 240 ? `${text.slice(0, 237)}...` : text);
			if (!wakeupActive) void runWakeup(text);
			else if (wasAborted) afterAbort.push(text);
			else if (options?.steer) await session.steer(text);
			else await session.followUp(text);
		},
		async setModel(model, thinkingLevel) {
			await session.setModel(model);
			if (thinkingLevel !== undefined) session.setThinkingLevel(thinkingLevel);
		},
		abort,
		dispose(): void {
			if (disposed) return;
			disposed = true;
			abort();
			if (!wakeupActive) session.dispose();
			setActivity(undefined);
		},
		getTranscript: () => transcript,
		getUsage: () => getEffectiveUsage(),
		getCurrentActivity: () => currentActivity,
	};
}
