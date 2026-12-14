// The chat as display items: built from a session's entries on load and updated by session events while pi runs.
// Grouping follows interactive mode: consecutive exploration calls share one activity group, and the ACP provider's
// native tool rows are placed inside the streaming message where they arrived.
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { AssistantMessage, ImageContent, TextContent, UserMessage } from "@earendil-works/pi-ai";
import type { CustomEntry, JsonAgentSessionEvent, SessionEntry } from "@earendil-works/pi-coding-agent";
import type { BashExecutionMessage, CustomMessage } from "@earendil-works/pi-coding-agent/core/messages.ts";
import {
	ACP_TOOL_ACTIVITY_ENTRY,
	type AcpActivityEntry,
	isAcpFinished,
	isCollapsibleAcpKind,
	isGroupableAcpKind,
	parseAcpEntry,
	parseExecuteDurationMs,
	rawToolText,
} from "./acp.ts";

/** A tool's result or its latest partial result. */
export interface ToolOutput {
	content: Array<TextContent | ImageContent>;
	details: unknown;
	isError: boolean;
}

/** One model-issued tool call and its execution. */
export interface ToolRun {
	readonly id: string;
	readonly name: string;
	args: Record<string, unknown>;
	argsComplete: boolean;
	startedAt?: number;
	partial?: ToolOutput;
	result?: ToolOutput;
	durationMs?: number;
}

/** A row of the ACP provider's native tool activity; `latest` is its newest stored update. */
export interface AcpRow {
	latest: AcpActivityEntry;
	previewCollapsed: boolean;
}

/** What a grouped call did, which decides its verb and noun in the group header. */
export type ActivityKind = "read" | "list" | "search" | "shell";

/** A call in an activity group: a pi tool run or an ACP native row. */
export type ActivityRow =
	| { source: "pi"; kind: ActivityKind; run: ToolRun }
	| { source: "acp"; kind: ActivityKind; acp: AcpRow };

/** A row's expanded state chosen by clicking it; it applies while the global toggle still has the value it had. */
export interface ClickExpansion {
	expanded: boolean;
	global: boolean;
}

/** Consecutive exploration calls shown as one summary with a rolling line for the current call. */
export interface ActivityGroup {
	rows: ActivityRow[];
	sealed: boolean;
	previewCollapsed: boolean;
	clicked?: ClickExpansion;
	/** Row shown in the collapsed rolling slot, held for a minimum dwell before the next replaces it. */
	shownIndex: number;
	shownSince?: number;
}

/** A streaming or finished assistant message, which ACP rows may split into several segments. */
export interface LiveAssistant {
	message: AssistantMessage;
	streaming: boolean;
	/** Measured thinking time per content index, for "Thought for 3s". */
	thinkingMs: Map<number, number>;
	thinkingStartedAt: Map<number, number>;
	segments: AssistantItem[];
}

/** A command the user ran with `!` from the composer. */
export interface BashRun {
	command: string;
	output: string;
	running: boolean;
	excludeFromContext: boolean;
	exitCode?: number;
	cancelled?: boolean;
	truncated?: boolean;
	fullOutputPath?: string;
}

interface ItemBase {
	readonly key: string;
	/** Bumped on every change, so views re-render only changed items. */
	rev: number;
}

export interface AssistantItem extends ItemBase {
	type: "assistant";
	live: LiveAssistant;
	/** Content blocks `[from, to)` of the message this segment shows. */
	from: number;
	to?: number;
}

export interface ToolItem extends ItemBase {
	type: "tool";
	run: ToolRun;
	previewCollapsed: boolean;
	clicked?: ClickExpansion;
}

export interface CodemodeItem extends ItemBase {
	type: "codemode";
	runs: ToolRun[];
	sealed: boolean;
	previewCollapsed: boolean;
	clicked?: ClickExpansion;
}

export interface ActivityItem extends ItemBase {
	type: "activity";
	group: ActivityGroup;
}

