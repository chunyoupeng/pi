import { DynamicText } from "../../../modes/interactive/components/dynamic-text.ts";
import { TOOL_PREVIEW_LINES } from "../../../modes/interactive/components/visual-truncate.ts";
import { formatCollapsedOutput } from "../render-utils.ts";
/**
 * Presentation for the read tool.
 *
 * Renderers live apart from the implementation so a process that only displays tool output does not
 * load the execution path or its typebox parameter schema. `read.ts` spreads these into its
 * definition, so the tool's public shape is unchanged.
 */

import { basename, dirname, isAbsolute, relative, resolve as resolvePath, sep } from "node:path";
import type { ImageContent, TextContent } from "@earendil-works/pi-ai";
import { Text } from "@earendil-works/pi-tui";
import { getReadmePath } from "../../../config.ts";
import { keyText } from "../../../modes/interactive/components/keybinding-hints.ts";
import {
	getLanguageFromPath,
	highlightCode,
	type Theme,
	type ThemeColor,
} from "../../../modes/interactive/theme/theme.ts";
import { formatPathRelativeToCwdOrAbsolute } from "../../../utils/paths.ts";
import type { ToolDefinition, ToolRenderResultOptions } from "../../extensions/types.ts";
import { resolveToCwd } from "../path-utils.ts";
import type { ReadToolDetails } from "../read.ts";
import {
	countContentLines,
	formatReadLineRange,
	getTextOutput,
	renderToolPath,
	replaceTabs,
	str,
} from "../render-utils.ts";
import { skillReadName } from "../skill-read.ts";

import { DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES, formatSize } from "../truncate.ts";

interface CompactReadClassification {
	kind: "docs" | "resource" | "skill";
	label: string;
}
const COMPACT_RESOURCE_FILE_NAMES = new Set(["AGENTS.override.md", "AGENTS.md", "AGENTS.MD", "CLAUDE.md", "CLAUDE.MD"]);
const READ_CONTINUATION_NOTICE_RE =
	/\n\n(?:\[\d+ more lines in file\. Use offset=\d+ to continue\.?\]|\[Showing lines \d+-\d+ of \d+(?: \([^)]+ limit\))?\. Use offset=\d+ to continue\.?\])$/;
export type ReadRenderArgs = { path?: string; file_path?: string; offset?: unknown; limit?: unknown };
export function styledReadLineRange(
	args: ReadRenderArgs | undefined,
	theme: Theme,
	color: ThemeColor = "warning",
): string {
	const range = formatReadLineRange(args?.offset, args?.limit);
	return range ? theme.fg(color, range) : "";
}
function formatReadCall(args: ReadRenderArgs | undefined, theme: Theme, cwd: string): string {
	const pathDisplay = renderToolPath(str(args?.file_path ?? args?.path), theme, cwd);
	const range = styledReadLineRange(args, theme);
	return `${theme.fg("toolTitle", theme.bold("Read("))}${pathDisplay}${range}${theme.fg("toolTitle", theme.bold(")"))}`;
}
function trimTrailingEmptyLines(lines: string[]): string[] {
	let end = lines.length;
	while (end > 0 && lines[end - 1] === "") {
		end--;
	}
	return lines.slice(0, end);
}
function toPosixPath(filePath: string): string {
	return filePath.split(sep).join("/");
}
function getPiDocsClassification(absolutePath: string): CompactReadClassification | undefined {
	const packageRoot = dirname(getReadmePath());
	const relativePath = relative(resolvePath(packageRoot), resolvePath(absolutePath));
	if (
		relativePath === "" ||
		relativePath === ".." ||
		relativePath.startsWith(`..${sep}`) ||
		isAbsolute(relativePath)
	) {
		return undefined;
	}

	const label = toPosixPath(relativePath);
	if (label === "README.md" || label.startsWith("docs/") || label.startsWith("examples/")) {
		return { kind: "docs", label };
	}
	return undefined;
}
function getCompactReadClassification(
	args: ReadRenderArgs | undefined,
	cwd: string,
): CompactReadClassification | undefined {
	const rawPath = str(args?.file_path ?? args?.path);
	if (!rawPath) return undefined;

	const absolutePath = resolveToCwd(rawPath, cwd);
	const skill = skillReadName(absolutePath);
	if (skill) return { kind: "skill", label: skill };
	const fileName = basename(absolutePath);

	const docsClassification = getPiDocsClassification(absolutePath);
	if (docsClassification) return docsClassification;

	if (COMPACT_RESOURCE_FILE_NAMES.has(fileName)) {
		return { kind: "resource", label: formatPathRelativeToCwdOrAbsolute(absolutePath, cwd) };
	}

	return undefined;
}
export function formatSkillLabel(name: string, theme: Theme): string {
	return theme.fg("customMessageLabel", `\x1b[1m[skill]\x1b[22m `) + theme.fg("customMessageText", name);
}

