import { DynamicText } from "../../../modes/interactive/components/dynamic-text.ts";
/**
 * Presentation for the write tool.
 *
 * Renderers live apart from the implementation so a process that only displays tool output does not
 * load the execution path or its typebox parameter schema. `write.ts` spreads these into its
 * definition, so the tool's public shape is unchanged.
 */

import {
	CodeHighlighter,
	getLanguageFromPath,
	highlightCode,
	type Theme,
} from "../../../modes/interactive/theme/theme.ts";
import type { ToolDefinition, ToolRenderResultOptions } from "../../extensions/types.ts";
import {
	countContentLines,
	formatCollapsedOutput,
	formatOmittedLinesHint,
	normalizeDisplayText,
	renderToolPath,
	replaceTabs,
	str,
} from "../render-utils.ts";

type WriteHighlightCache = {
	rawPath: string | null;
	lang: string;
	rawContent: string;
	normalizedLines: string[];
	highlightedLines: string[];
};
class WriteCallRenderComponent extends DynamicText {
	// Line by line highlighting of a call whose content is still streaming.
	cache?: WriteHighlightCache;
	// A streamed call highlights its first lines on every delta, which stop changing once the file is longer, and a
	// complete call highlights the whole file on every update and expand toggle. Either way the row reuses the last
	// highlighting; it also holds the only copy of a complete call's displayed source.
	readonly highlighter = new CodeHighlighter();

	constructor() {
		super(undefined, 0, 0);
	}
}
const WRITE_PARTIAL_FULL_HIGHLIGHT_LINES = 50;
function highlightSingleLine(line: string, lang: string): string {
	const highlighted = highlightCode(line, lang);
	return highlighted[0] ?? "";
}
function refreshWriteHighlightPrefix(cache: WriteHighlightCache, highlighter: CodeHighlighter): void {
	const prefixCount = Math.min(WRITE_PARTIAL_FULL_HIGHLIGHT_LINES, cache.normalizedLines.length);
	if (prefixCount === 0) return;
	const prefixSource = cache.normalizedLines.slice(0, prefixCount).join("\n");
	const prefixHighlighted = highlighter.highlight(prefixSource, cache.lang);
	for (let i = 0; i < prefixCount; i++) {
		cache.highlightedLines[i] =
			prefixHighlighted[i] ?? highlightSingleLine(cache.normalizedLines[i] ?? "", cache.lang);
	}
}
function rebuildWriteHighlightCacheFull(rawPath: string | null, fileContent: string): WriteHighlightCache | undefined {
	const lang = rawPath ? getLanguageFromPath(rawPath) : undefined;
	if (!lang) return undefined;
	const displayContent = normalizeDisplayText(fileContent);
	const normalized = replaceTabs(displayContent);
	return {
		rawPath,
		lang,
		rawContent: fileContent,
		normalizedLines: normalized.split("\n"),
		highlightedLines: highlightCode(normalized, lang),
	};
}
function updateWriteHighlightCacheIncremental(
	cache: WriteHighlightCache | undefined,
	rawPath: string | null,
	fileContent: string,
	highlighter: CodeHighlighter,
): WriteHighlightCache | undefined {
	const lang = rawPath ? getLanguageFromPath(rawPath) : undefined;
	if (!lang) return undefined;
	if (!cache) return rebuildWriteHighlightCacheFull(rawPath, fileContent);
	if (cache.lang !== lang || cache.rawPath !== rawPath || !fileContent.startsWith(cache.rawContent)) {
		return rebuildWriteHighlightCacheFull(rawPath, fileContent);
	}
	if (fileContent.length === cache.rawContent.length) return cache;

	const deltaRaw = fileContent.slice(cache.rawContent.length);
	const deltaDisplay = normalizeDisplayText(deltaRaw);
	const deltaNormalized = replaceTabs(deltaDisplay);
	cache.rawContent = fileContent;
	if (cache.normalizedLines.length === 0) {
		cache.normalizedLines.push("");
		cache.highlightedLines.push("");
	}

	const segments = deltaNormalized.split("\n");
	const lastIndex = cache.normalizedLines.length - 1;
	cache.normalizedLines[lastIndex] += segments[0];
	cache.highlightedLines[lastIndex] = highlightSingleLine(cache.normalizedLines[lastIndex], cache.lang);
	for (let i = 1; i < segments.length; i++) {
		cache.normalizedLines.push(segments[i]);
		cache.highlightedLines.push(highlightSingleLine(segments[i], cache.lang));
	}
	refreshWriteHighlightPrefix(cache, highlighter);
	return cache;
}
function trimTrailingEmptyLines(lines: readonly string[]): string[] {
	let end = lines.length;
	while (end > 0 && lines[end - 1] === "") {
		end--;
	}
	return lines.slice(0, end);
}
function formatWriteCall(
	args: { path?: string; file_path?: string; content?: string } | undefined,
	options: ToolRenderResultOptions,
	theme: Theme,
	cache: WriteHighlightCache | undefined,
	highlighter: CodeHighlighter,
	cwd: string,
	width: number,
): string {
	const rawPath = str(args?.file_path ?? args?.path);
	const fileContent = str(args?.content);
	const pathDisplay = renderToolPath(rawPath, theme, cwd);
	let text = `${theme.fg("toolTitle", theme.bold("Write("))}${pathDisplay}${theme.fg("toolTitle", theme.bold(")"))}`;

	if (fileContent === null) {
		text += `\n${theme.fg("error", "[invalid content arg - expected string]")}`;
	} else if (fileContent && options.expanded && options.isPartial) {
		// Only until the result arrives: the result then shows the written file with line numbers.
		const lang = rawPath ? getLanguageFromPath(rawPath) : undefined;
		const renderedLines = lang
			? (cache?.highlightedLines ?? highlighter.highlight(replaceTabs(normalizeDisplayText(fileContent)), lang))
			: normalizeDisplayText(fileContent).split("\n");
		const lines = trimTrailingEmptyLines(renderedLines);
		const styleLine = lang ? (line: string) => line : (line: string) => theme.fg("toolOutput", replaceTabs(line));
		const body = formatCollapsedOutput(lines.join("\n"), theme, {
			expanded: true,
			styleLine,
			width,
		});
		if (body) {
			text += `\n${body}`;
		}
	}

	return text;
}
/** Lines of the written file shown under `Wrote N lines` until the row is expanded, like Claude Code. */
const WRITE_PREVIEW_LINES = 10;
/** Line numbers are right-aligned to at least this width, which indents short files' code under the summary. */
const LINE_NUMBER_MIN_WIDTH = 4;

