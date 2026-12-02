// The Antigravity ACP provider's tool-activity entries: their stored shape and what its renderer shows of them.
// Mirrors `extensions/tool-activity.ts` of pi-antigravity-acp-provider; keep the two in step.
import { structuredPatch } from "diff";
import { cleanText } from "./text.ts";

/** Custom entry type the ACP provider appends for each update of a tool call agy ran natively. */
export const ACP_TOOL_ACTIVITY_ENTRY = "antigravity-acp-tool-activity";

/** Display diff lines (`+12 text`, `-12 text`, ` 12 text`) of one file. */
export interface CompactDiff {
	path: string;
	lines: string[];
}

type AcpContentBlock =
	| { type: "text"; text: string }
	| { type: "image"; data: string; mimeType: string }
	| { type: "resource"; resource: { text?: string } }
	| { type: "audio" | "resource_link" };

type AcpToolContent =
	| { type: "content"; content: AcpContentBlock }
	| { type: "diff"; path: string; oldText?: string | null; newText: string }
	| { type: "terminal"; terminalId: string };

/** ACP's tool-call state after an update; any field but the id may be missing on an orphan update. */
export interface AcpToolCall {
	toolCallId: string;
	title?: string | null;
	kind?: string | null;
	status?: "pending" | "in_progress" | "completed" | "failed" | null;
	rawInput?: unknown;
	rawOutput?: unknown;
	content?: AcpToolContent[] | null;
	locations?: Array<{ path: string }> | null;
	name?: unknown;
}

/** One stored update of a tool row; the latest entry with a `rowId` is that row's state. */
export interface AcpActivityEntry {
	rowId: string;
	toolCall: AcpToolCall;
	observedAt?: number;
	durationMs?: number;
	diffs?: CompactDiff[];
	created?: { path: string; content: string };
	fileChanges?: CompactDiff[];
	groupStart?: boolean;
}

/** Reads an entry's data at the session-file trust boundary: a row id and a tool call are required. */
export function parseAcpEntry(data: unknown): AcpActivityEntry | undefined {
	const value = record(data);
	const toolCall = record(value.toolCall);
	if (typeof value.rowId !== "string" || typeof toolCall.toolCallId !== "string") return undefined;
	return value as unknown as AcpActivityEntry;
}

/** Native reads and shell commands share an activity group; every other kind is a row of its own. */
export function isGroupableAcpKind(kind: string | null | undefined): boolean {
	return kind === "read" || kind === "execute";
}

/** Edits keep their diff after the turn; other finished rows fold when previews collapse. */
export function isCollapsibleAcpKind(kind: string | null | undefined): boolean {
	return kind !== "edit";
}

export function isAcpFinished(entry: AcpActivityEntry): boolean {
	return entry.toolCall.status === "completed" || entry.toolCall.status === "failed";
}

/** Shell command text from Pi (`command`) or agy (`CommandLine`) input, falling back to the ACP title. */
export function acpCommand(call: AcpToolCall): string {
	const input = record(call.rawInput);
	return cleanText(String(input.command ?? input.CommandLine ?? input.command_line ?? call.title ?? call.toolCallId));
}

/** The file a read or edit targets, from whichever input field agy used. */
export function acpPath(entry: AcpActivityEntry): string | undefined {
	const call = entry.toolCall;
	const input = record(call.rawInput);
	const path =
		input.path ??
		input.Path ??
		input.file_path ??
		input.filePath ??
		input.AbsolutePath ??
		input.absolute_path ??
		call.locations?.[0]?.path ??
		entry.created?.path ??
		entry.diffs?.[0]?.path;
	return typeof path === "string" && path.trim() ? cleanText(path) : undefined;
}

/** `:start-end` of a ranged read, empty when the whole file was read. */
export function acpReadRange(call: AcpToolCall): string {
	const input = record(call.rawInput);
	const start = input.StartLine ?? input.start_line ?? input.offset;
	const end = input.EndLine ?? input.end_line;
	const limit = input.limit;
	if (typeof start === "number" && typeof end === "number" && end >= start) return `:${start}-${end}`;
	if (typeof start === "number" && typeof limit === "number" && limit > 0) return `:${start}-${start + limit - 1}`;
	if (typeof start === "number") return `:${start}`;
	return "";
}

/** Text output of the call; shell output loses agy's timing header and its exit-0 preamble. */
export function acpOutput(entry: AcpActivityEntry): string {
	const joined = rawToolText(entry.toolCall).replace(/\r\n?/gu, "\n");
	return entry.toolCall.kind === "execute" ? cleanExecuteOutput(joined) : joined;
}

/** Images the call returned. */
export function acpImages(call: AcpToolCall): Array<{ data: string; mimeType: string }> {
	const images: Array<{ data: string; mimeType: string }> = [];
	for (const item of call.content ?? []) {
		if (item.type === "content" && item.content.type === "image") images.push(item.content);
	}
	return images;
}

const legacyDiffs = new WeakMap<AcpToolCall, CompactDiff[]>();

