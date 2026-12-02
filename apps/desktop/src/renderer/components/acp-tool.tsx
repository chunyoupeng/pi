// A native ACP tool call outside activity groups: an edit with its diff, a created file, a web search, or any other
// call with its arguments and output, as the ACP provider's renderer draws them in the terminal.
import type { ReactNode } from "react";
import {
	acpDiffs,
	acpImages,
	acpOutput,
	acpPath,
	acpReadRange,
	acpWebSearch,
	isAcpFinished,
	record,
} from "../model/acp.ts";
import { diffSummary, displayPath, formatDuration } from "../model/text.ts";
import type { AcpRow } from "../model/transcript.ts";
import { DiffView } from "./diff.tsx";
import { useNow } from "./hooks.ts";
import { CodeLines, languageForPath } from "./markdown.tsx";
import { OutputText, type PathContext, ToolBlock } from "./tool-block.tsx";
import { ArgsList, argsPreview } from "./tool-views.tsx";

const GENERIC_PREVIEW_LINES = 5;
const WRITE_PREVIEW_LINES = 10;
const READ_PREVIEW_LINES = 10;

export function AcpToolView({
	row,
	expanded,
	paths,
	onToggle,
}: {
	row: AcpRow;
	expanded: boolean;
	paths: PathContext;
	onToggle: () => void;
}): ReactNode {
	const entry = row.latest;
	const call = entry.toolCall;
	const finished = isAcpFinished(entry);
	const failed = call.status === "failed";
	const now = useNow(!finished, 1000);
	const path = acpPath(entry);
	const shownPath = path ? displayPath(path, paths.cwd, paths.home) : undefined;
	const diffs = acpDiffs(entry);
	const output = acpOutput(entry);
	const webSearch = acpWebSearch(call);
	const titleClass = failed ? "tool-title error" : "tool-title";
	const folded = row.previewCollapsed && !expanded;

	let header: ReactNode;
	let known = true;
	if (call.kind === "read" && shownPath) {
		header = (
			<span className={titleClass}>
				Read(<span className="tool-path">{`${shownPath}${acpReadRange(call)}`}</span>)
			</span>
		);
	} else if (call.kind === "edit" && shownPath) {
		header = (
			<span className={titleClass}>
				{entry.created ? "Write" : "Edit"}(<span className="tool-path">{shownPath}</span>)
			</span>
		);
	} else if (webSearch) {
		known = false;
		header = (
			<>
				<span className={titleClass}>WebSearch({webSearch.query || "..."})</span>
				{webSearch.domain ? <span className="muted"> in {webSearch.domain}</span> : null}
			</>
		);
	} else {
		known = false;
		header = (
			<>
				<span className={titleClass}>{call.title ?? call.toolCallId}</span>
				{expanded ? null : <span className="muted"> {argsPreview(call.rawInput)}</span>}
			</>
		);
	}
	const timing =
		!known && entry.durationMs !== undefined && finished ? (
			<span className="dim"> ({formatDuration(entry.durationMs)})</span>
		) : null;

	if (folded) {
		return (
			<ToolBlock
				status={failed ? "error" : "done"}
				header={
					<>
						{header}
						{timing}
					</>
				}
				onToggle={onToggle}
			/>
		);
	}

	const createdLines = entry.created ? entry.created.content.replace(/\n+$/u, "").split("\n") : [];
	const shownCreated = expanded ? createdLines : createdLines.slice(0, WRITE_PREVIEW_LINES);
	return (
		<ToolBlock status={finished ? (failed ? "error" : "done") : "running"} header={header} onToggle={onToggle}>
			{!known && expanded ? <ArgsList args={record(call.rawInput)} /> : null}
			{entry.created && finished ? (
				<>
					<div className="muted">
						Wrote <b>{createdLines.length}</b> {createdLines.length === 1 ? "line" : "lines"} to {shownPath}
					</div>
					<CodeLines code={shownCreated.join("\n")} language={languageForPath(entry.created.path)} />
					{createdLines.length > shownCreated.length ? (
						<div className="more-hint">
							… {createdLines.length - shownCreated.length} more lines (⌘E to expand)
						</div>
					) : null}
				</>
			) : null}
			{!entry.created && output ? (
				<OutputText
					text={output}
					expanded={expanded}
					limit={call.kind === "read" ? READ_PREVIEW_LINES : GENERIC_PREVIEW_LINES}
					tone={failed ? "error" : "output"}
				/>
			) : null}
			{!known && !finished && entry.observedAt !== undefined ? (
				<div className="muted">Elapsed {formatDuration(now - entry.observedAt)}</div>
			) : null}
			{!known && finished && entry.durationMs !== undefined ? (
				<div className="muted">Took {formatDuration(entry.durationMs)}</div>
			) : null}
			{acpImages(call).map((image, index) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: images are positional.
				<img className="tool-image" key={index} src={`data:${image.mimeType};base64,${image.data}`} alt="" />
			))}
			{diffs.length > 0 && !failed ? (
				<div className="muted">{diffSummary(diffs.flatMap((diff) => diff.lines))}</div>
			) : null}
			{diffs.map((diff) => (
				<div key={diff.path}>
					{diffs.length > 1 || diff.path !== path ? (
						<div className="accent">{displayPath(diff.path, paths.cwd, paths.home)}</div>
					) : null}
					<DiffView lines={diff.lines} limit={expanded ? undefined : 40} />
				</div>
			))}
		</ToolBlock>
	);
}
