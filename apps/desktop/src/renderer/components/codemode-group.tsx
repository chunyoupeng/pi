// Consecutive `codemode` runs: each script and its output while running or expanded, and once previews fold, one
// `Codemode · 4 runs` summary with the nested tool counts and total time. Nested edit diffs stay visible.
import type { CodemodeToolDetails } from "@earendil-works/pi-coding-agent";
import { nestedSkillReadName } from "@earendil-works/pi-coding-agent/core/tools/skill-read.ts";
import type { ReactNode } from "react";
import { formatDuration } from "../model/text.ts";
import type { CodemodeItem, ToolRun } from "../model/transcript.ts";
import { FileDiff } from "./diff.tsx";
import { ChevronRightIcon } from "./icons.tsx";
import { CodeLines } from "./markdown.tsx";
import { OutputImages, OutputText, outputText, runStatus, StatusBullet, ToolBlock } from "./tool-block.tsx";

const SCRIPT_PREVIEW_LINES = 2;
const OUTPUT_PREVIEW_LINES = 5;

export function CodemodeGroupView({
	item,
	expanded,
	onToggle,
}: {
	item: CodemodeItem;
	expanded: boolean;
	onToggle: () => void;
}): ReactNode {
	const collapse = item.previewCollapsed && !expanded;
	const finished = collapse ? item.runs.filter((run) => run.result) : [];
	const failed = finished.some((run) => run.result?.isError);
	return (
		<>
			{finished.length > 0 ? (
				<div className="tool-block has-body">
					<button type="button" className="tool-header" onClick={onToggle}>
						<StatusBullet status={failed ? "error" : "done"} />
						<span className="tool-title-line">
							<span className="tool-title">Codemode</span>
							{finished.length > 1 ? <span className="muted"> · {finished.length} runs</span> : null}
						</span>
						<span className="tool-chevron">
							<ChevronRightIcon size={13} />
						</span>
					</button>
					<div className="activity-rows">
						<div className="activity-line">
							<span className="branch dim">└─</span>
							<span className="muted">{summary(finished)}</span>
						</div>
						<div className="activity-detail">
							{finished.map((run) => (
								<CodemodeDiffs key={run.id} calls={nestedCalls(run)} />
							))}
						</div>
					</div>
				</div>
			) : null}
			{item.runs.map((run) =>
				collapse && run.result ? null : (
					<CodemodeRun key={run.id} run={run} expanded={expanded} onToggle={onToggle} />
				),
			)}
		</>
	);
}

function CodemodeRun({
	run,
	expanded,
	onToggle,
}: {
	run: ToolRun;
	expanded: boolean;
	onToggle: () => void;
}): ReactNode {
	const code = typeof run.args.code === "string" ? run.args.code : "";
	const lines = expanded ? [] : code.trimEnd().split("\n");
	const output = run.result ?? run.partial;
	const text = outputText(output).trim();
	const calls = nestedCalls(run);
	return (
		<ToolBlock
			status={runStatus(run)}
			header={
				<>
					<span className="tool-title">Codemode</span>
					{run.durationMs !== undefined ? <span className="dim"> ({formatDuration(run.durationMs)})</span> : null}
				</>
			}
			onToggle={onToggle}
		>
			{expanded ? (
				<CodeLines code={code} language="javascript" />
			) : (
				<pre
					className="tool-output dim"
					style={{
						maxWidth: "80ch",
						display: "-webkit-box",
						WebkitBoxOrient: "vertical",
						WebkitLineClamp: SCRIPT_PREVIEW_LINES,
						overflow: "hidden",
					}}
				>
					{lines.slice(0, SCRIPT_PREVIEW_LINES).join("\n")}
				</pre>
			)}
			{lines.length > SCRIPT_PREVIEW_LINES ? (
				<div className="more-hint">… {lines.length - SCRIPT_PREVIEW_LINES} more lines</div>
			) : null}
			{calls.length > 0 ? (
				<div className="muted">
					{calls.map((call, index) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: calls are positional.
						<span key={index} className={call.status === "error" ? "error" : undefined}>
							{index > 0 ? " · " : ""}
							{nestedLabel(call)}
						</span>
					))}
				</div>
			) : null}
			{text ? (
				<OutputText
					text={text}
					expanded={expanded}
					limit={OUTPUT_PREVIEW_LINES}
					tone={run.result?.isError ? "error" : "output"}
				/>
			) : null}
			<OutputImages output={output} />
			<CodemodeDiffs calls={calls} />
		</ToolBlock>
	);
}

function nestedCalls(run: ToolRun): CodemodeToolDetails["calls"] {
	return ((run.result ?? run.partial)?.details as CodemodeToolDetails | undefined)?.calls ?? [];
}

/** Direct edit diffs stay complete even when the script and output previews fold. */
function CodemodeDiffs({ calls }: { calls: CodemodeToolDetails["calls"] }): ReactNode {
	return calls.flatMap((call) =>
		(call.fileChanges ?? []).map((change, changeIndex) => (
			<FileDiff
				key={`${call.id}:${changeIndex}`}
				path={change.path}
				lines={change.diff.split("\n")}
				limit={undefined}
			/>
		)),
	);
}

function nestedLabel(call: CodemodeToolDetails["calls"][number]): string {
	const skill = nestedSkillReadName(call);
	return skill ? `[skill] ${skill}` : call.name;
}

/** `read ×2 · bash ×5 · 1 failed  (3.2s)` over every run's nested calls. */
function summary(runs: ToolRun[]): string {
	const parts: string[] = [];
	const counts = new Map<string, number>();
	let failedCalls = 0;
	let failedScripts = 0;
	let totalMs = 0;
	let timed = false;
	for (const run of runs) {
		if (run.result?.isError) failedScripts++;
		if (run.durationMs !== undefined) {
			totalMs += run.durationMs;
			timed = true;
		}
		for (const call of nestedCalls(run)) {
			const label = nestedLabel(call);
			if (label !== call.name) parts.push(label);
			else counts.set(call.name, (counts.get(call.name) ?? 0) + 1);
			if (call.status === "error") failedCalls++;
		}
	}
	for (const [name, count] of counts) parts.push(`${name} ×${count}`);
	const failed = failedCalls > 0 ? failedCalls : failedScripts;
	if (failed > 0) parts.push(`${failed} failed`);
	const duration = timed ? `(${totalMs < 1000 ? `${Math.round(totalMs)}ms` : formatDuration(totalMs)})` : "";
	return [parts.join(" · "), duration].filter(Boolean).join("  ");
}
