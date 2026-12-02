// A display diff in the edit tool's format: `+12 added`, `-12 removed`, ` 12 context` lines.
import type { ReactNode } from "react";
import { diffSummary } from "../model/text.ts";

const LINE_PATTERN = /^([+\- ])(\s*\d*)\s(.*)$/u;

/** Diff lines with gutters and colors; lines beyond `limit` are counted in a hint instead. */
export function DiffView({ lines, limit }: { lines: readonly string[]; limit?: number }): ReactNode {
	const shown = limit === undefined ? lines : lines.slice(0, limit);
	const hidden = lines.length - shown.length;
	return (
		<div className="diff">
			{shown.map((line, index) => {
				const match = LINE_PATTERN.exec(line);
				if (!match) {
					return (
						// biome-ignore lint/suspicious/noArrayIndexKey: lines are positional.
						<div className="diff-line diff-gap" key={index}>
							{line}
						</div>
					);
				}
				const [, sign, number, text] = match;
				const kind = sign === "+" ? "diff-added" : sign === "-" ? "diff-removed" : "diff-context";
				return (
					// biome-ignore lint/suspicious/noArrayIndexKey: lines are positional.
					<div className={`diff-line ${kind}`} key={index}>
						<span className="line-number">{number!.trim()}</span>
						<span className="diff-sign">{sign === " " ? "" : sign}</span>
						<span className="line-text">{text || " "}</span>
					</div>
				);
			})}
			{hidden > 0 ? <div className="more-hint">… {hidden} more lines (⌘E to expand)</div> : null}
		</div>
	);
}

/** `path · Added N lines, removed M lines` followed by the file's diff. */
export function FileDiff({
	path,
	lines,
	limit,
}: {
	path: string;
	lines: readonly string[];
	limit: number | undefined;
}): ReactNode {
	return (
		<div className="file-diff">
			<div className="file-diff-header">
				<span className="muted">{path}</span>
				<span className="dim"> · </span>
				<span className="muted">{diffSummary(lines)}</span>
			</div>
			<DiffView lines={lines} limit={limit} />
		</div>
	);
}