/** Diffs of an edit: precomputed ones, or computed once from the raw texts older entries stored. */
export function acpDiffs(entry: AcpActivityEntry): CompactDiff[] {
	if (entry.diffs) return entry.diffs;
	const cached = legacyDiffs.get(entry.toolCall);
	if (cached) return cached;
	const diffs: CompactDiff[] = [];
	for (const item of entry.toolCall.content ?? []) {
		if (item.type === "diff")
			diffs.push({ path: item.path, lines: diffLines(item.path, item.oldText, item.newText) });
	}
	legacyDiffs.set(entry.toolCall, diffs);
	return diffs;
}

/** A web search's query and domain, when the call is one. */
export function acpWebSearch(call: AcpToolCall): { query: string; domain?: string } | undefined {
	const input = record(call.rawInput);
	const title = typeof call.title === "string" ? call.title.trim() : "";
	const onWebTitle = /^".*" on Web$/su.test(title);
	const namedSearch = call.name === "search_web" || /\bsearch_web\b/u.test(title);
	const hasQuery = typeof input.query === "string";
	if (call.kind !== "search" && !namedSearch && !onWebTitle) return undefined;
	if (!hasQuery && !namedSearch && !onWebTitle) return undefined;
	let query = hasQuery
		? cleanText(input.query as string)
				.replace(/\s+/gu, " ")
				.trim()
		: "";
	if (!query && onWebTitle) {
		const quoted = title.slice(0, -" on Web".length);
		try {
			const parsed: unknown = JSON.parse(quoted);
			if (typeof parsed === "string") query = cleanText(parsed).replace(/\s+/gu, " ").trim();
		} catch {
			query = cleanText(quoted.slice(1, -1)).replace(/\s+/gu, " ").trim();
		}
	}
	const domain = typeof input.domain === "string" ? cleanText(input.domain).trim() : "";
	return domain ? { query, domain } : { query };
}

/** A tool row's elapsed time from agy's `Created At`/`Completed At` header, for entries without a measured one. */
export function parseExecuteDurationMs(text: string): number | undefined {
	const created = /^Created At:\s*([^\n]+)$/mu.exec(text)?.[1]?.trim();
	const completed = /^Completed At:\s*([^\n]+)$/mu.exec(text)?.[1]?.trim();
	if (!created || !completed) return undefined;
	const start = Date.parse(created);
	const end = Date.parse(completed);
	if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return undefined;
	return end - start;
}

/** The raw output text, before shell cleanup. */
export function rawToolText(call: AcpToolCall): string {
	const texts: string[] = [];
	for (const item of call.content ?? []) {
		if (item.type === "content") {
			const block = item.content;
			if (block.type === "text") texts.push(block.text);
			else if (block.type === "resource") texts.push(block.resource.text ?? "[resource]");
			else if (block.type !== "image") texts.push(`[${block.type}]`);
		} else if (item.type === "terminal") texts.push(`[terminal: ${item.terminalId}]`);
	}
	const raw = call.rawOutput;
	if (texts.length === 0 && raw !== undefined && raw !== null) {
		if (typeof raw === "string") {
			if (raw.length > 0) texts.push(raw);
		} else if (typeof raw === "object" && !Array.isArray(raw)) {
			const output = record(raw);
			if (typeof output.stdout === "string") {
				texts.push(output.stdout + (typeof output.stderr === "string" ? output.stderr : ""));
			} else if (typeof output.output === "string") texts.push(output.output);
			else if (Object.keys(output).length > 0) texts.push(JSON.stringify(raw, null, 2));
		} else texts.push(JSON.stringify(raw, null, 2));
	}
	return cleanText(texts.join("\n"));
}

function cleanExecuteOutput(text: string): string {
	let cleaned = text.replace(/^(?:(?:Created|Completed) At:[^\n]*\n)+/u, "");
	cleaned = cleaned.replace(/^Command exited with code 0\.\n+(?:Command output:\n)?/u, "");
	return cleaned.trim() === "No output from the command." ? "(no output)" : cleaned;
}

/** Display diff lines in the edit tool's format, with three lines of context. */
export function diffLines(path: string, oldText: string | null | undefined, newText: string): string[] {
	const patch = structuredPatch(path, path, oldText ?? "", newText, undefined, undefined, { context: 3 });
	return patch.hunks.flatMap((hunk) => {
		let oldLine = hunk.oldStart;
		let newLine = hunk.newStart;
		return hunk.lines.map((line) => {
			const prefix = line[0];
			if (prefix === "+") return `+${newLine++} ${cleanText(line.slice(1))}`;
			if (prefix === "-") return `-${oldLine++} ${cleanText(line.slice(1))}`;
			if (prefix === " ") {
				oldLine++;
				return ` ${newLine++} ${cleanText(line.slice(1))}`;
			}
			return cleanText(line);
		});
	});
}

/** An object's fields, or none for anything else; for values read from stored entries. */
export function record(value: unknown): Record<string, unknown> {
	return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}
