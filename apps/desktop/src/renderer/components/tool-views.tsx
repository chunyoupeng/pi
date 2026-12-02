// Standalone tool rows: pi's edit and write, the memory, agent and workspace extensions' tools, and a generic row.
import type { MemoryEntry, MemoryToolDetails } from "@earendil-works/pi-coding-agent/extensions/memory/types.ts";
import type {
	SubagentSnapshot,
	SubagentToolDetails,
} from "@earendil-works/pi-coding-agent/extensions/subagent/types.ts";
import type { WorkspaceToolDetails } from "@earendil-works/pi-coding-agent/extensions/workspace/render.ts";
import type { ReactNode } from "react";
import { displayPath, formatDuration, homePath, plural } from "../model/text.ts";
import type { ToolRun } from "../model/transcript.ts";
import { DiffView } from "./diff.tsx";
import { CodeLines, languageForPath, Markdown } from "./markdown.tsx";
import {
	OutputImages,
	OutputText,
	outputText,
	type PathContext,
	runStatus,
	ToolBlock,
	type ToolStatus,
} from "./tool-block.tsx";

/** Lines of a written file shown under `Wrote N lines` until the row is expanded. */
const WRITE_PREVIEW_LINES = 10;
const GENERIC_PREVIEW_LINES = 5;
const ARGS_PREVIEW_CHARS = 100;

export interface ToolViewProps {
	run: ToolRun;
	expanded: boolean;
	/** The run finished and previews folded at the end of the turn. */
	previewCollapsed: boolean;
	paths: PathContext;
	onToggle: () => void;
}

/** One tool row, by tool name. */
export function ToolView(props: ToolViewProps): ReactNode {
	switch (props.run.name) {
		case "edit":
			return <EditView {...props} />;
		case "write":
			return <WriteView {...props} />;
		case "memory":
			return <MemoryView {...props} />;
		case "agent":
			return <AgentView {...props} />;
		case "switch_workspace":
			return <WorkspaceView {...props} />;
		default:
			return <GenericView {...props} />;
	}
}

function pathArg(run: ToolRun): string {
	const path = run.args.file_path ?? run.args.path;
	return typeof path === "string" ? path : "";
}

function PathTitle({
	verb,
	path,
	paths,
	status,
}: {
	verb: string;
	path: string;
	paths: PathContext;
	status: ToolStatus;
}) {
	return (
		<span className={status === "error" ? "tool-title error" : "tool-title"}>
			{verb}(<span className="tool-path">{path ? displayPath(path, paths.cwd, paths.home) : "…"}</span>)
		</span>
	);
}

function EditView({ run, expanded, paths, onToggle }: ToolViewProps): ReactNode {
	const status = runStatus(run);
	const diff = (run.result?.details as { diff?: string } | undefined)?.diff;
	const lines = diff ? diff.split("\n") : [];
	return (
		<ToolBlock
			status={status}
			header={<PathTitle verb="Edit" path={pathArg(run)} paths={paths} status={status} />}
			onToggle={onToggle}
		>
			{status === "error" ? <OutputText text={outputText(run.result)} expanded tone="error" limit={0} /> : null}
			{lines.length > 0 ? <DiffView lines={lines} limit={expanded ? undefined : 40} /> : null}
		</ToolBlock>
	);
}

function WriteView({ run, expanded, paths, onToggle }: ToolViewProps): ReactNode {
	const status = runStatus(run);
	const path = pathArg(run);
	const content = typeof run.args.content === "string" ? run.args.content.replace(/\n+$/u, "") : "";
	const lines = content === "" ? [] : content.split("\n");
	const shown = expanded ? lines : lines.slice(0, WRITE_PREVIEW_LINES);
	return (
		<ToolBlock
			status={status}
			header={<PathTitle verb="Write" path={path} paths={paths} status={status} />}
			onToggle={onToggle}
		>
			{status === "error" ? <OutputText text={outputText(run.result)} expanded tone="error" limit={0} /> : null}
			{status === "done" ? (
				<>
					<div className="muted">
						Wrote <b>{lines.length}</b> {lines.length === 1 ? "line" : "lines"} to{" "}
						{displayPath(path, paths.cwd, paths.home)}
					</div>
					<CodeLines code={shown.join("\n")} language={languageForPath(path)} />
					{lines.length > shown.length ? (
						<div className="more-hint">… {lines.length - shown.length} more lines (⌘E to expand)</div>
					) : null}
				</>
			) : null}
		</ToolBlock>
	);
}