export interface AcpToolItem extends ItemBase {
	type: "acp-tool";
	row: AcpRow;
	clicked?: ClickExpansion;
}

export type TranscriptItem =
	| (ItemBase & { type: "user"; message: UserMessage })
	| AssistantItem
	| ToolItem
	| CodemodeItem
	| ActivityItem
	| AcpToolItem
	| (ItemBase & { type: "custom"; message: CustomMessage })
	| (ItemBase & { type: "bash"; bash: BashRun })
	| (ItemBase & { type: "compaction"; summary: string; tokensBefore?: number })
	| (ItemBase & { type: "branch-summary"; summary: string })
	| (ItemBase & { type: "notice"; level: "info" | "warning" | "error"; text: string });

/** Built-in exploration tools that join an activity group, by the kind of activity they count as. */
export const ACTIVITY_KIND_BY_TOOL: Readonly<Record<string, ActivityKind>> = {
	read: "read",
	ls: "list",
	grep: "search",
	find: "search",
	bash: "shell",
	powershell: "shell",
};

/** Tools whose finished preview stays open after the turn, like their diff in interactive mode. */
const NON_COLLAPSIBLE_TOOLS = new Set(["edit", "write"]);

type NoticeLevel = "info" | "warning" | "error";

/** The display items of one session; `version` changes whenever any item does. */
export class Transcript {
	items: TranscriptItem[] = [];
	version = 0;
	/** Collapse finished tool previews at the end of each run (interactive mode's `collapseToolOutput`). */
	collapseFinished = true;
	private nextKey = 0;
	private readonly runs = new Map<string, { run: ToolRun; item: TranscriptItem }>();
	private readonly acpRows = new Map<string, { row: AcpRow; item: TranscriptItem }>();
	private live: LiveAssistant | undefined;
	private readonly turnItems = new Set<TranscriptItem>();
	private readonly listeners = new Set<() => void>();

	/** Calls `listener` after every change. */
	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	/** Replaces the items with the active branch of `entries`, ending at `leafId`. */
	load(entries: readonly SessionEntry[], leafId: string | null): void {
		this.reset();
		// Entries appended while the next assistant message streamed; placed inside it once it is added.
		let streamed: CustomEntry[] = [];
		const flushStreamed = () => {
			for (const entry of streamed) this.applyCustomEntry(entry);
			streamed = [];
		};
		for (const entry of branchOf(entries, leafId)) {
			if (entry.type === "custom") {
				if (entry.streamContentIndex !== undefined && entry.streamContentIndex > 0) streamed.push(entry);
				else {
					flushStreamed();
					this.applyCustomEntry(entry);
				}
				continue;
			}
			if (entry.type === "message" && entry.message.role === "assistant") {
				this.startAssistant(entry.message, false);
				// Only the assistant message they streamed inside takes the buffered entries.
				flushStreamed();
				this.finishAssistant(entry.message);
				continue;
			}
			flushStreamed();
			if (entry.type === "message") this.addMessage(entry.message);
			else if (entry.type === "custom_message" && entry.display) {
				this.push({
					type: "custom",
					message: {
						role: "custom",
						customType: entry.customType,
						content: entry.content,
						display: true,
						details: entry.details,
						timestamp: Date.parse(entry.timestamp),
					},
				});
			} else if (entry.type === "compaction") {
				this.push({ type: "compaction", summary: entry.summary, tokensBefore: entry.tokensBefore });
			} else if (entry.type === "branch_summary") {
				this.push({ type: "branch-summary", summary: entry.summary });
			}
		}
		flushStreamed();
		this.endTurn(true);
		this.changed();
	}

