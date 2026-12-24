/**
 * Presentation for the codemode tool.
 *
 * The call shows the script, with the time it has been running or took after the title, like the
 * `(0.4s)` of shell lines in activity groups; the result lists the nested tool calls with their
 * status as they run and the cost of its model calls, followed by the script output without the
 * "Script completed" header (a returned object as `key: value` lines).
 * Nested calls are not separate tool rows because they never reach the model as tool calls.
 */

import { Container, Spacer, Text } from "@earendil-works/pi-tui";
import type { ToolDefinition } from "../../core/extensions/types.ts";
import {
	formatToolDuration,
	getTextOutput,
	renderToolPath,
	replaceTabs,
	startToolTimer,
	str,
	toolTimerMs,
} from "../../core/tools/render-utils.ts";
import { formatDiffSummary } from "../../core/tools/renderers/edit.ts";
import { formatSkillLabel } from "../../core/tools/renderers/read.ts";
import { nestedSkillReadName } from "../../core/tools/skill-read.ts";
import { renderDiff } from "../../modes/interactive/components/diff.ts";
import { keyHint } from "../../modes/interactive/components/keybinding-hints.ts";
import { TOOL_CALL_HEADER_LINES, VisualLinePreview } from "../../modes/interactive/components/visual-truncate.ts";
import { CodeHighlighter, type Theme } from "../../modes/interactive/theme/theme.ts";
import type { CodemodeNestedCall, CodemodeToolDetails } from "./tool.ts";

const CODE_PREVIEW_WIDTH = 80;
const CALL_PREVIEW_COUNT = 8;
const OUTPUT_PREVIEW_LINES = 5;
const COLLAPSED_ARGS_CHARS = 80;
const SCRIPT_HEADER = /^Script (completed|failed)\nWall time [\d.]+ seconds\nOutput:\n$/;

/** Renderer state of a codemode row. */
interface CodemodeRenderState {
	// Progress, timer ticks and expanding redraw the call, so the row keeps the script's highlighting.
	scriptHighlighter?: CodeHighlighter;
}

