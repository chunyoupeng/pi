// An activity group: `Read 2 files, ran 1 shell command` with a rolling `└─` line for the current call, failed
// calls and commands that changed files kept listed, and every call with its output when expanded.
// Pi's exploration tools and the ACP provider's native reads and commands render the same way.
import { skillReadName } from "@earendil-works/pi-coding-agent/core/tools/skill-read.ts";
import type { ReactNode } from "react";
import {
	acpCommand,
	acpImages,
	acpOutput,
	acpPath,
	acpReadRange,
	type CompactDiff,
	isAcpFinished,
} from "../model/acp.ts";
import { displayPath, formatDuration } from "../model/text.ts";
import type { ActivityGroup, ActivityKind, ActivityRow } from "../model/transcript.ts";
import { FileDiff } from "./diff.tsx";
import { useNow } from "./hooks.ts";
import { ChevronDownIcon, ChevronRightIcon } from "./icons.tsx";
import { OutputText, outputText, type PathContext, StatusBullet } from "./tool-block.tsx";

/** Minimum time each call stays in a collapsed group's rolling slot before the next call replaces it. */
const ROLLING_DWELL_MS = 1000;
const SHELL_PREVIEW_LINES = 4;
const FILE_CHANGE_PREVIEW_LINES = 10;
const SHELL_COMMAND_MAX_CHARS = 100;
/** Shortest ACP command duration shown; shorter ones measure notifications, not the command. */
const MIN_SHOWN_DURATION_MS = 100;

const LABELS: Readonly<Record<ActivityKind, { done: string; running: string; one: string; many: string }>> = {
	read: { done: "Read", running: "Reading", one: "file", many: "files" },
	list: { done: "Listed", running: "Listing", one: "directory", many: "directories" },
	search: { done: "Searched for", running: "Searching for", one: "pattern", many: "patterns" },
	shell: { done: "Ran", running: "Running", one: "shell command", many: "shell commands" },
};

/** One call's display state, the same for pi runs and ACP rows. */
interface RowView {
	kind: ActivityKind;
	finished: boolean;
	failed: boolean;
	running: boolean;
	target: ReactNode;
	skill?: string;
	output: string;
	errorSummary: string | undefined;
	durationMs: number | undefined;
	startedAt: number | undefined;
	fileChanges: CompactDiff[];
	images: Array<{ data: string; mimeType: string }>;
	/** ACP rows fold their images once previews collapse. */
	imagesFolded: boolean;
}

export function ActivityGroupView({
	group,
	expanded,
	paths,
	onToggle,
}: {
	group: ActivityGroup;
	expanded: boolean;
	paths: PathContext;
	onToggle: () => void;
}): ReactNode {
	const views = group.rows.map((row) => rowView(row, paths));
	const anyRunning = views.some((view) => !view.finished);
	const rollingPending = !expanded && !group.previewCollapsed && group.shownIndex < group.rows.length - 1;
	const active = anyRunning || rollingPending || (!group.sealed && !group.previewCollapsed);
	const now = useNow(active, 250);
	const current = expanded ? undefined : currentRow(group, views, now);
	const visible = views
		.map((view, index) => ({ view, index }))
		.filter(
			({ view, index }) =>
				expanded || (index === current && !view.skill) || view.failed || view.fileChanges.length > 0,
		);
	const anyFailed = views.some((view) => view.failed);
	return (
		<div className={visible.length > 0 ? "tool-block activity-group has-body" : "tool-block activity-group"}>
			<button type="button" className="tool-header" onClick={onToggle}>
				<StatusBullet status={active ? "running" : anyFailed ? "error" : "done"} />
				<span className="tool-title-line muted">
					{header(views)}
					{!expanded && views.some((view) => view.finished) ? <span className="more-hint"> · ⌘E</span> : null}
				</span>
				<span className="tool-chevron">
					{expanded ? <ChevronDownIcon size={13} /> : <ChevronRightIcon size={13} />}
				</span>
			</button>
			{visible.length > 0 ? (
				<div className="activity-rows">
					{visible.map(({ view, index }, position) => (
						<ActivityRowView
							key={index}
							view={view}
							last={position === visible.length - 1}
							expanded={expanded}
							current={index === current}
							now={now}
						/>
					))}
				</div>
			) : null}
		</div>
	);
}

