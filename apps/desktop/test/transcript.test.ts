// Transcript model: activity grouping, tool results, preview folding, ACP rows and mid-stream splits, history loads.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AssistantMessage, JsonObject } from "@earendil-works/pi-ai";
import type { JsonAgentSessionEvent, SessionEntry } from "@earendil-works/pi-coding-agent";
import { ACP_TOOL_ACTIVITY_ENTRY } from "../src/renderer/model/acp.ts";
import { type AssistantItem, Transcript, type TranscriptItem } from "../src/renderer/model/transcript.ts";

function assistant(content: AssistantMessage["content"]): AssistantMessage {
	return {
		role: "assistant",
		content,
		api: "anthropic-messages",
		provider: "anthropic",
		model: "test",
		usage: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 0,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "stop",
		timestamp: 1,
	};
}

function event(value: object): JsonAgentSessionEvent {
	return value as JsonAgentSessionEvent;
}

/** One streamed assistant message that calls `calls` and finishes them. */
function runCalls(
	transcript: Transcript,
	calls: Array<{ id: string; name: string; args: JsonObject }>,
	text = "",
): void {
	const content: AssistantMessage["content"] = [
		...(text ? [{ type: "text" as const, text }] : []),
		...calls.map((call) => ({ type: "toolCall" as const, id: call.id, name: call.name, arguments: call.args })),
	];
	transcript.apply(event({ type: "message_start", message: assistant([]) }));
	if (text) {
		transcript.apply(
			event({ type: "message_update", assistantMessageEvent: { type: "text_start", contentIndex: 0 } }),
		);
		transcript.apply(
			event({ type: "message_update", assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: text } }),
		);
	}
	transcript.apply(event({ type: "message_end", message: assistant(content) }));
	for (const call of calls) {
		transcript.apply(
			event({ type: "tool_execution_start", toolCallId: call.id, toolName: call.name, args: call.args }),
		);
		transcript.apply(
			event({
				type: "tool_execution_end",
				toolCallId: call.id,
				toolName: call.name,
				result: { content: [{ type: "text", text: `${call.name} output` }], details: {} },
				isError: false,
				durationMs: 5,
			}),
		);
	}
}

function types(transcript: Transcript): string[] {
	return transcript.items.map((item) => item.type);
}

function acpEntry(id: string, data: object, streamContentIndex?: number): SessionEntry {
	return {
		type: "custom",
		id,
		parentId: null,
		timestamp: "2026-12-01T00:00:00.000Z",
		customType: ACP_TOOL_ACTIVITY_ENTRY,
		data,
		...(streamContentIndex !== undefined ? { streamContentIndex } : {}),
	} as SessionEntry;
}

function acpData(rowId: string, kind: string, status: string, rawInput: object = {}): object {
	return { rowId, sessionId: "s", toolCall: { toolCallId: rowId, kind, status, rawInput, title: kind } };
}

describe("activity groups", () => {
	it("joins consecutive exploration calls and starts a new group after assistant text", () => {
		const transcript = new Transcript();
		runCalls(transcript, [
			{ id: "a", name: "read", args: { path: "a.ts" } },
			{ id: "b", name: "bash", args: { command: "ls" } },
		]);
		runCalls(transcript, [{ id: "c", name: "grep", args: { pattern: "x" } }]);
		runCalls(transcript, [{ id: "d", name: "read", args: { path: "d.ts" } }], "Now the tests.");

		const groups = transcript.items.filter((item) => item.type === "activity");
		assert.equal(groups.length, 2);
		assert.deepEqual(
			groups[0]!.group.rows.map((row) => (row.source === "pi" ? row.run.id : "")),
			["a", "b", "c"],
		);
		assert.equal(groups[0]!.group.sealed, true);
		assert.equal(groups[0]!.group.previewCollapsed, true);
		assert.equal(groups[1]!.group.sealed, false);
		assert.equal(groups[1]!.group.previewCollapsed, false);
	});

	it("keeps other tools standalone and seals the open group before them", () => {
		const transcript = new Transcript();
		runCalls(transcript, [{ id: "a", name: "read", args: {} }]);
		runCalls(transcript, [{ id: "b", name: "edit", args: { path: "a.ts" } }]);
		runCalls(transcript, [{ id: "c", name: "read", args: {} }]);
		assert.deepEqual(
			types(transcript).filter((type) => type !== "assistant"),
			["activity", "tool", "activity"],
		);
		const groups = transcript.items.filter((item) => item.type === "activity");
		assert.equal(groups[0]!.group.previewCollapsed, true);
		assert.equal(groups[1]!.group.previewCollapsed, false);
	});

	it("attaches results and folds finished previews at the end of the run, except edits", () => {
		const transcript = new Transcript();
		transcript.apply(event({ type: "agent_start" }));
		runCalls(transcript, [{ id: "a", name: "web_fetch", args: { url: "x" } }]);
		runCalls(transcript, [{ id: "b", name: "edit", args: { path: "a.ts" } }]);
		transcript.apply(event({ type: "agent_end", messages: [], willRetry: false }));
		const tools = transcript.items.filter((item) => item.type === "tool");
		assert.equal(tools[0]!.run.result?.content[0]?.type, "text");
		assert.equal(tools[0]!.run.durationMs, 5);
		assert.equal(tools[0]!.previewCollapsed, true);
		assert.equal(tools[1]!.previewCollapsed, false);
	});

	it("folds finished codemode runs before agent_end without sealing the group", () => {
		const transcript = new Transcript();
		runCalls(transcript, [{ id: "a", name: "codemode", args: { code: "1" } }]);
		runCalls(transcript, [{ id: "b", name: "codemode", args: { code: "2" } }]);
		const groups = transcript.items.filter((item) => item.type === "codemode");
		assert.equal(groups.length, 1);
		assert.equal(groups[0]!.runs.length, 2);
		assert.equal(groups[0]!.previewCollapsed, true);
		assert.equal(groups[0]!.sealed, false);
	});

	it("ignores nested tool calls a tool made itself", () => {
		const transcript = new Transcript();
		transcript.apply(
			event({ type: "tool_execution_start", toolCallId: "n", toolName: "read", args: {}, parentToolCallId: "p" }),
		);
		assert.equal(transcript.items.length, 0);
	});
});