	/** Applies one session event. */
	apply(event: JsonAgentSessionEvent): void {
		switch (event.type) {
			case "message_start":
				if (event.message.role === "assistant") this.startAssistant(event.message, true);
				else this.addMessage(event.message);
				break;
			case "message_update":
				this.applyUpdate(event.assistantMessageEvent);
				break;
			case "message_end":
				if (event.message.role === "assistant" && this.live) this.finishAssistant(event.message);
				break;
			case "tool_execution_start":
				if (event.parentToolCallId) return;
				this.touchRun(event.toolCallId, event.toolName, event.args, (run) => {
					run.startedAt = Date.now();
				});
				break;
			case "tool_execution_update":
				if (event.parentToolCallId) return;
				this.touchRun(event.toolCallId, event.toolName, event.args, (run) => {
					run.partial = toToolOutput(event.partialResult, false);
				});
				break;
			case "tool_execution_end":
				if (event.parentToolCallId) return;
				this.touchRun(event.toolCallId, event.toolName, undefined, (run) => {
					run.result = toToolOutput(event.result, event.isError);
					run.partial = undefined;
					run.durationMs = event.durationMs ?? (run.startedAt ? Date.now() - run.startedAt : undefined);
				});
				break;
			case "agent_end":
				this.endTurn(false);
				break;
			case "entry_appended":
				if (event.entry.type === "custom") this.applyCustomEntry(event.entry);
				break;
			case "compaction_end":
				if (event.result) {
					this.push({
						type: "compaction",
						summary: event.result.summary,
						tokensBefore: event.result.tokensBefore,
					});
				}
				break;
			default:
				return;
		}
		this.changed();
	}

	/** Adds a notice line (an extension error, a failed command). */
	addNotice(level: NoticeLevel, text: string): void {
		this.push({ type: "notice", level, text });
		this.changed();
	}

	/** Adds a running `!` command; the caller updates the returned run and calls `touch`. */
	addBash(command: string, excludeFromContext: boolean): { bash: BashRun; item: TranscriptItem } {
		const bash: BashRun = { command, output: "", running: true, excludeFromContext };
		const item = this.push({ type: "bash", bash });
		this.changed();
		return { bash, item };
	}

	/** Marks an item changed after its view state (expansion, a bash run) was updated in place. */
	touch(item: TranscriptItem): void {
		item.rev++;
		this.changed();
	}

	private reset(): void {
		this.items = [];
		this.runs.clear();
		this.acpRows.clear();
		this.turnItems.clear();
		this.live = undefined;
	}

	private changed(): void {
		this.version++;
		for (const listener of this.listeners) listener();
	}

	private push<T extends Omit<TranscriptItem, "key" | "rev">>(fields: T): T & ItemBase {
		const item = { ...fields, key: `i${++this.nextKey}`, rev: 0 } as T & ItemBase;
		this.items.push(item as unknown as TranscriptItem);
		return item;
	}

	private addMessage(message: AgentMessage): void {
		switch (message.role) {
			case "user":
				this.sealGroups();
				this.push({ type: "user", message });
				break;
			case "toolResult": {
				const known = this.runs.get(message.toolCallId);
				if (known && !known.run.result) {
					known.run.result = { content: message.content, details: message.details, isError: message.isError };
					known.item.rev++;
				}
				break;
			}
			case "custom":
				if (message.display) this.push({ type: "custom", message });
				break;
			case "bashExecution":
				this.addBashMessage(message);
				break;
			case "branchSummary":
				this.push({ type: "branch-summary", summary: message.summary });
				break;
			default:
				break;
		}
	}

	/** A finished `!` command from history, or the stored form of one this window started. */
	private addBashMessage(message: BashExecutionMessage): void {
		const running = this.items.findLast(
			(item): item is ItemBase & { type: "bash"; bash: BashRun } =>
				item.type === "bash" && item.bash.running && item.bash.command === message.command,
		);
		const bash: BashRun = running?.bash ?? {
			command: message.command,
			output: "",
			running: false,
			excludeFromContext: message.excludeFromContext ?? false,
		};
		bash.output = message.output;
		bash.running = false;
		bash.exitCode = message.exitCode;
		bash.cancelled = message.cancelled;
		bash.truncated = message.truncated;
		bash.fullOutputPath = message.fullOutputPath;
		if (running) running.rev++;
		else this.push({ type: "bash", bash });
	}