function formatCompactReadCall(
	classification: CompactReadClassification,
	args: ReadRenderArgs | undefined,
	theme: Theme,
	hovered = false,
): string {
	const expandHint = theme.fg(hovered ? "text" : "dim", ` (${keyText("app.tools.expand")} to expand)`);
	if (classification.kind === "skill") {
		return formatSkillLabel(classification.label, theme) + styledReadLineRange(args, theme) + expandHint;
	}

	return (
		theme.fg("toolTitle", theme.bold(`Read ${classification.kind}(`)) +
		theme.fg("accent", classification.label) +
		styledReadLineRange(args, theme) +
		theme.fg("toolTitle", theme.bold(")")) +
		expandHint
	);
}
function countReadLines(result: { content: (TextContent | ImageContent)[]; details?: ReadToolDetails }): number {
	const truncation = result.details?.truncation;
	if (truncation) {
		return truncation.outputLines;
	}
	const rawText = result.content
		.filter((c): c is TextContent => c.type === "text")
		.map((c) => c.text)
		.join("\n")
		.replace(/\r\n/g, "\n")
		.replace(/\r/g, "\n")
		.replace(READ_CONTINUATION_NOTICE_RE, "");
	return countContentLines(rawText);
}
export function formatReadResult(
	args: ReadRenderArgs | undefined,
	result: { content: (TextContent | ImageContent)[]; details?: ReadToolDetails },
	options: ToolRenderResultOptions,
	theme: Theme,
	showImages: boolean,
	_cwd: string,
	isError: boolean,
	width: number,
	hovered = false,
): string {
	const unsupportedBy = result.details?.imageUnsupportedByModel;
	const imageWarning = unsupportedBy
		? `\n${theme.fg("warning", `[${unsupportedBy} does not support images; it saw a placeholder instead]`)}`
		: "";

	if (isError) {
		const output = getTextOutput(result, showImages);
		const lines = trimTrailingEmptyLines(output.split("\n"));
		return `\n${formatCollapsedOutput(lines.join("\n"), theme, {
			expanded: options.expanded,
			maxLines: TOOL_PREVIEW_LINES,
			styleLine: (line) => theme.fg("error", replaceTabs(line)),
			width,
			hovered,
		})}`;
	}

	if (options.isPartial) {
		return "";
	}

	let text = "";
	if (options.expanded) {
		const rawPath = str(args?.file_path ?? args?.path);
		const output = getTextOutput(result, showImages);
		const lang = rawPath ? getLanguageFromPath(rawPath) : undefined;
		const renderedLines = lang ? highlightCode(replaceTabs(output), lang) : output.split("\n");
		const lines = trimTrailingEmptyLines(renderedLines);
		const styleLine = lang
			? (line: string) => replaceTabs(line)
			: (line: string) => theme.fg("toolOutput", replaceTabs(line));
		text = `\n${formatCollapsedOutput(lines.join("\n"), theme, {
			expanded: true,
			styleLine,
			width,
		})}`;
	} else if (result.content.some((c) => c.type === "image")) {
		const output = getTextOutput(result, showImages);
		const lines = trimTrailingEmptyLines(output.split("\n"));
		if (lines.length > 0) {
			text = formatCollapsedOutput(lines.join("\n"), theme, {
				expanded: false,
				maxLines: TOOL_PREVIEW_LINES,
				styleLine: (line) => theme.fg("muted", replaceTabs(line)),
				width,
				hovered,
			});
		}
	} else {
		const lineCount = countReadLines(result);
		text = theme.fg(hovered ? "text" : "muted", `Read ${lineCount} ${lineCount === 1 ? "line" : "lines"}`);
	}

	const truncation = result.details?.truncation;
	if (truncation?.truncated) {
		if (truncation.firstLineExceedsLimit) {
			text += `\n${theme.fg("warning", `[First line exceeds ${formatSize(truncation.maxBytes ?? DEFAULT_MAX_BYTES)} limit]`)}`;
		} else if (truncation.truncatedBy === "lines") {
			text += `\n${theme.fg("warning", `[Truncated: showing ${truncation.outputLines} of ${truncation.totalLines} lines (${truncation.maxLines ?? DEFAULT_MAX_LINES} line limit)]`)}`;
		} else {
			text += `\n${theme.fg("warning", `[Truncated: ${truncation.outputLines} lines shown (${formatSize(truncation.maxBytes ?? DEFAULT_MAX_BYTES)} limit)]`)}`;
		}
	}
	return text + imageWarning;
}

export const readRenderers: Pick<ToolDefinition<any, ReadToolDetails | undefined>, "renderCall" | "renderResult"> = {
	renderCall(rawArgs, theme, context) {
		const args = rawArgs as ReadRenderArgs | undefined;
		const text = (context.lastComponent as Text | undefined) ?? new Text("", 0, 0);
		const classification = !context.expanded ? getCompactReadClassification(args, context.cwd) : undefined;
		text.setText(
			classification
				? formatCompactReadCall(classification, args, theme, context.hovered)
				: formatReadCall(args, theme, context.cwd),
		);
		return text;
	},
	renderResult(result, options, theme, context) {
		const text = (context.lastComponent as DynamicText | undefined) ?? new DynamicText();
		text.setBuilder((width) =>
			formatReadResult(
				context.args as ReadRenderArgs | undefined,
				result,
				options,
				theme,
				context.showImages,
				context.cwd,
				context.isError,
				width,
				context.hovered,
			),
		);
		return text;
	},
};