function MemoryView({ run, expanded, previewCollapsed, onToggle }: ToolViewProps): ReactNode {
	const args = run.args;
	const details = run.result?.details as MemoryToolDetails | undefined;
	const header = (
		<>
			<span className="tool-title">memory </span>
			<span className="muted">{String(args.action ?? "")}</span>
			{args.scope === "global" ? <span className="warning"> [global]</span> : null}
			{args.scope === "project" || args.scope === "all" ? (
				<span className="dim"> [{String(args.scope)}]</span>
			) : null}
			{args.title ? <span className="dim"> "{String(args.title)}"</span> : null}
			{args.id ? <span className="accent"> {String(args.id)}</span> : null}
			{args.category ? <span className="dim"> ({String(args.category)})</span> : null}
			{args.query ? <span className="dim"> query="{String(args.query)}"</span> : null}
		</>
	);
	const status = details?.error ? "error" : runStatus(run);
	return (
		<ToolBlock status={status} header={header} onToggle={onToggle}>
			{run.result && (!previewCollapsed || expanded) ? (
				<MemoryResult details={details} run={run} expanded={expanded} />
			) : null}
		</ToolBlock>
	);
}

function MemoryBadges({ entry }: { entry: MemoryEntry }): ReactNode {
	return (
		<>
			{entry.scope === "global" ? <span className="warning">[global] </span> : null}
			{entry.archived ? <span className="dim">[archived] </span> : null}
		</>
	);
}

function MemoryEntryLine({ entry, prefix }: { entry: MemoryEntry; prefix?: ReactNode }): ReactNode {
	return (
		<div>
			{prefix}
			<MemoryBadges entry={entry} />
			<span className="accent">[{entry.id}]</span> <span className="dim">({entry.category})</span> {entry.title}
		</div>
	);
}

function MemoryResult({
	details,
	run,
	expanded,
}: {
	details: MemoryToolDetails | undefined;
	run: ToolRun;
	expanded: boolean;
}): ReactNode {
	if (details?.error) return <div className="error">Error: {details.error}</div>;
	if (!details?.action)
		return <OutputText text={outputText(run.result)} expanded={expanded} limit={GENERIC_PREVIEW_LINES} />;
	const entry = details.entry;
	switch (details.action) {
		case "add":
		case "update": {
			const verb = details.action === "add" ? "Added" : "Updated";
			if (!entry) return <div className="success">✓ {verb} memory</div>;
			return (
				<>
					<MemoryEntryLine entry={entry} prefix={<span className="success">✓ {verb} </span>} />
					{details.action === "add" && expanded && entry.body ? (
						<pre className="tool-output dim">{entry.body}</pre>
					) : null}
				</>
			);
		}
		case "delete":
			return (
				<div>
					<span className="success">✓ Deleted </span>
					{entry ? <MemoryBadges entry={entry} /> : null}
					<span className="accent">[{details.deletedId ?? entry?.id ?? ""}]</span>
					{entry ? <span className="dim"> {entry.title}</span> : null}
				</div>
			);
		case "get": {
			if (!entry) return <div className="dim">Entry not found</div>;
			// Folded like the memory extension's renderer: the body's first lines and the first links.
			const links = [
				...(details.links?.linked ?? []).map((linked) => ({ entry: linked, arrow: "→" })),
				...(details.links?.linkedFrom ?? []).map((linker) => ({ entry: linker, arrow: "←" })),
			];
			const bodyLines = entry.body ? entry.body.replace(/\r\n?/gu, "\n").trimEnd().split("\n") : [];
			const shownBody = expanded ? bodyLines : bodyLines.slice(0, MEMORY_BODY_PREVIEW_LINES);
			const shownLinks = expanded ? links : links.slice(0, MEMORY_LINKS_PREVIEW_LINES);
			const hiddenLinks = links.length - shownLinks.length;
			return (
				<>
					<div>
						<MemoryBadges entry={entry} />
						<span className="accent">[{entry.id}]</span>{" "}
						<span className="dim">
							({entry.category}
							{entry.pinned ? ", pinned" : ""})
						</span>{" "}
						<b>{entry.title}</b>
					</div>
					{shownBody.length > 0 ? <pre className="tool-output">{shownBody.join("\n")}</pre> : null}
					<FoldHint
						count={bodyLines.length - shownBody.length}
						one="line"
						many="lines"
						expandHint={hiddenLinks === 0}
					/>
					{shownLinks.map((link) => (
						<MemoryEntryLine
							key={`${link.arrow}${link.entry.id}`}
							entry={link.entry}
							prefix={<span className="dim">{link.arrow} </span>}
						/>
					))}
					<FoldHint count={hiddenLinks} one="link" many="links" expandHint />
				</>
			);
		}
		case "search":
		case "list": {
			const list = details.entries ?? [];
			const limit = details.action === "search" ? 5 : 10;
			const archived = details.archivedCount ? ` (${details.archivedCount} archived)` : "";
			if (list.length === 0) {
				return (
					<div className="dim">
						{details.action === "search"
							? "No matching memories found"
							: `No active memory entries recorded${archived}`}
					</div>
				);
			}
			const shown = expanded ? list : list.slice(0, limit);
			return (
				<>
					<div className="muted">
						{details.action === "search"
							? `Found ${list.length} match(es):`
							: `${list.length} memory entries${archived}:`}
					</div>
					{shown.map((item) => (
						<MemoryEntryLine
							key={item.id}
							entry={item}
							prefix={
								details.action === "list" ? (
									<span className="accent">{item.pinned ? "★ " : "  "}</span>
								) : undefined
							}
						/>
					))}
					<FoldHint count={list.length - shown.length} one="more" many="more" expandHint />
				</>
			);
		}
	}
}