	private startAssistant(message: AssistantMessage, streaming: boolean): void {
		const live: LiveAssistant = {
			message: { ...message, content: [...message.content] },
			streaming,
			thinkingMs: new Map(),
			thinkingStartedAt: new Map(),
			segments: [],
		};
		this.live = live;
		live.segments.push(this.push({ type: "assistant", live, from: 0 }));
	}

	private applyUpdate(
		update: Extract<JsonAgentSessionEvent, { type: "message_update" }>["assistantMessageEvent"],
	): void {
		const live = this.live;
		if (!live) return;
		const content = live.message.content;
		switch (update.type) {
			case "text_start":
				content[update.contentIndex] = { type: "text", text: "" };
				break;
			case "text_delta": {
				const block = content[update.contentIndex];
				if (block?.type === "text") block.text += update.delta;
				else content[update.contentIndex] = { type: "text", text: update.delta };
				// Narration between calls starts a new activity group, as in interactive mode and the ACP renderer.
				if (update.delta.trim().length > 0) this.sealGroups();
				break;
			}
			case "text_end":
				content[update.contentIndex] = { type: "text", text: update.content };
				break;
			case "thinking_start":
				content[update.contentIndex] = { type: "thinking", thinking: "" };
				live.thinkingStartedAt.set(update.contentIndex, Date.now());
				break;
			case "thinking_delta": {
				const block = content[update.contentIndex];
				if (block?.type === "thinking") block.thinking += update.delta;
				else content[update.contentIndex] = { type: "thinking", thinking: update.delta };
				break;
			}
			case "thinking_end": {
				content[update.contentIndex] = { type: "thinking", thinking: update.content };
				const startedAt = live.thinkingStartedAt.get(update.contentIndex);
				if (startedAt !== undefined) live.thinkingMs.set(update.contentIndex, Date.now() - startedAt);
				break;
			}
			case "toolcall_start":
				content[update.contentIndex] = { type: "toolCall", id: update.id, name: update.toolName, arguments: {} };
				this.addToolCall(update.id, update.toolName, {}, false);
				break;
			case "toolcall_end":
				content[update.contentIndex] = update.toolCall;
				this.addToolCall(update.toolCall.id, update.toolCall.name, update.toolCall.arguments, true);
				break;
			default:
				return;
		}
		for (const segment of live.segments) segment.rev++;
	}

	private finishAssistant(message: AssistantMessage): void {
		const live = this.live!;
		live.message = message;
		live.streaming = false;
		for (const segment of live.segments) segment.rev++;
		for (const block of message.content) {
			if (block.type === "toolCall") this.addToolCall(block.id, block.name, block.arguments, true);
		}
		this.live = undefined;
	}

	/** Adds a tool call's view, or updates its arguments when it exists. */
	private addToolCall(id: string, name: string, args: Record<string, unknown>, complete: boolean): void {
		const known = this.runs.get(id);
		if (known) {
			if (complete) {
				known.run.args = args;
				known.run.argsComplete = true;
				known.item.rev++;
			}
			return;
		}
		const run: ToolRun = { id, name, args, argsComplete: complete };
		const kind = ACTIVITY_KIND_BY_TOOL[name];
		let item: TranscriptItem;
		if (kind) {
			const group = this.joinableItem("activity") ?? this.push({ type: "activity", group: newGroup() });
			group.group.rows.push({ source: "pi", kind, run });
			group.rev++;
			item = group;
		} else if (name === "codemode") {
			// Like interactive mode: a script ends the open activity group but joins the open codemode group.
			const activity = this.joinableItem("activity");
			if (activity) {
				this.sealActivityGroup(activity);
			}
			const codemode =
				this.joinableItem("codemode") ??
				this.push({ type: "codemode", runs: [] as ToolRun[], sealed: false, previewCollapsed: false });
			codemode.runs.push(run);
			codemode.rev++;
			item = codemode;
		} else {
			this.sealGroups();
			item = this.push({ type: "tool", run, previewCollapsed: false });
		}
		this.runs.set(id, { run, item });
		this.turnItems.add(item);
	}