function expandHint(theme: Theme, hidden: number, noun: string, hovered = false): string {
	const color = hovered ? "text" : "muted";
	return `${theme.fg(color, `... (${hidden} more ${noun},`)} ${keyHint("app.tools.expand", "to expand", hovered)}${theme.fg(color, ")")}`;
}

function formatDuration(ms: number | undefined): string {
	if (ms === undefined) return "";
	return ms < 1000 ? `${Math.round(ms)}ms` : formatToolDuration(ms);
}

/** Cents for larger amounts, two significant digits for the fractions of a cent classifier calls cost. */
function formatCost(cost: number): string {
	return `$${cost >= 0.01 ? cost.toFixed(2) : cost.toPrecision(2)}`;
}

function statusIcon(call: CodemodeNestedCall, theme: Theme): string {
	switch (call.status) {
		case "running":
			return theme.fg("warning", "…");
		case "ok":
			return theme.fg("success", "✓");
		case "error":
			return theme.fg("error", "✗");
		case "cancelled":
			return theme.fg("muted", "⊘");
	}
}

/**
 * Arguments as `key=value` pairs, like other tool call headers (`formatToolCallWithArgs`). JSON cut by
 * the execution's preview limit does not parse and stays as is.
 */
function formatArgs(args: string): string {
	if (!args.startsWith("{")) return args;
	let parsed: unknown;
	try {
		parsed = JSON.parse(args);
	} catch {
		return args;
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return args;
	return Object.entries(parsed)
		.map(([key, value]) => `${key}=${JSON.stringify(value)}`)
		.join(" ");
}

function formatCall(call: CodemodeNestedCall, theme: Theme, expanded: boolean): string {
	const full = formatArgs(call.args);
	const args =
		!expanded && full.length > COLLAPSED_ARGS_CHARS ? `${full.slice(0, COLLAPSED_ARGS_CHARS - 3)}...` : full;
	const duration = formatDuration(call.durationMs);
	const skill = nestedSkillReadName(call);
	let line = `${statusIcon(call, theme)} ${skill ? formatSkillLabel(skill, theme) : theme.fg("toolTitle", call.name)}`;
	if (args && (!skill || expanded)) line += ` ${theme.fg("muted", args)}`;
	if (duration) line += ` ${theme.fg("dim", duration)}`;
	if (call.cost) line += ` ${theme.fg("dim", formatCost(call.cost))}`;
	if (expanded && call.error) line += `\n    ${theme.fg("error", call.error.split("\n").join("\n    "))}`;
	return line;
}

/**
 * A returned object or array as `key: value` lines with strings raw and nested values indented, like
 * expanded tool arguments, so multi-line strings read as text instead of `\n` escapes. Other output,
 * and JSON cut by truncation, stays as is. Only the display changes; the model gets the JSON.
 */
function outlineJson(text: string): string {
	if (!text.startsWith("{") && !text.startsWith("[")) return text;
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch {
		return text;
	}
	if (typeof value !== "object" || value === null) return text;
	const lines = outlineLines(value, "");
	return lines.length > 0 ? lines.join("\n") : text;
}

function outlineLines(value: object, indent: string): string[] {
	const entries: [string, unknown][] = Array.isArray(value)
		? value.map((item) => ["-", item])
		: Object.entries(value).map(([key, item]) => [`${key}:`, item]);
	const inner = `${indent}  `;
	const lines: string[] = [];
	for (const [label, item] of entries) {
		if (typeof item === "object" && item !== null && Object.keys(item).length > 0) {
			lines.push(`${indent}${label}`, ...outlineLines(item, inner));
		} else if (typeof item === "string" && item.includes("\n")) {
			lines.push(`${indent}${label}`, ...item.split("\n").map((line) => (line ? `${inner}${line}` : "")));
		} else {
			lines.push(`${indent}${label} ${typeof item === "string" && item !== "" ? item : JSON.stringify(item)}`);
		}
	}
	return lines;
}

/** Applied edits stay visible even when the script and its tool list are collapsed. */
export function renderCodemodeFileChanges(calls: readonly CodemodeNestedCall[], theme: Theme, cwd: string): Container {
	const component = new Container();
	for (const call of calls) {
		for (const change of call.fileChanges ?? []) {
			component.addChild(new Spacer(1));
			component.addChild(
				new Text(
					`${renderToolPath(change.path, theme, cwd)}${theme.fg("dim", " · ")}${formatDiffSummary(change.diff, theme)}`,
					0,
					0,
				),
			);
			component.addChild(new Text(renderDiff(change.diff, { filePath: change.path }), 0, 0));
		}
	}
	return component;
}

export const codemodeRenderers: Pick<
	ToolDefinition<any, CodemodeToolDetails | undefined>,
	"renderCall" | "renderResult"
> = {
	renderCall(args, theme, context) {
		startToolTimer(context);
		// The code includes the `// @options:` line, so options show as part of the script.
		const code = str((args as { code?: unknown } | undefined)?.code);
		// A running script shows its time from the first second on; the blinking bullet covers the rest.
		const ms = toolTimerMs(context, context.isPartial);
		const time =
			ms === undefined || (context.isPartial && ms < 1000)
				? ""
				: ` ${theme.fg(context.hovered ? "muted" : "dim", `(${formatDuration(ms)})`)}`;
		const title = `${theme.fg("toolTitle", theme.bold("codemode"))}${time}`;
		const component = (context.lastComponent as Container | undefined) ?? new Container();
		component.clear();
		if (code === null) {
			component.addChild(new Text(`${title} ${theme.fg("error", "[invalid arg]")}`, 0, 0));
			return component;
		}
		component.addChild(new Text(title, 0, 0));
		if (code && !context.previewCollapsed) {
			const script = replaceTabs(code.replace(/\r/g, "").trimEnd());
			if (context.expanded) {
				const state = context.state as CodemodeRenderState;
				state.scriptHighlighter ??= new CodeHighlighter();
				component.addChild(new Text(state.scriptHighlighter.highlight(script, "javascript").join("\n"), 0, 0));
			} else {
				component.addChild(
					new VisualLinePreview({
						text: theme.fg("dim", script),
						maxVisualLines: TOOL_CALL_HEADER_LINES,
						maxWidth: CODE_PREVIEW_WIDTH,
						keep: "start",
						formatHint: (hidden) => expandHint(theme, hidden, "lines", context.hovered),
					}),
				);
			}
		}
		return component;
	},
	renderResult(result, options, theme, context) {
		const component = (context.lastComponent as Container | undefined) ?? new Container();
		component.clear();
		const calls = result.details?.calls ?? [];
		if (calls.length > 0) {
			const shown = options.expanded ? calls : calls.slice(-CALL_PREVIEW_COUNT);
			const lines = shown.map((call) => formatCall(call, theme, options.expanded));
			if (shown.length < calls.length) {
				const color = context.hovered ? "text" : "muted";
				lines.unshift(
					`${theme.fg(color, `... (${calls.length - shown.length} earlier calls,`)} ${keyHint("app.tools.expand", "to expand", context.hovered)}${theme.fg(color, ")")}`,
				);
			}
			// Collapsed rows hide earlier calls, so the total covers every call.
			const priced = calls.filter((call) => call.cost);
			if (priced.length > 1) {
				const total = priced.reduce((sum, call) => sum + (call.cost ?? 0), 0);
				lines.push(theme.fg("muted", `Model calls: ${formatCost(total)}`));
			}
			component.addChild(new Spacer(1));
			component.addChild(new Text(lines.join("\n"), 0, 0));
		}

		component.addChild(renderCodemodeFileChanges(calls, theme, context.cwd));

		// Drop the "Script completed\nWall time ...\nOutput:\n" header. Rejected input (invalid options)
		// has no header.
		const [first, ...rest] = result.content;
		const hasHeader = first?.type === "text" && SCRIPT_HEADER.test(first.text);
		// Outline before getTextOutput, which sanitizes the control characters JSON.parse unescapes.
		const output = options.isPartial
			? ""
			: getTextOutput(
					{
						...result,
						content: (hasHeader ? rest : result.content).map((item) =>
							item.type === "text" ? { ...item, text: outlineJson(item.text) } : item,
						),
					},
					context.showImages,
				).trim();
		if (output) {
			const color = context.isError ? "error" : "toolOutput";
			const styled = replaceTabs(output)
				.split("\n")
				.map((line) => theme.fg(color, line))
				.join("\n");
			component.addChild(new Spacer(1));
			if (options.expanded) {
				component.addChild(new Text(styled, 0, 0));
			} else {
				// Limit wrapped lines, not logical ones: script output is often one long JSON line.
				component.addChild(
					new VisualLinePreview({
						text: styled,
						maxVisualLines: OUTPUT_PREVIEW_LINES,
						keep: "start",
						formatHint: (hidden) => expandHint(theme, hidden, "lines", context.hovered),
					}),
				);
				// The collapsed preview hides the truncation notice at the end, so name the file here.
				const fullOutputPath = result.details?.fullOutputPath;
				if (fullOutputPath) component.addChild(new Text(theme.fg("muted", `Full output: ${fullOutputPath}`), 0, 0));
			}
		}
		return component;
	},
};