describe("ACP tool activity", () => {
	it("updates a row in place by row id and groups native reads and commands", () => {
		const transcript = new Transcript();
		transcript.apply(
			event({
				type: "entry_appended",
				entry: acpEntry("e1", acpData("r1", "read", "in_progress", { path: "/p/a.ts" })),
			}),
		);
		transcript.apply(
			event({
				type: "entry_appended",
				entry: acpEntry("e2", acpData("r2", "execute", "in_progress", { command: "ls" })),
			}),
		);
		transcript.apply(
			event({
				type: "entry_appended",
				entry: acpEntry("e3", acpData("r1", "read", "completed", { path: "/p/a.ts" })),
			}),
		);
		transcript.apply(
			event({
				type: "entry_appended",
				entry: acpEntry("e4", acpData("r3", "edit", "completed", { path: "/p/a.ts" })),
			}),
		);

		assert.deepEqual(types(transcript), ["activity", "acp-tool"]);
		const group = transcript.items[0] as Extract<TranscriptItem, { type: "activity" }>;
		assert.deepEqual(
			group.group.rows.map((row) => (row.source === "acp" ? [row.kind, row.acp.latest.toolCall.status] : [])),
			[
				["read", "completed"],
				["shell", "in_progress"],
			],
		);
	});

	it("splits the streaming message where a row arrived", () => {
		const transcript = new Transcript();
		transcript.apply(event({ type: "message_start", message: assistant([]) }));
		transcript.apply(
			event({ type: "message_update", assistantMessageEvent: { type: "text_start", contentIndex: 0 } }),
		);
		transcript.apply(
			event({
				type: "message_update",
				assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "Reading." },
			}),
		);
		transcript.apply(event({ type: "entry_appended", entry: acpEntry("e1", acpData("r1", "read", "completed"), 1) }));
		transcript.apply(
			event({ type: "message_update", assistantMessageEvent: { type: "text_start", contentIndex: 1 } }),
		);
		transcript.apply(
			event({
				type: "message_update",
				assistantMessageEvent: { type: "text_delta", contentIndex: 1, delta: "Done." },
			}),
		);

		assert.deepEqual(types(transcript), ["assistant", "activity", "assistant"]);
		const [first, , second] = transcript.items as [AssistantItem, TranscriptItem, AssistantItem];
		assert.deepEqual([first.from, first.to, second.from, second.to], [0, 1, 1, undefined]);
		assert.equal(first.live, second.live);
	});
});

describe("history load", () => {
	it("follows the branch to the leaf and places streamed entries inside their message", () => {
		const entries = [
			{
				type: "message",
				id: "u1",
				parentId: null,
				timestamp: "t",
				message: { role: "user", content: "hi", timestamp: 1 },
			},
			{ ...acpEntry("c1", acpData("r1", "read", "completed"), 1), parentId: "u1" },
			{
				type: "message",
				id: "a1",
				parentId: "c1",
				timestamp: "t",
				message: assistant([
					{ type: "text", text: "Reading." },
					{ type: "text", text: "Done." },
				]),
			},
			{
				type: "message",
				id: "u2",
				parentId: "u1",
				timestamp: "t",
				message: { role: "user", content: "other branch", timestamp: 2 },
			},
		] as SessionEntry[];
		const transcript = new Transcript();
		transcript.load(entries, "a1");

		assert.deepEqual(types(transcript), ["user", "assistant", "activity", "assistant"]);
		const group = transcript.items[2] as Extract<TranscriptItem, { type: "activity" }>;
		assert.equal(group.group.previewCollapsed, true);
	});
});

describe("history load without folding", () => {
	it("shows each group's newest call, not its first", () => {
		const entries = [
			{
				type: "message",
				id: "u1",
				parentId: null,
				timestamp: "t",
				message: { role: "user", content: "hi", timestamp: 1 },
			},
			{ ...acpEntry("c1", acpData("r1", "execute", "completed", { command: "echo one" })), parentId: "u1" },
			{ ...acpEntry("c2", acpData("r2", "execute", "completed", { command: "echo two" })), parentId: "c1" },
		] as SessionEntry[];
		const transcript = new Transcript();
		transcript.collapseFinished = false;
		transcript.load(entries, "c2");

		const group = transcript.items.find((item) => item.type === "activity");
		assert.equal(group?.group.shownIndex, 1);
		assert.equal(group?.group.previewCollapsed, false);
	});
});