	private touchRun(id: string, name: string, args: unknown, update: (run: ToolRun) => void): void {
		if (!this.runs.has(id)) this.addToolCall(id, name, toArgs(args), true);
		const { run, item } = this.runs.get(id)!;
		update(run);
		if (item.type === "codemode" && run.result) item.previewCollapsed = this.collapseFinished;
		item.rev++;
		this.turnItems.add(item);
	}

	/** Applies one ACP tool-activity entry; other custom entries have no view. */
	private applyCustomEntry(entry: CustomEntry): void {
		if (entry.customType !== ACP_TOOL_ACTIVITY_ENTRY) return;
		const data = parseAcpEntry(entry.data);
		if (!data) return;
		const known = this.acpRows.get(data.rowId);
		if (known) {
			known.row.latest = withDuration(data, known.row.latest);
			known.row.previewCollapsed =
				known.item.type === "activity" &&
				known.item.group.previewCollapsed &&
				isAcpFinished(known.row.latest) &&
				isCollapsibleAcpKind(known.row.latest.toolCall.kind);
			known.item.rev++;
			this.turnItems.add(known.item);
			return;
		}
		const row: AcpRow = { latest: withDuration(data, undefined), previewCollapsed: false };
		const kind = data.toolCall.kind;
		let item: TranscriptItem;
		if (isGroupableAcpKind(kind)) {
			if (data.groupStart) this.sealGroups();
			const joined = this.joinableItem("activity");
			const group = joined ?? this.newItemInLive({ type: "activity", group: newGroup() }, entry.streamContentIndex);
			group.group.rows.push({ source: "acp", kind: kind === "execute" ? "shell" : "read", acp: row });
			group.rev++;
			item = group;
		} else {
			this.sealGroups();
			item = this.newItemInLive({ type: "acp-tool", row }, entry.streamContentIndex);
		}
		this.acpRows.set(data.rowId, { row, item });
		this.turnItems.add(item);
	}

	/**
	 * Adds an item at the point of the streaming message where it arrived: the message's last segment ends at
	 * `at` and a new segment continues after the item, as interactive mode splits the message.
	 */
	private newItemInLive<T extends Omit<TranscriptItem, "key" | "rev">>(
		fields: T,
		at: number | undefined,
	): T & ItemBase {
		const item = this.push(fields);
		const live = this.live;
		const last = live?.segments.at(-1);
		if (!live || !last || at === undefined) return item;
		const itemIndex = this.items.length - 1;
		// Something else (a pi tool view) already follows the segment: keep arrival order.
		if (this.items[itemIndex - 1] !== last) return item;
		if (at <= last.from) {
			this.items.splice(itemIndex - 1, 2, item as unknown as TranscriptItem, last);
			return item;
		}
		last.to = at;
		last.rev++;
		const next: AssistantItem = { type: "assistant", live, from: at, key: `i${++this.nextKey}`, rev: 0 };
		live.segments.push(next);
		this.items.push(next);
		return item;
	}

	/** The last item when it is an open item of `type`, looking past assistant segments with nothing to show. */
	private joinableItem<T extends "activity" | "codemode">(type: T): Extract<TranscriptItem, { type: T }> | undefined {
		for (let i = this.items.length - 1; i >= 0; i--) {
			const item = this.items[i]!;
			if (item.type === "assistant" && !segmentHasVisibleText(item)) continue;
			if (item.type === "activity" && type === "activity" && !item.group.sealed) {
				return item as Extract<TranscriptItem, { type: T }>;
			}
			if (item.type === "codemode" && type === "codemode" && !item.sealed) {
				return item as Extract<TranscriptItem, { type: T }>;
			}
			return undefined;
		}
		return undefined;
	}

	private sealActivityGroup(item: ActivityItem): void {
		item.group.sealed = true;
		if (this.collapseFinished) {
			item.group.shownIndex = Math.max(0, item.group.rows.length - 1);
			item.group.shownSince = Date.now();
			this.foldPreview(item);
		} else {
			item.rev++;
		}
	}