function ActivityRowView({
	view,
	last,
	expanded,
	current,
	now,
}: {
	view: RowView;
	last: boolean;
	expanded: boolean;
	current: boolean;
	now: number;
}): ReactNode {
	const tail =
		!expanded && current && view.kind === "shell"
			? view.output
					.split("\n")
					.filter((line) => line.trim().length > 0)
					.slice(-SHELL_PREVIEW_LINES)
					.join("\n")
			: "";
	let duration: string | undefined;
	if (
		view.kind === "shell" &&
		view.finished &&
		view.durationMs !== undefined &&
		view.durationMs >= MIN_SHOWN_DURATION_MS
	) {
		duration = formatDuration(view.durationMs);
	} else if (view.kind === "shell" && view.running && view.startedAt !== undefined) {
		duration = formatDuration(now - view.startedAt);
	}
	return (
		<div className={last ? "activity-row last" : "activity-row"}>
			<div className="activity-line">
				<span className="branch dim">{last ? "└─" : "├─"}</span>
				<span className="muted">{view.target}</span>
				{view.errorSummary && !(expanded && view.kind !== "read") ? (
					<span className="error"> {view.errorSummary}</span>
				) : null}
				{duration ? <span className="dim"> ({duration})</span> : null}
			</div>
			<div className="activity-detail">
				{expanded && view.kind !== "read" && (view.finished || view.output) ? (
					<OutputText
						text={view.output.trimEnd() || "(no output)"}
						expanded
						limit={0}
						tone={view.failed ? "error" : "output"}
					/>
				) : null}
				{tail ? <pre className={`tool-output ${view.failed ? "error" : "dim"}`}>{tail}</pre> : null}
				{view.fileChanges.map((change) => (
					<FileDiff
						key={change.path}
						path={change.path}
						lines={change.lines}
						limit={expanded ? undefined : FILE_CHANGE_PREVIEW_LINES}
					/>
				))}
				{(expanded || !view.imagesFolded) && view.images.length > 0 ? (
					<div className="tool-images">
						{view.images.map((image, index) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: images are positional.
							<img key={index} src={`data:${image.mimeType};base64,${image.data}`} alt="" />
						))}
					</div>
				) : null}
			</div>
		</div>
	);
}

/** `Read 2 files, ran 1 shell command...` in order of first appearance; running kinds use the progressive verb. */
function header(views: RowView[]): ReactNode {
	const skills: string[] = [];
	const counts = new Map<ActivityKind, { total: number; running: boolean }>();
	for (const view of views) {
		if (view.skill) {
			skills.push(`[skill] ${view.skill}`);
			continue;
		}
		const count = counts.get(view.kind) ?? { total: 0, running: false };
		count.total++;
		if (!view.finished) count.running = true;
		counts.set(view.kind, count);
	}
	const parts = [...counts].map(([kind, { total, running }], index) => {
		const labels = LABELS[kind];
		const verb = running ? labels.running : labels.done;
		const shown = index === 0 ? verb : verb.charAt(0).toLowerCase() + verb.slice(1);
		return `${shown} ${total} ${total === 1 ? labels.one : labels.many}`;
	});
	return (
		<>
			{skills.length > 0 ? <span className="accent">{skills.join(", ")}</span> : null}
			{skills.length && parts.length ? ", " : ""}
			{parts.join(", ")}
			{views.some((view) => !view.finished) ? "..." : ""}
		</>
	);
}

/**
 * The call shown in the collapsed rolling slot, each held for at least `ROLLING_DWELL_MS`; once caught up it falls
 * back to an earlier call still running, and folds away after previews collapse with nothing running.
 */
function currentRow(group: ActivityGroup, views: RowView[], now: number): number | undefined {
	if (views.length === 0) return undefined;
	let unfinished: number | undefined;
	for (let i = views.length - 1; i >= 0; i--) {
		if (!views[i]!.finished) {
			unfinished = i;
			break;
		}
	}
	if (unfinished === undefined && group.previewCollapsed) return undefined;
	if (group.shownIndex >= views.length) group.shownIndex = views.length - 1;
	if (group.shownSince === undefined) {
		group.shownSince = now;
		return group.shownIndex;
	}
	if (now - group.shownSince < ROLLING_DWELL_MS) return group.shownIndex;
	if (group.shownIndex < views.length - 1) {
		group.shownIndex++;
		group.shownSince = now;
		return group.shownIndex;
	}
	if (views[group.shownIndex]!.finished && unfinished !== undefined) return unfinished;
	return group.shownIndex;
}

function rowView(row: ActivityRow, paths: PathContext): RowView {
	return row.source === "pi"
		? piRowView(row.kind, row.run, paths)
		: acpRowView(row.kind, row.acp.latest, row.acp.previewCollapsed, paths);
}