/** Body lines and links a folded `memory get` shows, as the memory extension's renderer does. */
const MEMORY_BODY_PREVIEW_LINES = 5;
const MEMORY_LINKS_PREVIEW_LINES = 3;

/** `… +3 lines (⌘E to expand)` for what a folded result hides; nothing when nothing is hidden. */
function FoldHint({
	count,
	one,
	many,
	expandHint,
}: {
	count: number;
	one: string;
	many: string;
	expandHint: boolean;
}): ReactNode {
	if (count <= 0) return null;
	return (
		<div className="more-hint">
			… +{count} {count === 1 ? one : many}
			{expandHint ? " (⌘E to expand)" : ""}
		</div>
	);
}

const SUBAGENT_MARKERS: Record<SubagentSnapshot["status"], string> = {
	running: "●",
	completed: "✓",
	failed: "✗",
	stopped: "-",
};
const SUBAGENT_TONES: Record<SubagentSnapshot["status"], string> = {
	running: "accent",
	completed: "success",
	failed: "error",
	stopped: "warning",
};

/** `12 tool uses, 1m 3s`. */
function runStats(run: SubagentSnapshot, now: number): string {
	const seconds = Math.max(0, Math.round(((run.endedAt ?? now) - run.startedAt) / 1000));
	const minutes = Math.floor(seconds / 60);
	const elapsed = minutes > 0 ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
	return `${plural(run.toolUses, "tool use", "tool uses")}, ${elapsed}`;
}

/** One subagent run: marker, id, type, description and state, with its report when expanded. */
export function SubagentRun({ run, expanded }: { run: SubagentSnapshot; expanded: boolean }): ReactNode {
	const state = run.status === "running" ? (run.activity ?? "starting") : run.status;
	return (
		<>
			<div>
				<b className={SUBAGENT_TONES[run.status]}>
					{SUBAGENT_MARKERS[run.status]} {run.id}
				</b>{" "}
				<span className="muted">{run.type}</span> {run.description}{" "}
				<span className="dim">
					({state}, {runStats(run, Date.now())})
				</span>
			</div>
			{run.warning ? <div className="warning">{run.warning}</div> : null}
			{run.status === "failed" ? <div className="error">{run.error ?? "unknown error"}</div> : null}
			{expanded && run.report ? <Markdown text={run.report} /> : null}
		</>
	);
}

function AgentView({ run, expanded, onToggle }: ToolViewProps): ReactNode {
	const args = run.args;
	const snapshot = (run.result?.details ?? run.partial?.details) as SubagentToolDetails | undefined;
	const header = (
		<>
			<span className="tool-title">agent </span>
			<span className="muted">{String(args.subagent_type ?? "general-purpose")}</span>
			{args.description ? <span> {String(args.description)}</span> : null}
			{args.run_in_background === false ? <span className="dim"> (foreground)</span> : null}
		</>
	);
	const body = snapshot?.run ? (
		snapshot.run.status === "running" ? (
			<div>
				<span className="accent">● {snapshot.run.id}</span>{" "}
				<span className="dim">
					{snapshot.run.background ? "running in the background" : (snapshot.run.activity ?? "starting")} ·{" "}
					{runStats(snapshot.run, Date.now())}
				</span>
			</div>
		) : (
			<SubagentRun run={snapshot.run} expanded={expanded} />
		)
	) : run.result ? (
		<div className="error">{outputText(run.result)}</div>
	) : null;
	return (
		<ToolBlock
			status={snapshot?.run.status === "failed" ? "error" : runStatus(run)}
			header={header}
			onToggle={onToggle}
		>
			{body}
		</ToolBlock>
	);
}