	private sealGroups(): void {
		for (let i = this.items.length - 1; i >= 0; i--) {
			const item = this.items[i]!;
			if (item.type === "activity" && !item.group.sealed) {
				this.sealActivityGroup(item);
			} else if (item.type === "codemode" && !item.sealed) {
				item.sealed = true;
				item.rev++;
			}
		}
	}

	/**
	 * Seals open groups, moves each group's rolling slot to its newest call, and folds finished previews of this run
	 * (all items on load) when `collapseFinished` is on. Loaded history skips the live dwell, as interactive mode does.
	 */
	private endTurn(all: boolean): void {
		this.sealGroups();
		const items = all ? this.items : [...this.turnItems];
		this.turnItems.clear();
		for (const item of items) {
			if (item.type === "activity") {
				item.group.shownIndex = Math.max(0, item.group.rows.length - 1);
				item.group.shownSince = Date.now();
				item.rev++;
			}
			if (this.collapseFinished) this.foldPreview(item);
		}
	}

	private foldPreview(item: TranscriptItem): void {
		switch (item.type) {
			case "tool":
				if (!NON_COLLAPSIBLE_TOOLS.has(item.run.name) && item.run.result) item.previewCollapsed = true;
				break;
			case "codemode":
				item.previewCollapsed = true;
				break;
			case "activity":
				item.group.previewCollapsed = true;
				for (const row of item.group.rows) {
					if (row.source === "acp" && isAcpFinished(row.acp.latest)) row.acp.previewCollapsed = true;
				}
				break;
			case "acp-tool":
				if (isAcpFinished(item.row.latest) && isCollapsibleAcpKind(item.row.latest.toolCall.kind)) {
					item.row.previewCollapsed = true;
				}
				break;
			default:
				return;
		}
		item.rev++;
	}
}

/** True when the segment shows assistant text (thinking alone does not separate activity groups). */
export function segmentHasVisibleText(segment: AssistantItem): boolean {
	const blocks = segment.live.message.content.slice(segment.from, segment.to);
	return (
		blocks.some((block) => block.type === "text" && block.text.trim().length > 0) ||
		(segment.to === undefined && segment.live.message.errorMessage !== undefined)
	);
}

/** Entries from the root to `leafId`, in order. */
export function branchOf(entries: readonly SessionEntry[], leafId: string | null): SessionEntry[] {
	if (leafId === null) return [];
	const byId = new Map(entries.map((entry) => [entry.id, entry]));
	const branch: SessionEntry[] = [];
	for (let entry = byId.get(leafId); entry; entry = entry.parentId === null ? undefined : byId.get(entry.parentId)) {
		branch.push(entry);
	}
	return branch.reverse();
}

function newGroup(): ActivityGroup {
	return { rows: [], sealed: false, previewCollapsed: false, shownIndex: 0 };
}

/** A row's measured duration carried across updates, or agy's own timing for a row first seen finished. */
function withDuration(data: AcpActivityEntry, previous: AcpActivityEntry | undefined): AcpActivityEntry {
	const observedAt = previous?.observedAt ?? data.observedAt;
	let durationMs = data.durationMs ?? previous?.durationMs;
	if (durationMs === undefined && isAcpFinished(data) && data.toolCall.kind === "execute") {
		durationMs = parseExecuteDurationMs(rawToolText(data.toolCall));
	}
	return { ...data, observedAt, durationMs };
}

/** A tool result from the wire, which carries `content` and `details` for every built-in and extension tool. */
function toToolOutput(result: unknown, isError: boolean): ToolOutput {
	const value = (result ?? {}) as { content?: Array<TextContent | ImageContent>; details?: unknown };
	return { content: value.content ?? [], details: value.details, isError };
}

function toArgs(args: unknown): Record<string, unknown> {
	return args && typeof args === "object" && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
}