function piRowView(
	kind: ActivityKind,
	run: Extract<ActivityRow, { source: "pi" }>["run"],
	paths: PathContext,
): RowView {
	const output = run.result ?? run.partial;
	const text = outputText(output);
	const failed = run.result?.isError ?? false;
	const args = run.args;
	const fileChanges = run.result
		? ((run.result.details as { fileChanges?: Array<{ path: string; diff: string }> } | undefined)?.fileChanges ?? [])
		: [];
	return {
		kind,
		finished: run.result !== undefined,
		failed,
		running: run.startedAt !== undefined && run.result === undefined,
		...piTarget(kind, run.name, args, paths),
		output: text,
		errorSummary: failed ? errorSummary(kind, text) : undefined,
		durationMs: run.durationMs,
		startedAt: run.startedAt,
		fileChanges: fileChanges.map((change) => ({
			path: displayPath(change.path, paths.cwd, paths.home),
			lines: change.diff.split("\n"),
		})),
		images: (output?.content ?? []).filter((block) => block.type === "image"),
		imagesFolded: false,
	};
}

function piTarget(
	kind: ActivityKind,
	name: string,
	args: Record<string, unknown>,
	paths: PathContext,
): Pick<RowView, "target" | "skill"> {
	const str = (value: unknown) => (typeof value === "string" ? value : "");
	switch (kind) {
		case "read": {
			const path = str(args.file_path ?? args.path);
			const offset = typeof args.offset === "number" ? args.offset : undefined;
			const limit = typeof args.limit === "number" ? args.limit : undefined;
			const range =
				offset !== undefined ? (limit !== undefined ? `:${offset}-${offset + limit - 1}` : `:${offset}`) : "";
			const skill = skillReadName(path, paths.cwd);
			return {
				target: `${path ? displayPath(path, paths.cwd, paths.home) : "…"}${range}`,
				skill: skill && skill + range,
			};
		}
		case "list":
			return { target: displayPath(str(args.path) || ".", paths.cwd, paths.home) };
		case "search": {
			const pattern = str(args.pattern);
			return {
				target: `${name === "grep" ? `/${pattern}/` : pattern} in ${displayPath(str(args.path) || ".", paths.cwd, paths.home)}`,
			};
		}
		case "shell":
			return { target: shellLine(name === "powershell" ? "PS>" : "$", str(args.command)) };
	}
}

function acpRowView(
	kind: ActivityKind,
	entry: Parameters<typeof acpOutput>[0],
	folded: boolean,
	paths: PathContext,
): RowView {
	const finished = isAcpFinished(entry);
	const failed = entry.toolCall.status === "failed";
	const output = acpOutput(entry);
	const path = acpPath(entry);
	const skill = kind === "read" ? skillReadName(path, paths.cwd) : undefined;
	const range = acpReadRange(entry.toolCall);
	return {
		kind,
		skill: skill && skill + range,
		finished,
		failed,
		running: !finished,
		target:
			kind === "shell"
				? shellLine("$", acpCommand(entry.toolCall))
				: `${path ? displayPath(path, paths.cwd, paths.home) : (entry.toolCall.title ?? entry.toolCall.toolCallId)}${range}`,
		output,
		errorSummary: failed ? errorSummary(kind, output) : undefined,
		durationMs: entry.durationMs,
		startedAt: entry.observedAt,
		fileChanges: (entry.fileChanges ?? []).map((change) => ({
			path: displayPath(change.path, paths.cwd, paths.home),
			lines: change.lines,
		})),
		images: acpImages(entry.toolCall),
		imagesFolded: folded,
	};
}

/** `$ first line …`, cut at a hundred characters. */
function shellLine(prompt: string, command: string): string {
	const lines = command.split("\n");
	const line = `${prompt} ${lines.length > 1 ? `${lines[0]} …` : command || "..."}`;
	return line.length > SHELL_COMMAND_MAX_CHARS ? `${line.slice(0, SHELL_COMMAND_MAX_CHARS - 1)}…` : line;
}

/** A failed command says how it ended; any other failed call shows its first error line. */
function errorSummary(kind: ActivityKind, output: string): string {
	if (kind === "shell") {
		const exitCode = /exit(?:ed with)?(?: status| code)?[:\s]+(\d+)/iu.exec(output)?.[1];
		return exitCode !== undefined ? `exit ${exitCode}` : "failed";
	}
	const first = output
		.split("\n")
		.map((line) => line.trim())
		.find((line) => line.length > 0);
	if (!first) return "error";
	return first.length > 80 ? `${first.slice(0, 79)}…` : first;
}