function WorkspaceView({ run, expanded, paths, onToggle }: ToolViewProps): ReactNode {
	const args = run.args;
	const details = run.result?.details as WorkspaceToolDetails | undefined;
	const short = (path: string) => homePath(path, paths.home);
	const header = (
		<>
			<span className="tool-title">switch_workspace </span>
			<span className="accent">{typeof args.path === "string" ? short(args.path) : "."}</span>
			{args.reason ? <span className="dim"> ({String(args.reason)})</span> : null}
		</>
	);
	let body: ReactNode = null;
	if (details) {
		const branch = details.gitBranch ? <span className="muted"> ({details.gitBranch})</span> : null;
		body = (
			<>
				{details.changed ? (
					<div>
						<span className="success">✓</span> {short(details.cwd)}
						{branch}
					</div>
				) : (
					<div>
						<span className="dim">·</span> <span className="muted">already in {short(details.cwd)}</span>
						{branch}
					</div>
				)}
				{expanded && details.changed ? <div className="dim">from: {short(details.previousCwd)}</div> : null}
				{expanded && details.contextFiles.length > 0 ? (
					<div className="dim">context: {details.contextFiles.map(short).join(", ")}</div>
				) : null}
				{expanded && details.hasTrustRequiringResources && !details.projectTrusted ? (
					<div className="warning">
						project .pi/ extensions/MCP/settings were not loaded (untrusted project); run /reload after trusting
						if needed
					</div>
				) : null}
			</>
		);
	} else if (run.result) {
		body = <div className="dim">{outputText(run.result)}</div>;
	}
	return (
		<ToolBlock status={runStatus(run)} header={header} onToggle={onToggle}>
			{body}
		</ToolBlock>
	);
}

/** Any other tool: its name and arguments, then its text output and images. */
function GenericView({ run, expanded, previewCollapsed, onToggle }: ToolViewProps): ReactNode {
	const status = runStatus(run);
	const output = run.result ?? run.partial;
	const text = outputText(output).trim();
	const folded = previewCollapsed && !expanded;
	const header = (
		<>
			<span className={status === "error" ? "tool-title error" : "tool-title"}>{run.name}</span>
			<span className="muted"> {expanded ? "" : argsPreview(run.args)}</span>
			{folded && run.durationMs !== undefined ? (
				<span className="dim"> ({formatDuration(run.durationMs)})</span>
			) : null}
		</>
	);
	return (
		<ToolBlock status={status} header={header} onToggle={onToggle}>
			{folded ? null : (
				<>
					{expanded ? <ArgsList args={run.args} /> : null}
					{text ? (
						<OutputText
							text={text}
							expanded={expanded}
							limit={GENERIC_PREVIEW_LINES}
							tone={status === "error" ? "error" : "output"}
						/>
					) : null}
					<OutputImages output={output} />
					{run.result && run.durationMs !== undefined ? (
						<div className="dim">Took {formatDuration(run.durationMs)}</div>
					) : null}
				</>
			)}
		</ToolBlock>
	);
}

/** `key="value" key=1`, cut at a hundred characters. */
export function argsPreview(args: unknown): string {
	if (args === null || args === undefined) return "";
	const entries =
		typeof args === "object" && !Array.isArray(args)
			? Object.entries(args).filter(([, value]) => value !== undefined && value !== "")
			: [["args", args] as const];
	const text = entries.map(([key, value]) => `${key}=${JSON.stringify(value)}`).join(" ");
	return text.length > ARGS_PREVIEW_CHARS ? `${text.slice(0, ARGS_PREVIEW_CHARS - 3)}...` : text;
}

/** Every argument on its own line, strings unquoted. */
export function ArgsList({ args }: { args: unknown }): ReactNode {
	const entries =
		args && typeof args === "object" && !Array.isArray(args)
			? Object.entries(args).filter(([, value]) => value !== undefined)
			: [["args", args] as const];
	if (entries.length === 0) return null;
	return (
		<pre className="tool-output muted">
			{entries
				.map(([key, value]) => `${key}: ${typeof value === "string" ? value : JSON.stringify(value, null, 2)}`)
				.join("\n")}
		</pre>
	);
}
