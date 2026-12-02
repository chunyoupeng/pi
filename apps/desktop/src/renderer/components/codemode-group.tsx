// Consecutive `codemode` runs: each script and its output while running or expanded, and once previews fold, one
// `Codemode · 4 runs` summary with the nested tool counts and total time.
import type { CodemodeToolDetails } from "@earendil-works/pi-coding-agent";
import type { ReactNode } from "react";
import { formatDuration } from "../model/text.ts";
import type { CodemodeItem, ToolRun } from "../model/transcript.ts";
import { ChevronRightIcon } from "./icons.tsx";
import { CodeLines } from "./markdown.tsx";
import { OutputImages, OutputText, outputText, runStatus, StatusBullet, ToolBlock } from "./tool-block.tsx";

const SCRIPT_PREVIEW_LINES = 6;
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
	const running = item.runs.some((run) => !run.result);
	if (item.previewCollapsed && !expanded && !running) {
		const failed = item.runs.some((run) => run.result?.isError);
		return (
			<div className="tool-block has-body">
				<button type="button" className="tool-header" onClick={onToggle}>
					<StatusBullet status={failed ? "error" : "done"} />
					<span className="tool-title-line">
						<span className="tool-title">Codemode</span>
						{item.runs.length > 1 ? <span className="muted"> · {item.runs.length} runs</span> : null}
					</span>
					<span className="tool-chevron">
						<ChevronRightIcon size={13} />
					</span>
				</button>
				<div className="activity-rows">
					<div className="activity-line">
						<span className="branch dim">└─</span>
						<span className="muted">{summary(item.runs)}</span>
					</div>
				</div>
			</div>
		);
	}
	return (
		<>
			{item.runs.map((run) => (
				<CodemodeRun key={run.id} run={run} expanded={expanded} onToggle={onToggle} />
			))}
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
	const lines = code.split("\n");
	const shown = expanded ? lines : lines.slice(0, SCRIPT_PREVIEW_LINES);
	const output = run.result ?? run.partial;
	const text = outputText(output).trim();
	const calls = (run.result?.details as CodemodeToolDetails | undefined)?.calls ?? [];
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
			<CodeLines code={shown.join("\n")} language="javascript" />
			{lines.length > shown.length ? (
				<div className="more-hint">… {lines.length - shown.length} more lines</div>
			) : null}
			{calls.length > 0 ? (
				<div className="muted">
					{calls.map((call, index) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: calls are positional.
						<span key={index} className={call.status === "error" ? "error" : undefined}>
							{index > 0 ? " · " : ""}
							{call.name}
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
		</ToolBlock>
	);
}

/** `read ×2 · bash ×5 · 1 failed  (3.2s)` over every run's nested calls. */
function summary(runs: ToolRun[]): string {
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
		for (const call of (run.result?.details as CodemodeToolDetails | undefined)?.calls ?? []) {
			counts.set(call.name, (counts.get(call.name) ?? 0) + 1);
			if (call.status === "error") failedCalls++;
		}
	}
	const parts = [...counts].map(([name, count]) => `${name} ×${count}`);
	const failed = failedCalls > 0 ? failedCalls : failedScripts;
	if (failed > 0) parts.push(`${failed} failed`);
	const duration = timed ? `(${totalMs < 1000 ? `${Math.round(totalMs)}ms` : formatDuration(totalMs)})` : "";
	return [parts.join(" · "), duration].filter(Boolean).join("  ");
}