class WriteResultRenderComponent extends DynamicText {
	// Expand toggles and redraws rebuild the preview; the highlighter keeps the file from being highlighted again.
	readonly highlighter = new CodeHighlighter();

	constructor() {
		super(undefined, 0, 0);
	}
}
function formatWriteResult(
	args: { path?: unknown; file_path?: unknown; content?: unknown } | undefined,
	result: { content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>; isError?: boolean },
	options: ToolRenderResultOptions,
	theme: Theme,
	highlighter: CodeHighlighter,
	cwd: string,
	hovered = false,
): string {
	if (result.isError) {
		const output = result.content
			.filter((c) => c.type === "text")
			.map((c) => c.text || "")
			.join("\n");
		return output ? `\n${theme.fg("error", output)}` : "";
	}
	if (options.isPartial || typeof args?.content !== "string") {
		return "";
	}
	const rawPath = str(args.file_path ?? args.path);
	const lineCount = countContentLines(args.content);
	const summary = `${theme.fg("muted", `Wrote ${theme.bold(String(lineCount))} ${lineCount === 1 ? "line" : "lines"} to `)}${renderToolPath(rawPath, theme, cwd)}`;
	const preview = formatWritePreview(rawPath, args.content, options.expanded, theme, highlighter, hovered);
	return preview ? `${summary}\n${preview}` : summary;
}
/** The file's first lines (all of them when expanded), numbered and highlighted by its extension. */
function formatWritePreview(
	rawPath: string | null,
	content: string,
	expanded: boolean,
	theme: Theme,
	highlighter: CodeHighlighter,
	hovered = false,
): string {
	const lang = rawPath ? getLanguageFromPath(rawPath) : undefined;
	const source = replaceTabs(normalizeDisplayText(content));
	const lines = trimTrailingEmptyLines(
		lang ? highlighter.highlight(source, lang) : source.split("\n").map((line) => theme.fg("toolOutput", line)),
	);
	const shown = expanded ? lines : lines.slice(0, WRITE_PREVIEW_LINES);
	const numberWidth = Math.max(LINE_NUMBER_MIN_WIDTH, String(shown.length).length);
	const body = shown.map((line, index) => `${theme.fg("dim", String(index + 1).padStart(numberWidth))} ${line}`);
	if (shown.length < lines.length) {
		body.push(formatOmittedLinesHint(lines.length - shown.length, theme, hovered));
	}
	return body.join("\n");
}

export const writeRenderers: Pick<ToolDefinition<any, any>, "renderCall" | "renderResult"> = {
	renderCall(args, theme, context) {
		const renderArgs = args as { path?: string; file_path?: string; content?: string } | undefined;
		const rawPath = str(renderArgs?.file_path ?? renderArgs?.path);
		const fileContent = str(renderArgs?.content);
		const component =
			(context.lastComponent as WriteCallRenderComponent | undefined) ?? new WriteCallRenderComponent();
		component.cache =
			context.expanded && fileContent !== null && !context.argsComplete
				? updateWriteHighlightCacheIncremental(component.cache, rawPath, fileContent, component.highlighter)
				: undefined;
		component.setBuilder((width) =>
			formatWriteCall(
				renderArgs,
				{ expanded: context.expanded, isPartial: context.isPartial },
				theme,
				component.cache,
				component.highlighter,
				context.cwd,
				width,
			),
		);
		return component;
	},
	renderResult(result, options, theme, context) {
		const component =
			context.lastComponent instanceof WriteResultRenderComponent
				? context.lastComponent
				: new WriteResultRenderComponent();
		component.setBuilder(() =>
			formatWriteResult(
				context.args as { path?: unknown; file_path?: unknown; content?: unknown } | undefined,
				{ ...result, isError: context.isError },
				options,
				theme,
				component.highlighter,
				context.cwd,
				context.hovered,
			),
		);
		return component;
	},
};
